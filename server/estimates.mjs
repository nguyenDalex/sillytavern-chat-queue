// Keep the last few successful calls, counting each generated swipe separately.
// A median limits the impact of a model load or an unusually long response.
export const SAMPLE_LIMIT = 12;
function median(samples) {
    const sorted = [...samples].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
}

export function estimateQueue(snapshot, times, now = Date.now()) {
    const { jobs, paused } = snapshot;
    const estimates = new Map();
    let total = 0;
    let reason;
    for (const job of jobs) {
        if (!['waiting', 'running', 'saving'].includes(job.state)) continue;
        if (job.state === 'saving') continue;
        if (job.state === 'waiting' && (paused || job.editing)) reason = 'held';
        if (reason) {
            job.etaState = reason;
            continue;
        }
        if (!estimates.has(job.model)) {
            // Seed the first estimate after an upgrade from existing history.
            const samples =
                times.get(job.model) ??
                jobs
                    .filter((row) => row.state === 'completed' && row.model === job.model && !row.kind)
                    .map((row) => row.ended - row.started)
                    .filter((ms) => ms > 0)
                    .slice(0, SAMPLE_LIMIT);
            estimates.set(job.model, samples.length ? median(samples) : null);
        }
        const typical = estimates.get(job.model);
        const elapsed = job.state === 'running' ? Math.max(0, now - (job.stepStarted ?? job.started)) : 0;
        const remaining =
            job.kind === 'swipe' || job.replyCount ? (job.swipeCount ?? job.replyCount) - job.generated : 1;
        if (!typical) reason = 'learning';
        else if (elapsed >= typical) reason = 'overrun';
        if (reason) job.etaState = reason;
        else {
            total += typical * remaining - elapsed;
            job.etaMs = total;
        }
    }
    if (!reason && total > 0) snapshot.etaMs = total;
    if (reason) snapshot.etaState = reason;
    return snapshot;
}
