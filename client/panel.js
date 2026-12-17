import { button, el, icon } from './dom.js';
import { bindQueueInput } from './input.js';
import { active, canQueueWithEnter, composer, supportsQueue } from './integration.js';
import { createJobList } from './list.js';
import { label, status } from './state.js';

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
    heading.append(el('strong', '', 'Chat queue'), summary);
    const pause = button('cq-control', 'Pause queue');
    const close = button('cq-icon', 'Close queue', 'xmark');
    header.append(heading, pause, close);

    const { list, render: renderList, cancelDrag } = createJobList(panel, handlers);
    const { setting, updateShortcut } = shortcutSetting(add, handlers.submit);
    const feedback = el('div', 'cq-notice');
    feedback.setAttribute('role', 'status');

    panel.append(header, feedback, list, setting);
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
        if (panel.hidden) toastr.warning(e.message, 'Chat Queue', { escapeHtml: true });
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
        badge.title = 'Chat queue · ' + summary.textContent;
        badge.setAttribute('aria-label', badge.title);
        pause.hidden = offline;
        const verb = paused ? 'Resume' : 'Pause';
        if (pause.textContent !== verb) pause.replaceChildren(icon(paused ? 'play' : 'pause'), verb);
        pause.title = paused ? 'Resume queue' : 'Pause after the current reply';
        pause.setAttribute('aria-label', verb + ' queue');
        add.hidden = !view.hasChat;
        add.disabled = busy || !!mine || offline;
        strip.hidden = !mine;
        if (mine)
            strip.textContent =
                [label[mine.state], status(mine)].filter(Boolean).join(' · ') + '  —  ' + mine.preview;

        pause.onclick = () => handlers.action(paused ? 'resume' : 'pause');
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
