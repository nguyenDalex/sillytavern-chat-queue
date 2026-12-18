import { el, formActions, icon } from './dom.js';
import { swipeField } from './select.js';
import { swipeTarget } from './integration.js';

// Keep the last-response action separate from the new-message swipe picker.
export function addSwipeAction(submit) {
    const wand = el('div', 'extension_container');
    const action = el('div', 'list-group-item flex-container flexGap5');
    action.id = 'cq-wand-swipes';
    action.setAttribute('role', 'button');
    action.tabIndex = 0;
    const title = (target) => (target.kind === 'reply' ? 'Queue reply and swipes' : 'Queue swipes for last reply');
    const caption = el('span', '');
    action.append(icon('layer-group'), caption);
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
        const replying = target.kind === 'reply';
        dialog.setAttribute('aria-label', title(target));
        const { label, select: count, setValue } = swipeField(replying ? 4 : 3, 1, replying);
        const key = replying ? 'chat-queue.saved-reply.v1' : 'chat-queue.swipes.v1';
        try {
            const value = localStorage.getItem(key);
            if (value) setValue(value);
        } catch {
            /* Session only */
        }
        const {
            actions,
            cancel,
            save: add,
        } = formActions(replying ? 'Queue reply' : 'Add swipes', { glyph: 'plus' });
        dialog.append(
            el('strong', '', title(target)),
            el(
                'div',
                'cq-destination',
                replying
                    ? target.label +
                          ' will answer your last saved message. Choose how many alternatives to generate after the first reply. Your draft stays in the composer.'
                    : target.label +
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
            submit(target, Number(count.value));
        };
        dialog.onclose = () => dialog.remove();
        document.body.append(dialog);
        dialog.showModal();
    };
    return (available) => {
        const target = available && swipeTarget();
        if (target && caption.textContent !== title(target)) caption.textContent = title(target);
        wand.style.display = target ? '' : 'none';
    };
}
