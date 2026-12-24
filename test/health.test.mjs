import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { checks, clientVersion, reportText, versionGap } from '../client/report.js';
import { duplicateClient, modelStatus, pluginVersion, registerHealth } from '../server/health.mjs';
import { jobDetail } from '../server/index.mjs';

test('recovery distinguishes the first response from extra swipes even with duplicate text', () => {
    const alternatives = ['one', 'one', 'two'].map((reply) => ({ reply }));
    const batch = { message: 'prompt', replyCount: 4, reply: 'one', alternatives };
    assert.deepEqual(jobDetail(batch), { message: 'prompt', reply: 'one', swipes: ['one', 'two'] });
    assert.deepEqual(jobDetail({ kind: 'swipe', alternatives }).swipes, ['one', 'one', 'two']);
    assert.deepEqual(jobDetail({ ...batch, alternatives: alternatives.slice(0, 1) }).swipes, []);
    assert.equal(jobDetail({ reply: 'answer' }).reply, 'answer');
});

test('client, plugin and release versions match', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
    assert.equal(pkg.version, clientVersion);
    assert.equal(pkg.version, pluginVersion);
});

test('reports allow only fixed descriptions and numeric versions', () => {
    const injected = 'private message or key';
    const health = {
        pluginVersion,
        version: '1.19.1',
        node: injected,
        worker: injected,
        model: injected,
        error: injected,
    };
    const report = reportText(checks(health));
    assert.doesNotMatch(report, /private|message or key/);
    assert.match(report, /Node.js: Unknown/);
    assert.match(report, /Selected model: Unchecked/);
    assert.doesNotMatch(reportText(checks({ pluginVersion: injected }, injected)), /private/);
    assert.match(reportText(checks(null, '1.19.1')), /Server plugin: Unreachable/);
});

test('diagnostics give specific guidance for incompatible versions, integrity and database failures', () => {
    const hints = (health) =>
        checks({ pluginVersion, ...health })
            .map((row) => row.hint)
            .join(' ');
    assert.match(hints({ version: '1.20.0' }), /1.19.x/);
    assert.match(hints({ pluginVersion: '1.5.0' }), /Update the server plugin/);
    assert.match(hints({ integrity: false }), /checkIntegrity/);
    assert.match(hints({ database: false }), /permissions/);
    assert.match(hints({ sqlite: false }), /SQLite/);
    assert.match(hints({ http: false }), /local HTTP/);
    assert.match(hints({ model: 'unavailable' }), /models/);
});

test('version gaps take priority over misleading model errors in both directions', () => {
    for (const old of ['1.9.0', '1.10.3', '1.14.0']) {
        assert.equal(versionGap(old).target, 'server');
        const rows = checks({ pluginVersion: old, model: 'unsupported' });
        assert.match(reportText(rows), /Selected model: Unchecked/);
        assert.ok(!rows.some((row) => row.hint?.includes('Choose Chat Completion')));
    }
    assert.equal(versionGap('1.14.1'), null);
    assert.equal(versionGap('1.14.2'), null);
    assert.equal(versionGap('1.14.3'), null);
    const compatible = reportText(checks({ pluginVersion: '1.14.1', model: 'available' }));
    assert.match(compatible, /Server plugin: 1\.14\.1/);
    assert.match(compatible, /Selected model: Listed/);
    assert.equal(versionGap('99.0.0').target, 'client');
    assert.equal(versionGap('1.10.3 private'), null);
    assert.equal(versionGap(clientVersion), null);
    assert.equal(versionGap(null), null);
    assert.match(reportText(checks({ pluginVersion, model: 'unsupported' })), /Selected model: Unsupported/);
});

test('health requires sign-in, reads account settings and handles closed storage', async () => {
    let handler;
    const queue = {
        store: {
            isPaused(owner) {
                assert.equal(owner, 'alice');
                return true;
            },
        },
    };
    registerHealth(
        {
            post: (route, fn) => {
                assert.equal(route, '/health');
                handler = fn;
            },
        },
        { version: '1.19.1' },
        () => queue
    );
    let status;
    const res = {
        set() {},
        status(code) {
            status = code;
            return this;
        },
        json(data) {
            this.data = data;
        },
    };
    await handler({}, res);
    assert.equal(status, 403);
    const req = {
        user: { profile: { handle: 'alice' }, directories: {} },
        body: { owner: 'bob' },
        socket: {},
    };
    await handler(req, res);
    assert.equal(res.data.worker, 'paused');
    assert.equal(res.data.database, true);
    queue.store.isPaused = () => {
        throw Error('private storage path');
    };
    await handler(req, res);
    assert.equal(res.data.database, false);
    assert.doesNotMatch(JSON.stringify(res.data), /private|alice|bob/);
});

test('model check uses only saved local endpoints and never generates or echoes errors', async (t) => {
    const root = fs.mkdtempSync(path.join(tmpdir(), 'cq-health-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const url = 'http://localhost:1234/v1';
    const save = (custom_url) =>
        fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ oai_settings: { custom_url } }));
    const req = {
        user: { directories: { root } },
        body: { custom: true, url, model: 'demo' },
        socket: { localPort: 12345 },
        headers: {},
    };
    const call = t.mock.method(globalThis, 'fetch', async () => {
        throw Error('private path');
    });
    assert.equal(await modelStatus(req), 'settings');
    save('https://example.org');
    assert.equal(await modelStatus(req), 'unsaved');
    assert.equal(await modelStatus({ ...req, body: { ...req.body, url: 'https://example.org' } }), 'endpoint');
    save(url + '/other');
    assert.equal(await modelStatus(req), 'unsaved');
    assert.equal(call.mock.callCount(), 0);
    save(url);
    assert.equal(await modelStatus(req), 'unavailable');
    const [endpoint, params] = call.mock.calls[0].arguments;
    assert.equal(endpoint, 'http://127.0.0.1:12345/api/backends/chat-completions/status');
    assert.equal(params.redirect, 'error');
    assert.deepEqual(JSON.parse(params.body), { chat_completion_source: 'custom', custom_url: url });
    call.mock.mockImplementation(async () => Response.json({ data: [{ id: 'demo' }] }));
    assert.equal(await modelStatus(req), 'available');
    req.body.model = 'other';
    assert.equal(await modelStatus(req), 'unlisted');
});

test('health detects a shadowed global copy for this profile only', (t) => {
    const root = fs.mkdtempSync(path.join(tmpdir(), 'cq-shadow-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const shared = path.join(root, 'shared');
    const local = path.join(root, 'local');
    for (const folder of [shared, local]) {
        const dir = path.join(folder, 'sillytavern-chat-queue');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'manifest.json'), '{}');
    }
    assert.equal(duplicateClient(local, shared), true);
    assert.equal(duplicateClient(path.join(root, 'other'), shared), false);
});
