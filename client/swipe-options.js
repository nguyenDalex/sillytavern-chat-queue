import { button, el } from './dom.js';
import { createSwipeAction } from './swipe-action.js';

// Keep the stored total compatible with the original composer picker.
const key = 'chat-queue.replies.v1';
export function createQueueButton({ submit, addSwipes }, field) {
    // SillyTavern sizes direct div children of rightSendForm as single icons.
    const group = el('span', 'cq-split');
    const add = button('cq-add', 'Queue message', 'layer-group', 'Queue');
    add.id = 'cq-add';
    const arrow = button('cq-arrow', 'Swipe options', 'chevron-up');
    const badge = el('span', 'cq-extra');
    arrow.prepend(badge);
    group.append(add, arrow);
    document.getElementById('rightSendForm').prepend(group);
    const menu = el('section', 'cq-options');
    menu.id = 'cq-options';
    menu.hidden = true;
    menu.setAttribute('aria-label', 'Extra swipe options');
    arrow.setAttribute('aria-controls', menu.id);
    arrow.setAttribute('aria-expanded', 'false');
    const choices = el('div', 'cq-options-grid');
    const note = el('div', 'cq-options-note');
    note.setAttribute('aria-live', 'polite');
    const saved = createSwipeAction(addSwipes, close);
    menu.append(el('strong', '', 'Extra swipes'), note, choices, saved.footer);
    document.body.append(menu);

    let extra = 0;
    let groupChat = false;
    try {
        const total = Number(localStorage.getItem(key));
        if (Number.isInteger(total) && total >= 1 && total <= 10) extra = total - 1;
    } catch {
        /* Session only */
    }

    function update() {
        badge.textContent = extra ? '+' + extra : '';
        const description = extra ? extra + ' extra swipe' + (extra === 1 ? '' : 's') : 'No extra swipes';
        arrow.title = 'Swipe options · ' + description;
        arrow.setAttribute('aria-label', arrow.title);
        note.textContent =
            saved.update(extra) ??
            (extra ? 'First response + ' + extra + ' = ' + (extra + 1) + ' choices' : 'First response only');
        Array.from(choices.children).forEach((item, index) =>
            item.setAttribute('aria-pressed', String(index === extra))
        );
    }

    function position() {
        if (menu.hidden) return;
        const rect = group.getBoundingClientRect();
        const viewport = window.visualViewport;
        const top = viewport?.offsetTop ?? 0;
        const left = viewport?.offsetLeft ?? 0;
        const right = left + (viewport?.width ?? window.innerWidth);
        const bottom = top + (viewport?.height ?? window.innerHeight);
        // On stacked layouts, clear the status strip and draft when space allows.
        const draft = field.getBoundingClientRect();
        let anchor = rect.top;
        if (draft.bottom <= rect.top) {
            const formTop = field.closest('#send_form')?.getBoundingClientRect().top ?? draft.top;
            const needed = top + menu.scrollHeight + 18;
            if (formTop >= needed) anchor = formTop;
            else if (draft.top >= needed) anchor = draft.top;
        }
        const above = anchor - top - 16;
        const below = bottom - rect.bottom - 16;
        const up = above >= below || above >= menu.scrollHeight + 2;
        menu.style.maxWidth = Math.max(0, right - left - 16) + 'px';
        menu.style.maxHeight = Math.max(0, up ? above : below) + 'px';
        menu.style.left = Math.max(left + 8, Math.min(rect.right, right - 8) - menu.offsetWidth) + 'px';
        menu.style.top = (up ? anchor - menu.offsetHeight - 8 : rect.bottom + 8) + 'px';
    }
    function close() {
        saved.reset();
        menu.hidden = true;
        if (!groupChat) arrow.setAttribute('aria-expanded', 'false');
    }
    for (let i = 0; i <= 9; i++) {
        const option = button(
            'cq-choice',
            i ? i + ' extra swipe' + (i === 1 ? '' : 's') : 'No extra swipes',
            null,
            String(i)
        );
        option.onclick = () => {
            extra = i;
            try {
                localStorage.setItem(key, String(extra + 1));
            } catch {
                /* Session only */
            }
            update();
            if (saved.footer.hidden) {
                close();
                field.focus({ preventScroll: true });
            } else {
                position();
            }
        };
        choices.append(option);
    }
    update();
    arrow.onclick = () => {
        if (groupChat) return submit({ fromButton: true, groupOptions: true });
        if (!menu.hidden) return close();
        saved.open();
        update();
        menu.hidden = false;
        menu.scrollTop = 0;
        arrow.setAttribute('aria-expanded', 'true');
        position();
        choices.children[extra].focus({ preventScroll: true });
    };
    add.onclick = () => {
        close();
        submit({ fromButton: true });
    };
    document.addEventListener(
        'pointerdown',
        (event) => {
            if (!menu.hidden && !arrow.contains(event.target) && !menu.contains(event.target)) close();
        },
        true
    );
    document.addEventListener('focusin', (event) => {
        // SillyTavern may refocus the composer after loading a chat. Real taps
        // outside the menu already dismiss it on pointerdown.
        if (!menu.hidden && event.target !== arrow && event.target !== field && !menu.contains(event.target))
            close();
    });
    field.addEventListener('input', () => {
        if (!menu.hidden) close();
    });
    function dismissOnEscape(event) {
        if (menu.hidden || event.key !== 'Escape') return;
        event.stopPropagation();
        event.preventDefault();
        close();
        arrow.focus();
    }
    field.addEventListener('keydown', dismissOnEscape);
    menu.addEventListener('keydown', (event) => {
        event.stopPropagation();
        dismissOnEscape(event);
    });
    window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    return {
        add,
        replyCount: () => (groupChat ? 1 : extra + 1),
        close,
        render(visible, disabled, isGroup) {
            group.hidden = !visible;
            add.disabled = disabled;
            arrow.disabled = disabled;
            if (groupChat !== isGroup) {
                close();
                groupChat = isGroup;
                badge.hidden = isGroup;
                if (isGroup) {
                    arrow.title = 'Group options · Choose speakers and reply count';
                    arrow.setAttribute('aria-label', arrow.title);
                    arrow.setAttribute('aria-haspopup', 'dialog');
                    arrow.removeAttribute('aria-controls');
                    arrow.removeAttribute('aria-expanded');
                } else {
                    arrow.removeAttribute('aria-haspopup');
                    arrow.setAttribute('aria-controls', menu.id);
                    arrow.setAttribute('aria-expanded', 'false');
                    update();
                }
            }
            if (!menu.hidden && (!visible || arrow.disabled || saved.changed())) close();
        },
    };
}
