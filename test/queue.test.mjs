import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Queue } from '../server/queue.mjs';
import { parseReply, capture } from '../server/model.mjs';

const job = (id) => ({ id, owner: 'alice', chat: id, avatar: 'A.png', message: 'hello', payload: { id } });
const result = { reply: 'ok', finish: 'stop' };
const editable = (id) => ({
    ...job(id),
    payload: {
        type: 'normal',
        chat_completion_source: 'custom',
        custom_url: 'http://localhost:1234/v1',
        model: 'original',
        messages: [
            { role: 'user', content: 'hello' },
            { role: 'assistant', content: 'hello' },
            { role: 'user', content: 'Name: hello' },
            { role: 'system', content: 'hello' },
        ],
    },
});
function fixture(t, services) {
    const file = mkdtempSync(join(tmpdir(), 'queue-'));
    const open = () =>
        new Queue(join(file, 'test.sqlite'), {
            check() {},
            save() {
                return 'new';
            },
            ...services,
        });
    const q = open();
    t.after(async () => {
        if (!q.closed) await q.close();
        rmSync(file, { recursive: true, force: true });
    });
    q.connect('alice', {});
    return { q, open };
}

test('paused jobs survive restart, respect owner and ordering, and run serially', async (t) => {
    const ran = [];
    let pending = 0;
    const { q, open } = fixture(t, {
        async generate(p) {
            assert.equal(++pending, 1);
            await new Promise((r) => setImmediate(r));
            ran.push(p.id);
            pending--;
            return result;
        },
    });
    q.action('alice', null, 'pause');
    q.add(job('a'));
    q.add(job('b'));
    q.add(job('c'));
    q.add(job('a'));
    assert.throws(() => q.add({ ...job('other'), chat: 'a' }), /already/);
    assert.throws(() => q.get('bob', 'a'), /unavailable/);
    q.action('alice', 'b', 'up');
    q.action('alice', 'c', 'cancel');
    await q.close();
    const next = open();
    next.connect('alice', {});
    await next.work;
    assert.deepEqual(ran, []);
    next.action('alice', null, 'resume');
    await next.work;
    assert.deepEqual(ran, ['b', 'a']);
    assert.equal(next.get('alice', 'b').state, 'completed');
    await next.close();
});

test('editor holds its place, edits only the selected user turn and rejects other editors', async (t) => {
    const prompts = [];
    const { q } = fixture(t, {
        generate(payload) {
            prompts.push(payload);
            return result;
        },
    });
    q.add(editable('a'));
    q.add(editable('b'));
    const start = { action: 'begin', id: 'a' };
    const { token, message } = q.edit('alice', start);
    assert.equal(message, 'hello');
    await q.work;
    assert.equal(prompts.length, 0);
    assert.equal(q.list('alice').jobs[0].editing, true);
    assert.throws(() => q.edit('alice', start), /already/);
    const save = { id: 'a', token, action: 'save', message: 'edited $& 🌊' };
    assert.throws(() => q.edit('bob', save), /unavailable/);
    assert.throws(() => q.edit('alice', { ...save, token: 'bad' }), /expired/);
    assert.throws(() => q.edit('alice', { ...save, message: ' /do' }), /plain text/);
    assert.equal(q.get('alice', 'a').message, 'hello');
    q.edit('alice', { ...save, action: 'renew' });
    q.edit('alice', save);
    assert.throws(() => q.edit('alice', save), /expired/);
    await q.work;
    assert.equal(prompts.length, 2);
    assert.equal(prompts[0].model, 'original');
    assert.equal(prompts[0].custom_url, 'http://localhost:1234/v1');
    assert.deepEqual(
        prompts[0].messages.map((m) => m.content),
        ['hello', 'hello', 'Name: edited $& 🌊', 'hello']
    );
    assert.equal(q.get('alice', 'a').message, undefined);
    assert.throws(() => q.edit('alice', start), /waiting/);
});

test('stale chat, discarded editor and cancelled job never apply draft changes', async (t) => {
    let stale = false;
    const { q } = fixture(t, {
        check() {
            if (stale) throw new Error('changed');
        },
    });
    q.action('alice', null, 'pause');
    q.add(editable('a'));
    const begin = { action: 'begin', id: 'a' };
    const { token } = q.edit('alice', begin);
    const save = { id: 'a', token, action: 'save', message: 'new' };
    stale = true;
    assert.throws(() => q.edit('alice', save), /changed/);
    q.edit('alice', { ...save, action: 'discard' });
    assert.equal(q.get('alice', 'a').message, 'hello');
    q.edit('alice', begin);
    q.action('alice', 'a', 'cancel');
    assert.equal(q.editors.size, 0);
    assert.throws(() => q.edit('alice', save), /waiting/);
});

test('abandoned edits release the original message and reject late saves', async (t) => {
    const ran = [];
    const { q } = fixture(t, {
        generate(payload) {
            ran.push(payload.messages[2].content);
            return result;
        },
    });
    q.add(editable('a'));
    const { token } = q.edit('alice', { action: 'begin', id: 'a' });
    await q.work;
    assert.deepEqual(ran, []);
    // Invoke the same release path used by the server's expiry timer.
    q.release('a');
    assert.throws(() => q.edit('alice', { action: 'save', id: 'a', message: 'late', token }), /expired/);
    await q.work;
    assert.deepEqual(ran, ['Name: hello']);
});

test('the editor does not mutate a different turn when the queued text cannot be located', async (t) => {
    const { q } = fixture(t);
    q.action('alice', null, 'pause');
    const changed = editable('a');
    changed.payload.messages[2].content = 'a separate request';
    q.add(changed);
    assert.throws(() => q.edit('alice', { id: 'a', action: 'begin' }), /unambiguous/);
    assert.equal(q.editors.size, 0);
    assert.deepEqual(q.get('alice', 'a').payload, changed.payload);
});

test('unread is durable, owner scoped and set only for newly saved replies', async (t) => {
    const { q, open } = fixture(t, { generate: () => result });
    q.add(job('a'));
    q.add(job('b'));
    q.add(job('c'));
    q.action('alice', 'c', 'cancel');
    await q.work;
    assert.deepEqual(
        q
            .list('alice')
            .jobs.filter((j) => j.unread)
            .map((j) => j.id)
            .sort(),
        ['a', 'b']
    );
    q.markRead('bob', ['a']);
    assert.equal(q.get('alice', 'a').unread, true);
    q.markRead('alice', ['b', 'b']);
    await q.close();
    const next = open();
    assert.deepEqual(
        next
            .list('alice')
            .jobs.filter((j) => j.unread)
            .map((j) => j.id),
        ['a']
    );
    await next.close();
});

test('mark all read leaves later replies, pending work and other accounts alone', async (t) => {
    const { q } = fixture(t, { generate: () => result });
    q.add(job('first'));
    q.add(job('second'));
    await q.work;
    const ids = q
        .list('alice')
        .jobs.filter((item) => item.unread)
        .map((item) => item.id);
    q.connect('alice', {});
    q.connect('bob', {});
    q.add(job('later'));
    q.add({ ...job('private'), owner: 'bob' });
    await q.work;
    q.action('alice', null, 'pause');
    q.add(job('waiting'));
    const waiting = q.get('alice', 'waiting');
    q.markRead('alice', ids);
    assert.equal(q.list('alice').jobs.length, 4);
    assert.deepEqual(q.get('alice', 'waiting'), waiting);
    assert.equal(q.get('bob', 'private').unread, true);
    assert.deepEqual(
        q
            .list('alice')
            .jobs.filter((item) => item.unread)
            .map((item) => item.id),
        ['later']
    );
});

test('a single drag persists across restart and rejects stale or foreign orders', async (t) => {
    const { q, open } = fixture(t, { generate: () => result });
    q.action('alice', null, 'pause');
    for (const id of ['a', 'b', 'c', 'd']) q.add(job(id));
    q.add({ ...job('private'), owner: 'bob' });
    const move = { order: ['a', 'b', 'c', 'd'], target: 'd' };
    assert.throws(() => q.action('alice', 'a', 'move', { ...move, target: 'private' }), /changed/);
    q.action('alice', 'a', 'move', move);
    assert.throws(() => q.action('alice', 'b', 'move', move), /changed/);
    q.action('alice', 'd', 'move', { order: ['b', 'c', 'd', 'a'], target: 'b' });
    await q.close();
    const next = open();
    assert.deepEqual(
        next.list('alice').jobs.map((j) => j.id),
        ['d', 'b', 'c', 'a']
    );
    await next.close();
});

test('failed chat save retains the reply and retry never regenerates', async (t) => {
    let runs = 0,
        saves = 0;
    const { q } = fixture(t, {
        generate() {
            runs++;
            return result;
        },
        save() {
            if (!saves++) throw new Error('disk busy');
            return 'new';
        },
    });
    q.add(job('a'));
    await q.work;
    assert.equal(q.get('alice', 'a').state, 'review');
    assert.equal(q.get('alice', 'a').reply, 'ok');
    q.action('alice', 'a', 'retry');
    await q.work;
    assert.equal(q.get('alice', 'a').state, 'completed');
    assert.equal(runs, 1);
});

test('a stopped job cannot save late output and a restart flags unfinished work', async (t) => {
    let saves = 0;
    const { q, open } = fixture(t, {
        generate(p, _, signal) {
            return new Promise((resolve) => signal.addEventListener('abort', () => resolve(result)));
        },
        save() {
            saves++;
        },
    });
    q.add(job('stop'));
    q.add(job('interrupted'));
    await new Promise((r) => setImmediate(r));
    q.action('alice', 'stop', 'cancel');
    await new Promise((r) => setImmediate(r));
    await q.close();
    const next = open();
    assert.equal(next.get('alice', 'stop').state, 'cancelled');
    assert.equal(next.get('alice', 'interrupted').state, 'interrupted');
    assert.equal(saves, 0);
    await next.close();
});

test('handles split UTF-8 streaming chunks and refuses a disconnected partial reply', async () => {
    const source = 'data: {"choices":[{"delta":{"content":"hello 🌙"}}]}\r\n\n';
    const end = 'data: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n';
    const chunks = new ReadableStream({
        start(c) {
            for (const b of Buffer.from(source + end)) c.enqueue(Uint8Array.of(b));
            c.close();
        },
    });
    const response = await parseReply(new Response(chunks), true, () => {});
    assert.equal(response.reply, 'hello 🌙');
    assert.equal(response.finish, 'length');
    await assert.rejects(
        parseReply(new Response(source), true, () => {}),
        /did not finish/
    );
});

test('KoboldCpp empty tool lists allow ordinary replies and streamed text', async () => {
    const message = { role: 'assistant', content: 'Hello', tool_calls: [], function_call: null };
    const json = JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] });
    const events = [
        { delta: { role: 'assistant', tool_calls: [] } },
        { delta: { content: 'Hel', tool_calls: null } },
        { delta: { content: 'lo', tool_calls: [] }, finish_reason: 'stop' },
    ].map((choice) => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n');
    for (const [body, stream] of [
        [json, false],
        [events.join('') + 'data: [DONE]\n\n', true],
    ]) {
        const parsed = await parseReply(new Response(body), stream, () => {});
        assert.deepEqual(parsed, { reply: 'Hello', reasoning: '', finish: 'stop' });
    }
});

test('tool requests and fragments reject even partial text, without exposing tool arguments', async () => {
    for (const extra of [
        { tool_calls: [{ function: { name: 'example', arguments: 'private' } }] },
        { tool_calls: [{ index: 0 }] },
        { tool_calls: {} },
        { function_call: { name: 'example' }, tool_calls: [] },
        { finish_reason: 'tool_calls', tool_calls: [] },
        { finish_reason: 'function_call' },
    ]) {
        const { finish_reason = 'stop', ...fields } = extra;
        for (const stream of [false, true]) {
            const part = stream ? 'delta' : 'message';
            const json = JSON.stringify({
                choices: [{ [part]: { content: 'partial', ...fields }, finish_reason }],
            });
            const body = stream ? 'data: ' + json + '\n\ndata: [DONE]\n' : json;
            await assert.rejects(
                parseReply(new Response(body), stream, () => {}),
                (error) => {
                    assert.match(error.message, /Use SillyTavern’s Send button/);
                    assert.doesNotMatch(error.message, /private/);
                    return true;
                }
            );
        }
    }
});

test('connection and header changes cannot redirect a captured local request', () => {
    const url = 'http://host.docker.internal:8080/v1';
    const data = {
        type: 'normal',
        chat_completion_source: 'custom',
        custom_url: url,
        model: 'test',
        messages: [{ role: 'user', content: 'test' }],
        custom_include_body: 'reasoning_effort: none',
    };
    assert.equal(capture(data, url).model, 'test');
    assert.throws(() => capture({ ...data, custom_url: 'https://example.invalid' }, url));
    assert.throws(() => capture({ ...data, custom_include_headers: 'test' }, url));
});

test('a durable pending save finishes on restart without a session or another model call', async (t) => {
    let saves = 0;
    const { q, open } = fixture(t, {
        generate() {
            assert.fail('duplicate generation');
        },
        save(item) {
            assert.equal(item.reply, 'answer');
            saves++;
            return 'new';
        },
    });
    await q.work;
    q.store.record({
        ...job('persisted'),
        created: 1,
        started: 2,
        ended: 3,
        state: 'saving',
        reply: 'answer',
        payload: null,
    });
    await q.close();
    const next = open();
    await next.work;
    const saved = next.get('alice', 'persisted');
    assert.equal(saved.state, 'completed');
    assert.equal(saved.reply, undefined);
    assert.equal(saves, 1);
    await next.close();
});

test('a waiting request keeps its captured model and URL and requires a new session after a restart', async (t) => {
    const calls = [];
    const { q, open } = fixture(t, {
        generate(payload, auth) {
            calls.push([payload.model, payload.custom_url, auth.value]);
            return result;
        },
    });
    const settings = { model: 'alpha', custom_url: 'http://localhost:1234/v1' };
    q.add({ ...job('a'), payload: settings });
    settings.model = 'beta';
    settings.custom_url = 'http://localhost:5678/v1';
    q.add({ ...job('b'), payload: settings });
    await q.close();
    const next = open();
    await next.work;
    assert.equal(calls.length, 0);
    next.connect('alice', { value: 'fresh' });
    await next.work;
    assert.deepEqual(calls, [
        ['alpha', 'http://localhost:1234/v1', 'fresh'],
        ['beta', 'http://localhost:5678/v1', 'fresh'],
    ]);
    assert.equal(next.sessions.size, 0);
    await next.close();
});

test('retry reuses an unresolved slot while new submissions still respect both limits', async (t) => {
    let failing = true;
    const { q } = fixture(t, {
        generate() {
            if (failing) throw new Error('offline');
            return result;
        },
    });
    for (let batch = 0; batch < 2; batch++) {
        q.connect('alice', {});
        for (let i = 0; i < 20; i++) q.add(job(batch + '-' + i));
        assert.throws(() => q.add(job('overflow')), /queue is full/);
        await q.work;
    }
    assert.equal(q.list('alice').jobs.filter((item) => item.state === 'failed').length, 40);
    assert.throws(() => q.add(job('overflow')), /Review or dismiss/);
    failing = false;
    q.connect('alice', {});
    q.action('alice', '0-0', 'retry');
    await q.work;
    assert.equal(q.get('alice', '0-0').state, 'completed');
    q.add(job('now-available'));
    assert.throws(() => q.add(job('overflow')), /Review or dismiss/);
});

test('the persisted save checkpoint contains the answer and the list contains only its preview data', async (t) => {
    let checkpoint;
    const { q } = fixture(t, {
        generate: () => ({ ...result, reply: 'private answer', reasoning: 'private reasoning' }),
        save(item) {
            checkpoint = q.get(item.owner, item.id);
            throw new Error('private filesystem error');
        },
    });
    q.add({ ...job('a'), message: 'x'.repeat(120) + 'private suffix', payload: { secret: 'private prompt' } });
    const [waiting] = q.list('alice').jobs;
    assert.equal(waiting.preview, 'x'.repeat(120));
    assert.equal(waiting.payload, undefined);
    await q.work;
    assert.equal(checkpoint.state, 'saving');
    assert.equal(checkpoint.payload, null);
    assert.equal(checkpoint.reply, 'private answer');
    const [review] = q.list('alice').jobs;
    assert.equal(review.state, 'review');
    assert.equal(review.hasReply, true);
    assert.doesNotMatch(JSON.stringify(review), /private/);
    assert.equal(q.get('alice', 'a').reply, checkpoint.reply);
});

test('editing one queue leaves another account free to run and clear its own history', async (t) => {
    const ran = [];
    const { q } = fixture(t, {
        generate(payload, auth) {
            ran.push(auth.user);
            return result;
        },
    });
    q.connect('alice', { user: 'alice' });
    q.connect('bob', { user: 'bob' });
    q.add(editable('a'));
    q.edit('alice', { id: 'a', action: 'begin' });
    q.add(job('later'));
    q.add({ ...job('b'), owner: 'bob' });
    await q.work;
    assert.deepEqual(ran, ['bob']);
    assert.equal(q.sessions.has('bob'), false);
    assert.equal(q.sessions.has('alice'), true);
    q.release('a');
    await q.work;
    assert.deepEqual(ran, ['bob', 'alice', 'alice']);
    q.action('bob', null, 'clear');
    assert.equal(q.list('bob').jobs.length, 0);
    assert.equal(q.list('alice').jobs.length, 2);
});

function swipes(id, swipeCount = 3) {
    return {
        ...job(id),
        kind: 'swipe',
        swipeCount,
        generated: 0,
        alternatives: [],
        model: 'small',
        payload: { id, seed: 123, type: 'swipe' },
    };
}

test('swipe batches checkpoint each response, respect pause and retain progress after a restart', async (t) => {
    const seeds = [];
    let saved;
    const { q, open } = fixture(t, {
        generate(payload) {
            seeds.push(payload.seed);
            if (seeds.length === 1) q.action('alice', null, 'pause');
            return { reply: 'choice ' + seeds.length, reasoning: 'private', finish: 'stop' };
        },
        save(job) {
            saved = job;
            return 'new';
        },
    });
    q.add(swipes('a'));
    assert.throws(() => q.edit('alice', { id: 'a', action: 'begin' }), /Only waiting/);
    assert.throws(() => q.add({ ...job('b'), chat: 'a' }), /already/);
    await q.work;
    const [progress] = q.list('alice').jobs;
    assert.equal(progress.generated, 1);
    assert.equal(progress.state, 'waiting');
    assert.equal(progress.alternatives, undefined);
    assert.equal(q.get('alice', 'a').alternatives[0].reply, 'choice 1');
    assert.equal(q.store.timings('alice').get('small').length, 1);
    await q.close();
    const next = open();
    t.after(() => next.close());
    next.connect('alice', {});
    next.action('alice', null, 'resume');
    await next.work;
    assert.deepEqual(seeds, [124, 125, 126]);
    assert.deepEqual(
        saved.alternatives.map((x) => x.reply),
        ['choice 1', 'choice 2', 'choice 3']
    );
    assert.equal(saved.payload, null);
    const completed = next.get('alice', 'a');
    assert.equal(completed.state, 'completed');
    assert.equal(completed.alternatives, undefined);
    assert.equal(completed.unread, true);
    next.action('alice', null, 'clear');
    assert.equal(next.store.timings('alice').get('small').length, 3);
    assert.equal(next.store.timings('bob').size, 0);
});

test('a failed swipe resumes the unfinished generation and retry save never calls the model again', async (t) => {
    let calls = 0,
        saves = 0;
    const { q } = fixture(t, {
        generate() {
            calls++;
            if (calls === 2) throw Error('offline');
            return { reply: 'response ' + calls, finish: 'stop' };
        },
        save() {
            if (++saves === 1) throw Error('changed');
            return 'new';
        },
    });
    q.add(swipes('a', 2));
    await q.work;
    assert.equal(q.get('alice', 'a').state, 'failed');
    assert.equal(q.get('alice', 'a').generated, 1);
    assert.equal(q.list('alice').jobs[0].hasReply, false);
    q.connect('alice', {});
    q.action('alice', 'a', 'retry');
    await q.work;
    assert.equal(q.get('alice', 'a').state, 'review');
    assert.deepEqual(
        q.get('alice', 'a').alternatives.map((x) => x.reply),
        ['response 1', 'response 3']
    );
    assert.equal(q.list('alice').jobs[0].hasReply, true);
    q.action('alice', 'a', 'retry');
    await q.work;
    assert.equal(q.get('alice', 'a').state, 'completed');
    assert.equal(calls, 3);
    assert.equal(saves, 2);
});

test('stop during a swipe batch saves only completed alternatives and drops the late result', async (t) => {
    let runs = 0,
        saved;
    const { q } = fixture(t, {
        generate(payload, session, signal) {
            if (++runs === 1) return result;
            return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ reply: 'late' })));
        },
        save(job) {
            saved = job;
            return 'new';
        },
    });
    q.add(swipes('a', 4));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(q.get('alice', 'a').generated, 1);
    q.action('alice', 'a', 'cancel');
    await q.work;
    assert.deepEqual(
        saved.alternatives.map((x) => x.reply),
        ['ok']
    );
    assert.equal(q.get('alice', 'a').state, 'completed');
    assert.equal(runs, 2);
});

test('swipe requests require the matching mode and a single generation per call', () => {
    const url = 'http://localhost:1234/v1';
    const data = { ...editable('a').payload, type: 'swipe' };
    assert.equal(capture(data, url, 'swipe').type, 'swipe');
    assert.throws(() => capture(data, url));
    assert.throws(() => capture({ ...data, n: 2 }, url, 'swipe'));
});

test('a new message batch uses one prompt, checkpoints choices and keeps the first reply selected', async (t) => {
    let calls = 0,
        saved;
    const { q } = fixture(t, {
        generate(payload) {
            assert.equal(payload.type, 'normal');
            if (++calls === 2) throw Error('offline');
            return { reply: 'Choice ' + calls, finish: 'stop' };
        },
        save(job) {
            saved = job;
            return 'new';
        },
    });
    q.add({ ...job('batch'), replyCount: 3, generated: 0, alternatives: [], payload: { type: 'normal' } });
    await q.work;
    assert.equal(q.get('alice', 'batch').generated, 1);
    assert.equal(q.list('alice').jobs[0].hasReply, false);
    assert.equal(q.get('alice', 'batch').reply, 'Choice 1');
    q.connect('alice', {});
    q.action('alice', 'batch', 'retry');
    await q.work;
    assert.equal(calls, 4);
    assert.deepEqual(
        saved.alternatives.map((x) => x.reply),
        ['Choice 1', 'Choice 3', 'Choice 4']
    );
    assert.equal(saved.reply, 'Choice 1');
    assert.equal(q.get('alice', 'batch').state, 'completed');
});

test('completion and cancellation remove private text from both SQLite columns, including on upgrade', async (t) => {
    const { q, open } = fixture(t, {
        generate: () => ({ reply: 'private answer', reasoning: 'private reasoning', finish: 'stop' }),
    });
    const data = { message: 'private draft', payload: { prompt: 'private context' }, persona: 'private persona' };
    q.add({ ...job('saved'), ...data, replyCount: 2, generated: 0, alternatives: [] });
    q.add({ ...job('cancel'), ...data });
    q.action('alice', 'cancel', 'cancel');
    await q.work;
    const records = (queue) => queue.store.db.prepare('SELECT data, summary FROM jobs').all();
    assert.doesNotMatch(JSON.stringify(records(q)), /private|preview/);
    assert.equal(q.get('alice', 'saved').generated, 2);
    assert.equal(q.get('alice', 'saved').unread, true);
    q.store.db.exec(`UPDATE jobs SET summary=json_set(summary,'$.preview','private preview'),
        data=json_set(data,'$.message','private legacy')`);
    await q.close();
    const next = open();
    t.after(() => next.close());
    assert.doesNotMatch(JSON.stringify(records(next)), /private|preview/);
    assert.equal(next.get('alice', 'saved').unread, true);
    assert.equal(next.get('alice', 'cancel').state, 'cancelled');
});

test('clear data rejects stale confirmation and isolates pending jobs, preferences and other accounts', async (t) => {
    const { q } = fixture(t);
    q.action('alice', null, 'pause');
    q.add(job('waiting'));
    q.add(job('cancel'));
    q.action('alice', 'cancel', 'cancel');
    q.store.observe('alice', 'local', 100);
    q.store.observe('bob', 'local', 200);
    q.store.record({ ...job('other'), owner: 'bob', created: 1, state: 'review', reply: 'untouched' });
    const old = [{ id: 'cancel', state: 'cancelled' }];
    q.store.record({ ...job('review'), created: 1, state: 'review', reply: 'unsaved', error: 'conflict' });
    assert.throws(() => q.clearData('alice', old), /changed/);
    assert.throws(() => q.clearData('alice', undefined), /changed/);
    assert.equal(q.get('alice', 'review').reply, 'unsaved');
    assert.equal(q.store.timings('alice').size, 1);
    const { expiresAt } = q.get('alice', 'review');
    const confirmed = { id: 'review', state: 'review', expiresAt };
    assert.throws(() => q.clearData('alice', [{ ...confirmed, expiresAt: expiresAt - 1 }, ...old]), /changed/);
    q.clearData('alice', [confirmed, ...old]);
    assert.deepEqual(
        q.list('alice').jobs.map((job) => job.id),
        ['waiting']
    );
    assert.equal(q.list('alice').paused, true);
    assert.equal(q.get('alice', 'waiting').message, 'hello');
    assert.equal(q.store.timings('alice').size, 0);
    assert.equal(q.get('bob', 'other').reply, 'untouched');
    assert.deepEqual(q.store.timings('bob').get('local'), [200]);
});

test('recovery expires after 24 hours across restarts without touching paused jobs or retries', async (t) => {
    const { q, open } = fixture(t);
    q.action('alice', null, 'pause');
    q.add(job('waiting'));
    const start = Date.now();
    for (const state of ['failed', 'interrupted', 'review']) {
        q.store.record({ ...job(state), state, created: start, error: 'recover' });
    }
    const deadline = q.get('alice', 'failed').expiresAt;
    assert.ok(deadline >= start + 86400000 && deadline <= Date.now() + 86400000);
    q.store.retention.expire(deadline - 1);
    assert.equal(q.list('alice').jobs.length, 4);
    q.action('alice', 'interrupted', 'retry');
    assert.equal(q.get('alice', 'interrupted').expiresAt, undefined);
    q.store.record({ ...job('expired'), state: 'review', created: start, expiresAt: start });
    await q.close();
    const next = open();
    t.after(() => next.close());
    assert.throws(() => next.get('alice', 'expired'), /unavailable/);
    assert.equal(next.get('alice', 'failed').expiresAt, deadline);
    next.store.retention.expire(Date.now() + 86400000);
    assert.deepEqual(
        next.list('alice').jobs.map((j) => j.id),
        ['waiting', 'interrupted']
    );
});

test('recovery preference is per account, survives cleanup and changes only future deadlines', async (t) => {
    const { q, open } = fixture(t);
    const store = q.store;
    for (const hours of [false, '24', 2, -1, null, 999999]) {
        assert.throws(() => store.updateRetention('alice', 'recovery', hours), /Invalid retention/);
    }
    const start = Date.now();
    const fail = (id) => store.record({ ...job(id), created: start, state: 'failed', error: 'recover' });
    store.updateRetention('alice', 'recovery', 1);
    fail('short');
    const short = q.get('alice', 'short').expiresAt;
    assert.ok(short >= start + 3600000 && short <= Date.now() + 3600000);
    store.updateRetention('alice', 'recovery', 0);
    fail('manual');
    store.updateRetention('alice', 'recovery', 168);
    fail('week');
    assert.ok(q.get('alice', 'week').expiresAt >= start + 168 * 3600000);
    assert.equal(store.retention.hours('bob', 'recovery'), 24);
    await q.close();
    const next = open();
    t.after(() => next.close());
    assert.equal(next.get('alice', 'short').expiresAt, short);
    next.store.retention.expire(start + 365 * 86400000);
    const { jobs } = next.list('alice');
    assert.deepEqual(
        jobs.map((j) => [j.id, j.expiresAt]),
        [['manual', null]]
    );
    next.clearData('alice', jobs);
    assert.equal(next.list('alice').jobs.length, 0);
    assert.equal(next.store.retention.hours('alice', 'recovery'), 168);
});

test('startup expires stale history using saved preferences without deleting recovery or paused work', async (t) => {
    const { q, open } = fixture(t);
    q.action('alice', null, 'pause');
    q.add(job('wait'));
    q.store.updateRetention('alice', 'history', 24);
    q.store.record({ ...job('old'), created: 1, state: 'completed', unread: true, historyAt: 1 });
    q.store.record({ ...job('recover'), created: 1, state: 'review', reply: 'private', error: 'conflict' });
    await q.close();
    const next = open();
    t.after(() => next.close());
    const summary = next.store.retention.summary('alice');
    assert.equal(summary.history, 24);
    assert.equal(summary.usage.history.count, 0);
    assert.equal(next.list('alice').paused, true);
    assert.equal(next.get('alice', 'wait').message, 'hello');
    const preview = next.clearPreview('alice');
    assert.doesNotMatch(JSON.stringify(preview), /hello|private|conflict/);
    const cleared = next.clearData('alice', preview);
    assert.equal(cleared.history, 24);
    assert.equal(cleared.usage.recovery.count, 0);
    assert.equal(cleared.usage.pending.count, 1);
});

test('no history deletes only the selected account’s history, retains recovery and skips future history rows', async (t) => {
    let conflict = true;
    const { q, open } = fixture(t, {
        generate: () => result,
        save: () => {
            if (conflict) throw new Error('conflict');
            return 'saved';
        },
    });
    q.store.record({ ...job('before'), created: 1, state: 'completed', unread: true });
    q.store.record({ ...job('other'), owner: 'bob', created: 1, state: 'completed', unread: true });
    q.add(job('review'));
    await q.work;
    q.action('alice', null, 'pause');
    q.add(job('cancel'));
    q.add(job('waiting'));
    const summary = q.store.updateRetention('alice', 'history', -1);
    assert.equal(summary.usage.history.count, 0);
    assert.equal(q.get('alice', 'review').reply, 'ok');
    assert.equal(q.get('bob', 'other').unread, true);
    assert.throws(() => q.get('alice', 'before'), /unavailable/);
    q.action('alice', 'cancel', 'cancel');
    assert.throws(() => q.get('alice', 'cancel'), /unavailable/);
    await q.close();
    const next = open();
    t.after(() => next.close());
    assert.equal(next.store.retention.summary('alice').history, -1);
    conflict = false;
    next.connect('alice', {});
    next.action('alice', 'review', 'retry');
    next.action('alice', null, 'resume');
    await next.work;
    assert.deepEqual(next.list('alice').jobs, []);
    assert.equal(next.store.db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE owner='alice'").get().n, 0);
    next.store.updateRetention('alice', 'history', 0);
    next.connect('alice', {});
    next.add(job('after'));
    await next.work;
    assert.equal(next.get('alice', 'after').state, 'completed');
});

function options(q, rounds = true, autoRetry = false) {
    q.action('alice', null, 'options', { rounds, autoRetry });
}
function batch(id, n) {
    return { ...job(id), replyCount: n, generated: 0, alternatives: [] };
}
function saved(job) {
    return { integrity: job.nextIntegrity, revision: 'revision-' + job.generated };
}
test('first replies precede extras, yield between saves, and discard each saved output', async (t) => {
    const calls = [];
    const writes = [];
    const { q } = fixture(t, {
        generate(p) {
            calls.push(p.id);
            return { ...result, reply: 'choice' + calls.length };
        },
        save(j) {
            writes.push([j.id, j.generated, j.alternatives.length]);
            if (writes.length === 1) q.action('alice', null, 'pause');
            return saved(j);
        },
    });
    q.add(swipes('old', 2));
    q.add(batch('a', 3));
    q.add(batch('b', 2));
    options(q);
    await q.work;
    assert.deepEqual(calls, ['a']);
    const first = q.get('alice', 'a');
    assert.equal(first.savedCount, 1);
    assert.ok(first.payload);
    assert.doesNotMatch(JSON.stringify(first), /choice1/);
    assert.deepEqual(q.store.waitingIds('alice'), ['b', 'old', 'a']);
    q.action('alice', null, 'resume');
    await q.work;
    assert.deepEqual(calls, ['a', 'b', 'old', 'a', 'b', 'old', 'a']);
    assert.equal(writes.length, 7);
    assert.ok(writes.every(([, , n]) => n === 1));
    assert.equal(q.get('alice', 'a').savedCount, 3);
    assert.equal(q.get('alice', 'a').payload, undefined);
    assert.equal(q.list('bob').rounds, false);
});

test('Generate next interrupts the remaining calls of a normal batch and respects ownership', async (t) => {
    const calls = [];
    const { q } = fixture(t, {
        generate(p) {
            calls.push(p.id);
            if (calls.length === 1) {
                assert.throws(() => q.action('bob', 'c', 'next'), /unavailable/);
                assert.throws(() => q.action('alice', 'a', 'next'), /waiting/);
                q.action('alice', 'c', 'next');
            }
            return result;
        },
    });
    q.add(batch('a', 3));
    q.add(job('b'));
    q.add(job('c'));
    await q.work;
    assert.deepEqual(calls, ['a', 'c', 'a', 'a', 'b']);
});

test('swipe targets can grow and shrink during generation without losing finished choices', async (t) => {
    const calls = [];
    const resize = (id, previous, count) => q.action('alice', id, 'resize', { previous, count });
    const { q } = fixture(t, {
        generate(p) {
            calls.push(p.id);
            if (calls.length === 1) resize('a', 1, 5);
            if (calls.length === 2) {
                assert.throws(() => resize('a', 5, 1), /finished/);
                resize('a', 5, 2);
            }
            return result;
        },
    });
    q.add(job('a'));
    q.add(swipes('b', 4));
    for (const n of [0, 11, 1.5, '1']) assert.throws(() => resize('b', 4, n));
    resize('b', 4, 1);
    assert.throws(() => resize('b', 4, 2), /changed/);
    await q.work;
    assert.deepEqual(calls, ['a', 'a', 'b']);
    assert.equal(q.get('alice', 'a').generated, 2);
    assert.throws(() => resize('a', 2, 4), /changed/);
});

test('stop between rounds keeps saved choices and cancels only outstanding calls', async (t) => {
    const { q } = fixture(t, {
        generate() {
            q.action('alice', null, 'pause');
            return result;
        },
        save: saved,
    });
    options(q);
    q.add(batch('a', 3));
    await q.work;
    q.action('alice', 'a', 'cancel');
    const item = q.get('alice', 'a');
    assert.equal(item.state, 'completed');
    assert.equal(item.savedCount, 1);
    assert.equal(item.unread, true);
    assert.equal(item.message, undefined);
});

test('changing generation order and retries preserves the exact start time and paused state', (t) => {
    const { q } = fixture(t);
    const at = Date.now() + 60000;
    q.action('alice', null, 'schedule', { resumeAt: at });
    for (const enabled of [true, false]) {
        options(q, enabled, enabled);
        const snapshot = q.list('alice');
        assert.equal(snapshot.rounds, enabled);
        assert.equal(snapshot.autoRetry, enabled);
        assert.equal(snapshot.paused, true);
        assert.equal(snapshot.resumeAt, at);
    }
});

test('schedule survives a restart, never persists credentials and allows immediate resume or cancellation', async (t) => {
    const calls = [];
    const { q, open } = fixture(t, {
        generate(p) {
            calls.push(p.id);
            return result;
        },
    });
    const at = Date.now() + 60000;
    assert.throws(() => q.action('alice', null, 'schedule', { resumeAt: Date.now() - 1 }), /future/);
    q.action('alice', null, 'schedule', { resumeAt: at });
    q.add(job('a'));
    assert.equal(q.list('bob').resumeAt, null);
    await q.close();
    const next = open();
    try {
        assert.equal(next.list('alice').resumeAt, at);
        next.store.resumeDue(at);
        await next.work;
        assert.equal(next.list('alice').paused, false);
        assert.deepEqual(calls, []);
        next.action('alice', null, 'schedule', { resumeAt: at });
        next.action('alice', null, 'pause');
        assert.equal(next.list('alice').resumeAt, null);
        next.connect('alice', {});
        await next.work;
        assert.deepEqual(calls, []);
        next.action('alice', null, 'schedule', { resumeAt: at });
        next.action('alice', null, 'resume');
        await next.work;
        assert.deepEqual(calls, ['a']);
        assert.equal(next.list('alice').resumeAt, null);
    } finally {
        await next.close();
    }
});

test('automatic retries wait 30s then 2m, stop after two retries and allow other accounts to run', async (t) => {
    const calls = [];
    const { q } = fixture(t, {
        generate(p) {
            calls.push(p.id);
            if (p.id === 'a') return parseReply(new Response(null, { status: 503 }), false, () => {});
            return result;
        },
    });
    options(q, false, true);
    q.add(job('a'));
    q.add(job('b'));
    q.connect('bob', {});
    q.add({ ...job('c'), owner: 'bob' });
    await q.work;
    assert.deepEqual(calls, ['a', 'c']);
    for (const delay of [30000, 120000]) {
        const row = q.get('alice', 'a');
        assert.equal(row.state, 'waiting');
        assert.ok(Math.abs(row.retryAt - Date.now() - delay) < 2000);
        assert.ok(q.wake);
        q.store.record({ ...row, retryAt: Date.now() - 1 });
        q.kick();
        await q.work;
    }
    assert.equal(q.get('alice', 'a').state, 'failed');
    assert.deepEqual(calls, ['a', 'c', 'a', 'a', 'b']);
});

test('uncertain model outcomes and changed chats never trigger an automatic retry', async (t) => {
    const { q } = fixture(t, {
        generate(p) {
            if (p.id === 'a') throw new Error('stream ended');
            return parseReply(new Response(null, { status: 502 }), false, () => {});
        },
    });
    options(q, false, true);
    q.add(job('a'));
    q.add(job('b'));
    q.add(job('c'));
    q.services.check = (j) => {
        if (j.id === 'c') throw new Error('chat changed');
    };
    await q.work;
    assert.ok(q.list('alice').jobs.every((j) => j.state === 'failed' && !j.retryAt));
});

test('refusals are manual by default and partial streams never qualify for retries', async (t) => {
    const { q } = fixture(t, {
        generate(p) {
            if (p.id === 'a')
                return parseReply(
                    Response.json({ error: { code: 'ECONNREFUSED' } }, { status: 502 }),
                    false,
                    () => {}
                );
            const stream = [
                'data: {"choices":[{"delta":{"content":"partial"}}]}',
                'data: {"error":{"message":"Service Unavailable"},"quota_error":false}',
                '',
            ].join('\n');
            return parseReply(new Response(stream), true, () => {});
        },
    });
    q.add(job('a'));
    await q.work;
    assert.equal(q.get('alice', 'a').state, 'failed');
    assert.match(q.get('alice', 'a').error, /refused/);
    options(q, false, true);
    q.connect('alice', {});
    q.add(job('b'));
    await q.work;
    assert.equal(q.get('alice', 'b').state, 'failed');
    assert.equal(q.get('alice', 'b').retryAt, undefined);
});

test('turning off retries before a retry is due keeps the prompt for manual recovery', async (t) => {
    let calls = 0;
    const { q } = fixture(t, {
        generate() {
            calls++;
            return parseReply(new Response(null, { status: 429 }), false, () => {});
        },
    });
    options(q, false, true);
    q.add(job('a'));
    await q.work;
    q.store.record({ ...q.get('alice', 'a'), retryAt: Date.now() - 1 });
    options(q, false, false);
    await q.work;
    assert.equal(calls, 1);
    assert.equal(q.get('alice', 'a').state, 'failed');
    assert.equal(q.get('alice', 'a').message, 'hello');
});

test('adding a fresh chat leaves a promoted swipe batch ahead of the existing chat', async (t) => {
    const { q } = fixture(t, {});
    options(q);
    q.action('alice', null, 'pause');
    q.add(job('a'));
    q.add(swipes('b'));
    q.add(swipes('c'));
    q.action('alice', 'b', 'next');
    q.add(job('d'));
    assert.deepEqual(q.store.waitingIds('alice'), ['b', 'a', 'd', 'c']);
});

test('saved user replies can be resized or cancelled, but never edited or queued twice', async (t) => {
    const { q } = fixture(t);
    q.action('alice', null, 'pause');
    const reply = { ...editable('saved'), kind: 'reply', replyCount: 2, alternatives: [], generated: 0 };
    q.add(reply);
    assert.throws(() => q.edit('alice', { id: 'saved', action: 'begin' }), /Only waiting messages/);
    assert.throws(() => q.add({ ...reply, id: 'second' }), /already/);
    q.action('alice', 'saved', 'resize', { previous: 2, count: 4 });
    assert.equal(q.get('alice', 'saved').replyCount, 4);
    q.action('alice', 'saved', 'cancel');
    assert.equal(q.get('alice', 'saved').state, 'cancelled');
});
