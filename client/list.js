import { appendProtection, appendRecoveryHeading, retryOne } from './recovery.js';
import { changeSwipes } from './queue-options.js';
import { actionButton, button, el, icon, iconButton } from './dom.js';
import { bindTooltips } from './tooltips.js';
import { bindReordering } from './drag.js';
import { context } from './integration.js';
import { showSetup } from './setup.js';
import { recoveryNotice, label, pending, preview, status } from './state.js';

function avatar(job) {
    if (job.kind === 'group') {
        const photo = el('span', 'cq-photo cq-group-photo');
        photo.append(icon('users'));
        return photo;
    }
    const photo = el('img', 'cq-photo');
    photo.alt = '';
    photo.src = context().getThumbnailUrl('avatar', job.avatar);
    return photo;
}

function createRow(job, waiting, handlers) {
    const item = el('div', 'cq-row cq-' + job.state);
    item.dataset.id = job.id;
    item.classList.toggle('cq-unread', Boolean(job.unread));
    const saved = job.state === 'completed';
    const group = job.kind === 'group';
    const unread = group && job.generated > 1 ? 'Unread replies' : 'Unread reply';
    const state = job.unread ? unread : job.editing ? 'Editing' : label[job.state];
    const location = (group ? 'group chat ' : '') + job.label + ' · ' + job.chat;
    const summary = preview(job);
    const open = button('cq-open', 'Open ' + location + ' · ' + state);
    open.title = [group ? location : job.chat, summary, job.model].filter(Boolean).join('\n');
    const body = el('span', 'cq-body');
    const title = el('span', 'cq-title');
    title.append(el('b', '', job.label));
    if (!saved) title.append(el('span', 'cq-state', state));
    const name = job.chat.startsWith(job.label + ' - ') ? job.chat.slice(job.label.length + 3) : job.chat;
    body.append(title, el('span', 'cq-chat', name));
    if (summary) body.append(el('span', 'cq-preview', summary));
    open.append(avatar(job), body);
    open.onclick = () => handlers.open(job);
    const controls = el('div', 'cq-controls');
    const meta = el('span', 'cq-meta', status(job));
    meta.title = job.model;
    if (saved) title.append(meta);
    else controls.append(meta);
    function control(actionName, tip, glyph, handler) {
        const b = iconButton(tip, glyph);
        b.dataset.key = actionName;
        b.onclick =
            handler ??
            (() => {
                if (
                    actionName === 'cancel' &&
                    !job.generated &&
                    job.kind !== 'swipe' &&
                    job.kind !== 'reply' &&
                    !confirm('Cancel this message? The queued draft will be permanently discarded.')
                )
                    return;
                handlers.action(actionName, job.id);
            });
        controls.append(b);
        return b;
    }
    const stop = group ? 'Stop and save finished replies' : 'Stop and save finished swipes';
    if (!group && ['waiting', 'running'].includes(job.state) && !job.editing && (job.generated ?? 0) < 9)
        control('resize', 'Adjust swipes', 'layer-group', () => changeSwipes(job, handlers.update));
    if (job.state === 'waiting') {
        if (waiting > 1) {
            const grip = el('span', 'cq-grip');
            grip.title = 'Drag to reorder';
            grip.setAttribute('aria-hidden', 'true');
            grip.append(icon('grip-vertical'));
            controls.prepend(grip);
            controls.classList.add('cq-movable');
        }
        if (!group && !job.editing && job.kind !== 'swipe' && job.kind !== 'reply' && !job.generated)
            control('edit', 'Edit queued message', 'pen', () => handlers.edit(job));
        if (!job.editing && (job.position > 1 || job.canPrioritize)) control('next', 'Generate next', 'angles-up');
        if (job.position > 1) control('up', 'Move up', 'arrow-up');
        if (job.position < waiting) control('down', 'Move down', 'arrow-down');
        control(
            'cancel',
            job.generated
                ? stop
                : job.kind === 'swipe'
                  ? 'Cancel swipes'
                  : job.kind === 'reply'
                    ? 'Cancel reply'
                    : 'Cancel message',
            'xmark'
        );
    }
    if (job.state === 'running') control('cancel', job.generated ? stop : 'Stop generation', 'stop');
    if (job.error || (job.state === 'cancelled' && job.preview))
        control('detail', 'View message and result', 'file-lines', () => handlers.review(job));
    if (job.error && (job.recovery !== 'blocked' || job.failure === 'chat'))
        control('retry', job.state === 'review' ? 'Retry save' : 'Retry generation', 'rotate-right', () =>
            retryOne(job, handlers)
        );
    if (!pending(job)) {
        const dismiss = control('dismiss', 'Dismiss from queue', 'xmark', () => {
            if (!job.error || confirm('Dismiss this item and discard any unsaved text?'))
                handlers.action('dismiss', job.id);
        });
        dismiss.removeAttribute('title');
        dismiss.dataset.tip = 'Dismiss from queue';
    }
    item.append(open);
    if (saved && job.unread) {
        // A sibling of the chat button so hovering the badge never highlights the row.
        const badge = el('span', 'cq-result');
        badge.dataset.tip = state;
        badge.setAttribute('aria-hidden', 'true');
        item.append(badge);
    }
    if (job.savedCount && pending(job))
        item.append(
            el(
                'div',
                'cq-saved-count',
                job.savedCount === 1 && !job.kind ? 'First reply saved' : job.savedCount + ' saved'
            )
        );
    if (job.stalled)
        item.append(el('div', 'cq-problem', 'No response data for 2 minutes. Still waiting for the model.'));
    if (job.error) item.append(el('div', 'cq-problem', recoveryNotice(job)));
    item.append(controls);
    return { item, meta };
}

function emptyState(offline) {
    const empty = el('div', 'cq-empty');
    empty.append(
        icon(offline ? 'plug-circle-xmark' : 'layer-group'),
        el('b', '', offline ? 'Queue offline' : 'Your queue is empty'),
        el(
            'span',
            '',
            offline
                ? 'Check the server plugin or finish setting up Chat Queue.'
                : 'Type a message in a character or group chat and select Queue.'
        )
    );
    if (offline) {
        const setup = actionButton('Set up server plugin');
        setup.onclick = showSetup;
        empty.append(setup);
    }
    return empty;
}

function appendHistoryHeading(fragment, history, handlers) {
    const bar = el('div', 'cq-section', 'History');
    const actions = el('div', 'cq-history-actions');
    const ids = history.filter((job) => job.state === 'completed' && job.unread).map((job) => job.id);
    if (ids.length) {
        const read = button('cq-link cq-read-all', 'Mark all read', null, 'Mark all read');
        read.onclick = () => handlers.readAll(ids);
        actions.append(read);
    }
    const clear = button('cq-link', 'Clear history', null, 'Clear history');
    clear.onclick = () => handlers.action('clear');
    const info = iconButton('What does Clear history remove?', 'circle-info');
    info.removeAttribute('title');
    info.dataset.tip =
        'Completed replies are saved in their original chats. A blue dot means unread. ' +
        'Clearing history removes only these entries. Chats and pending jobs stay intact.';
    actions.append(clear, info);
    bar.append(actions);
    fragment.append(bar);
}

// Progress changes every poll. Keep controls, focus, and pointer capture alive
// until a row's content, order, or available actions actually change.
function signature({ offline, live, needs, history, paused }) {
    if (offline) return 'offline';
    return JSON.stringify(
        [...live, ...needs, ...history].map((job) => [
            job.id,
            job.state,
            job.error,
            job.expiresAt,
            job.finish,
            job.editing,
            job.unread,
            job.preview,
            job.hasReply,
            job.generated,
            job.canPrioritize,
            job.replyCount,
            job.swipeCount,
            job.savedCount,
            job.retryAt,
            job.stalled,
            job.recoveryId,
            job.hold && [paused, job.hold.id, job.hold.next > Date.now(), job.hold.until > Date.now()],
        ])
    );
}

export function createJobList(panel, handlers) {
    const list = el('div', 'cq-list');
    const cancelDrag = bindReordering(panel, list, (id, target, order) =>
        handlers.action('move', id, { target, order })
    );
    const hideTip = bindTooltips(panel);
    const progress = new Map();
    let previous;
    function appendRow(fragment, job, waiting) {
        const { item, meta } = createRow(job, waiting, handlers);
        if (pending(job)) progress.set(job.id, meta);
        fragment.append(item);
    }
    function render(view) {
        const key = signature(view);
        if (previous === key) {
            for (const job of view.live) {
                const meta = progress.get(job.id);
                if (meta) meta.textContent = status(job);
            }
            return;
        }
        hideTip();
        cancelDrag();
        progress.clear();
        const scroll = list.scrollTop;
        const fragment = document.createDocumentFragment();
        const { offline, live, needs, waiting, history } = view;
        if (offline || !(live.length || needs.length || history.length)) {
            fragment.append(emptyState(offline));
        } else {
            appendProtection(fragment, view, handlers);
            if (waiting > 1)
                fragment.append(el('div', 'cq-help cq-order', 'Drag to reorder. Use ⇈ to generate next.'));
            for (const job of live) appendRow(fragment, job, waiting);
            if (needs.length) appendRecoveryHeading(fragment, needs, handlers);
            for (const job of needs) appendRow(fragment, job, waiting);
            if (history.length) {
                appendHistoryHeading(fragment, history, handlers);
                for (const job of history) appendRow(fragment, job, waiting);
            }
        }
        list.replaceChildren(fragment);
        list.scrollTop = scroll;
        previous = key;
    }
    return { list, render, cancelDrag, hideTip };
}
