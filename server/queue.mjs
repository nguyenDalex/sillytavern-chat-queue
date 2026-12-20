import { randomUUID } from 'node:crypto';
import { groupPayload } from './group.mjs';
import { Problem } from './chat.mjs';
import { classify, recoveryKind } from './failures.mjs';
import { changeHold, checkConnection, handleFailure } from './protection.mjs';
import { retryJob, retrySelected } from './retry.mjs';
import { editSlot, withMessage } from './model.mjs';
import { isHistory } from './retention.mjs';
import { HISTORY_LIMIT, JobStore } from './store.mjs';
import { estimateQueue } from './estimates.mjs';

const total = (job) => job.speakerCount ?? job.swipeCount ?? job.replyCount ?? 1;
const ACTIVE_LIMIT = 20;
const UNRESOLVED_LIMIT = 40;
const EDIT_LEASE_MS = 90_000;
const GENERATION_TIMEOUT_MS = 3 * 60 * 60 * 1000;
const isActive = (job) => ['waiting', 'running', 'saving'].includes(job.state);

export class Queue {
    constructor(file, services) {
        this.store = new JobStore(file);
        this.store.retention.expire();
        this.services = services;
        this.sessions = new Map();
        this.editors = new Map();
        this.current = null;
        this.busy = false;
        this.closed = false;
        for (const job of this.store.running()) {
            this.store.record({
                ...job,
                state: 'interrupted',
                failure: 'interrupted',
                error: 'Server restarted during generation. Retry when ready.',
            });
        }
        // Cleanup must also run with every browser closed.
        this.cleanup = setInterval(() => {
            try {
                this.store.retention.expire();
            } catch (error) {
                console.error('[chat-queue] Queue cleanup failed', error.code ?? error.name);
            }
        }, 60_000);
        this.cleanup.unref();
        this.kick();
    }

    failureCounts(owner) {
        const codes = {};
        for (const { failure, hold } of this.store.list(owner).jobs) {
            const code = hold ? 'held' : failure;
            if (code) codes[code] = (codes[code] ?? 0) + 1;
        }
        return codes;
    }

    get(owner, id) {
        return this.store.get(owner, id);
    }

    list(owner) {
        const snapshot = this.store.list(owner);
        for (const job of snapshot.jobs) {
            if (this.editors.has(job.id)) job.editing = true;
            if (job.id === this.current?.id) {
                Object.assign(job, this.current.progress);
                if (
                    snapshot.stallWarnings &&
                    job.state === 'running' &&
                    Date.now() - this.current.lastProgress >= 120000
                )
                    job.stalled = true;
            }
            if (job.retryAt) job.retryLimit = snapshot.retryLimit;
        }
        const running = snapshot.jobs.find((j) => j.state === 'running');
        if (running) running.returnIndex = this.store.activeIds(owner).indexOf(running.id);
        return snapshot.jobs.some(isActive) ? estimateQueue(snapshot, this.store.timings(owner)) : snapshot;
    }

    connect(owner, credentials) {
        this.sessions.set(owner, credentials);
        this.kick();
    }

    checkSpace(job) {
        // A retry reuses its existing unresolved slot.
        const other = this.store.list(job.owner).jobs.filter((item) => item.id !== job.id && !isHistory(item));
        const active = other.filter(isActive);
        if (
            active.some(
                (item) =>
                    item.chat === job.chat &&
                    (item.avatar === job.avatar || (item.kind === 'group' && job.kind === 'group'))
            )
        ) {
            throw new Problem('This chat already has a queued message.');
        }
        if (active.length >= ACTIVE_LIMIT)
            throw new Problem('The queue is full. Wait for a reply or cancel an item.');
        if (other.length >= UNRESOLVED_LIMIT)
            throw new Problem('Review or dismiss older items before adding more.');
    }

    add(job) {
        if (this.store.exists(job.id)) {
            const old = this.get(job.owner, job.id);
            if (
                old.avatar !== job.avatar ||
                old.chat !== job.chat ||
                old.message !== job.message ||
                (job.kind === 'group' && JSON.stringify(old.speakers) !== JSON.stringify(job.speakers)) ||
                old.kind !== job.kind ||
                old.swipeCount !== job.swipeCount ||
                old.replyCount !== job.replyCount
            )
                throw new Problem('Request ID already used.');
            return;
        }
        this.checkSpace(job);
        const target = this.services.check(job);
        // A fresh group's first header has no integrity value yet. Another
        // tab will assign its own until SillyTavern or this queue saves it.
        if (job.kind === 'group' && target?.rows && !target.rows[0].chat_metadata.integrity)
            job = { ...job, freshGroupSize: target.rows.length - 1 };
        const seedOffset = job.kind === 'swipe' ? target?.rows?.at(-1)?.swipes?.length || 1 : undefined;
        this.store.record({ ...job, seedOffset, state: 'waiting', created: Date.now() });
        if (job.kind !== 'swipe' && this.store.options(job.owner).rounds)
            this.prioritizeFirstReplies(job.owner, job.id);
        this.kick();
    }

    prioritizeFirstReplies(owner, added) {
        const jobs = this.store.list(owner).jobs.filter((job) => job.state === 'waiting');
        const first = (job) => job.kind !== 'swipe' && !job.savedCount;
        if (added) {
            // Insert only the new item. Keep explicit moves of older jobs intact.
            const [item] = jobs.splice(
                jobs.findIndex((job) => job.id === added),
                1
            );
            jobs.splice(jobs.findLastIndex(first) + 1, 0, item);
        } else {
            jobs.sort((a, b) => Number(first(b)) - Number(first(a)));
        }
        this.store.setOrder(
            owner,
            jobs.map((job) => job.id)
        );
    }

    // An editor holds its place in the user's queue. A lost connection can
    // only delay generation for the duration of one lease.
    edit(owner, { id, action, token, message }) {
        const job = this.get(owner, id);
        if (job.state !== 'waiting' || job.kind || job.generated)
            throw new Problem('Only waiting messages can be edited.');
        let editor = this.editors.get(id);
        if (action === 'begin') {
            if (editor) throw new Problem('This message is already being edited.');
            editSlot(job);
            editor = { token: randomUUID() };
            this.editors.set(id, editor);
        } else if (!editor || token !== editor.token) {
            throw new Problem('The editor expired. Copy your changes and reopen the message.');
        }
        if (action === 'begin' || action === 'renew') {
            clearTimeout(editor.timer);
            editor.timer = setTimeout(() => this.release(id), EDIT_LEASE_MS);
            editor.timer.unref();
            return action === 'begin' ? { token: editor.token, message: job.message } : { ok: true };
        }
        if (action === 'save') {
            this.services.check(job);
            this.store.record(withMessage(job, message));
        } else if (action !== 'discard') throw new Problem('Unknown editor action.', 400);
        this.release(id);
    }

    release(id) {
        clearTimeout(this.editors.get(id)?.timer);
        this.editors.delete(id);
        this.kick();
    }

    markRead(owner, ids) {
        if (!Array.isArray(ids) || ids.length > HISTORY_LIMIT || ids.some((id) => typeof id !== 'string')) {
            throw new Problem('Invalid read request.', 400);
        }
        this.store.markRead(owner, ids);
    }

    move(owner, id, direction, order, target) {
        const ids = this.store.waitingIds(owner);
        const from = ids.indexOf(id);
        const to = direction === 'move' ? ids.indexOf(target) : from + (direction === 'up' ? -1 : 1);
        const stale =
            direction === 'move' &&
            (!Array.isArray(order) ||
                order.length !== ids.length ||
                ids.some((value, index) => value !== order[index]));
        if (from < 0 || !ids[to] || stale) {
            throw new Problem('The queue changed. Check the new order and try again.');
        }
        ids.splice(from, 1);
        ids.splice(to, 0, id);
        this.store.setOrder(owner, ids);
    }

    clearPreview(owner) {
        return this.store
            .list(owner)
            .jobs.filter((job) => !isActive(job))
            .map(({ id, state, expiresAt }) => ({ id, state, expiresAt }));
    }

    clearData(owner, confirmed) {
        const inactive = this.clearPreview(owner);
        // A job may finish, fail or be retried on another device during confirmation.
        if (
            !Array.isArray(confirmed) ||
            confirmed.length !== inactive.length ||
            inactive.some(
                ({ id, state, expiresAt }, i) =>
                    confirmed[i]?.id !== id ||
                    confirmed[i]?.state !== state ||
                    confirmed[i]?.expiresAt !== expiresAt
            )
        ) {
            throw new Problem('The queue changed. Check the items and confirm again.');
        }
        this.store.clearData(
            owner,
            inactive.map((job) => job.id)
        );
        return this.store.retention.summary(owner);
    }

    resize(job, count, previous) {
        if (job.kind === 'group') throw new Problem('Group turns do not support swipes.');
        if (!['running', 'waiting'].includes(job.state) || this.editors.has(job.id) || previous !== total(job))
            throw new Problem('The queue changed. Reopen swipe settings.');
        if (!Number.isInteger(count) || count < 1 || count > 10 || count <= (job.generated ?? 0))
            throw new Problem('Keep finished choices and at least one more generation. Use Stop to finish now.');
        const change =
            job.kind === 'swipe'
                ? { swipeCount: count, message: 'Add ' + count + (count === 1 ? ' swipe' : ' swipes') }
                : { replyCount: count };
        this.store.record({
            ...job,
            ...change,
            generated: job.generated ?? 0,
            alternatives: job.alternatives ?? [],
        });
    }

    retrySelected(owner, body) {
        return retrySelected(this, owner, body);
    }

    action(
        owner,
        id,
        action,
        {
            order,
            target,
            count,
            previous,
            rounds,
            autoRetry,
            resumeAt,
            reliability,
            holdId,
            recoveryId,
            confirmed,
        } = {}
    ) {
        if (
            (action === 'schedule' || (action === 'options' && resumeAt !== undefined && resumeAt !== null)) &&
            (!Number.isSafeInteger(resumeAt) || resumeAt <= Date.now() || resumeAt > 8640000000000000)
        )
            throw new Problem('Choose a future start time.', 400);
        if (action === 'options') {
            if (typeof rounds !== 'boolean' || typeof autoRetry !== 'boolean')
                throw new Problem('Invalid queue options.', 400);
            const wasRounds = this.store.options(owner).rounds;
            this.store.setOptions(owner, rounds, autoRetry, reliability);
            if (rounds && !wasRounds) this.prioritizeFirstReplies(owner);
            if (resumeAt !== undefined) this.store.setPaused(owner, true, resumeAt);
        } else if (['try', 'probe', 'stay'].includes(action)) {
            changeHold(this.store, this.get(owner, id), action, holdId);
        } else if (action === 'schedule') {
            this.store.setPaused(owner, true, resumeAt);
        } else if (action === 'resize') {
            this.resize(this.get(owner, id), count, previous);
        } else if (action === 'next') {
            const job = this.get(owner, id);
            if (job.state !== 'waiting' || this.editors.has(id)) throw new Problem('Choose a waiting job.');
            // Include a running batch so its remaining calls follow this choice.
            this.store.setOrder(owner, [id, ...this.store.activeIds(owner).filter((other) => other !== id)], true);
        } else if (action === 'pause' || action === 'resume') {
            this.store.setPaused(owner, action === 'pause');
        } else if (action === 'clear') {
            this.store.trimHistory(owner, 0);
        } else if (['up', 'down', 'move'].includes(action)) {
            this.move(owner, id, action, order, target);
        } else {
            const job = this.get(owner, id);
            if (action === 'retry' && recoveryId !== undefined) {
                if (!job.recoveryId || recoveryId !== job.recoveryId)
                    throw new Problem('This item changed. Check the queue.');
                if (recoveryKind(job) === 'confirm' && confirmed !== true)
                    throw new Problem('Confirm another generation first.');
            }
            this.updateJob(job, action);
        }
        this.kick();
    }

    updateJob(job, action) {
        const { owner, id, state } = job;
        if (action === 'cancel' && ['waiting', 'running'].includes(state)) {
            if (job.savedCount) {
                this.store.record({
                    ...job,
                    state: 'completed',
                    unread: true,
                    retryAt: undefined,
                    retries: undefined,
                });
            } else if (job.generated) {
                // Stop the remaining calls but keep all checkpointed alternatives.
                this.store.record(this.readyToSave({ ...job, ended: job.alternatives.at(-1).ended }));
            } else this.store.record({ ...job, state: 'cancelled', payload: null, ended: Date.now() });
            if (this.editors.has(id)) this.release(id);
            if (this.current?.id === id) this.current.controller.abort();
            this.store.trimHistory(owner);
        } else if (action === 'dismiss' && !isActive(job)) {
            this.store.dismiss(owner, id);
        } else if (action === 'retry' && ['review', 'failed', 'interrupted'].includes(state)) {
            retryJob(this, job);
        } else {
            throw new Problem('This action is no longer available.');
        }
    }

    nextJob() {
        const now = Date.now();
        this.checkedAt = now;
        this.store.resumeDue(now);
        const editing = new Set();
        const ready = this.store.ready();
        // A move to the front must still respect the connection's retry delay.
        const connectionKey = ({ owner, connection }) => JSON.stringify([owner, connection]);
        const cooling = new Set(ready.filter((item) => item.retryAt > now).map(connectionKey));
        for (const item of ready) {
            if (item.state === 'saving') return item;
            if (!this.sessions.has(item.owner)) continue;
            if (item.holdId) {
                if (item.nextCheck && item.nextCheck <= now) return item;
                continue;
            }
            if (this.editors.has(item.id)) editing.add(item.owner);
            if (!editing.has(item.owner) && !cooling.has(connectionKey(item))) return item;
        }
    }

    // One timer for all accounts, independent of polling and browser tabs.
    armWake() {
        clearTimeout(this.wake);
        if (this.closed) return;
        const now = Date.now();
        const at = this.store.nextWake(this.checkedAt ?? now);
        if (at == null) return;
        this.wake = setTimeout(() => this.kick(), Math.max(1, Math.min(60_000, at - now)));
        this.wake.unref();
    }

    kick() {
        if (this.busy || this.closed) return;
        this.busy = true;
        // Finish the current request (connect + action) before considering work.
        this.work = Promise.resolve().then(() => this.drain());
    }

    async drain() {
        try {
            while (!this.closed) {
                const next = this.nextJob();
                if (!next) break;
                if (next.holdId) await checkConnection(this, next);
                else await this.run(this.get(next.owner, next.id));
            }
            for (const owner of this.sessions.keys()) {
                if (!this.store.hasWaiting(owner)) this.sessions.delete(owner);
            }
        } catch (error) {
            console.error('[chat-queue] Queue storage error', error.code ?? error.name);
        } finally {
            this.busy = false;
            try {
                this.armWake();
            } catch (error) {
                console.error('[chat-queue] Could not schedule worker', error.code ?? error.name);
            }
        }
    }

    async run(job) {
        const options = this.store.options(job.owner);
        if (job.retryAt && (!options.autoRetry || job.retries > options.retryLimit)) {
            // Disabling retries before the timer fires revokes the pending attempt.
            this.store.record({
                ...job,
                state: 'failed',
                ended: Date.now(),
                retryAt: undefined,
                failure: 'busy',
                error: 'Automatic retries are off. Check the connection and retry when ready.',
            });
            return;
        }
        const current = { id: job.id, controller: new AbortController(), progress: {}, lastProgress: Date.now() };
        this.current = current;
        try {
            const ready = job.state === 'saving' ? job : await this.generateReply(job, current);
            if (ready) await this.saveReply(ready);
        } finally {
            this.current = null;
        }
    }

    readyToSave(job) {
        const more = job.incremental && job.generated < total(job);
        return {
            ...job,
            state: 'saving',
            nextIntegrity: randomUUID(),
            groupPayloads: undefined,
            payload: more ? job.payload : null,
        };
    }

    async generateReply(job, current) {
        const { signal } = current.controller;
        const now = Date.now();
        // Once a batch starts, changing settings must not reinterpret its checkpoints.
        const incremental = job.incremental ?? (!job.generated && this.store.options(job.owner).rounds);
        let running = {
            ...job,
            incremental,
            retryAt: undefined,
            state: 'running',
            started: job.generated ? job.started : now,
            stepStarted: now,
        };
        this.store.record(running);
        let result;
        let phase = 'check';
        try {
            this.services.check(running);
            phase = 'generate';
            const payload = job.kind === 'group' ? groupPayload(running) : { ...running.payload };
            // With a fixed seed, repeating the exact same request tends to
            // duplicate the selected answer. Keep each alternative reproducible.
            if ((job.kind === 'swipe' || job.replyCount) && Number.isInteger(payload.seed) && payload.seed >= 0) {
                payload.seed = (payload.seed + job.generated + (job.seedOffset ?? 0)) % 2147483647;
            }
            result = await this.services.generate(
                payload,
                this.sessions.get(running.owner),
                AbortSignal.any([signal, AbortSignal.timeout(GENERATION_TIMEOUT_MS)]),
                (progress) => {
                    if (progress.bytes > (current.progress.bytes ?? 0)) current.lastProgress = Date.now();
                    current.progress = progress;
                }
            );
        } catch (error) {
            if (signal.aborted) return;
            running = this.get(job.owner, job.id);
            handleFailure(this.store, running, classify(error, phase));
            return;
        }
        if (signal.aborted) return;

        // A resize may have arrived while the model was working.
        job = this.get(job.owner, job.id);
        const ended = Date.now();
        const elapsed = Math.max(1, ended - now);
        const completed = {
            ...job,
            retries: undefined,
            recoveries: undefined,
            ended,
            chars: result.reply.length,
            elapsedMs: (job.elapsedMs ?? 0) + elapsed,
        };
        if (job.kind === 'swipe' || job.replyCount || job.kind === 'group') {
            completed.alternatives = [...job.alternatives, { ...result, started: now, ended }];
            completed.generated = (job.savedCount ?? 0) + completed.alternatives.length;
            if (job.replyCount && !job.savedCount) completed.reply = completed.alternatives[0].reply;
            completed.finish = ['length', 'max_tokens'].includes(job.finish) ? job.finish : result.finish;
        } else Object.assign(completed, result);

        // Each model call has its own checkpoint. Return to the scheduler
        // between calls so pausing, cancelling and restarting are safe.
        const more = !job.incremental && completed.generated < total(job);
        // Release each finished speaker's prompt at the same checkpoint as
        // their result. The next speaker's template stays unchanged on retry.
        if (more && job.kind === 'group') {
            const [next, ...rest] = job.groupPayloads;
            completed.payload = next;
            completed.groupPayloads = rest;
        }
        const checkpoint = more ? { ...completed, state: 'waiting', chars: 0 } : this.readyToSave(completed);
        this.store.record(checkpoint);
        try {
            this.store.observe(job.owner, job.model, elapsed);
        } catch (error) {
            console.warn('[chat-queue] Could not update generation timing', error.code ?? error.name);
        }
        if (!more) return checkpoint;
    }

    async saveReply(job) {
        let saved;
        try {
            saved = await this.services.save(job, (checkpoint) => this.store.record(checkpoint));
        } catch (error) {
            const failure = classify(error, 'save');
            this.store.record({ ...job, state: 'review', failure: failure.code, error: failure.message });
            return;
        }
        const savedIntegrity = job.incremental ? saved.integrity : saved;
        if (job.incremental) {
            const { revision } = saved;
            job = {
                ...job,
                savedIntegrity,
                revision,
                savedCount: job.generated ?? 1,
                steps: [...(job.steps ?? []), savedIntegrity],
                reply: undefined,
                reasoning: undefined,
                alternatives: [],
                expectedRevision: undefined,
                nextIntegrity: undefined,
            };
            if (job.savedCount < total(job)) {
                this.store.yieldBatch({ ...job, state: 'waiting', chars: 0 });
                return;
            }
        }
        this.store.record({
            ...job,
            savedIntegrity,
            state: 'completed',
            unread: true,
        });
        this.store.trimHistory(job.owner);
    }

    async close() {
        this.closed = true;
        clearInterval(this.cleanup);
        clearTimeout(this.wake);
        for (const id of this.editors.keys()) this.release(id);
        this.current?.controller.abort();
        await this.work;
        this.sessions.clear();
        this.store.close();
    }
}
