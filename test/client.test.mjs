import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describeQueue, loadedReplyIds, status } from '../client/state.js';
import { scheduleTime, scheduleChoices } from '../client/schedule.js';
import { capturePrompt } from '../client/prompt.js';

test('the Resume dropdown schedules one-time starts in local time', () => {
    const now = new Date(2026, 5, 15, 22, 45).getTime();
    const tonight = new Date(2026, 5, 15, 23).getTime();
    assert.equal(scheduleTime('30', '', now), now + 30 * 60000);
    assert.equal(scheduleTime('60', '', now), now + 60 * 60000);
    assert.equal(scheduleTime('night', '', now), tonight);
    assert.equal(scheduleTime('night', '', tonight), new Date(2026, 5, 16, 23).getTime());
    assert.equal(scheduleTime('custom', '2026-06-15T23:00', now), tonight);
    assert.throws(() => scheduleTime('custom', '', now), /future/);
    assert.throws(() => scheduleTime('custom', '2026-06-15T22:44', now), /future/);
    assert.equal(scheduleTime('pause'), null);
    assert.equal(
        scheduleChoices(null).some(([choice]) => choice === 'pause'),
        false
    );
    assert.equal(
        scheduleChoices(tonight).some(([choice]) => choice === 'pause'),
        true
    );
});

const current = { avatar: 'a.png', chat: 'One' };
const saved = { ...current, id: 'saved', state: 'completed', unread: true };

test('badge, waiting positions and the composer use the same immutable queue snapshot', () => {
    const jobs = [
        { id: 'generating', state: 'running', chat: 'One', avatar: 'b.png' },
        { id: 'next', state: 'waiting', chat: 'Two', avatar: 'a.png' },
        { ...current, id: 'mine', state: 'waiting' },
        { id: 'failed', state: 'failed', error: 'Retry' },
        saved,
        { id: 'cancelled', state: 'cancelled' },
    ].map((job) => Object.freeze(job));
    const snapshot = { jobs: Object.freeze(jobs), paused: false };
    const view = describeQueue(snapshot, current);
    assert.equal(view.live.length, 3);
    assert.equal(view.mine.id, 'mine');
    assert.equal(status(view.mine), 'Position 2');
    assert.equal(view.summary, '1 active · 2 waiting · 1 to review · 1 unread');
    assert.equal(view.history.length, 2);
    assert.equal(jobs[2].position, undefined);
    assert.equal(describeQueue(snapshot, null).mine, undefined);
});

test('the compact indicator shows one time and leaves explanations to the panel', () => {
    const jobs = [{ state: 'running' }];
    const active = { jobs, etaMs: 90000 };
    const view = describeQueue(active);
    assert.equal(view.indicatorTime, '~2m left');
    assert.match(view.eta, /Finish ≈/);
    assert.equal(describeQueue(active, null, true).indicatorTime, '');
    assert.equal(describeQueue({ ...active, paused: true }).indicatorTime, '');
    assert.match(
        describeQueue({ ...active, paused: true, resumeAt: Date.now() + 60000 }).indicatorTime,
        /^Starts /
    );
    const learning = describeQueue({ jobs, etaState: 'learning' });
    assert.equal(learning.indicatorTime, '');
    assert.equal(learning.eta, 'Learning model speed');
});

test('the queue only reports completion after saving and resolving any errors', () => {
    const done = { jobs: [saved], paused: false };
    assert.equal(describeQueue(done).summary, 'Queue complete · 1 unread');
    assert.equal(describeQueue({ ...done, paused: true }).complete, false);
    assert.equal(describeQueue(done, null, true).summary, 'Server unavailable');
    assert.equal(describeQueue(done, null, true).complete, false);
    assert.equal(describeQueue({ jobs: [saved, { state: 'saving' }] }).complete, false);
    assert.equal(describeQueue({ jobs: [saved, { state: 'review', error: 'Changed' }] }).complete, false);
    assert.equal(describeQueue({ jobs: [{ state: 'cancelled' }] }).summary, 'No pending messages');
    assert.equal(describeQueue({ jobs: [{ ...saved, unread: false }] }).summary, 'Queue complete · 1 saved');
});

test('elapsed time, partial streams and truncated replies have distinct progress labels', () => {
    const job = { state: 'running', started: 2000 };
    assert.equal(status(job, 1000), '0m 00s · Waiting for model');
    assert.equal(status({ ...job, bytes: 8 }, 5000), '0m 03s · Receiving');
    assert.equal(status({ ...job, chars: 81 }, 67000), '1m 05s · 81 characters');
    assert.equal(status({ ...job, state: 'completed', ended: 67000, finish: 'length' }), 'Token limit · 1m 05s');
    assert.equal(status({ ...job, state: 'completed', elapsedMs: 950 }), '<1s');
});

test('only the loaded assistant reply for this chat counts as read', () => {
    const jobs = [
        saved,
        { ...saved, id: 'other', avatar: 'b.png' },
        { ...saved, id: 'old', chat: 'Two' },
        { ...saved, id: 'read', unread: false },
    ];
    const replies = jobs.map(({ id }) => ({ is_user: false, extra: { chat_queue: { id } } }));
    const stale = [{ ...replies[0], is_user: true }, ...replies.slice(1)];
    assert.deepEqual(loadedReplyIds(jobs, current, stale), []);
    assert.deepEqual(loadedReplyIds(jobs, null, replies), []);
    assert.deepEqual(loadedReplyIds(jobs, current, replies), ['saved']);
});

function dryRun(generate) {
    return {
        chat: [{ mes: 'Hello {{user}}' }],
        eventSource: new EventEmitter(),
        eventTypes: { GENERATE_AFTER_DATA: 'prompt' },
        generate,
    };
}

test('dry runs isolate greeting expansion and ignore unrelated generation events', async () => {
    const draft = { mes: 'Hello', extra: { cq_draft: 'draft' } };
    const prompt = [{ role: 'user', content: 'Hello' }];
    const context = dryRun(async function (type, options, dry) {
        assert.equal(type, 'normal');
        assert.equal(dry, true);
        assert.equal(this.chat.at(-1), draft);
        this.chat[0].mes = 'Hello Alice';
        this.eventSource.emit('prompt', { prompt }, true);
        this.eventSource.emit('prompt', { prompt: [] }, false);
    });
    const greeting = context.chat[0];
    assert.equal(await capturePrompt(context, draft), prompt);
    assert.equal(context.chat[0], greeting);
    assert.deepEqual(context.chat, [{ mes: 'Hello {{user}}' }]);
    assert.equal(context.eventSource.listenerCount('prompt'), 0);
});

test('failed dry runs remove their draft and listener without touching a replacement chat', async () => {
    const replacement = [{ mes: 'Another chat' }];
    const context = dryRun(async function () {
        this.chat[0].mes = 'Expanded';
        this.chat = replacement;
        throw new Error('generation failed');
    });
    const original = context.chat;
    await assert.rejects(capturePrompt(context, { mes: 'Draft' }), /generation failed/);
    assert.equal(context.eventSource.listenerCount('prompt'), 0);
    assert.deepEqual(original, [{ mes: 'Hello {{user}}' }]);
    assert.equal(context.chat, replacement);
    assert.deepEqual(replacement, [{ mes: 'Another chat' }]);
});

test('a swipe dry run leaves the current reply selected and uses no temporary user message', async () => {
    const reply = { mes: 'Selected', is_user: false, swipe_id: 1, swipes: ['Alternative', 'Selected'] };
    const context = dryRun(async function (type, options, dry) {
        assert.equal(type, 'swipe');
        assert.equal(dry, true);
        assert.equal(this.chat.at(-1), reply);
        this.eventSource.emit('prompt', { prompt: ['previous turn'] }, true);
    });
    context.chat.push(reply);
    const before = structuredClone(context.chat);
    assert.deepEqual(await capturePrompt(context), ['previous turn']);
    assert.deepEqual(context.chat, before);
    assert.equal(context.eventSource.listenerCount('prompt'), 0);
});
test('saved swipes are acknowledged when their metadata loads, leaving the original selection intact', () => {
    const message = { is_user: false, swipe_id: 0, swipe_info: [{}, { extra: { chat_queue: { id: saved.id } } }] };
    assert.deepEqual(loadedReplyIds([saved], current, [message]), ['saved']);
    assert.equal(message.swipe_id, 0);
});

test('reading an early reply does not acknowledge later incremental swipes before they load', () => {
    const item = { ...saved, savedCount: 3 };
    const info = { extra: { chat_queue: { id: item.id } } };
    const reply = { is_user: false, ...info, swipe_info: [info, info] };
    assert.deepEqual(loadedReplyIds([item], current, [reply]), []);
    reply.swipe_info.push(info);
    assert.deepEqual(loadedReplyIds([item], current, [reply]), [item.id]);
});

test('a saved user message is included once in a normal dry run, even without a greeting', async () => {
    const user = { is_user: true, mes: 'Already sent' };
    const context = dryRun(async function (type, options, dry) {
        assert.equal(type, 'normal');
        assert.equal(dry, true);
        assert.equal(this.chat.length, 1);
        assert.equal(this.chat[0], user);
        this.eventSource.emit('prompt', { prompt: ['already sent'] }, true);
    });
    context.chat = [user];
    assert.deepEqual(await capturePrompt(context), ['already sent']);
    assert.deepEqual(context.chat, [user]);
});

test('continuing from a greeting captures the last assistant once and restores it even on failure', async () => {
    const context = dryRun(async function (type, options, dry) {
        assert.equal(type, 'normal');
        assert.ok(dry);
        assert.equal(this.chat.length, 1);
        assert.equal(this.chat[0].is_user, false);
        this.chat[0].mes = 'Expanded greeting';
        throw new Error('capture failed');
    });
    context.chat[0].is_user = false;
    const before = context.chat[0];
    await assert.rejects(
        capturePrompt(context, { ...before, extra: { cq_draft: 'test' } }, true),
        /capture failed/
    );
    assert.equal(context.chat.length, 1);
    assert.equal(context.chat[0], before);
    assert.equal(before.mes, 'Hello {{user}}');
    assert.equal(context.eventSource.listenerCount('prompt'), 0);
});
