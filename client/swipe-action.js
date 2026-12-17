import { button, el, icon } from './dom.js';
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
        const count = el('select', 'cq-swipe-count');
        count.setAttribute('aria-label', 'Number of extra swipes');
        for (let i = 1; i <= 10; i++)
            count.add(new Option(i + (i === 1 ? ' extra swipe' : ' extra swipes'), String(i)));
        const key = 'chat-queue.swipes.v1';
        count.value = '3';
        try {
            const value = localStorage.getItem(key);
            if (value && Array.from(count.options).some((option) => option.value === value)) count.value = value;
        } catch {
            /* Session only */
        }
        const cancel = button('cq-control', 'Cancel', null, 'Cancel');
        const add = button('cq-control cq-save', 'Add swipes', 'plus', 'Add swipes');
        const actions = el('div', 'cq-edit-actions');
        actions.append(cancel, add);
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
            count,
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
