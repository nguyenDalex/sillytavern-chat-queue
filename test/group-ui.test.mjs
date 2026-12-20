import test from 'node:test';
import assert from 'node:assert/strict';
import { composerStatus, describeQueue, loadedReplyIds, preview, sameChat } from '../client/state.js';

const chat = { groupId: '42', avatar: 'group:42', chat: 'Camp', label: 'Travelers' };
const speakers = [
    { name: 'Rowan', avatar: 'rowan.png' },
    { name: 'Jun', avatar: 'jun.png' },
];
const queued = {
    ...chat,
    id: 'group-job',
    state: 'waiting',
    kind: 'group',
    preview: 'Where next?',
    speakers,
    speakerCount: 2,
    generated: 0,
};
const saved = {
    ...chat,
    id: queued.id,
    state: 'completed',
    kind: 'group',
    speakerCount: 2,
    generated: 2,
    unread: true,
};

test('a group job occupies only its original group and chat', () => {
    const snapshot = { jobs: [queued], paused: true };
    const view = describeQueue(snapshot, chat);
    assert.equal(view.isGroup, true);
    assert.equal(view.mine.id, queued.id);
    assert.equal(view.waiting, 1);
    assert.equal(composerStatus(view), 'Paused · Message queued · Add in another chat');
    assert.equal(describeQueue(snapshot, { ...chat, chat: 'Road' }).mine, undefined);
    assert.equal(sameChat(queued, { ...chat, groupId: '77' }), false);
    const other = describeQueue(snapshot, { avatar: speakers[0].avatar, chat: chat.chat });
    assert.equal(other.isGroup, false);
    assert.equal(other.mine, undefined);
});

test('the group list and composer follow the current speaker through generation and save', () => {
    assert.equal(preview(queued), 'Rowan · 1 of 2 · Where next?');
    const second = { ...queued, generated: 1, state: 'running', started: Date.now() };
    assert.equal(preview(second), 'Jun · 2 of 2 · Where next?');
    assert.match(composerStatus(describeQueue({ jobs: [second] }, chat)), /^Generating · Jun · 2 of 2/);
    assert.equal(preview({ ...second, state: 'saving' }), '1 of 2 replies · Where next?');
    assert.equal(preview({ ...second, state: 'cancelled' }), '');
    assert.equal(preview(saved), '2 replies');
    assert.equal(preview({ ...saved, generated: 1 }), '1 of 2 replies');
    assert.equal(preview({ ...saved, generated: 1, speakerCount: 1 }), '1 reply');
});

test('Generate next is useful while more group members remain after this turn', () => {
    const waiting = { id: 'one-on-one', avatar: 'rowan.png', chat: 'Road', state: 'waiting' };
    const next = (generated) =>
        describeQueue({ jobs: [{ ...queued, state: 'running', generated }, waiting] }, chat).live[1];
    assert.equal(next(0).canPrioritize, true);
    assert.equal(next(1).canPrioritize, undefined);
    assert.equal(waiting.canPrioritize, undefined);
});

test('unread groups count loaded assistant messages, never duplicate swipe metadata', () => {
    const marker = (index) => ({ extra: { chat_queue: { id: queued.id, index } } });
    const user = { ...marker(1), is_user: true };
    const first = { ...marker(0), is_user: false, swipe_info: [marker(0), marker(0)] };
    const second = { is_user: false, swipe_info: [marker(1), {}] };
    const early = [user, first];
    assert.deepEqual(loadedReplyIds([saved], chat, early), []);
    assert.deepEqual(loadedReplyIds([saved], chat, [...early, first]), []);
    assert.deepEqual(loadedReplyIds([saved], chat, [...early, marker(2)]), []);
    assert.deepEqual(loadedReplyIds([{ ...saved, generated: 1 }], chat, early), [saved.id]);
    assert.deepEqual(loadedReplyIds([saved], chat, [...early, second]), [saved.id]);
    assert.deepEqual(loadedReplyIds([saved], { ...chat, chat: 'Road' }, [...early, second]), []);
    assert.deepEqual(loadedReplyIds([{ ...saved, unread: false }], chat, [...early, second]), []);
});
