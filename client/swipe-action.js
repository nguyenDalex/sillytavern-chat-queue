import { actionButton, el } from './dom.js';
import { swipeTarget } from './integration.js';

// Bind the action to the message visible when the menu opened. Never switch
// targets underneath a tap if the queue or SillyTavern refreshes the chat.
export function createSwipeAction(submit, close) {
    const footer = el('div', 'cq-swipe-footer');
    let target;
    let count;

    function open() {
        target = swipeTarget();
        footer.hidden = !target;
        if (!target) return;
        const replying = target.kind === 'reply';
        const action = actionButton(replying ? 'Queue reply to last message' : 'Add swipes to last reply', {
            glyph: replying ? 'reply' : 'layer-group',
        });
        action.onclick = () => {
            if (!target || action.disabled) return;
            const source = target;
            close();
            submit(source, count);
        };
        footer.replaceChildren(action);
    }

    function update(extra) {
        if (!target) return;
        const replying = target.kind === 'reply';
        count = replying ? extra + 1 : extra;
        footer.firstElementChild.disabled = count === 0;
        if (replying) return;
        return extra
            ? target.choices + ' saved + ' + extra + ' = ' + (target.choices + extra) + ' choices'
            : 'Choose 1 or more to add swipes';
    }

    function changed() {
        const current = swipeTarget();
        return target?.last !== current?.last || target?.kind !== current?.kind;
    }

    return {
        footer,
        open,
        update,
        changed,
        reset: () => {
            target = null;
        },
    };
}
