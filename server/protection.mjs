import { randomUUID } from 'node:crypto';
import { Problem } from './chat.mjs';
import { retryDelay } from './retry.mjs';

const CHECK_DELAYS = [30_000, 60_000, 120_000, 300_000];
const nextCheck = (attempt, until) =>
    Math.max(until ?? 0, Date.now() + CHECK_DELAYS[Math.min(attempt, CHECK_DELAYS.length - 1)]);

export function handleFailure(store, job, failure) {
    const { owner, payload } = job;
    const url = payload?.custom_url;
    const options = store.options(owner);
    const offline = ['offline', 'unresolved'].includes(failure.code);
    const hold = options.protect && url && offline;
    const retryAt = hold ? undefined : retryDelay(failure, job, options);
    const pending = { ...job, state: 'waiting', retryAt, chars: 0 };
    if (retryAt) {
        store.record({ ...pending, retries: (job.retries ?? 0) + 1 });
        return;
    }
    store.transaction(() => {
        if (hold) store.record({ ...pending, recoveries: (job.recoveries ?? 0) + 1 });
        else
            store.record({
                ...job,
                state: 'failed',
                ended: Date.now(),
                retryAt: undefined,
                notBefore: failure.until,
                error: failure.message,
                failure: failure.code,
            });
        // A busy server can still answer /models. After the configured retry
        // budget, preserve the failed item and cool down the remaining jobs.
        if (hold || (url && options.protect && failure.code === 'busy')) {
            const manual = (job.recoveries ?? 0) >= options.retryLimit;
            store.setHold(owner, url, {
                id: randomUUID(),
                reason: failure.code,
                checks: 0,
                manual,
                until: failure.until,
                next: manual ? null : nextCheck(0, failure.until),
            });
        }
    });
}

export function changeHold(store, job, action, id) {
    const { owner, hold, payload } = job;
    if (!hold || hold.id !== id || job.state !== 'waiting')
        throw new Problem('The connection status changed. Reopen the queue.');
    if (action !== 'stay' && hold.until > Date.now())
        throw new Problem('The model asked the queue to wait. Try again later.');
    if (action === 'probe' && store.isPaused(owner))
        throw new Problem('Resume the queue before checking the connection.');
    const next =
        action === 'try'
            ? null
            : {
                  ...hold,
                  id: randomUUID(),
                  manual: action === 'stay' || hold.manual,
                  next: action === 'stay' ? null : Date.now(),
              };
    store.setHold(owner, payload.custom_url, next);
}

export async function checkConnection(queue, item) {
    const { owner, id, holdId } = item;
    const { payload, hold } = queue.get(owner, id);
    const url = payload.custom_url;
    const signal = AbortSignal.timeout(5000);
    let status;
    try {
        status = await queue.services.probe(
            { custom_url: url, model: payload.model },
            queue.sessions.get(owner),
            signal
        );
    } catch {
        status = 'unavailable';
    }
    // The user may have cancelled, paused, or changed settings mid-probe.
    if (queue.closed || queue.store.isPaused(owner) || queue.store.hold(owner, url)?.id !== holdId) return;
    const available = status === 'available';
    if (available && !hold.manual && queue.store.options(owner).autoResume) {
        queue.store.setHold(owner, url, null);
        return;
    }
    const checks = hold.checks + 1;
    const manual = hold.manual || available || ['nonprivate', 'proxy', 'redirect', 'endpoint'].includes(status);
    queue.store.setHold(owner, url, {
        ...hold,
        id: randomUUID(),
        checks,
        manual,
        available,
        next: manual ? null : nextCheck(checks),
        until: undefined,
    });
}
