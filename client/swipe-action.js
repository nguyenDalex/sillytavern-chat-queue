import { el, formActions, icon, swipeField } from './dom.js';
import { swipeTarget } from './integration.js';

// Keep the last-response action separate from the new-message swipe picker.
export function addSwipeAction(submit) {
    const wand = el('div', 'extension_container');
    const action = el('div', 'list-group-item flex-container flexGap5');
    action.id = 'cq-wand-swipes';
    action.setAttribute('role', 'button');
    action.tabIndex = 0;
    action.append(icon('layer-group'), el('span', '', 'Queue swipes for last reply'));
    action.firstChild.classList.add('extensionsMenuExtensionButton');
    wand.append(action);
    document.getElementById('extensionsMenu')?.append(wand);
    action.onkeydown = (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            action.click();
        }
    };
    action.onclick = () => {
        const target = swipeTarget();
        if (!target) return;
        const dialog = el('dialog', 'cq-review cq-editor');
        dialog.setAttribute('aria-label', 'Queue swipes for last reply');
        const { label, select: count } = swipeField(3);
        const key = 'chat-queue.swipes.v1';
        try {
            const value = localStorage.getItem(key);
            if (value && Array.from(count.options).some((option) => option.value === value)) count.value = value;
        } catch {
            /* Session only */
        }
        const { actions, cancel, save: add } = formActions('Add swipes', { glyph: 'plus' });
        dialog.append(
            el('strong', '', 'Queue swipes for last reply'),
            el(
                'div',
                'cq-destination',
                target.label +
                    ' · ' +
                    target.choices +
                    (target.choices === 1 ? ' choice' : ' choices') +
                    ' · Keeps your current selection'
            ),
            label,
            actions
        );
        cancel.onclick = () => dialog.close();
        add.onclick = () => {
            try {
                localStorage.setItem(key, count.value);
            } catch {
                /* Session only */
            }
            dialog.close();
            submit(Number(count.value));
        };
        dialog.onclose = () => dialog.remove();
        document.body.append(dialog);
        dialog.showModal();
    };
    return (available) => {
        wand.style.display = available && swipeTarget() ? '' : 'none';
    };
}
