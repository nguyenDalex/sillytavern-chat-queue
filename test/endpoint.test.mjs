import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { endpoint, resolveEndpoint } from '../server/endpoint.mjs';
import { capture, generate } from '../server/model.mjs';
import { withEndpoint } from '../server/relay.mjs';
import { checks, clientVersion, reportText } from '../client/report.js';

const base = 'http://192.168.1.50:5001/v1';
const service = 'http://koboldcpp:5001/v1';
const data = {
    chat_completion_source: 'custom',
    type: 'normal',
    model: 'demo',
    messages: [{ role: 'user', content: 'hello' }],
};

test('accept only explicit local aliases, private IPv4 ranges and simple service names', async () => {
    for (const host of ['127.0.0.1', 'localhost', 'host.docker.internal']) {
        assert.ok((await resolveEndpoint('http://' + host + ':5001/v1')).local);
    }
    for (const ip of ['10.0.0.1', '10.255.255.254', '172.16.0.2', '172.31.255.1', '192.168.0.10']) {
        const url = 'http://' + ip + ':5001/v1/';
        assert.equal((await resolveEndpoint(url)).address, ip);
        assert.equal(capture({ ...data, custom_url: url }, url).custom_url, url);
    }
    for (const name of ['koboldcpp', 'my-model', 'llm_server2']) {
        const url = 'http://' + name + ':5001/api/v1';
        const target = await resolveEndpoint(url, async (host, options) => {
            assert.equal(host, name);
            assert.equal(options.all, true);
            return [{ address: '172.18.0.4' }, { address: '10.1.0.4' }];
        });
        assert.equal(target.address, '172.18.0.4');
        assert.equal(target.path, '/api/v1');
    }
});

test('invalid addresses and connection overrides are rejected before any network request', () => {
    for (const value of [
        undefined,
        null,
        {},
        'https://koboldcpp:5001/v1',
        'file:///etc',
        'http://localhost:5001/v1\n',
        ...[
            'example.org',
            'koboldcpp.local',
            '172.15.1.1',
            '172.32.0.1',
            '192.169.1.2',
            '100.64.1.1',
            '169.254.169.254',
            '0.0.0.0',
            '8.8.8.8',
            '[::1]',
            '[::ffff:192.168.0.2]',
            '10.300.1.2',
            '10.01.1.2',
            '127.1',
            '0x7f000001',
            '2130706433',
            '10.0.0.1.example',
            'localhost.',
            'name:pass@10.0.0.1',
            'koboldcpp:0',
            'koboldcpp:65536',
            'koboldcpp:012',
            '-bad',
            'a'.repeat(64),
            'koboldcpp/a/../b',
            'koboldcpp/%2e%2e',
            'koboldcpp//other',
            'koboldcpp/v1?key=secret',
            'koboldcpp/v1#fragment',
            'koboldcpp\\other',
            'koboldcpp:5001 @other',
        ].map((host) => 'http://' + host),
    ])
        assert.throws(() => endpoint(value), { code: 'endpoint' });
    assert.throws(() => capture({ ...data, custom_url: service }, base));
    for (const extra of [
        { custom_include_headers: 'key' },
        { reverse_proxy: base },
        { custom_include_body: 'url: other' },
    ]) {
        assert.throws(() => capture({ ...data, custom_url: base, ...extra }, base));
    }
});

test('DNS must return exclusively private IPv4 addresses on every check', async () => {
    let answers = [{ address: '10.2.3.4' }];
    const lookup = async () => answers;
    assert.equal((await resolveEndpoint(service, lookup)).address, '10.2.3.4');
    for (const address of ['203.0.113.5', '127.0.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.1']) {
        answers = [{ address: '192.168.0.2' }, { address }];
        await assert.rejects(resolveEndpoint(service, lookup), { code: 'nonprivate' });
    }
    answers = [];
    await assert.rejects(resolveEndpoint(service, lookup), { code: 'nonprivate' });
    await assert.rejects(
        resolveEndpoint(service, async () => {
            throw Error('private host');
        }),
        { code: 'unresolved' }
    );
});

test('outbound proxy settings block the new destinations and diagnostics omit address details', async (t) => {
    const before = globalThis.COMMAND_LINE_ARGS;
    t.after(() => {
        globalThis.COMMAND_LINE_ARGS = before;
    });
    globalThis.COMMAND_LINE_ARGS = { requestProxyEnabled: true };
    for (const url of [base, service]) await assert.rejects(resolveEndpoint(url), { code: 'proxy' });
    for (const model of ['endpoint', 'nonprivate', 'unresolved', 'redirect', 'proxy']) {
        const rows = checks({ pluginVersion: clientVersion, model, url: base });
        assert.ok(rows.at(-1).hint);
        assert.doesNotMatch(reportText(rows), /192\.168|koboldcpp|5001/);
    }
});

// Only the disposable loopback server sees traffic. Intercept the relay's
// final HTTP request and verify the address before redirecting it to the stub.
async function fakeModel(t, handler) {
    const model = http.createServer(handler);
    model.listen(0, '127.0.0.1');
    await once(model, 'listening');
    t.after(() => {
        model.close();
        model.closeAllConnections();
    });
    const request = http.request;
    return t.mock.method(http, 'request', (opts) => {
        assert.equal(opts.hostname, '192.168.1.50');
        assert.equal(opts.port, 5001);
        return request({ ...opts, hostname: '127.0.0.1', port: model.address().port });
    });
}

test('generation uses a single-use loopback route and only forwards the model authorization', async (t) => {
    const relay = await fakeModel(t, async (req, res) => {
        assert.equal(req.method, 'POST');
        assert.equal(req.url, '/v1/chat/completions');
        assert.equal(req.headers.host, '192.168.1.50:5001');
        assert.equal(req.headers.authorization, 'Bearer model');
        assert.equal(req.headers.cookie, undefined);
        assert.equal(req.headers['x-csrf-token'], undefined);
        let raw = '';
        for await (const chunk of req) raw += chunk;
        assert.deepEqual(JSON.parse(raw), data.messages);
        const message = { content: 'reply', thinking: 'private reasoning', tool_calls: [] };
        res.end(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] }));
    });
    const send = globalThis.fetch;
    let dest;
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        assert.equal(url, 'http://127.0.0.1:8000/api/backends/chat-completions/generate');
        assert.equal(opts.redirect, 'error');
        const payload = JSON.parse(opts.body);
        assert.match(payload.custom_url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+$/);
        dest = payload.custom_url + '/chat/completions';
        assert.equal((await send(dest)).status, 404);
        assert.equal((await send(payload.custom_url + '/other', { method: 'POST' })).status, 404);
        return send(dest, {
            method: 'POST',
            headers: { ...opts.headers, authorization: 'Bearer model' },
            body: JSON.stringify(payload.messages),
        });
    });
    const connection = { port: 8000, headers: { cookie: 'local', 'x-csrf-token': 'local' } };
    const payload = { ...data, custom_url: base };
    const result = await generate(payload, connection, AbortSignal.timeout(5000), () => {});
    assert.equal(result.reply, 'reply');
    assert.equal(result.reasoning, '');
    assert.equal(payload.custom_url, base);
    assert.equal(relay.mock.callCount(), 1);
    await assert.rejects(send(dest, { method: 'POST' }));
});

test('model discovery and generation never follow a model redirect', async (t) => {
    const relay = await fakeModel(t, (req, res) => {
        res.writeHead(307, { Location: '/unexpected' }).end();
    });
    for (const action of ['status', 'generate']) {
        const status = action === 'status';
        let response;
        await assert.rejects(
            withEndpoint(base, action, AbortSignal.timeout(5000), async (url) => {
                response = await fetch(url + (status ? '/models' : '/chat/completions'), {
                    method: status ? 'GET' : 'POST',
                });
            }),
            { code: 'redirect' }
        );
        assert.equal(response.status, 502);
        assert.equal(response.headers.get('location'), null);
    }
    assert.equal(relay.mock.callCount(), 2);
});

test(
    'aborting a streamed job closes the model request and its loopback listener',
    { timeout: 5000 },
    async (t) => {
        const controller = new AbortController();
        const closed = Promise.withResolvers();
        await fakeModel(t, (req, res) => {
            res.once('close', closed.resolve);
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            res.write('data: partial\n\n');
        });
        let dest;
        await assert.rejects(
            withEndpoint(base, 'generate', controller.signal, async (url) => {
                dest = url + '/chat/completions';
                const response = await fetch(dest, { method: 'POST', signal: controller.signal });
                controller.abort();
                await response.text();
            }),
            { name: 'AbortError' }
        );
        await closed.promise;
        await assert.rejects(fetch(dest, { method: 'POST' }));
    }
);

test('a failed SillyTavern request closes the unused loopback listener', async () => {
    let dest;
    await assert.rejects(
        withEndpoint(base, 'status', AbortSignal.timeout(5000), async (url) => {
            dest = url + '/models';
            throw new Error('request stopped');
        }),
        /request stopped/
    );
    await assert.rejects(fetch(dest));
});
