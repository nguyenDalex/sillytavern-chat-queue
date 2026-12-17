import fs from 'node:fs';
import path from 'node:path';

const [site, component = 'both'] = process.argv.slice(2);
const native = site && fs.existsSync(path.resolve(site, 'server.js'));
const mounts = { server: 'plugins', client: native ? 'public/scripts/extensions/third-party' : 'extensions' };
const markerText = 'Chat Queue\n';
if (!site || !['client', 'server', 'both'].includes(component)) {
    throw Error('Use node install.mjs <SillyTavern folder> [client|server|both]');
}

function inspect(part) {
    const mount = path.resolve(site, mounts[part]);
    const parent = native && part === 'client' ? path.dirname(mount) : path.resolve(site);
    const dir = fs.statSync(mount, { throwIfNoEntry: false });
    if (dir ? !dir.isDirectory() : !native || !fs.statSync(parent, { throwIfNoEntry: false })?.isDirectory()) {
        throw Error('Missing SillyTavern directory at ' + mount);
    }
    const target = path.join(mount, 'ChatQueue');
    const marker = path.join(target, '.chat-queue-install');
    const existing = fs.lstatSync(target, { throwIfNoEntry: false });
    if (
        existing &&
        (!existing.isDirectory() ||
            !fs.lstatSync(marker, { throwIfNoEntry: false })?.isFile() ||
            fs.readFileSync(marker, 'utf8') !== markerText)
    ) {
        throw Error('Unrecognized install directory at ' + target);
    }
    const source = path.join(import.meta.dirname, part);
    const files = fs
        .readdirSync(source, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.(js|mjs|css|json)$/.test(entry.name))
        .map((entry) => entry.name);
    const required = part === 'client' ? ['manifest.json', 'index.js', 'style.css'] : ['index.mjs'];
    if (!required.every((name) => files.includes(name))) throw Error('Missing files in ' + source);
    return { target, marker, existing, source, files };
}

// Check both destinations before writing anything. A misconfigured browser
// mount should leave the currently running server plugin untouched.
const parts = component === 'both' ? Object.keys(mounts) : [component];
const plan = parts.map(inspect);
for (const { target, marker, existing, source, files } of plan) {
    if (!existing) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.mkdirSync(target);
        fs.writeFileSync(marker, markerText, { flag: 'wx' });
    }
    for (const file of files) {
        const dest = path.join(target, file);
        const tmp = dest + '.' + process.pid + '.tmp';
        fs.copyFileSync(path.join(source, file), tmp, fs.constants.COPYFILE_EXCL);
        fs.renameSync(tmp, dest);
    }
    console.log('Installed', target);
}
