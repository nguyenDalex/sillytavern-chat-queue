import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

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
    assert.equal(pkg.version, manifest.version);
    assert.equal(pkg.author, manifest.author);
    assert.equal(pkg.private, true);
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
