import { button, el, icon } from './dom.js';
import { bindQueueInput } from './input.js';
import { active, canQueueWithEnter, composer, supportsQueue, swipeTarget } from './integration.js';
import { createJobList } from './list.js';
import { label, preview, status } from './state.js';

function swipeControls(submit) {
    const row = el('div', 'cq-swipes');
    const caption = el('div', 'cq-swipe-caption');
    const hint = el('small', '');
    caption.append(el('strong', '', 'Last reply'), hint);
    const count = el('select', 'cq-swipe-count');
    count.setAttribute('aria-label', 'Number of extra swipes');
    const preference = 'chat-queue.swipes.v1';
    for (let i = 1; i <= 10; i++) count.add(new Option(String(i), String(i)));
    count.value = '3';
    try {
        const value = localStorage.getItem(preference);
        if (value && Array.from(count.options).some((option) => option.value === value)) count.value = value;
    } catch {
        /* private browser */
    }
    count.onchange = () => {
        try {
            localStorage.setItem(preference, count.value);
        } catch {
            /* session only */
        }
    };
    const add = button('cq-control cq-more', 'Add swipes', 'plus', 'Add swipes');
    add.title = 'Queue alternatives for the last reply and keep the current selection';
    add.onclick = () => submit(Number(count.value));
    row.append(caption, count, add);
    function render(view, busy) {
        const target = swipeTarget();
        row.hidden = !target || view.offline;
        if (!target) return;
        count.disabled = add.disabled = busy || !!view.mine;
        const note = view.mine
            ? 'Chat already queued'
            : target.choices + (target.choices === 1 ? ' choice' : ' choices') + ' · ' + target.label;
        if (hint.textContent !== note) hint.textContent = note;
    }
    return { row, render };
}

function shortcutSetting(add, submit) {
    const setting = el('label', 'cq-enter');
    const toggleEnter = el('input', '');
    toggleEnter.type = 'checkbox';
    toggleEnter.checked = true;
    const preference = 'chat-queue.enter.v1';
    try {
        toggleEnter.checked = localStorage.getItem(preference) !== 'off';
    } catch {
        /* private browser */
    }
    const hint = el('small', '');
    const field = composer();
    const originalHint = field.getAttribute('enterkeyhint');
    function updateShortcut() {
        const on = toggleEnter.checked;
        hint.textContent = on ? 'Shift+Enter adds a line' : 'Use the Queue button';
        add.title = on ? 'Queue message (Enter)' : 'Queue message';
        if (on && active() && supportsQueue()) {
            field.setAttribute('enterkeyhint', 'send');
        } else if (originalHint === null) field.removeAttribute('enterkeyhint');
        else field.setAttribute('enterkeyhint', originalHint);
    }
    toggleEnter.onchange = () => {
        try {
            localStorage.setItem(preference, toggleEnter.checked ? 'on' : 'off');
        } catch {
            /* session only */
        }
        updateShortcut();
    };
    setting.append(toggleEnter, el('span', '', 'Queue with Enter'), hint);

    updateShortcut();
    field.addEventListener('focus', updateShortcut);
    bindQueueInput(field, () => toggleEnter.checked && canQueueWithEnter(), submit);
    return { setting, updateShortcut };
}

export function createPanel(handlers) {
    const badge = button('cq-badge', 'Open chat queue');
    badge.id = 'cq-badge';
    badge.setAttribute('aria-expanded', 'false');
    badge.setAttribute('aria-controls', 'cq-menu');
    const count = el('span', 'cq-count', '0');
    badge.append(count);
    const unreadDot = el('span', 'cq-unread-dot');
    unreadDot.hidden = true;
    badge.append(unreadDot);
    const slot = el('div', 'cq-slot');
    slot.append(badge);
    document.getElementById('top-settings-holder').append(slot);
    const add = button('cq-add', 'Queue message', 'layer-group', 'Queue');
    add.id = 'cq-add';
    document.getElementById('rightSendForm').prepend(add);
    const replies = el('select', 'cq-replies');
    replies.id = 'cq-replies';
    replies.setAttribute('aria-label', 'Replies for new message, including the first reply');
    replies.title = 'Total reply choices for the next queued message';
    for (let i = 1; i <= 10; i++) replies.add(new Option(i + (i === 1 ? ' reply' : ' replies'), String(i)));
    try {
        replies.value = localStorage.getItem('chat-queue.replies.v1') || '1';
    } catch {
        /* private browser */
    }
    if (!replies.value) replies.value = '1';
    replies.onchange = () => {
        try {
            localStorage.setItem('chat-queue.replies.v1', replies.value);
        } catch {
            /* session only */
        }
    };
    document.getElementById('rightSendForm').prepend(replies);
    const strip = button('cq-strip', 'View queued message');
    document.getElementById('send_form').prepend(strip);

    const panel = el('section', 'cq-panel');
    panel.id = 'cq-menu';
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Chat queue');
    const header = el('div', 'cq-head');
    const heading = el('div', 'cq-heading');
    const summary = el('div', 'cq-summary');
    summary.setAttribute('role', 'status');
    const eta = el('div', 'cq-eta');
    heading.append(el('strong', '', 'Chat queue'), summary, eta);
    const pause = button('cq-control', 'Pause queue');
    const close = button('cq-icon', 'Close queue', 'xmark');
    header.append(heading, pause, close);

    const { list, render: renderList, cancelDrag } = createJobList(panel, handlers);
    const { setting, updateShortcut } = shortcutSetting(add, handlers.submit);
    const feedback = el('div', 'cq-notice');
    feedback.setAttribute('role', 'status');

    const swipes = swipeControls(handlers.addSwipes);
    panel.append(header, feedback, swipes.row, list, setting);
    document.body.append(panel);
    function position() {
        if (panel.hidden) return;
        const r = badge.getBoundingClientRect();
        const viewport = window.visualViewport;
        const top = Math.max(Math.round(r.bottom + 9), (viewport?.offsetTop ?? 0) + 6);
        panel.style.top = top + 'px';
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
        panel.classList.toggle('cq-short', bottom - top < 370);
        panel.style.setProperty('--cq-available', Math.max(0, bottom - top - 8) + 'px');
        panel.style.right =
            Math.max(8, Math.min(window.innerWidth - panel.offsetWidth - 8, window.innerWidth - r.right - 5)) +
            'px';
    }
    function toggle(show) {
        if (!show) cancelDrag();
        panel.hidden = !show;
        badge.setAttribute('aria-expanded', String(show));
        if (show) {
            position();
            handlers.refresh();
        }
    }
    const warn = (e) => {
        feedback.textContent = e.message;
        if (panel.hidden) toastr.warning(e.message, 'SillyTavern Chat Queue', { escapeHtml: true });
    };

    function render(view, busy) {
        const { offline, paused, live, running, unread, needs, complete, mine } = view;
        unreadDot.hidden = !unread || offline;
        count.textContent = offline ? '!' : String(live.length);
        badge.classList.toggle('cq-on', live.length > 0);
        badge.classList.toggle('cq-busy', !!running);
        badge.classList.toggle('cq-alert', !!needs.length || offline);

        summary.classList.toggle('cq-done', complete);
        if (summary.textContent !== view.summary) summary.textContent = view.summary;
        if (eta.textContent !== view.eta) eta.textContent = view.eta;
        badge.title = ['Chat queue', summary.textContent, view.eta].filter(Boolean).join(' · ');
        badge.setAttribute('aria-label', badge.title);
        pause.hidden = offline;
        const verb = paused ? 'Resume' : 'Pause';
        if (pause.textContent !== verb) pause.replaceChildren(icon(paused ? 'play' : 'pause'), verb);
        pause.title = paused ? 'Resume queue' : 'Pause after the current reply';
        pause.setAttribute('aria-label', verb + ' queue');
        add.hidden = !view.hasChat;
        replies.hidden = !view.hasChat;
        replies.disabled = busy || !!mine || offline;
        add.disabled = busy || !!mine || offline;
        strip.hidden = !mine;
        if (mine)
            strip.textContent =
                [label[mine.state], status(mine)].filter(Boolean).join(' · ') + '  —  ' + preview(mine);

        pause.onclick = () => handlers.action(paused ? 'resume' : 'pause');
        swipes.render(view, busy);
        renderList(view);
    }

    add.onclick = handlers.submit;
    badge.onclick = strip.onclick = () => toggle(panel.hidden);
    close.onclick = () => {
        toggle(false);
        badge.focus();
    };

    document.addEventListener(
        'pointerdown',
        (e) => {
            if (
                !panel.hidden &&
                !panel.contains(e.target) &&
                !slot.contains(e.target) &&
                !strip.contains(e.target) &&
                !e.target.closest('.cq-review')
            )
                toggle(false);
        },
        true
    );
    document.addEventListener(
        'keydown',
        (e) => {
            if (e.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) {
                toggle(false);
                badge.focus();
            }
        },
        true
    );
    window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);

    return {
        render,
        replyCount: () => Number(replies.value),
        warn,
        updateShortcut,
        isOpen: () => !panel.hidden,
        clearFeedback: () => {
            feedback.textContent = '';
        },
        close: () => toggle(false),
        reset: () => {
            toggle(false);
            panel.scrollTop = 0;
            list.scrollTop = 0;
        },
    };
}
