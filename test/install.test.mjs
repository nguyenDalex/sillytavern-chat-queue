import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { installCommand, setupResult } from '../client/setup-plan.js';
import { checkDockerMounts } from '../configure.mjs';
import { clientVersion } from '../client/report.js';

const root = path.resolve(import.meta.dirname, '..');
function layout(t) {
    const site = fs.mkdtempSync(path.join(tmpdir(), 'queue test-'));
    t.after(() => fs.rmSync(site, { recursive: true, force: true }));
    const client = path.join(site, 'extensions', 'ChatQueue');
    const server = path.join(site, 'plugins', 'ChatQueue');
    for (const folder of [client, server]) fs.mkdirSync(path.dirname(folder));
    const run = (part) =>
        spawnSync(process.execPath, [path.join(root, 'install.mjs'), site, part], {
            cwd: site,
            input: 'yes\n',
            encoding: 'utf8',
        });
    return { client, server, run };
}

test('fresh installs copy all runtime modules and permit component updates from a different directory', (t) => {
    const { client, server, run } = layout(t);
    const result = run('both');
    assert.equal(result.status, 0, result.stderr);
    for (const [part, folder] of Object.entries({ client, server })) {
        const source = path.join(root, part);
        const files = fs.readdirSync(source).filter((file) => !file.startsWith('.'));
        assert.deepEqual(fs.readdirSync(folder).sort(), ['.chat-queue-install', ...files].sort());
        for (const file of files)
            assert.deepEqual(fs.readFileSync(path.join(folder, file)), fs.readFileSync(path.join(source, file)));
    }
    fs.writeFileSync(path.join(server, 'index.mjs'), 'unchanged');
    assert.equal(run('client').status, 0);
    assert.equal(fs.readFileSync(path.join(server, 'index.mjs'), 'utf8'), 'unchanged');
});

test('an unmarked installation blocks both components before any files are written', (t) => {
    const { client, server, run } = layout(t);
    fs.mkdirSync(client);
    fs.writeFileSync(path.join(client, 'index.js'), 'keep me');
    const result = run('both');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unrecognized install directory/);
    assert.equal(fs.existsSync(server), false);
    assert.equal(fs.readFileSync(path.join(client, 'index.js'), 'utf8'), 'keep me');
});

test('browser manifest and project metadata agree on version and author', () => {
    const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
    const pkg = read('package.json');
    const manifest = read('client/manifest.json');
    const manager = read('manifest.json');
    assert.deepEqual(manager, {
        ...manifest,
        js: 'client/index.js',
        css: 'client/style.css',
        hooks: { install: 'onInstall' },
    });
    for (const file of [manager.js, manager.css]) assert.ok(fs.statSync(path.join(root, file)).isFile());
    assert.equal(pkg.version, manifest.version);
    assert.equal(pkg.author, manifest.author);
    assert.equal(pkg.private, true);
});

test('setup offers a fixed command only for supported admin installs', () => {
    assert.equal(
        installCommand('local', 'default-user', true),
        'node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --configure'
    );
    assert.equal(
        installCommand('global', 'ignored', true),
        'node ./public/scripts/extensions/third-party/sillytavern-chat-queue/install.mjs . server --configure'
    );
    for (const scope of ['local', 'global']) assert.equal(installCommand(scope, 'alice', false), null);
    for (const handle of [undefined, '', '..', '../other', 'a b', 'a;pwd', '$(echo)', 'a\nb', 'a\n', 'user/name'])
        assert.equal(installCommand('local', handle, true), null);
    assert.equal(installCommand('unknown', 'alice', true), null);
});

test('setup checks version and worker readiness independently of model selection', () => {
    const ready = {
        pluginVersion: clientVersion,
        version: '1.19.1',
        worker: 'ready',
        database: true,
        http: true,
        sqlite: true,
        integrity: true,
        model: 'unsupported',
    };
    assert.equal(setupResult(null).install, true);
    assert.equal(setupResult({ ...ready, pluginVersion: '1.6.3' }).install, true);
    const newer = setupResult({ ...ready, pluginVersion: '99.1.0' });
    assert.equal(newer.install, false);
    assert.match(newer.message, /Manage extensions/);
    assert.ok(!setupResult({ ...ready, pluginVersion: 'invalid' }).ready);
    assert.ok(setupResult(ready).ready);
    assert.ok(setupResult({ ...ready, pluginVersion: '1.14.1' }).ready);
    assert.ok(setupResult({ ...ready, pluginVersion: '1.14.2' }).ready);
    assert.ok(setupResult({ ...ready, pluginVersion: '1.14.3' }).ready);
    assert.equal(setupResult({ ...ready, pluginVersion: '1.14.0' }).install, true);
    assert.ok(setupResult({ ...ready, worker: 'paused' }).ready);
    for (const failure of [
        { version: '1.20.0' },
        { worker: 'stopped' },
        { http: false },
        { sqlite: false },
        { integrity: false },
        { database: false },
        { database: undefined },
    ])
        assert.ok(!setupResult({ ...ready, ...failure }).ready);
});

test('configuration is opt-in, limited to native server installs and refuses symlinks', (t) => {
    const { server } = layout(t);
    const cwd = path.dirname(path.dirname(server));
    const args = [path.join(root, 'install.mjs'), '.', 'server', '--configure'];
    const run = () => spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
    assert.match(run().stderr, /server.js/);
    fs.writeFileSync(path.join(cwd, 'server.js'), '');
    fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ name: 'sillytavern', version: '1.19.1' }));
    fs.symlinkSync('package.json', path.join(cwd, 'config.yaml'));
    assert.match(run().stderr, /regular config.yaml/);
    assert.ok(!fs.existsSync(server));
    args[2] = 'client';
    assert.match(run().stderr, /Use node install/);
    assert.ok(!fs.existsSync(server));
});

test('native install detects server.js and creates the third-party and plugins directories', (t) => {
    const site = fs.mkdtempSync(path.join(tmpdir(), 'native install-'));
    t.after(() => fs.rmSync(site, { recursive: true, force: true }));
    fs.writeFileSync(path.join(site, 'server.js'), '');
    const extensions = path.join(site, 'public/scripts/extensions');
    fs.mkdirSync(extensions, { recursive: true });
    const run = () => spawnSync(process.execPath, [path.join(root, 'install.mjs'), site], { input: 'y\n' });
    assert.equal(run().status, 0);
    assert.ok(fs.existsSync(path.join(extensions, 'third-party/ChatQueue/manifest.json')));
    assert.ok(fs.existsSync(path.join(site, 'plugins/ChatQueue/health.mjs')));
    assert.ok(!fs.existsSync(path.join(site, 'extensions')));
    assert.equal(run().status, 0);
});

function maintenance(t) {
    const paths = layout(t);
    const site = path.dirname(path.dirname(paths.server));
    function run(args, input = 'yes\n') {
        return spawnSync(process.execPath, [path.join(root, 'install.mjs'), site, ...args], {
            input,
            encoding: 'utf8',
        });
    }
    return { ...paths, run, site };
}

test('server installs without configuration remind the owner even when files are already installed', (t) => {
    const { run } = maintenance(t);
    for (const args of [['server'], ['server', '--dry-run'], ['both']]) {
        const result = run(args);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /enableServerPlugins: true.*config\/config\.yaml/);
    }
    for (const args of [['client'], ['server', '--uninstall']]) {
        const result = run(args);
        assert.equal(result.status, 0, result.stderr);
        assert.doesNotMatch(result.stdout, /enableServerPlugins: true/);
    }
});

test('dry runs, empty input, EOF and declines leave the site unchanged', (t) => {
    const { run, site, server } = maintenance(t);
    const preview = run(['server', '--dry-run']);
    assert.equal(preview.status, 0);
    assert.match(preview.stdout, /Create index.mjs/);
    assert.doesNotMatch(preview.stdout, /Apply these changes/);
    for (const input of ['', '\n', 'no\n', 'maybe\n']) {
        const result = run(['server'], input);
        assert.notEqual(result.status, 0);
        assert.match(result.stdout, /Cancelled/);
    }
    assert.ok(!fs.existsSync(server));
    assert.ok(!fs.existsSync(path.join(site, 'backups')));
});

test('uninstall and rollback preserve data and restore both components across upgrades', (t) => {
    const { run, site, server, client } = maintenance(t);
    const data = path.join(site, 'data', '_chat-queue', 'jobs.sqlite');
    fs.mkdirSync(path.dirname(data), { recursive: true });
    fs.writeFileSync(data, 'preserved');
    const apply = (...args) => {
        const result = run(['both', ...args]);
        assert.equal(result.status, 0, result.stderr);
    };
    apply();
    const entry = path.join(server, 'index.mjs');
    fs.writeFileSync(entry, 'previous version');
    apply();
    apply('--rollback');
    assert.equal(fs.readFileSync(entry, 'utf8'), 'previous version');
    apply('--uninstall', '--dry-run');
    assert.ok(fs.existsSync(entry));
    assert.notEqual(run(['both', '--uninstall'], 'n\n').status, 0);
    assert.ok(fs.existsSync(entry));
    apply('--uninstall');
    assert.ok(!fs.existsSync(server) && !fs.existsSync(client));
    apply('--rollback');
    assert.equal(fs.readFileSync(entry, 'utf8'), 'previous version');
    assert.ok(fs.existsSync(path.join(client, 'index.js')));
    assert.equal(fs.readFileSync(data, 'utf8'), 'preserved');
});

test('rollback rejects changed targets and corrupt backups, uninstall refuses unknown files', (t) => {
    const { run, server, site } = maintenance(t);
    assert.match(run(['server', '--rollback']).stderr, /No rollback/);
    assert.equal(run(['server']).status, 0);
    const entry = path.join(server, 'index.mjs');
    const original = fs.readFileSync(entry);
    fs.writeFileSync(entry, 'local edits');
    assert.match(run(['server', '--rollback']).stderr, /Installed files changed/);
    assert.equal(fs.readFileSync(entry, 'utf8'), 'local edits');
    fs.writeFileSync(entry, original);
    const dir = path.join(site, 'backups/chat-queue');
    const file = path.join(dir, fs.readdirSync(dir)[0]);
    fs.writeFileSync(file, '{"record":{},"checksum":"bad"}');
    assert.match(run(['server', '--rollback']).stderr, /integrity check/);
    fs.writeFileSync(path.join(server, 'personal.txt'), 'keep');
    assert.match(run(['server', '--uninstall']).stderr, /unexpected files/);
    assert.deepEqual(fs.readFileSync(entry), original);
});

test('confirmation refuses changes made after preview', { timeout: 10000 }, async (t) => {
    const { site, server, run } = maintenance(t);
    assert.equal(run(['server']).status, 0);
    const child = spawn(process.execPath, [path.join(root, 'install.mjs'), site, 'server', '--uninstall']);
    t.after(() => {
        if (child.exitCode === null) child.kill();
    });
    let output = '',
        errors = '';
    child.stderr.on('data', (data) => (errors += data));
    const exit = new Promise((resolve) => child.once('close', resolve));
    for await (const chunk of child.stdout) {
        output += chunk;
        if (output.includes('[y/N]') && !child.stdin.writableEnded) {
            fs.writeFileSync(path.join(server, 'index.mjs'), 'edited during preview');
            child.stdin.end('yes\n');
        }
    }
    assert.equal(await exit, 1);
    assert.match(errors, /Files changed during confirmation/);
    assert.equal(fs.readFileSync(path.join(server, 'index.mjs'), 'utf8'), 'edited during preview');
});

test('Docker configuration requires separate writable config and plugin mounts without nested overrides', () => {
    const mount = (name, flags = 'rw', type = 'ext4') =>
        '41 12 8:1 /host /home/node/app/' + name + ' ' + flags + ',relatime - ' + type + ' /dev/vda rw';
    const config = mount('config');
    const plugins = mount('plugins');
    checkDockerMounts([config, plugins, mount('data')].join('\n'));
    for (const entries of [
        [config],
        [plugins],
        [plugins, mount('config', 'ro')],
        [config, mount('plugins', 'ro')],
        [plugins, mount('config', 'rw', 'tmpfs')],
        [config, plugins, mount('config/config.yaml')],
        [config, plugins, mount('config/.chat-queue-backups')],
        [config, plugins, mount('plugins/ChatQueue')],
    ])
        assert.throws(() => checkDockerMounts(entries.join('\n')), /Manual setup/);
});

test('Compose requests configuration for both scopes and refuses a lookalike layout outside the image', (t) => {
    for (const [scope, prefix] of [
        ['local', 'data/default-user/extensions'],
        ['global', 'public/scripts/extensions/third-party'],
    ]) {
        const { site, server } = maintenance(t);
        fs.writeFileSync(path.join(site, 'server.js'), '');
        fs.writeFileSync(
            path.join(site, 'package.json'),
            JSON.stringify({ name: 'sillytavern', version: '1.19.1' })
        );
        fs.mkdirSync(path.join(site, 'config'));
        const config = path.join(site, 'config/config.yaml');
        const original = 'enableServerPlugins: false\n';
        fs.writeFileSync(config, original);
        fs.symlinkSync('config/config.yaml', path.join(site, 'config.yaml'));
        const repo = path.join(site, prefix, 'sillytavern-chat-queue');
        fs.mkdirSync(repo, { recursive: true });
        for (const file of ['server', 'manifest.json', 'install.mjs', 'configure.mjs', 'package.json'])
            fs.cpSync(path.join(root, file), path.join(repo, file), { recursive: true });
        const command = installCommand(scope, 'default-user', true, 'docker');
        const exec = 'docker compose exec sillytavern node ';
        assert.equal(command, exec + './' + prefix + '/sillytavern-chat-queue/install.mjs . server --configure');
        const args = command.slice(exec.length).split(' ');
        const run = (argv) => spawnSync(process.execPath, argv, { cwd: site, input: 'yes\n', encoding: 'utf8' });
        const rejected = run(args);
        assert.match(rejected.stderr, /regular config.yaml/);
        assert.ok(!fs.existsSync(server));
        const res = run(args.slice(0, -1));
        assert.equal(res.status, 0, res.stderr);
        assert.ok(fs.existsSync(path.join(server, 'index.mjs')));
        assert.equal(fs.readFileSync(config, 'utf8'), original);
        assert.ok(fs.lstatSync(path.join(site, 'config.yaml')).isSymbolicLink());
    }
    assert.equal(installCommand('local', '../bad', true, 'docker'), null);
    assert.equal(installCommand('global', 'alice', false, 'docker'), null);
    assert.equal(installCommand('local', 'alice', true, 'unknown'), null);
});

test('ZIP installs reject duplicate browser copies before writing, allowing separate local profiles', (t) => {
    const { run, site, server, client } = maintenance(t);
    for (const folder of ['data/alice/extensions', 'data/bob/extensions']) {
        const dir = path.join(site, folder, 'sillytavern-chat-queue');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'manifest.json'), '{}');
    }
    assert.match(run(['both']).stderr, /Duplicate Chat Queue/);
    assert.ok(!fs.existsSync(server) && !fs.existsSync(client));
    assert.equal(run(['server', '--dry-run']).status, 0);
    const global = path.join(site, 'extensions', 'sillytavern-chat-queue');
    fs.mkdirSync(global);
    fs.writeFileSync(path.join(global, 'manifest.json'), '{}');
    assert.match(run(['server']).stderr, /Duplicate Chat Queue/);
    assert.ok(!fs.existsSync(server));
});

test('installer warns about BackgroundGen without modifying it and permits removal of an old ZIP client', (t) => {
    const { run, site, server, client } = maintenance(t);
    const bg = path.join(site, 'plugins', 'SillyTavern-BackgroundGen-Server');
    fs.mkdirSync(bg);
    fs.writeFileSync(path.join(bg, 'index.mjs'), 'untouched');
    assert.match(run(['both']).stdout, /BackgroundGen server folder detected/);
    const manager = path.join(site, 'extensions', 'sillytavern-chat-queue');
    fs.mkdirSync(manager);
    fs.writeFileSync(path.join(manager, 'manifest.json'), '{}');
    assert.match(run(['server']).stderr, /Duplicate Chat Queue/);
    assert.equal(run(['client', '--uninstall']).status, 0);
    assert.ok(fs.existsSync(server) && !fs.existsSync(client));
    assert.equal(fs.readFileSync(path.join(bg, 'index.mjs'), 'utf8'), 'untouched');
    assert.ok(fs.existsSync(path.join(manager, 'manifest.json')));
});
