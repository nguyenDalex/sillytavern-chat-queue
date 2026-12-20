import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Queue } from '../server/queue.mjs';
import { Problem } from '../server/chat.mjs';
import { Refused, Failure, retryDeadline } from '../server/failures.mjs';
import { parseReply } from '../server/reply.mjs';

const url = 'http://koboldcpp:5001/v1';
const ok = { reply: 'ok', finish: 'stop' };
const job = (id, custom_url = url, owner = 'a') => ({
    id,
    owner,
    avatar: 'fixture.png',
    chat: id,
    message: 'hello',
    model: 'demo',
    payload: { id, model: 'demo', custom_url, messages: [{ role: 'user', content: 'private' }] },
});
function fixture(t, services) {
    const root = mkdtempSync(join(tmpdir(), 'queue-protection-'));
    const open = () =>
        new Queue(join(root, 'test.sqlite'), {
            check() {},
            save() {
                return 'saved';
            },
            generate: () => ok,
            probe: async () => 'available',
            ...services,
        });
    const q = open();
    q.connect('a', {});
    t.after(async () => {
        if (!q.closed) await q.close();
        rmSync(root, { recursive: true, force: true });
    });
    return { q, open };
}
function configure(q, changes = {}, autoRetry = false) {
    q.action('a', null, 'options', { rounds: false, autoRetry, reliability: changes });
}
function selected(q, ids, kind = 'generation') {
    const items = ids.map((id) => ({ id, recoveryId: q.get('a', id).recoveryId }));
    return { kind, items };
}
function control(q, id, action) {
    q.action('a', id, action, { holdId: q.get('a', id).hold.id });
}

test('twenty jobs survive an outage after three replies with isolated checks, order and no duplicates', async (t) => {
    let available = false;
    const calls = [],
        saves = [],
        probes = [];
    const { q } = fixture(t, {
        generate(p) {
            calls.push(p.id);
            if (saves.length === 3 && !available) throw new Refused();
            return ok;
        },
        save(item) {
            saves.push(item.id);
            return 'saved';
        },
        probe(p) {
            probes.push(p);
            return available ? 'available' : 'unavailable';
        },
    });
    const ids = Array.from({ length: 20 }, (_, i) => String(i));
    for (const id of ids) q.add(job(id));
    await q.work;
    assert.deepEqual(saves, ids.slice(0, 3));
    assert.equal(calls.length, 4);
    const waiting = q.list('a').jobs.filter((j) => j.hold);
    assert.equal(waiting.length, 17);
    assert.doesNotMatch(JSON.stringify(waiting), /koboldcpp|private/);
    assert.ok(q.wake);
    for (const delay of [30000, 60000, 120000, 300000, 300000]) {
        assert.ok(Math.abs(q.get('a', '3').hold.next - Date.now() - delay) < 2000);
        control(q, '3', 'probe');
        await q.work;
        assert.equal(calls.length, 4);
    }
    assert.deepEqual(probes[0], { custom_url: url, model: 'demo' });
    available = true;
    control(q, '3', 'probe');
    await q.work;
    assert.deepEqual(saves, ids);
    assert.equal(calls.length, 21);
    assert.equal(q.store.hold('a', url), null);
    assert.equal(q.sessions.size, 0);
});

test('holds follow the affected connection through cancellation, different accounts and restart', async (t) => {
    const ran = [];
    let offline = true;
    const { q, open } = fixture(t, {
        generate(p) {
            if (p.id === 'bad' && offline) throw new Refused();
            ran.push(p.id);
            return ok;
        },
    });
    q.connect('b', {});
    q.add(job('bad'));
    q.add(job('next'));
    q.add(job('local', 'http://localhost:8080'));
    q.add(job('other', url, 'b'));
    await q.work;
    assert.deepEqual(ran, ['local', 'other']);
    q.add(job('later', url + '/'));
    q.action('a', 'bad', 'cancel');
    await q.work;
    assert.equal(q.get('a', 'later').hold.id, q.get('a', 'next').hold.id);
    q.action('a', null, 'pause');
    await q.close();
    offline = false;
    const restart = open();
    try {
        await restart.work;
        assert.equal(restart.sessions.size, 0);
        restart.connect('a', {});
        await restart.work;
        assert.equal(ran.length, 2);
        assert.throws(() => control(restart, 'next', 'probe'), /Resume/);
        restart.action('a', null, 'resume');
        control(restart, 'next', 'probe');
        await restart.work;
        assert.deepEqual(ran, ['local', 'other', 'next', 'later']);
    } finally {
        await restart.close();
    }
});

test('manual pauses win when an in-flight probe returns, and manual mode waits for approval', async (t) => {
    let online = false;
    const ready = Promise.withResolvers();
    const release = Promise.withResolvers();
    const { q } = fixture(t, {
        generate() {
            if (!online) throw new Refused();
            return ok;
        },
        probe() {
            ready.resolve();
            return release.promise;
        },
    });
    configure(q, { autoResume: false });
    q.add(job('one'));
    await q.work;
    control(q, 'one', 'probe');
    await ready.promise;
    q.action('a', null, 'pause');
    online = true;
    release.resolve('available');
    await q.work;
    assert.equal(q.get('a', 'one').state, 'waiting');
    q.action('a', null, 'resume');
    await q.work;
    assert.ok(q.get('a', 'one').hold.available);
    control(q, 'one', 'try');
    await q.work;
    assert.equal(q.get('a', 'one').state, 'completed');
});

test('busy responses honor Retry-After and avoid retrying a different connection', async (t) => {
    let count = 0;
    const { q } = fixture(t, {
        generate(p) {
            if (p.id === 'busy') {
                count++;
                throw new Refused('busy', '120');
            }
            return ok;
        },
    });
    configure(q, { retryLimit: 1 }, true);
    q.add(job('busy'));
    q.add(job('other', 'http://localhost:5555'));
    await q.work;
    q.add(job('moved', url + '/'));
    q.action('a', 'moved', 'next');
    await q.work;
    assert.equal(q.get('a', 'moved').state, 'waiting');
    assert.equal(count, 1);
    assert.ok(q.get('a', 'busy').retryAt > Date.now() + 115000);
    assert.equal(q.get('a', 'other').state, 'completed');
    assert.equal(retryDeadline(new Date(120000).toUTCString(), 0), 120000);
    assert.equal(retryDeadline('invalid'), undefined);
});

test('a provider wait blocks early retries and manual probes, including from other tabs', async (t) => {
    const { q } = fixture(t, {
        generate() {
            throw new Refused('busy', '90');
        },
    });
    q.add(job('busy'));
    q.add(job('held'));
    await q.work;
    assert.deepEqual(q.failureCounts('a'), { busy: 1, held: 1 });
    assert.deepEqual(q.failureCounts('b'), {});
    const pick = selected(q, ['busy']);
    assert.equal(q.retrySelected('a', pick).accepted, 0);
    assert.throws(() => q.action('a', 'busy', 'retry', pick.items[0]), /wait/);
    for (const action of ['try', 'probe']) assert.throws(() => control(q, 'held', action), /wait/);
    assert.ok(q.get('a', 'held').hold.next > Date.now() + 85000);
});

test('an unlisted model stays held until an explicit attempt and disabling protection releases holds', async (t) => {
    let calls = 0;
    const { q } = fixture(t, {
        generate() {
            if (++calls < 3) throw new Refused();
            return ok;
        },
        probe: () => 'unlisted',
    });
    q.add(job('unlisted'));
    await q.work;
    control(q, 'unlisted', 'probe');
    await q.work;
    assert.equal(calls, 1);
    assert.equal(q.get('a', 'unlisted').hold.available, false);
    control(q, 'unlisted', 'try');
    await q.work;
    assert.equal(calls, 2);
    assert.ok(q.get('a', 'unlisted').hold);
    configure(q, { protect: false });
    await q.work;
    assert.equal(q.get('a', 'unlisted').state, 'completed');
});

test('bulk generation revalidates each item, owner, expiry, schedule and stale tabs', async (t) => {
    let calls = 0;
    const { q } = fixture(t, {
        check(item) {
            if (item.id === 'changed') throw new Problem('Chat changed.');
        },
        generate() {
            calls++;
            return ok;
        },
    });
    const schedule = Date.now() + 60000;
    q.action('a', null, 'schedule', { resumeAt: schedule });
    for (const id of ['one', 'two', 'changed', 'expired', 'interrupted', 'tool']) {
        q.store.record({
            ...job(id),
            state: id === 'interrupted' ? 'interrupted' : 'failed',
            failure: id === 'tool' ? 'tools' : 'busy',
            created: 1,
            error: 'failed',
            expiresAt: id === 'expired' ? 1 : null,
        });
    }
    const selection = selected(q, ['one', 'two', 'changed', 'expired', 'interrupted', 'tool']);
    selection.items.push({ id: 'elsewhere', recoveryId: 'invalid' });
    const summary = q.retrySelected('a', selection);
    assert.equal(summary.accepted, 2);
    assert.equal(summary.skipped.length, 5);
    assert.equal(q.retrySelected('a', selection).accepted, 0);
    assert.equal(q.retrySelected('b', selection).accepted, 0);
    assert.equal(q.retrySelected('a', { ...selection, confirmed: true }).accepted, 1);
    assert.throws(
        () => q.retrySelected('a', { ...selection, items: [selection.items[0], selection.items[0]] }),
        /Invalid/
    );
    await q.work;
    assert.equal(calls, 0);
    assert.equal(q.list('a').resumeAt, schedule);
    q.action('a', null, 'resume');
    await q.work;
    assert.equal(calls, 3);
});

test('selected save retries never generate, protect other chats and reject duplicate confirmations', async (t) => {
    let saves = 0;
    const { q } = fixture(t, {
        generate() {
            assert.fail('must not regenerate');
        },
        save() {
            saves++;
            return 'saved';
        },
    });
    for (const id of ['a', 'b'])
        q.store.record({ ...job(id), created: 1, state: 'review', reply: 'saved text', error: 'save' });
    assert.equal(q.retrySelected('a', selected(q, ['a', 'b'])).accepted, 0);
    const pick = selected(q, ['a', 'b'], 'save');
    assert.equal(q.retrySelected('a', pick).accepted, 2);
    assert.equal(q.retrySelected('a', pick).accepted, 0);
    await q.work;
    assert.equal(saves, 2);
    assert.equal(q.get('a', 'a').state, 'completed');
});

test('failed retry receives a fresh recovery id and cannot be submitted again by a stale tab', async (t) => {
    const { q } = fixture(t, {
        generate() {
            throw new Error('private provider text');
        },
    });
    q.add(job('retry'));
    await q.work;
    q.connect('a', {});
    const old = { ...selected(q, ['retry']), confirmed: true };
    assert.equal(q.retrySelected('a', old).accepted, 1);
    await q.work;
    assert.equal(q.retrySelected('a', old).accepted, 0);
    assert.doesNotMatch(q.get('a', 'retry').error, /private/);
    assert.throws(() => q.action('a', 'retry', 'retry', { ...old.items[0], confirmed: true }), /changed/);
});

test('a stalled stream warns without cancelling, and progress clears the warning', async (t) => {
    const gate = Promise.withResolvers();
    const release = Promise.withResolvers();
    const { q } = fixture(t, {
        generate(a, b, c, progress) {
            gate.resolve(progress);
            return release.promise;
        },
    });

    q.add(job('slow'));
    const progress = await gate.promise;
    try {
        q.current.lastProgress = Date.now() - 125000;
        assert.equal(q.list('a').jobs[0].stalled, true);
        configure(q, { stallWarnings: false });
        assert.equal(q.list('a').jobs[0].stalled, undefined);
        configure(q);
        progress({ bytes: 100, chars: 2 });
        assert.equal(q.list('a').jobs[0].stalled, undefined);
        assert.equal(q.get('a', 'slow').state, 'running');
    } finally {
        release.resolve(ok);
    }
});

test('contradictory finishes and data after completion fail closed', async () => {
    for (const suffix of [
        [{ finish_reason: 'stop' }, { finish_reason: 'length' }],
        [{ finish_reason: 'stop' }, { delta: { content: 'private' } }],
        ['[DONE]', { delta: { content: 'private' } }],
    ]) {
        const body = [{ delta: { content: 'start' } }, ...suffix]
            .map((value) => 'data: ' + (typeof value === 'string' ? value : JSON.stringify({ choices: [value] })))
            .join('\n');
        await assert.rejects(
            parseReply(new Response(body), true, () => {}),
            Failure
        );
    }
});
