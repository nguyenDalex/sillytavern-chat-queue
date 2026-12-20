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
    // Simulate at most 20 jobs × 10 calls. A batch either yields to the
    // next chat, returns to its manual position or keeps its place.
    const calls = jobs
        .filter((j) => ['waiting', 'running', 'saving'].includes(j.state))
        .map((job) => ({
            job,
            remaining: (job.speakerCount ?? job.swipeCount ?? job.replyCount ?? 1) - (job.generated ?? 0),
            active: job.state === 'running',
            saving: job.state === 'saving',
            retryAt: job.retryAt,
        }));
    while (calls.length) {
        const step = calls.shift();
        const { job } = step;
        if (step.remaining <= 0) continue;
        const rotate = job.incremental ?? (snapshot.rounds && !job.generated);
        if (step.saving) {
            step.saving = false;
            calls.push(step);
            continue;
        }
        if (!step.active) {
            if ((paused && !snapshot.resumeAt) || job.editing || job.hold) reason = 'held';
            total = Math.max(total, (snapshot.resumeAt ?? 0) - now, (step.retryAt ?? 0) - now);
        }
        if (reason) {
            job.etaState = reason;
            continue;
        }
        if (!estimates.has(job.model)) {
            // Seed the first estimate after an upgrade from existing history.
            const samples =
                times.get(job.model) ??
                jobs
                    .filter(
                        (row) =>
                            row.state === 'completed' && row.model === job.model && !row.kind && !row.replyCount
                    )
                    .map((row) => row.ended - row.started)
                    .filter((ms) => ms > 0)
                    .slice(0, SAMPLE_LIMIT);
            estimates.set(job.model, samples.length ? median(samples) : null);
        }
        const typical = estimates.get(job.model);
        const elapsed = step.active ? Math.max(0, now - (job.stepStarted ?? job.started)) : 0;
        if (!typical) reason = 'learning';
        else if (elapsed >= typical) reason = 'overrun';
        if (reason) job.etaState = reason;
        else {
            total += typical - elapsed;
            if (--step.remaining === 0) job.etaMs = total;
            else {
                const position = step.active ? (job.returnIndex ?? 0) : 0;
                step.active = false;
                step.retryAt = undefined;
                if (rotate) calls.push(step);
                else calls.splice(position, 0, step);
            }
        }
    }
    if (!reason && total > 0) snapshot.etaMs = total;
    if (reason) snapshot.etaState = reason;
    return snapshot;
}
