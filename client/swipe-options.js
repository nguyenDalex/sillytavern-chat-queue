import { button, el } from './dom.js';

// Keep the stored total compatible with the original composer picker.
const key = 'chat-queue.replies.v1';
export function createQueueButton(submit, field) {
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
    menu.setAttribute('aria-label', 'Swipe options for new messages');
    arrow.setAttribute('aria-controls', menu.id);
    arrow.setAttribute('aria-expanded', 'false');
    const choices = el('div', 'cq-options-grid');
    const note = el('div', 'cq-options-note');
    menu.append(el('strong', '', 'Extra swipes'), note, choices);
    document.body.append(menu);

    let extra = 0;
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
        note.textContent = extra
            ? 'First response + ' + extra + ' = ' + (extra + 1) + ' choices'
            : 'First response only';
        Array.from(choices.children).forEach((item, index) =>
            item.setAttribute('aria-pressed', String(index === extra))
        );
    }

    function position() {
        if (menu.hidden) return;
        const rect = group.getBoundingClientRect();
        const viewport = window.visualViewport;
        const top = viewport?.offsetTop ?? 0;
        menu.style.maxHeight = Math.max(90, rect.top - top - 16) + 'px';
        menu.style.left =
            Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8)) + 'px';
        menu.style.top = Math.max(top + 8, rect.top - menu.offsetHeight - 8) + 'px';
    }
    function close() {
        menu.hidden = true;
        arrow.setAttribute('aria-expanded', 'false');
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
            close();
            field.focus({ preventScroll: true });
        };
        choices.append(option);
    }
    update();
    arrow.onclick = () => {
        if (!menu.hidden) return close();
        menu.hidden = false;
        arrow.setAttribute('aria-expanded', 'true');
        position();
        choices.children[extra].focus({ preventScroll: true });
    };
    add.onclick = () => {
        close();
        submit();
    };
    document.addEventListener(
        'pointerdown',
        (event) => {
            if (!menu.hidden && !arrow.contains(event.target) && !menu.contains(event.target)) close();
        },
        true
    );
    document.addEventListener('focusin', (event) => {
        if (!menu.hidden && event.target !== arrow && !menu.contains(event.target)) close();
    });
    menu.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
            arrow.focus();
        }
    });
    window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    return {
        add,
        replyCount: () => extra + 1,
        close,
        render(visible, disabled) {
            group.hidden = !visible;
            arrow.disabled = add.disabled = disabled;
            if (!visible || disabled) close();
        },
    };
}
