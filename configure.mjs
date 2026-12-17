import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';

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
export function planConfiguration(site, restore) {
    checkHost(site);
    const file = path.join(site, 'config.yaml');
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile())
        throw Error('Expected a regular config.yaml next to server.js. Use manual setup for custom paths.');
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
    const backups = path.join(site, 'backups');
    const dir = fs.lstatSync(backups, { throwIfNoEntry: false });
    if (dir && !dir.isDirectory()) throw Error('Expected a regular backups directory.');
    return {
        description:
            'Back up config.yaml in backups/ and change enableServerPlugins from ' +
            setting.value +
            ' to ' +
            !restore +
            '.',
        originalHash: hash(original),
        recovery: restore ? undefined : { after: hash(updated), previous: original.slice(start, end) },
        apply() {
            if (!fs.lstatSync(backups).isDirectory()) throw Error('Expected a regular backups directory.');
            const backup = path.join(backups, 'config-before-chat-queue-' + randomUUID() + '.yaml');
            fs.writeFileSync(backup, original, { flag: 'wx', mode: 0o600 });
            console.log('Saved original configuration to', backup);
            const temp = file + '.' + randomUUID() + '.tmp';
            fs.writeFileSync(temp, updated, { flag: 'wx', mode: 0o600 });
            try {
                checkPlugins(site);
                if (fs.lstatSync(file).ino !== stat.ino || fs.readFileSync(file, 'utf8') !== original)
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
