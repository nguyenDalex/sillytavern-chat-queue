import { registerQueueCommands } from './commands.js';
import { editMessage, review } from './dialogs.js';
import {
    active,
    composer,
    context,
    enqueue,
    openChat,
    request,
    swipeTarget,
    syncCurrent,
    watchCurrent,
} from './integration.js';
import { createPanel } from './panel.js';
import { showSetup } from './setup.js';
import { describeQueue, loadedReplyIds, pending } from './state.js';

const POLL_MS = { active: 1200, idle: 6500, hidden: 20000 };

// SillyTavern calls this hook once, after a successful manager installation.
export function onInstall() {
    showSetup();
}

function start() {
    if (document.getElementById('cq-badge')) return;
    let snapshot = { jobs: [], paused: false };
    let offline = true;
    let busy = false;
    let checking = false;
    let revision = 0;
    let timer;

    const panel = createPanel({
        refresh,
        submit,
        addSwipes: (source, count) =>
            perform(async () => {
                accept(await enqueue({ source, count }));
            }),
        action,
        retrySelected: (selection) =>
            perform(async () => {
                const { retryResult, ...next } = await request('retry-selected', selection);
                accept(next);
                return retryResult;
            }, true),
        update: (name, id, options) => action(name, id, options, true),
        open: (job) =>
            perform(async () => {
                await openChat(job);
                panel.close();
                await acknowledge(revision, true);
            }),
        readAll: (ids) => perform(async () => accept(await request('read', { ids }))),
        edit: (job) => perform(() => editMessage(job, { perform, accept })),
        review: (job) => perform(() => review(job)),
    });

    const view = () => describeQueue(snapshot, active(), offline);
    const render = () => panel.render(view(), busy);

    function accept(next) {
        watchCurrent(next.jobs);
        snapshot = next;
        offline = false;
    }

    // User actions take precedence over in-flight list and read responses.
    async function perform(operation, propagate = false) {
        if (busy && propagate) throw new Error('Wait for the current change to finish.');
        if (busy) return;
        busy = true;
        revision++;
        panel.clearFeedback();
        try {
            return await operation();
        } catch (error) {
            if (propagate) throw error;
            panel.warn(error);
        } finally {
            busy = false;
            render();
            schedule();
        }
    }

    function action(action, id, options = {}, inDialog = false) {
        return perform(async () => {
            accept(await request('action', { action, id, ...options }));
            if (!inDialog && action !== 'pause' && action !== 'resume') await syncCurrent(snapshot.jobs);
        }, inDialog);
    }

    function submit({ fromButton = false, groupOptions = false } = {}) {
        if (busy) return;
        if (view().mine) {
            if (snapshot.paused) {
                panel.showPending();
                return;
            }
            panel.warn(
                new Error('One pending job per chat. Open another chat to queue more. Your draft is still here.')
            );
            return;
        }
        if (offline) {
            panel.warn(new Error('The queue is offline. Your draft is still here.'));
            refresh();
            return;
        }
        // Empty Enter stays a no-op. An explicit Queue click can answer a
        // saved user message without adding an empty or duplicate user turn.
        const empty = !composer().value.trim();
        const source = empty && fromButton ? swipeTarget() : undefined;
        if (empty && source?.kind !== 'reply' && !(fromButton && active()?.groupId)) {
            composer().focus();
            return;
        }
        return perform(async () => {
            const next = await enqueue({ source, count: panel.replyCount(), groupOptions });
            if (!next) return;
            accept(next);
            panel.reset();
        });
    }

    async function acknowledge(expected, explicit = false) {
        if (expected !== revision || document.hidden || document.querySelector('dialog[open]')) return;
        if (!explicit && (!document.hasFocus() || panel.isOpen())) return;
        const ids = loadedReplyIds(snapshot.jobs, active(), context().chat);
        if (!ids.length) return;
        const next = await request('read', { ids });
        if (expected === revision) {
            accept(next);
            render();
        }
    }

    function schedule() {
        clearTimeout(timer);
        const watching = panel.isOpen() || snapshot.jobs.some(pending);
        timer = setTimeout(refresh, document.hidden ? POLL_MS.hidden : watching ? POLL_MS.active : POLL_MS.idle);
    }

    async function refresh() {
        if (checking || busy) return;
        checking = true;
        const expected = revision;
        try {
            const next = await request('list').catch(() => null);
            if (expected !== revision) return;
            if (!next) {
                offline = true;
                render();
                return;
            }
            accept(next);
            render();
            await syncCurrent(snapshot.jobs).catch(panel.warn);
            await acknowledge(expected).catch(panel.warn);
        } finally {
            checking = false;
            schedule();
        }
    }

    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh();
    });
    const { eventSource, eventTypes } = context();
    registerQueueCommands(context(), {
        open: panel.open,
        warn: panel.warn,
        info: (summary) => toastr.info(summary, 'SillyTavern Chat Queue', { escapeHtml: true }),
        submit: (kind, text, extra, signal) =>
            perform(async () => {
                const group = active()?.groupId;
                if (group && extra) throw new Error('Swipes are unavailable in group chats.');
                if (view().mine) throw new Error('This chat already has a queued message.');
                const source = kind === 'send' || group ? undefined : swipeTarget();
                if (kind === 'reply' && !group && source?.kind !== 'reply')
                    throw new Error('The last message must be a saved user message.');
                if (kind === 'swipe' && source?.kind !== 'swipe')
                    throw new Error('The last message must be a saved character reply.');
                const count = kind === 'swipe' ? extra : extra + 1;
                const next = await enqueue({ text, count, source, signal });
                if (!next) throw new Error('Queue command cancelled.');
                accept(next);
            }, true),
        control: (command, signal) =>
            perform(async () => {
                // Repeating pause must not erase an existing scheduled start.
                accept(await request('list'));
                if (command === 'status') return view();
                if (!signal?.aborted && snapshot.paused !== (command === 'pause'))
                    accept(await request('action', { action: command }));
            }, true),
    });
    eventSource.on(eventTypes.CHAT_CHANGED, () => {
        panel.updateShortcut();
        render();
        setTimeout(refresh, 250);
    });
    for (const event of [
        eventTypes.MESSAGE_RECEIVED,
        eventTypes.MESSAGE_SENT,
        eventTypes.MESSAGE_DELETED,
        eventTypes.MESSAGE_EDITED,
    ]) {
        eventSource.on(event, render);
    }
    render();
    refresh();
}

jQuery(start);
