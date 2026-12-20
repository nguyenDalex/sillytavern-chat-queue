import { Problem } from './chat.mjs';
import { recoveryKind, Refused } from './failures.mjs';

export const RETRY_DELAYS = [30_000, 120_000, 300_000];

export function retryDelay(failure, job, options, now = Date.now()) {
    const attempts = job.retries ?? 0;
    if (!(failure instanceof Refused) || !options.autoRetry || attempts >= options.retryLimit) return;
    return Math.max(now + RETRY_DELAYS[attempts], failure.until ?? 0);
}

// The same preflight runs for single and selected retries. Save failures
// always reuse the checkpoint, even if the browser asks to regenerate.
export function retryJob(queue, job) {
    const kind = recoveryKind(job);
    if (!kind) throw new Problem('This action is no longer available.');
    if (job.expiresAt && job.expiresAt <= Date.now()) throw new Problem('The recovery period has expired.');
    if (job.notBefore > Date.now()) throw new Problem('The model asked the queue to wait. Retry later.');
    queue.checkSpace(job);
    queue.services.check(job);
    if (kind === 'blocked' && job.failure !== 'chat') throw new Problem(job.error);
    queue.store.record({
        ...job,
        state: kind === 'save' ? 'saving' : 'waiting',
        error: null,
        failure: undefined,
        recoveryId: undefined,
        retries: undefined,
        retryAt: undefined,
        notBefore: undefined,
        recoveries: undefined,
    });
}

export function retrySelected(queue, owner, { items, kind, confirmed }) {
    if (
        !['generation', 'save'].includes(kind) ||
        !Array.isArray(items) ||
        !items.length ||
        items.length > 40 ||
        items.some((i) => typeof i?.id !== 'string' || typeof i.recoveryId !== 'string') ||
        new Set(items.map((i) => i.id)).size !== items.length
    )
        throw new Problem('Invalid retry selection.', 400);
    const selected = new Map(items.map((i) => [i.id, i.recoveryId]));
    const skipped = [];
    let accepted = 0;
    queue.store.transaction(() => {
        for (const row of queue.store.list(owner).jobs) {
            if (!selected.has(row.id)) continue;
            const token = selected.get(row.id);
            selected.delete(row.id);
            const action = row.recovery;
            let reason;
            if (!action || token !== row.recoveryId) reason = 'This item changed.';
            else if ((kind === 'save') !== (action === 'save')) reason = 'Retry saves separately.';
            else if (action === 'confirm' && confirmed !== true) reason = 'Confirm another generation first.';
            else if (action === 'blocked') reason = 'Review this item individually.';
            else {
                try {
                    retryJob(queue, queue.get(owner, row.id));
                    accepted++;
                } catch (error) {
                    if (!(error instanceof Problem)) throw error;
                    reason = error.message;
                }
            }
            if (reason) skipped.push({ id: row.id, reason });
        }
    });
    for (const id of selected.keys()) skipped.push({ id, reason: 'Item unavailable or expired.' });
    queue.kick();
    return { accepted, skipped };
}
