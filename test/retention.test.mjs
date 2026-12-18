import test from 'node:test';
import assert from 'node:assert/strict';
import { JobStore } from '../server/store.mjs';

const hour = 3600000;

function fixture(t) {
    const store = new JobStore(':memory:');
    t.after(() => store.close());
    const add = (id, state, fields = {}) =>
        store.record({
            id,
            state,
            owner: 'alice',
            created: 1,
            message: 'private 🌱',
            ...fields,
        });
    return { store, add, retention: store.retention };
}

test('storage reports only account totals and measures both persisted JSON columns in bytes', (t) => {
    const { store, add, retention } = fixture(t);
    add('queued', 'waiting');
    add('running', 'running');
    add('saving', 'saving');
    add('failed', 'failed', { payload: { secret: 'private prompt' } });
    add('retry', 'interrupted');
    add('unsaved', 'review', { reply: 'private 🌱' });
    add('saved', 'completed');
    add('discard', 'cancelled');
    add('other', 'review', { owner: 'bob', reply: 'hidden' });
    const rows = store.db.prepare("SELECT data,summary FROM jobs WHERE owner='alice'").all();
    const bytes = rows.reduce((sum, row) => sum + Buffer.byteLength(row.data) + Buffer.byteLength(row.summary), 0);
    const summary = retention.summary('alice');
    const { pending, recovery, history } = summary.usage;
    assert.deepEqual([pending.count, recovery.count, history.count], [3, 3, 2]);
    assert.equal(pending.bytes + recovery.bytes + history.bytes, bytes);
    assert.equal(retention.summary('bob').usage.recovery.count, 1);
    assert.deepEqual(retention.summary('empty').usage.pending, { count: 0, bytes: 0 });
    assert.doesNotMatch(JSON.stringify(summary), /private|alice|bob|hidden|prompt|🌱/);
});

test('history age is opt-in, scoped to the account and independent of recovery', (t) => {
    const { store, add, retention } = fixture(t);
    const now = Date.now();
    assert.equal(retention.summary('alice').history, 0);
    for (const owner of ['alice', 'bob']) {
        add(owner + '-old', 'completed', { owner, historyAt: now - 2 * hour, unread: true });
        add(owner + '-cancel', 'cancelled', { owner, historyAt: now - 2 * hour });
    }
    add('pending', 'waiting');
    add('review', 'review', { reply: 'keep', expiresAt: null });
    retention.expire(now);
    assert.equal(retention.summary('alice').usage.history.count, 2);
    const saved = store.updateRetention('alice', 'history', 1);
    assert.equal(saved.usage.history.count, 0);
    assert.equal(saved.recovery, 24);
    assert.equal(retention.summary('bob').usage.history.count, 2);
    add('fresh', 'completed', { ended: now - 7 * hour, unread: true });
    const deadline = store.get('alice', 'fresh').historyAt + hour;
    retention.expire(deadline - 1);
    assert.equal(store.get('alice', 'fresh').unread, true);
    retention.expire(deadline);
    assert.equal(retention.summary('alice').usage.history.count, 0);
    assert.equal(store.get('alice', 'pending').state, 'waiting');
    assert.equal(store.get('alice', 'review').reply, 'keep');
    assert.equal(retention.summary('bob').usage.history.count, 2);
});

test('disabling cleanup preserves remaining history and invalid preferences cannot erase it', (t) => {
    const { store, add, retention } = fixture(t);
    for (const value of [1, 24, 168, 720, 0])
        assert.equal(store.updateRetention('alice', 'history', value).history, value);
    add('old', 'cancelled', { historyAt: 2 });
    for (const value of ['1', false, null, -2, 2]) {
        assert.throws(() => store.updateRetention('alice', 'history', value), /Invalid retention/);
    }
    assert.throws(() => store.updateRetention('alice', 'unknown', 1), /Invalid retention/);
    retention.expire(Date.now() + 720 * hour);
    assert.equal(store.get('alice', 'old').state, 'cancelled');
});
