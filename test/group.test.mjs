import test from 'node:test';
import assert from 'node:assert/strict';
import { naturalOrder, repeatOrder, suggestedOrder } from '../client/group-order.js';
import { captureGroup, groupPayload } from '../server/group.mjs';
import { jobDetail } from '../server/index.mjs';
import { capture } from '../server/model.mjs';
import { Queue } from '../server/queue.mjs';
import { estimateQueue } from '../server/estimates.mjs';
import { Failure } from '../server/failures.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const custom_url = 'http://koboldcpp:5001/v1';
const message = 'Hello team';
const speakers = [
    { name: 'Jay North', avatar: 'Jay.png' },
    { name: 'Robin', avatar: 'Robin.png' },
];

function prompt(name) {
    return {
        custom_url,
        model: 'demo',
        char_name: name,
        type: 'normal',
        chat_completion_source: 'custom',
        messages: [
            { role: 'system', content: 'You are ' + name },
            { role: 'user', content: message },
            { role: 'system', content: 'Next: ' + name },
        ],
    };
}

const payload = capture(prompt(speakers[0].name), custom_url);
const body = {
    avatar: 'group:123',
    groupId: '123',
    message,
    speakers,
    groupPayloads: [prompt(speakers[1].name)],
};
function group(options = {}) {
    return {
        id: 'job',
        owner: 'a',
        chat: 'Night',
        avatar: body.avatar,
        user: 'Alex',
        message,
        model: payload.model,
        payload,
        ...captureGroup({ ...body, ...options }, payload),
    };
}

function worker(t, services) {
    const dir = mkdtempSync(join(tmpdir(), 'cq-groups-'));
    const queues = [];
    t.after(async () => {
        for (const queue of queues) if (!queue.closed) await queue.close();
        rmSync(dir, { recursive: true, force: true });
    });
    return () => {
        const queue = new Queue(join(dir, 'jobs.sqlite'), { check() {}, ...services });
        queues.push(queue);
        queue.connect('a', {});
        return queue;
    };
}

test('natural order prioritizes mentions, deduplicates and falls back to talkative members', () => {
    const members = [...speakers, { name: 'Sky', talkativeness: 1 }];
    const args = {
        words: (s) => s.toLowerCase().split(' '),
        shuffle: (a) => a.reverse(),
        random: () => 0.8,
        defaultTalk: 0.5,
    };
    assert.deepEqual(naturalOrder(members, 'Robin Jay NORTH Robin', args), [members[1], members[0], members[2]]);
    const quiet = { name: 'Quiet', talkativeness: 0 };
    assert.deepEqual(naturalOrder([quiet, speakers[0]], 'Hello', args), [speakers[0]]);
    assert.deepEqual(naturalOrder([quiet], 'Hello', args), [quiet]);
});

test('all group prompts must pass the same capture and identity checks', () => {
    for (const invalid of [
        { groupId: 'other' },
        { speakers: [] },
        { speakers: Array(11).fill(speakers[0]) },
        { groupPayloads: [] },
        { swipeCount: 2 },
        { replyCount: 3 },
        { namesBehavior: 100 },
    ])
        assert.throws(() => group(invalid));
    for (const invalid of [
        { custom_url: 'http://other:5001/v1' },
        { model: 'other' },
        { char_name: 'Jay North' },
        { messages: [{ role: 'user', content: 'other' }] },
        { tools: [{}] },
        { custom_include_headers: 'test' },
        { type: 'swipe' },
    ])
        assert.throws(() => group({ groupPayloads: [{ ...body.groupPayloads[0], ...invalid }] }));
    const clean = group({
        speakers: speakers.map((s) => ({ ...s, extra: 'private' })),
        groupPayloads: [{ ...body.groupPayloads[0], credential: 'private' }],
    });
    assert.doesNotMatch(JSON.stringify(clean), /private/);
});

test('prior speakers follow the native names setting and never expose private reasoning', () => {
    for (const [namesBehavior, expected] of [
        [-1, { content: 'stars' }],
        [0, { content: 'Jay North: stars' }],
        [1, { content: 'stars', name: 'Jay_North' }],
        [2, { content: 'Jay North: stars' }],
    ]) {
        const job = group({ namesBehavior });
        job.alternatives.push({ reply: 'stars', reasoning: 'secret' });
        job.generated = 1;
        job.payload = job.groupPayloads.shift();
        const next = groupPayload(job);
        assert.deepEqual(next.messages[2], { role: 'assistant', ...expected });
        assert.equal(next.messages.at(-1).content, 'Next: Robin');
        assert.doesNotMatch(JSON.stringify(next), /secret/);
        assert.deepEqual(groupPayload(job), next);
        assert.equal(job.payload.messages.length, 3);
    }
});

test('pausing and restarting between speakers retains context and writes one turn, even in rounds mode', async (t) => {
    const calls = [],
        saves = [];
    const open = worker(t, {
        generate(data) {
            calls.push(data);
            if (calls.length === 1) q.action('a', null, 'pause');
            return { reply: 'answer ' + calls.length, reasoning: 'private' };
        },
        save(job) {
            saves.push(job);
            return 'after';
        },
    });
    let q = open();
    q.action('a', null, 'options', { rounds: true, autoRetry: false });
    q.add(group());
    assert.throws(() => q.add({ ...group(), id: 'second' }), /already/);
    assert.throws(() => q.edit('a', { id: 'job', action: 'begin' }), /edited/);
    assert.throws(() => q.action('a', 'job', 'resize', { count: 3, previous: 2 }), /swipes/);
    const snapshot = estimateQueue(q.store.list('a'), new Map([['demo', [150]]]));
    assert.equal(snapshot.etaMs, 300);
    await q.work;
    assert.equal(saves.length, 0);
    assert.equal(q.list('a').jobs[0].generated, 1);
    assert.equal(q.get('a', 'job').payload.char_name, 'Robin');
    assert.deepEqual(q.get('a', 'job').groupPayloads, []);
    await q.close();
    q = open();
    q.action('a', null, 'resume');
    await q.work;
    assert.deepEqual(
        calls.map((p) => p.char_name),
        ['Jay North', 'Robin']
    );
    assert.equal(calls[1].messages[2].content, 'Jay North: answer 1');
    assert.equal(saves.length, 1);
    assert.equal(saves[0].groupPayloads, undefined);
    assert.equal(saves[0].payload, null);
    assert.equal(saves[0].alternatives.length, 2);
    const history = q.get('a', 'job');
    assert.equal(history.state, 'completed');
    assert.equal(history.groupId, '123');
    assert.equal(history.speakerCount, 2);
    assert.equal(history.generated, 2);
    assert.doesNotMatch(JSON.stringify(history), /Jay|Robin|private|answer|Hello|koboldcpp/);
});

test('failed speakers resume at the failed prompt and save retries never regenerate', async (t) => {
    const calls = [];
    let saves = 0;
    const q = worker(t, {
        generate(data) {
            calls.push(data);
            if (calls.length === 2) throw new Failure('response', 'malformed response');
            return { reply: data.char_name + ' finished' };
        },
        save() {
            if (++saves === 1) throw new Error('writer unavailable');
            return 'after';
        },
    })();
    q.add(group());
    await q.work;
    const failed = q.get('a', 'job');
    assert.equal(failed.state, 'failed');
    assert.equal(q.list('a').jobs[0].hasReply, true);
    assert.deepEqual(jobDetail(failed), {
        message,
        groupReplies: [{ name: 'Jay North', reply: 'Jay North finished' }],
    });
    assert.doesNotMatch(JSON.stringify(q.list('a')), /finished|koboldcpp/);
    q.connect('a', {});
    q.action('a', 'job', 'retry', { recoveryId: failed.recoveryId, confirmed: true });
    await q.work;
    const review = q.get('a', 'job');
    assert.equal(review.state, 'review');
    assert.equal(jobDetail(review).groupReplies.length, 2);
    assert.equal(review.groupPayloads, undefined);
    q.action('a', 'job', 'retry', { recoveryId: review.recoveryId });
    await q.work;
    assert.equal(q.get('a', 'job').state, 'completed');
    assert.equal(saves, 2);
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[1], calls[2]);
});

test('stopping a group turn keeps only completed speakers and releases all prompts', async (t) => {
    let count = 0;
    const saves = [];
    const q = worker(t, {
        generate() {
            if (++count === 2) q.action('a', 'job', 'cancel');
            return { reply: 'turn ' + count };
        },
        save(job) {
            saves.push(job);
            return 'after';
        },
    })();
    q.add(group());
    await q.work;
    assert.equal(saves.length, 1);
    assert.deepEqual(
        saves[0].alternatives.map((a) => a.reply),
        ['turn 1']
    );
    assert.equal(q.get('a', 'job').generated, 1);
    assert.equal(q.get('a', 'job').speakerCount, 2);
    assert.doesNotMatch(JSON.stringify(q.get('a', 'job')), /Hello|Robin|turn 1/);
});

test('counted replies start from the last speaker and cycle in the chosen order', () => {
    const [jay, robin] = speakers;
    const args = {
        words: (s) => s.toLowerCase().split(' '),
        shuffle: (a) => a,
        defaultTalk: 1,
        random: () => 0.2,
    };
    const history = [
        { is_user: true, mes: 'Hello' },
        { is_user: false, original_avatar: jay.avatar, mes: 'Robin' },
    ];
    const next = (mode, input = '') => suggestedOrder(speakers, history, input, mode, false, args);
    for (const mode of ['list', 'pooled', 'natural']) {
        assert.deepEqual(next(mode), repeatOrder([robin, jay], 10));
        assert.deepEqual(next(mode, 'Jay'), repeatOrder([jay, robin], 10));
    }
    assert.deepEqual(next('manual'), []);
    assert.deepEqual(repeatOrder([robin], 4), Array(4).fill(robin));
    assert.deepEqual(repeatOrder(speakers, 3), [jay, robin, jay]);
    assert.throws(() => next('other'), /supported/);
});

test('continuations validate the saved tail, including role, before using the captured template', () => {
    const last = { is_user: false, mes: 'Sky' };
    const make = (name) => ({
        ...prompt(name),
        messages: [
            { role: 'assistant', content: 'Robin: Sky' },
            { role: 'system', content: 'Speak as ' + name },
        ],
    });
    const data = {
        ...body,
        message: undefined,
        continuation: true,
        sequence: true,
        groupPayloads: [make('Robin')],
    };
    const first = capture(make('Jay North'), custom_url);
    for (const tail of [
        undefined,
        { ...last, is_user: true },
        { ...last, is_system: true },
        { ...last, mes: 'wrong' },
        { ...last, extra: { tool_invocations: [{}] } },
    ])
        assert.throws(() => captureGroup(data, first, tail));
    assert.throws(() => captureGroup({ ...data, message: 'extra' }, first, last));
    assert.throws(() => captureGroup({ ...data, sequence: false }, first, last));
    assert.throws(() => captureGroup({ ...data, groupPayloads: [prompt('Robin')] }, first, last));
    const job = captureGroup(data, first, last);
    job.payload = job.groupPayloads[0];
    job.generated = 1;
    job.alternatives = [{ reply: 'A star', reasoning: 'hidden' }];
    assert.deepEqual(groupPayload(job).messages, [
        { role: 'assistant', content: 'Robin: Sky' },
        { role: 'assistant', content: 'Jay North: A star' },
        { role: 'system', content: 'Speak as Robin' },
    ]);
    const afterUser = { ...data, groupPayloads: [prompt('Robin')] };
    assert.deepEqual(captureGroup(afterUser, payload, { is_user: true, mes: message }).slots, [2, 2]);
});
