import { actionButton, el, formActions } from './dom.js';
import { repeatOrder } from './group-order.js';

// Keep the plan local to this dialog. Cancel, a chat switch, or a new job
// must never silently reuse an old reply count or a different group's roster.
export function chooseGroupReplies(members, automatic, withMessage) {
    const dialog = el('dialog', 'cq-review cq-editor cq-group-options');
    const title = withMessage ? 'Queue a group message' : 'Continue group chat';
    dialog.setAttribute('aria-label', title);
    const hint = withMessage
        ? 'Send your draft once, then let the characters respond.'
        : 'Start from the last saved message without adding a message from you.';
    const counts = el('div', 'cq-options-grid');
    const roster = el('div', 'cq-roster');
    const preview = el('div', 'cq-plan');
    preview.setAttribute('aria-live', 'polite');
    const { actions, cancel, save } = formActions('Queue');
    const chosen = [];
    let count = 1;
    let order = [];
    const refresh = () => {
        order = chosen.length ? repeatOrder(chosen, count) : automatic.slice(0, count);
        Array.from(counts.children).forEach((button, i) => {
            button.disabled = i + 1 < chosen.length;
            button.setAttribute('aria-pressed', String(count === i + 1));
        });
        Array.from(roster.children).forEach((button, i) => {
            const rank = chosen.indexOf(members[i]);
            button.setAttribute('aria-pressed', String(rank >= 0));
            button.disabled = rank < 0 && chosen.length >= 10;
            button.lastElementChild.textContent = rank >= 0 ? String(rank + 1) : '';
        });
        preview.textContent = order.length ? order.map((s) => s.name).join(' → ') : 'Pick at least one speaker.';
        save.disabled = !order.length;
        save.textContent = 'Queue ' + count + (count === 1 ? ' reply' : ' replies');
        save.setAttribute('aria-label', save.textContent);
        save.title = save.textContent;
    };
    for (let i = 1; i <= 10; i++) {
        const option = actionButton(String(i), { title: i + (i === 1 ? ' reply' : ' replies') });
        option.onclick = () => {
            count = i;
            refresh();
        };
        counts.append(option);
    }
    for (const member of members) {
        const button = actionButton(member.name);
        button.append(el('span', 'cq-rank'));
        button.onclick = () => {
            const index = chosen.indexOf(member);
            if (index < 0) chosen.push(member);
            else chosen.splice(index, 1);
            count = Math.max(count, chosen.length);
            refresh();
        };
        roster.append(button);
    }
    dialog.append(
        el('strong', '', title),
        el('p', 'cq-edit-hint', hint),
        el('b', '', 'Total replies'),
        counts,
        el('b', '', automatic.length ? 'Speakers · optional' : 'Speakers'),
        el(
            'p',
            'cq-edit-hint',
            (automatic.length ? 'Use the suggested order or pick speakers. ' : '') +
                'Selected speakers repeat in the order you tap them.'
        ),
        roster,
        preview,
        actions
    );
    refresh();
    document.body.append(dialog);
    return new Promise((resolve) => {
        cancel.onclick = () => dialog.close();
        save.onclick = () => dialog.close('queue');
        dialog.onclose = () => {
            dialog.remove();
            resolve(dialog.returnValue === 'queue' ? order : null);
        };
        dialog.showModal();
    });
}
