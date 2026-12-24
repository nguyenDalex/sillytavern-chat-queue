import { queueOptions } from './queue-options.js';
import { createSchedule } from './schedule.js';
import { createQueueButton } from './swipe-options.js';
import { actionButton, button, el, icon, iconButton } from './dom.js';
import { readHealth } from './health.js';
import { createUpdateNotice } from './updates.js';
import { bindQueueInput } from './input.js';
import { active, canQueueWithEnter, composer, supportsQueue, swipeTarget } from './integration.js';
import { autoModeOn, turnOffAutoMode } from './groups.js';
import { createJobList } from './list.js';
import { composerStatus } from './state.js';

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
    const field = composer();
    const originalHint = field.getAttribute('enterkeyhint');
    // Until the first successful poll, leave SillyTavern's native input alone.
    // After that, a transient outage must never redirect a queued draft to Send.
    let connectedOnce = false;
    function updateButton() {
        const reply = !field.value.trim() && swipeTarget()?.kind === 'reply';
        const next = !field.value.trim() && active()?.groupId;
        const title = next
            ? 'Queue next group reply'
            : reply
              ? 'Queue reply to last saved message'
              : 'Queue message';
        add.title = next
            ? 'Queue next group reply · Use the arrow for more'
            : !reply && connectedOnce && toggleEnter.checked
              ? title + ' (Enter)'
              : title;
        add.setAttribute('aria-label', title);
    }
    function updateShortcut() {
        const on = connectedOnce && toggleEnter.checked;
        setting.title = on ? 'Shift+Enter adds a line' : 'Use the Queue button';
        updateButton();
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
    setting.append(toggleEnter, el('span', '', 'Queue with Enter'));

    updateShortcut();
    field.addEventListener('focus', updateShortcut);
    field.addEventListener('input', updateButton);
    bindQueueInput(field, () => connectedOnce && toggleEnter.checked && canQueueWithEnter(), submit);
    function setOffline(offline) {
        setting.hidden = offline;
        if (!offline && !connectedOnce) {
            connectedOnce = true;
            updateShortcut();
        }
    }
    return { setting, updateShortcut, setOffline, updateButton };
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
    // Let the active theme size our slot like its other toolbar items.
    const slot = el('div', 'drawer cq-slot');
    slot.append(badge);
    document.getElementById('top-settings-holder').append(slot);
    const queueButton = createQueueButton(handlers, composer());
    const { add } = queueButton;
    const strip = button('cq-strip', 'View queued message');
    const auto = button(
        'cq-strip cq-auto',
        'Turn off Auto Mode to use the queue',
        null,
        'Auto Mode is on · Turn off to queue'
    );
    auto.hidden = true;
    document.getElementById('send_form').prepend(auto, strip);
    const updateAuto = () => {
        auto.hidden = !active()?.groupId || !autoModeOn();
    };
    // Native SillyTavern also switches Auto Mode off on composer keyup.
    document.getElementById('rm_group_automode')?.addEventListener('input', updateAuto);
    composer().addEventListener('keyup', updateAuto);
    auto.onclick = () => {
        try {
            turnOffAutoMode();
            updateAuto();
        } catch (error) {
            warn(error);
        }
    };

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
    const pause = actionButton('Pause', { title: 'Pause queue', glyph: 'pause' });
    const close = iconButton('Close queue', 'xmark');
    const schedule = createSchedule(pause, handlers.update);
    header.append(heading, schedule.group, close);

    const { list, render: renderList, cancelDrag, hideTip } = createJobList(panel, handlers);
    const { setting, updateShortcut, setOffline, updateButton } = shortcutSetting(add, handlers.submit);
    const feedback = el('div', 'cq-notice');
    feedback.setAttribute('role', 'status');

    const footer = el('div', 'cq-footer');
    const options = button('cq-link', 'Queue options', 'sliders', 'Options');
    footer.append(setting, options);
    let updateTitle;
    let queueAlert = false;
    function updateBadge() {
        badge.classList.toggle('cq-alert', queueAlert || !!updateTitle);
        badge.title = ['Chat queue', updateTitle, summary.textContent, eta.textContent]
            .filter(Boolean)
            .join(' · ');
        badge.setAttribute('aria-label', badge.title);
    }
    const notice = createUpdateNotice((title) => {
        updateTitle = title;
        updateBadge();
    });
    panel.append(header, notice, feedback, list, footer);
    readHealth();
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
        schedule.position();
    }
    panel.addEventListener('scroll', schedule.position);
    function toggle(show) {
        if (!show) {
            feedback.textContent = '';
            schedule.close();
            cancelDrag();
            hideTip();
        }
        panel.hidden = !show;
        badge.setAttribute('aria-expanded', String(show));
        if (show) {
            position();
            readHealth();
            handlers.refresh();
        }
    }
    const warn = (e) => {
        feedback.textContent = e.message;
        if (panel.hidden) toastr.warning(e.message, 'SillyTavern Chat Queue', { escapeHtml: true });
    };

    function render(view, busy) {
        const { offline, paused, live, running, unread, needs, complete, mine } = view;
        setOffline(offline);
        updateButton();
        updateAuto();
        options.onclick = () => queueOptions(view, handlers.update, handlers.refresh);
        options.classList.toggle('cq-configured', Boolean(view.rounds || view.autoRetry));
        unreadDot.hidden = !unread || offline;
        count.textContent = offline ? '!' : String(live.length);
        badge.classList.toggle('cq-on', live.length > 0);
        badge.classList.toggle('cq-busy', !!running);
        queueAlert = !!needs.length || offline || live.some((j) => j.hold || j.stalled);

        summary.classList.toggle('cq-done', complete);
        if (summary.textContent !== view.summary) summary.textContent = view.summary;
        if (eta.textContent !== view.eta) eta.textContent = view.eta;
        updateBadge();
        const verb = paused ? 'Resume' : 'Pause';
        if (pause.textContent !== verb) pause.replaceChildren(icon(paused ? 'play' : 'pause'), verb);
        pause.title = paused
            ? 'Start waiting jobs'
            : 'Finish the current generation and hold new jobs until Resume';
        pause.setAttribute('aria-label', verb + ' queue');
        schedule.render(view);
        queueButton.render(view.hasChat && !offline, busy || !!mine, view.isGroup);
        const message = composerStatus(view);
        strip.hidden = !message;
        strip.textContent = message;
        strip.classList.toggle('cq-held', paused && !offline);
        strip.title = mine ? 'One pending job per chat. Open the queue for details.' : 'Open the queue to resume';
        strip.setAttribute('aria-label', message + ' · Open queue');

        pause.onclick = () => handlers.action(paused ? 'resume' : 'pause');
        renderList(view);
    }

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
                if (schedule.isOpen()) {
                    e.preventDefault();
                    e.stopPropagation();
                    schedule.close(true);
                    return;
                }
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
        replyCount: queueButton.replyCount,
        warn,
        updateShortcut,
        isOpen: () => !panel.hidden,
        showPending: () => {
            feedback.textContent = 'One pending job per chat. Your draft is still here.';
            toggle(true);
        },
        clearFeedback: () => {
            feedback.textContent = '';
        },
        close: () => toggle(false),
        reset: () => {
            queueButton.close();
            toggle(false);
            panel.scrollTop = 0;
            list.scrollTop = 0;
        },
    };
}
