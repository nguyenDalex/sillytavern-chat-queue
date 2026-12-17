import { button, el, icon } from './dom.js';
import { bindReordering } from './drag.js';
import { context } from './integration.js';
import { label, pending, preview, status } from './state.js';

function createRow(job, waiting, handlers) {
    const item = el('div', 'cq-row cq-' + job.state);
    item.dataset.id = job.id;
    item.classList.toggle('cq-unread', Boolean(job.unread));
    const open = button('cq-open', 'Open ' + job.label + ' · ' + job.chat + (job.unread ? ' · Unread reply' : ''));
    open.title = [job.chat, preview(job), job.model].join('\n');
    const photo = el('img', 'cq-photo');
    photo.alt = '';
    photo.src = context().getThumbnailUrl('avatar', job.avatar);
    const body = el('span', 'cq-body');
    const title = el('span', 'cq-title');
    title.append(
        el('b', '', job.label),
        el('span', 'cq-state', job.unread ? 'Unread' : job.editing ? 'Editing' : label[job.state])
    );
    const name = job.chat.startsWith(job.label + ' - ') ? job.chat.slice(job.label.length + 3) : job.chat;
    body.append(title, el('span', 'cq-chat', name), el('span', 'cq-preview', preview(job)));
    open.append(photo, body);
    open.onclick = () => handlers.open(job);
    const controls = el('div', 'cq-controls');
    const meta = el('span', 'cq-meta', status(job));
    meta.title = job.model;
    controls.append(meta);
    function control(actionName, tip, glyph, handler) {
        const b = button('cq-icon', tip, glyph);
        b.dataset.key = actionName;
        b.onclick = handler ?? (() => handlers.action(actionName, job.id));
        controls.append(b);
    }
    if (job.state === 'waiting') {
        if (waiting > 1) {
            const grip = el('span', 'cq-grip');
            grip.title = 'Drag to reorder';
            grip.setAttribute('aria-hidden', 'true');
            grip.append(icon('grip-vertical'));
            controls.prepend(grip);
            controls.classList.add('cq-movable');
        }
        if (!job.editing && job.kind !== 'swipe' && !job.generated)
            control('edit', 'Edit queued message', 'pen', () => handlers.edit(job));
        if (job.position > 1) control('up', 'Move up', 'arrow-up');
        if (job.position < waiting) control('down', 'Move down', 'arrow-down');
        control(
            'cancel',
            job.generated
                ? 'Stop and save finished swipes'
                : job.kind === 'swipe'
                  ? 'Cancel swipes'
                  : 'Cancel message',
            'xmark'
        );
    }
    if (job.state === 'running')
        control('cancel', job.generated ? 'Stop and save finished swipes' : 'Stop generation', 'stop');
    if (job.unread) control('read', 'Mark as read', 'check', () => handlers.read(job));
    if (job.error || job.state === 'cancelled')
        control('detail', 'View message and result', 'file-lines', () => handlers.review(job));
    if (job.error) control('retry', job.hasReply ? 'Retry save' : 'Retry generation', 'rotate-right');
    if (!pending(job))
        control('dismiss', 'Dismiss item', 'xmark', () => {
            if (!job.error || confirm('Dismiss this item and discard any unsaved text?'))
                handlers.action('dismiss', job.id);
        });
    item.append(open);
    if (job.error) item.append(el('div', 'cq-problem', job.error));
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
                ? 'Check the SillyTavern Chat Queue server plugin.'
                : 'Type a message in a character chat and select Queue.'
        )
    );
    return empty;
}

function appendHistoryHeading(fragment, history, onClear) {
    const bar = el('div', 'cq-section', 'Queue history');
    const clear = button('cq-link', 'Clear history', null, 'Clear history');
    clear.title = 'Remove saved and cancelled entries from this list. Your chats stay intact.';
    clear.setAttribute('aria-describedby', 'cq-clear-hint');
    clear.onclick = onClear;
    bar.append(clear);
    const note = el(
        'div',
        'cq-help',
        history.some((j) => j.state === 'cancelled')
            ? 'Clearing removes these entries and cancelled drafts. Your chats and saved messages stay intact.'
            : 'Clearing this list keeps all chats and saved messages.'
    );
    note.id = 'cq-clear-hint';
    fragment.append(bar, note);
}

// Progress changes every poll. Keep controls, focus, and pointer capture alive
// until a row's content, order, or available actions actually change.
function signature({ offline, live, needs, history }) {
    if (offline) return 'offline';
    return JSON.stringify(
        [...live, ...needs, ...history].map((job) => [
            job.id,
            job.state,
            job.error,
            job.finish,
            job.editing,
            job.unread,
            job.preview,
            job.hasReply,
            job.generated,
        ])
    );
}

export function createJobList(panel, handlers) {
    const list = el('div', 'cq-list');
    const cancelDrag = bindReordering(panel, list, (id, target, order) =>
        handlers.action('move', id, { target, order })
    );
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
        cancelDrag();
        progress.clear();
        const scroll = list.scrollTop;
        const fragment = document.createDocumentFragment();
        const { offline, live, needs, waiting, history } = view;
        if (offline || !(live.length || needs.length || history.length)) {
            fragment.append(emptyState(offline));
        } else {
            if (waiting > 1)
                fragment.append(
                    el('div', 'cq-help cq-order', 'Drag the grip or use ↑ and ↓ to reorder messages.')
                );
            for (const job of [...live, ...needs]) appendRow(fragment, job, waiting);
            if (history.length) {
                appendHistoryHeading(fragment, history, () => handlers.action('clear'));
                for (const job of history) appendRow(fragment, job, waiting);
            }
        }
        list.replaceChildren(fragment);
        list.scrollTop = scroll;
        previous = key;
    }
    return { list, render, cancelDrag };
}
