import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { dockerStorage, planConfiguration } from './configure.mjs';

const version = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const marker = '.chat-queue-install';
const markerText = 'Chat Queue\n';
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false });

function directory(folder) {
    const info = stat(folder);
    if (info && !info.isDirectory()) throw Error('Expected a regular directory at ' + folder);
    return Boolean(info);
}

function read(file) {
    if (!stat(file)?.isFile()) throw Error('Expected a regular file at ' + file);
    return fs.readFileSync(file, 'utf8');
}

// Only installer-owned folders with known runtime files may be changed.
// Paths always come from this checkout, never from a recovery record.
function inspect(site, native, part) {
    const mount = part === 'server' ? 'plugins' : native ? 'public/scripts/extensions/third-party' : 'extensions';
    let parent = site;
    for (const segment of mount.split('/')) {
        parent = path.join(parent, segment);
        if (!directory(parent) && (!native || parent !== path.join(site, mount)))
            throw Error('Missing SillyTavern directory at ' + parent);
    }
    const target = path.join(parent, 'ChatQueue');
    const source = path.join(import.meta.dirname, part);
    const names = fs
        .readdirSync(source)
        .filter((name) => /^[\w-]+\.(js|css|mjs|json)$/.test(name))
        .sort();
    const required = part === 'server' ? ['index.mjs'] : ['manifest.json', 'style.css', 'index.js'];
    if (!required.every((name) => names.includes(name))) throw Error('Incomplete source in ' + source);
    const files = Object.fromEntries(names.map((name) => [name, read(path.join(source, name))]));
    files[marker] = markerText;
    let current = null;
    if (directory(target)) {
        const flag = path.join(target, marker);
        if (!stat(flag)?.isFile() || read(flag) !== markerText)
            throw Error('Unrecognized install directory at ' + target);
        const found = fs.readdirSync(target).sort();
        if (found.some((name) => !Object.hasOwn(files, name))) throw Error('Review unexpected files in ' + target);
        current = Object.fromEntries(found.map((name) => [name, read(path.join(target, name))]));
    }
    return { part, target, files, current };
}

function fingerprint(files) {
    return digest(files && Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function readBackup(folder, component) {
    const name =
        directory(folder) &&
        fs
            .readdirSync(folder)
            .filter(
                (name) =>
                    /^\d{13}-[a-f0-9-]{36}-(server|client|both)\.json$/.test(name) &&
                    name.endsWith('-' + component + '.json')
            )
            .sort()
            .at(-1);
    if (!name)
        throw Error(
            'No rollback available for ' + component + '. Use the same component as the original command.'
        );
    const file = path.join(folder, name);
    const { record, checksum } = JSON.parse(read(file));
    if (digest(record) !== checksum) throw Error('Rollback backup failed its integrity check.');
    return { file, record };
}

// Only inspect standard install locations. Separate local profiles may each
// have a copy, but a global extension is visible to every profile.
function checkBrowserCopies(site, native, installingClient) {
    const global = path.join(site, native ? 'public/scripts/extensions/third-party' : 'extensions');
    function count(folder) {
        if (!stat(folder)?.isDirectory()) return 0;
        return fs
            .readdirSync(folder, { withFileTypes: true })
            .filter(
                (entry) =>
                    entry.isDirectory() &&
                    /^(ChatQueue|sillytavern-chat-queue)$/i.test(entry.name) &&
                    stat(path.join(folder, entry.name, 'manifest.json'))?.isFile()
            ).length;
    }
    const installed = stat(path.join(global, 'ChatQueue', 'manifest.json'))?.isFile();
    const shared = count(global) + Number(installingClient && !installed);
    const data = path.join(site, 'data');
    const profiles = stat(data)?.isDirectory() ? fs.readdirSync(data, { withFileTypes: true }) : [];
    if (
        shared > 1 ||
        profiles.some(
            (profile) => profile.isDirectory() && shared + count(path.join(data, profile.name, 'extensions')) > 1
        )
    ) {
        throw Error(
            'Duplicate Chat Queue browser installations. Keep one copy per account. ' +
                'If Extension Manager installed the browser files, move the old ZIP client outside extensions and run the server install only.'
        );
    }
}

function plan(site, component, action) {
    const native = fs.existsSync(path.join(site, 'server.js'));
    if (action === '--configure' && !native)
        throw Error('Run setup in the SillyTavern folder containing server.js. Use manual setup for Docker.');
    const parts = component === 'both' ? ['server', 'client'] : [component];
    const items = parts.map((part) => inspect(site, native, part));
    if (action !== '--uninstall' && action !== '--rollback')
        checkBrowserCopies(site, native, parts.includes('client'));
    const background = stat(path.join(site, 'plugins', 'SillyTavern-BackgroundGen-Server'))?.isDirectory();
    const docker = dockerStorage(site, component, action);
    const parent = path.join(site, 'backups');
    if (!docker) directory(parent);
    const folder = docker?.folder ?? path.join(parent, 'chat-queue');
    if (directory(folder)) {
        const info = stat(folder);
        if (process.getuid && (info.uid !== process.getuid() || info.mode & 0o022))
            throw Error('Use a private, owner-controlled backup folder.');
    }
    const backup = action === '--rollback' ? readBackup(folder, component) : null;
    for (const item of items) {
        const { part, files, current, target } = item;
        item.next = action === '--uninstall' ? null : files;
        if (backup) {
            const saved = backup.record[part];
            if (saved?.after !== fingerprint(current))
                throw Error('Installed files changed since the backup. Review ' + target);
            const prior = saved.before;
            if (
                prior !== null &&
                (prior[marker] !== markerText ||
                    Object.entries(prior).some(
                        ([name, value]) => !Object.hasOwn(files, name) || typeof value !== 'string'
                    ))
            )
                throw Error('Invalid rollback files for ' + part);
            item.next = prior;
        }
    }
    const restore = backup?.record.config;
    if (restore && (!native || component !== 'server')) throw Error('Unexpected configuration rollback.');
    const config = action === '--configure' || restore ? planConfiguration(site, restore, docker) : null;
    const changes = items.filter((item) => fingerprint(item.current) !== fingerprint(item.next));
    return { items, changes, folder, backup, config, background };
}

function preview(plan, action) {
    console.log(
        'Chat Queue installer ' +
            version +
            ' · ' +
            (action === '--rollback' ? 'Rollback' : action === '--uninstall' ? 'Uninstall' : 'Install') +
            ' preview'
    );
    if (plan.background)
        console.log(
            'Warning: BackgroundGen server folder detected. Check for competing generation plugins before starting Chat Queue.'
        );
    if (plan.backup) console.log('Restore from', plan.backup.file);
    for (const { target, current, next } of plan.items) {
        console.log(target);
        const names = new Set([...Object.keys(current ?? {}), ...Object.keys(next ?? {})]);
        for (const name of names) {
            if (current?.[name] === next?.[name]) continue;
            console.log(
                '  ' +
                    (next?.[name] === undefined ? 'Remove' : current?.[name] === undefined ? 'Create' : 'Replace'),
                name
            );
        }
    }
    console.log(plan.config ? plan.config.description : 'Configuration unchanged.');
    if (!action && plan.items.some((item) => item.part === 'server')) {
        console.log('Before restarting, review all server plugins. This setting enables every plugin.');
        console.log(
            'Set enableServerPlugins: true in the active config.yaml (usually ./config/config.yaml on the Docker host).'
        );
    }
    if (!plan.changes.length && !plan.config) return console.log('No changes needed.');
    console.log('Backup location', plan.folder);
    console.log('The installer leaves chat and queue files intact. Finish pending jobs before proceeding.');
    if (!plan.backup && plan.items.some((item) => item.part === 'server' && item.next)) {
        console.log('Before upgrading, copy any cancelled drafts you need. On startup the plugin removes');
        console.log(
            'old previews and cancelled draft text for all accounts. Recovery items expire after 24 hours by default.'
        );
    }
    if (plan.items.some((item) => item.part === 'server' && item.next))
        console.log('Server plugins run with SillyTavern’s file permissions. Only install trusted code.');
}

async function approve() {
    const lines = createInterface({ input: process.stdin });
    process.stdout.write('Apply these changes? [y/N] ');
    try {
        for await (const answer of lines) return /^(y|yes)$/i.test(answer.trim());
        return false;
    } finally {
        lines.close();
    }
}

// Write complete replacements before touching the live files. Only move
// individual known files, so an unexpected extra file cannot be deleted.
function apply({ items, changes, folder, backup, config }, component) {
    const id = Date.now() + '-' + randomUUID();
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const record = { config: config?.recovery };
    for (const { part, current, next } of items) record[part] = { before: current, after: fingerprint(next) };
    const pending = path.join(folder, id + '-' + component + '.pending');
    fs.writeFileSync(pending, JSON.stringify({ record, checksum: digest(record) }), { flag: 'wx', mode: 0o600 });
    const undo = [];
    const displaced = [];
    try {
        for (const { target, current, next } of changes) {
            if (!current) {
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.mkdirSync(target);
                undo.push(() => fs.rmdirSync(target));
            }
            for (const name of new Set([...Object.keys(current ?? {}), ...Object.keys(next ?? {})])) {
                if (current?.[name] === next?.[name]) continue;
                const dest = path.join(target, name);
                const tmp = dest + '.' + id + '.tmp';
                if (next?.[name] !== undefined) {
                    const fd = fs.openSync(tmp, 'wx');
                    undo.push(() => {
                        if (stat(tmp)) fs.unlinkSync(tmp);
                    });
                    try {
                        fs.writeFileSync(fd, next[name]);
                    } finally {
                        fs.closeSync(fd);
                    }
                }
                if (current?.[name] !== undefined) {
                    const old = dest + '.' + id + '.old';
                    fs.renameSync(dest, old);
                    undo.push(() => fs.renameSync(old, dest));
                    displaced.push(old);
                }
                if (next?.[name] !== undefined) {
                    fs.renameSync(tmp, dest);
                    undo.push(() => fs.unlinkSync(dest));
                }
            }
        }
        const final = backup ? backup.file + '.undone' : pending.replace(/\.pending$/, '.json');
        fs.renameSync(backup?.file ?? pending, final);
        undo.push(() => fs.renameSync(final, backup?.file ?? pending));
        config?.apply();
    } catch (error) {
        for (const revert of undo.reverse()) revert();
        throw error;
    }
    for (const file of displaced) fs.unlinkSync(file);
    if (backup) fs.renameSync(pending, pending + '.restored');
    for (const { target, next } of changes) {
        if (!next) fs.rmdirSync(target);
        console.log(next ? 'Installed' : 'Removed', target);
    }
    console.log('Restart SillyTavern after server changes. Refresh the browser after client changes.');
}

async function install(args) {
    const dry = args.includes('--dry-run');
    const [directory, component = 'both', action, ...extra] = args.filter((arg) => arg !== '--dry-run');
    if (
        !directory ||
        !['client', 'server', 'both'].includes(component) ||
        extra.length ||
        ![undefined, '--configure', '--rollback', '--uninstall'].includes(action) ||
        (action === '--configure' && component !== 'server')
    )
        throw Error(
            'Use node install.mjs <folder> [client|server|both] [--configure (server only)|--uninstall|--rollback] [--dry-run]'
        );
    const site = fs.realpathSync(directory);
    const before = plan(site, component, action);
    preview(before, action);
    if (dry || (!before.changes.length && !before.config)) return;
    if (!(await approve())) {
        console.log('Cancelled. No changes made.');
        process.exitCode = 1;
        return;
    }
    const checked = plan(site, component, action);
    if (digest(before) !== digest(checked))
        throw Error('Files changed during confirmation. Run the preview again.');
    apply(checked, component);
}
try {
    await install(process.argv.slice(2));
} catch (error) {
    console.error('Chat Queue setup stopped. ' + error.message);
    process.exitCode = 1;
}
