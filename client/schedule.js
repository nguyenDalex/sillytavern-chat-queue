import { actionButton, button, el, formActions } from './dom.js';
import { clock } from './state.js';

export function scheduleChoices(resumeAt) {
    return [
        ['30', 'In 30 minutes'],
        ['60', 'In 1 hour'],
        ['night', 'Next 11 PM'],
        ['custom', 'Custom date and time'],
        ...(resumeAt ? [['pause', 'Cancel schedule and stay paused']] : []),
    ];
}

export function scheduleTime(choice, value, now = Date.now()) {
    if (choice === 'pause') return null;
    if (choice === 'night') {
        const night = new Date(now);
        night.setHours(23, 0, 0, 0);
        if (night.getTime() <= now) night.setDate(night.getDate() + 1);
        return night.getTime();
    }
    const at = choice === 'custom' ? Date.parse(value) : now + Number(choice) * 60000;
    if (!(at > now)) throw new Error('Choose a future date and time.');
    return at;
}

function customTimeField() {
    const date = el('input', 'cq-input');
    date.type = 'datetime-local';
    date.setAttribute('aria-label', 'Custom start time');
    return date;
}

export function createSchedule(pause, update) {
    const group = el('div', 'cq-resume-group');
    const arrow = actionButton('', { title: 'Schedule', glyph: 'chevron-down' });
    const menu = el('section', 'cq-schedule');
    menu.id = 'cq-schedule';
    menu.hidden = arrow.hidden = true;
    menu.setAttribute('aria-label', 'Schedule queue');
    arrow.setAttribute('aria-expanded', 'false');
    arrow.setAttribute('aria-controls', menu.id);
    const heading = el('strong', 'cq-field-label');
    const choices = el('div', 'cq-times');
    const custom = el('div', 'cq-custom-time');
    const date = customTimeField();
    const { actions, cancel, save } = formActions('Schedule');
    const error = el('div', 'cq-problem');
    error.setAttribute('role', 'alert');
    custom.append(date, actions);
    menu.append(heading, choices, custom, error);
    group.append(pause, arrow, menu);
    let scheduled;

    function position() {
        if (menu.hidden) return;
        const rect = arrow.getBoundingClientRect();
        const viewport = window.visualViewport;
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
        const top = rect.bottom + 6;
        menu.style.top = top + 'px';
        menu.style.left = Math.max(16, rect.right - menu.offsetWidth) + 'px';
        menu.style.maxHeight = Math.max(0, bottom - top - 8) + 'px';
    }

    function close(restoreFocus = false) {
        if (menu.hidden) return;
        menu.hidden = true;
        arrow.setAttribute('aria-expanded', 'false');
        if (restoreFocus && !arrow.hidden) arrow.focus({ preventScroll: true });
    }

    async function apply(choice) {
        error.textContent = '';
        if (save.disabled) return;
        save.disabled = true;
        try {
            const resumeAt = scheduleTime(choice, date.value);
            if (resumeAt === null) await update('pause');
            else await update('schedule', null, { resumeAt });
            close(true);
        } catch (e) {
            error.textContent = e.message;
        } finally {
            save.disabled = false;
        }
    }

    function open() {
        heading.textContent = scheduled ? 'Scheduled for ' + clock(scheduled) : 'Schedule';
        error.textContent = date.value = '';
        custom.hidden = true;
        choices.hidden = false;
        choices.replaceChildren();
        const glyphs = { 30: 'clock', 60: 'clock', night: 'moon', custom: 'calendar-days', pause: 'ban' };
        for (const [value, label] of scheduleChoices(scheduled)) {
            const option = button('cq-link', label, glyphs[value], label);
            if (value === 'pause') option.classList.add('cq-unschedule');
            option.onclick = () => {
                if (value !== 'custom') return apply(value);
                choices.hidden = true;
                custom.hidden = false;
                heading.textContent = 'Schedule in local time';
                error.textContent = '';
                date.focus({ preventScroll: true });
            };
            choices.append(option);
        }
        menu.hidden = false;
        arrow.setAttribute('aria-expanded', 'true');
        position();
        choices.firstElementChild.focus({ preventScroll: true });
    }

    arrow.onclick = () => (menu.hidden ? open() : close());
    cancel.onclick = () => close(true);
    save.onclick = () => apply('custom');
    choices.onkeydown = (e) => {
        const items = [...choices.children];
        const index = items.indexOf(e.target);
        const keys = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 };
        if (!Object.hasOwn(keys, e.key)) return;
        e.preventDefault();
        items[(keys[e.key] + items.length) % items.length].focus();
    };
    function dismissOutside(e) {
        // A delayed composer refocus after a chat reload can also land just
        // after Escape restores focus to the arrow. A real tap on the composer
        // hides the panel on pointerdown, before the focus change.
        if (
            e.type === 'focusin' &&
            e.target.id === 'send_textarea' &&
            (e.relatedTarget === arrow || menu.contains(e.relatedTarget)) &&
            !e.relatedTarget.closest('[hidden]')
        ) {
            e.relatedTarget.focus({ preventScroll: true });
            return;
        }
        if (!menu.hidden && !arrow.contains(e.target) && !menu.contains(e.target)) close();
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside);

    function render(view) {
        group.hidden = view.offline;
        arrow.hidden = !view.paused || view.offline || view.rounds === undefined;
        // A regular status poll must leave a partially entered date intact.
        if (arrow.hidden || scheduled !== view.resumeAt) close(menu.contains(document.activeElement));
        scheduled = view.resumeAt;
        position();
    }
    return { group, render, position, close, isOpen: () => !menu.hidden };
}
