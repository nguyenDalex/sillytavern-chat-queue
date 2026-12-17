import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { installCommand, setupResult } from '../client/setup-plan.js';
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
    assert.ok(setupResult(ready).ready);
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
    const run = () => spawnSync(process.execPath, [path.join(root, 'install.mjs'), site]);
    assert.equal(run().status, 0);
    assert.ok(fs.existsSync(path.join(extensions, 'third-party/ChatQueue/manifest.json')));
    assert.ok(fs.existsSync(path.join(site, 'plugins/ChatQueue/health.mjs')));
    assert.ok(!fs.existsSync(path.join(site, 'extensions')));
    assert.equal(run().status, 0);
});
