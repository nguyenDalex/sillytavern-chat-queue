import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';

const app = '/home/node/app';
const configDir = app + '/config';

// The official image links config.yaml to its mounted directory. Only this
// exact layout may use the Docker path. Never write via the link itself.
export function checkDockerMounts(mountInfo) {
    const required = new Set([configDir, app + '/plugins']);
    for (const line of mountInfo.split('\n')) {
        const [mount, options] = line.split(' ').slice(4, 6);
        if (!mount) continue;
        if (
            mount === configDir + '/config.yaml' ||
            mount.startsWith(configDir + '/.chat-queue-backups') ||
            mount === app + '/plugins/ChatQueue' ||
            mount.startsWith(app + '/plugins/ChatQueue/')
        )
            throw Error('Unexpected nested mount. Use Manual setup.');
        if (!required.has(mount)) continue;
        if (!options?.split(',').includes('rw') || / - (tmpfs|ramfs) /.test(line))
            throw Error('Expected a persistent writable mount at ' + mount + '. Use Manual setup.');
        required.delete(mount);
    }
    if (required.size)
        throw Error('Mount the configuration and plugins directories for persistence or use Manual setup.');
}

function checkDockerLayout() {
    const link = app + '/config.yaml';
    if (
        !fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() ||
        fs.readlinkSync(link) !== './config/config.yaml' ||
        !fs.lstatSync(configDir, { throwIfNoEntry: false })?.isDirectory() ||
        !fs.lstatSync(app + '/plugins', { throwIfNoEntry: false })?.isDirectory()
    )
        throw Error(
            'Expected the standard SillyTavern Docker configuration link and directories. Use Manual setup.'
        );
    checkDockerMounts(fs.readFileSync('/proc/self/mountinfo', 'utf8'));
    const entry = fs.readFileSync('/proc/1/cmdline', 'utf8').split('\0');
    if (
        entry.at(-2) !== './docker-entrypoint.sh' ||
        [
            'SILLYTAVERN_ENABLESERVERPLUGINS',
            'SILLYTAVERN_BACKUPS_CHAT_CHECKINTEGRITY',
            'SILLYTAVERN_CONFIGPATH',
        ].some((name) => Object.hasOwn(process.env, name))
    )
        throw Error('Custom Docker startup or configuration override detected. Use Manual setup.');
}

export function dockerStorage(site, component, action) {
    if (site !== app || component !== 'server' || !action) return null;
    const folder = configDir + '/.chat-queue-backups';
    // Pre-1.10.3 and file-only installs use the existing backups directory.
    if (action !== '--configure' && !fs.lstatSync(folder, { throwIfNoEntry: false })) return null;
    checkDockerLayout();
    fs.accessSync(configDir, fs.constants.W_OK);
    const info = fs.lstatSync(folder, { throwIfNoEntry: false });
    if (info && (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077))
        throw Error('Expected a private, owner-controlled Docker backup directory.');
    return { file: configDir + '/config.yaml', folder };
}

function checkHost(site) {
    const pkg = JSON.parse(fs.readFileSync(path.join(site, 'package.json'), 'utf8'));
    if (pkg.name !== 'sillytavern' || !/^1\.19\./.test(pkg.version))
        throw Error('This setup requires SillyTavern 1.19.x.');
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (
        !((major === 22 && minor >= 13) || major === 24 || major === 26) ||
        !process.getBuiltinModule('node:sqlite')
    )
        throw Error('Use Node.js 22.13+, 24 or 26 with built-in SQLite.');
}

// Use SillyTavern's own parser. Edit just the value's source range so comments,
// quoting, indentation, line endings and unrelated account settings survive.
function readSetting(site, source) {
    const { parseDocument, isMap, isScalar } = createRequire(path.join(site, 'server.js'))('yaml');
    const doc = parseDocument(source, { prettyErrors: false });
    if (doc.errors.length || doc.warnings.length || !isMap(doc.contents))
        throw Error('Check config.yaml for invalid or duplicate settings. No changes made.');
    if (doc.getIn(['backups', 'chat', 'checkIntegrity']) !== true)
        throw Error('Set backups.chat.checkIntegrity to true in config.yaml before continuing.');
    const setting = doc.get('enableServerPlugins', true);
    if (!isScalar(setting) || setting.anchor || setting.tag || typeof setting.value !== 'boolean')
        throw Error('Set enableServerPlugins to a plain boolean in config.yaml before continuing.');
    return setting;
}

function checkPlugins(site) {
    const folder = path.join(site, 'plugins');
    if (!fs.existsSync(folder)) return;
    // The switch enables every plugin. Never activate other code implicitly.
    const other = fs
        .readdirSync(folder, { withFileTypes: true })
        .some((entry) => entry.name !== 'ChatQueue' && (!entry.isFile() || /\.[cm]?js$/.test(entry.name)));
    if (other)
        throw Error(
            'Review the other plugins in plugins/ first. If you trust them all, set enableServerPlugins to true manually and run setup again.'
        );
}

const hash = (value) => createHash('sha256').update(value).digest('hex');
// Preflight everything before copying files. Enable only after the copy succeeds.
export function planConfiguration(site, restore, docker) {
    checkHost(site);
    const file = docker?.file ?? path.join(site, 'config.yaml');
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.nlink !== 1)
        throw Error('Expected a regular config.yaml. Use Manual setup for custom paths.');
    const original = fs.readFileSync(file, 'utf8');
    const setting = readSetting(site, original);
    if (restore) {
        if (hash(original) !== restore.after || !setting.value || !/^(false|False|FALSE)$/.test(restore.previous))
            throw Error('Configuration changed since setup. Review config.yaml before rollback.');
    } else if (setting.value) return null;
    checkPlugins(site);
    if (process.getuid && stat.uid !== process.getuid())
        throw Error('Run setup as the account that owns config.yaml.');
    fs.accessSync(file, fs.constants.W_OK);
    const [start, end] = setting.range;
    const updated = original.slice(0, start) + (restore?.previous ?? 'true') + original.slice(end);
    if (readSetting(site, updated).value !== !restore) throw Error('Could not verify the new setting.');
    const backups = docker?.folder ?? path.join(site, 'backups');
    const dir = fs.lstatSync(backups, { throwIfNoEntry: false });
    if (dir && !dir.isDirectory()) throw Error('Expected a regular backups directory.');
    return {
        description:
            'Back up ' +
            file +
            ' in ' +
            backups +
            ' and change enableServerPlugins from ' +
            setting.value +
            ' to ' +
            !restore +
            '.',
        originalHash: hash(original),
        recovery: restore ? undefined : { after: hash(updated), previous: original.slice(start, end) },
        apply() {
            if (docker) checkDockerLayout();
            if (!fs.lstatSync(backups).isDirectory()) throw Error('Expected a regular backups directory.');
            const backup = path.join(backups, 'config-before-chat-queue-' + randomUUID() + '.yaml');
            fs.writeFileSync(backup, original, { flag: 'wx', mode: 0o600 });
            console.log('Saved original configuration to', backup);
            const temp = file + '.' + randomUUID() + '.tmp';
            fs.writeFileSync(temp, updated, { flag: 'wx', mode: 0o600 });
            try {
                checkPlugins(site);
                const current = fs.lstatSync(file);
                if (
                    !current.isFile() ||
                    current.ino !== stat.ino ||
                    current.dev !== stat.dev ||
                    fs.readFileSync(file, 'utf8') !== original
                )
                    throw Error('config.yaml changed during installation. Review it and retry.');
                fs.chmodSync(temp, stat.mode & 0o777);
                fs.renameSync(temp, file);
                console.log(
                    restore
                        ? 'Restored enableServerPlugins in config.yaml.'
                        : 'Enabled server plugins in config.yaml.'
                );
            } finally {
                fs.rmSync(temp, { force: true });
            }
        },
    };
}
