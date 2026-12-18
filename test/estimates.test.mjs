import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateQueue } from '../server/estimates.mjs';
import { etaText, preview } from '../client/state.js';

const times = new Map([
    ['large', [10000, 12000, 100000]],
    ['small', [2000, 4000]],
]);
const running = {
    model: 'large',
    state: 'running',
    stepStarted: 1000,
    kind: 'swipe',
    swipeCount: 4,
    generated: 1,
};
const waiting = { model: 'small', state: 'waiting' };

test('estimated completion includes prior work and unfinished swipes using median model times', () => {
    const snapshot = estimateQueue({ jobs: [{ ...running }, { ...waiting }] }, times, 5000);
    assert.equal(snapshot.jobs[0].etaMs, 32000);
    assert.equal(snapshot.jobs[1].etaMs, 35000);
    assert.equal(etaText(snapshot), '~35s left');
    assert.equal(preview(snapshot.jobs[0]), 'Swipe 2 of 4');
    assert.equal(preview({ ...running, state: 'completed' }), '1 swipe added');
});
test('unknown, paused, edited and overdue jobs avoid stale or misleading ETAs', () => {
    for (const [job, reason] of [
        [{ model: 'new', state: 'waiting' }, 'learning'],
        [{ ...waiting, editing: true }, 'held'],
        [{ ...running }, 'overrun'],
    ]) {
        const snapshot = estimateQueue({ jobs: [job, { ...waiting }] }, times, 20000);
        assert.equal(snapshot.etaState, reason);
        assert.equal(snapshot.etaMs, undefined);
        assert.equal(snapshot.jobs[1].etaMs, undefined);
    }
    assert.equal(estimateQueue({ paused: true, jobs: [{ ...waiting }] }, times).etaState, 'held');
});
test('an existing installation can use pre-upgrade completed entries from the same model', () => {
    const snapshot = estimateQueue(
        { jobs: [{ ...waiting }, { state: 'completed', model: 'small', started: 10, ended: 2010 }] },
        new Map()
    );
    assert.equal(snapshot.etaMs, 2000);
});

test('estimates simulate rotations, scheduled starts, retry delays and a promoted job', () => {
    const a = { ...waiting, replyCount: 3, generated: 0 };
    const b = { ...waiting, replyCount: 2, generated: 0 };
    const snapshot = estimateQueue({ rounds: true, paused: true, resumeAt: 6000, jobs: [a, b] }, times, 1000);
    assert.equal(a.etaMs, 20000);
    assert.equal(b.etaMs, 17000);
    assert.equal(snapshot.etaMs, 20000);
    const next = estimateQueue(
        {
            jobs: [
                { ...running, returnIndex: 1 },
                { ...waiting, retryAt: 15000 },
            ],
        },
        times,
        5000
    );
    assert.equal(next.jobs[1].etaMs, 13000);
    assert.equal(next.etaMs, 37000);
});
