import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { planConfiguration } from './configure.mjs';

function install([directory, component = 'both', option, ...extra]) {
    const configure = option === '--configure';
    if (
        !directory ||
        !['client', 'server', 'both'].includes(component) ||
        (option !== undefined && (!configure || component !== 'server')) ||
        extra.length
    ) {
        throw Error(
            'Use node install.mjs <SillyTavern folder> [client|server|both] or node install.mjs . server --configure'
        );
    }
    const site = fs.realpathSync(directory);
    const native = fs.existsSync(path.join(site, 'server.js'));
    if (configure && !native)
        throw Error(
            'Run this command in the SillyTavern folder containing server.js. For Docker, see the installation guide.'
        );
    const parts = component === 'both' ? ['server', 'client'] : [component];
    // Validate all destinations first, so a missing mount or invalid configuration
    // leaves the existing plugin untouched.
    const plan = parts.map((part) => inspect(part, site, native, configure));
    const applyConfiguration = configure ? planConfiguration(site) : null;
    for (const part of plan) copy(part);
    applyConfiguration?.();
    if (component !== 'client')
        console.log('Restart SillyTavern, refresh the page and open the queue to check the installation.');
}
const markerText = 'Chat Queue\n';

function inspect(part, site, native, configure) {
    const mounts = { server: 'plugins', client: native ? 'public/scripts/extensions/third-party' : 'extensions' };
    const mount = path.resolve(site, mounts[part]);
    const parent = native && part === 'client' ? path.dirname(mount) : path.resolve(site);
    const dir = fs.lstatSync(mount, { throwIfNoEntry: false });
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
    if (
        configure &&
        existing &&
        fs.readdirSync(target).some((name) => !files.includes(name) && name !== path.basename(marker))
    ) {
        throw Error('Review unexpected files in plugins/ChatQueue before configuring server plugins.');
    }
    return { target, marker, existing, source, files };
}

function copy({ target, marker, existing, source, files }) {
    if (!existing) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.mkdirSync(target);
        fs.writeFileSync(marker, markerText, { flag: 'wx' });
    }
    for (const file of files) {
        const dest = path.join(target, file);
        const tmp = dest + '.' + randomUUID() + '.tmp';
        fs.copyFileSync(path.join(source, file), tmp, fs.constants.COPYFILE_EXCL);
        try {
            fs.renameSync(tmp, dest);
        } finally {
            fs.rmSync(tmp, { force: true });
        }
    }
    console.log('Installed', target);
}

try {
    install(process.argv.slice(2));
} catch (error) {
    console.error('Chat Queue setup stopped. ' + error.message);
    process.exitCode = 1;
}
