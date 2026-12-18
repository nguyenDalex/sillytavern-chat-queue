import { randomUUID } from 'node:crypto';
import { Problem } from './chat.mjs';
import { editSlot, withMessage } from './model.mjs';
import { isHistory } from './retention.mjs';
import { HISTORY_LIMIT, JobStore } from './store.mjs';
import { estimateQueue } from './estimates.mjs';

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

    get(owner, id) {
        return this.store.get(owner, id);
    }

    list(owner) {
        const snapshot = this.store.list(owner);
        for (const job of snapshot.jobs) {
            if (this.editors.has(job.id)) job.editing = true;
            if (job.id === this.current?.id) Object.assign(job, this.current.progress);
        }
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
        if (active.some((item) => item.chat === job.chat && item.avatar === job.avatar)) {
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
                old.kind !== job.kind ||
                old.swipeCount !== job.swipeCount ||
                old.replyCount !== job.replyCount
            )
                throw new Problem('Request ID already used.');
            return;
        }
        this.checkSpace(job);
        const target = this.services.check(job);
        const seedOffset = job.kind === 'swipe' ? target?.rows?.at(-1)?.swipes?.length || 1 : undefined;
        this.store.record({ ...job, seedOffset, state: 'waiting', created: Date.now() });
        this.kick();
    }

    // An editor holds its place in the user's queue. A lost connection can
    // only delay generation for the duration of one lease.
    edit(owner, { id, action, token, message }) {
        const job = this.get(owner, id);
        if (job.state !== 'waiting' || job.kind === 'swipe' || job.generated)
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

    action(owner, id, action, { order, target } = {}) {
        if (action === 'pause' || action === 'resume') {
            this.store.setPaused(owner, action === 'pause');
        } else if (action === 'clear') {
            this.store.trimHistory(owner, 0);
        } else if (['up', 'down', 'move'].includes(action)) {
            this.move(owner, id, action, order, target);
        } else {
            this.updateJob(this.get(owner, id), action);
        }
        this.kick();
    }

    updateJob(job, action) {
        const { owner, id, state } = job;
        if (action === 'cancel' && ['waiting', 'running'].includes(state)) {
            if (job.generated) {
                // Stop the remaining calls but keep all checkpointed alternatives.
                this.store.record(this.readyToSave({ ...job, ended: job.alternatives.at(-1).ended }));
            } else this.store.record({ ...job, state: 'cancelled', payload: null, ended: Date.now() });
            if (this.editors.has(id)) this.release(id);
            if (this.current?.id === id) this.current.controller.abort();
            this.store.trimHistory(owner);
        } else if (action === 'dismiss' && !isActive(job)) {
            this.store.dismiss(owner, id);
        } else if (action === 'retry' && ['review', 'failed', 'interrupted'].includes(state)) {
            this.checkSpace(job);
            this.services.check(job);
            this.store.record({ ...job, state: state === 'review' ? 'saving' : 'waiting', error: null });
        } else {
            throw new Problem('This action is no longer available.');
        }
    }

    nextJob() {
        const blocked = new Set();
        for (const item of this.store.ready()) {
            // Saving a finished reply requires neither a session nor an unpaused queue.
            if (item.state === 'saving') return item;
            if (this.editors.has(item.id)) blocked.add(item.owner);
            if (!blocked.has(item.owner) && this.sessions.has(item.owner)) return item;
        }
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
                await this.run(this.get(next.owner, next.id));
            }
            for (const owner of this.sessions.keys()) {
                if (!this.store.hasWaiting(owner)) this.sessions.delete(owner);
            }
        } catch (error) {
            console.error('[chat-queue] Queue storage error', error.code ?? error.name);
        } finally {
            this.busy = false;
        }
    }

    async run(job) {
        const current = { id: job.id, controller: new AbortController(), progress: {} };
        this.current = current;
        try {
            const ready = job.state === 'saving' ? job : await this.generateReply(job, current);
            if (ready) await this.saveReply(ready);
        } finally {
            this.current = null;
        }
    }

    readyToSave(job) {
        return { ...job, state: 'saving', nextIntegrity: randomUUID(), payload: null };
    }

    async generateReply(job, current) {
        const { signal } = current.controller;
        const now = Date.now();
        const running = { ...job, state: 'running', started: job.generated ? job.started : now, stepStarted: now };
        this.store.record(running);
        let result;
        try {
            this.services.check(running);
            const payload = { ...running.payload };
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
                    current.progress = progress;
                }
            );
        } catch (error) {
            if (signal.aborted) return;
            const message =
                error instanceof Problem
                    ? error.message
                    : 'Could not reach the model or read its response. Check the connection and retry.';
            this.store.record({ ...running, state: 'failed', ended: Date.now(), error: message });
            return;
        }
        if (signal.aborted) return;

        const ended = Date.now();
        const elapsed = Math.max(1, ended - now);
        const completed = {
            ...running,
            ended,
            chars: result.reply.length,
            elapsedMs: (job.elapsedMs ?? 0) + elapsed,
        };
        if (job.kind === 'swipe' || job.replyCount) {
            completed.alternatives = [...job.alternatives, { ...result, started: now, ended }];
            completed.generated = completed.alternatives.length;
            if (job.replyCount) completed.reply = completed.alternatives[0].reply;
            completed.finish = ['length', 'max_tokens'].includes(job.finish) ? job.finish : result.finish;
        } else Object.assign(completed, result);

        // Each model call has its own checkpoint. Return to the scheduler
        // between swipes so pausing, cancelling and restarting are safe.
        const more = completed.generated < (job.swipeCount ?? job.replyCount);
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
        let savedIntegrity;
        try {
            savedIntegrity = await this.services.save(job);
        } catch (error) {
            const message =
                error instanceof Problem
                    ? error.message
                    : 'Could not verify the chat save. Your reply is available here.';
            this.store.record({ ...job, state: 'review', error: message });
            return;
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
        for (const id of this.editors.keys()) this.release(id);
        this.current?.controller.abort();
        await this.work;
        this.sessions.clear();
        this.store.close();
    }
}
