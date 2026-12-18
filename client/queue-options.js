import { button, el } from './dom.js';
import { clock } from './state.js';

function picker(label, entries, selected) {
    const field = el('select', 'cq-option-field');
    field.setAttribute('aria-label', label);
    for (const [value, text] of entries) field.add(new Option(text, value));
    field.value = String(selected);
    return field;
}

function settings(title, submit, saveLabel) {
    const dialog = el('dialog', 'cq-review cq-editor cq-job-settings');
    dialog.setAttribute('aria-label', title);
    const fields = el('div', 'cq-fields');
    const error = el('div', 'cq-problem');
    error.setAttribute('role', 'alert');
    const actions = el('div', 'cq-edit-actions');
    const cancel = button('cq-control', 'Cancel', null, 'Cancel');
    const save = button('cq-control cq-save', saveLabel, null, saveLabel);
    actions.append(cancel, save);
    dialog.append(el('strong', '', title), fields, error, actions);
    document.body.append(dialog);
    dialog.onclose = () => dialog.remove();
    cancel.onclick = () => dialog.close();
    dialog.oncancel = (e) => {
        if (save.disabled) e.preventDefault();
    };
    save.onclick = async () => {
        save.disabled = cancel.disabled = true;
        try {
            await submit();
            dialog.close();
        } catch (e) {
            error.textContent = e.message;
            save.disabled = cancel.disabled = false;
        }
    };
    return { fields, show: () => dialog.showModal() };
}

export function queueOptions(view, update) {
    const mode = picker(
        'Generation order',
        [
            [0, 'Complete each chat'],
            [1, 'First replies first'],
        ],
        Number(view.rounds)
    );
    const retry = el('input', '');
    retry.type = 'checkbox';
    retry.checked = view.autoRetry;
    const label = el('label', 'cq-retry');
    label.append(retry, 'Retry temporary connection failures');
    const starts = picker(
        'Start time',
        [
            [
                'keep',
                view.resumeAt
                    ? 'Scheduled for ' + clock(view.resumeAt)
                    : view.paused
                      ? 'Stay paused'
                      : 'Keep queue running',
            ],
            ['30', 'In 30 minutes'],
            ['60', 'In 1 hour'],
            ['night', 'Next 11 PM'],
            ['custom', 'Custom date and time'],
            ...(view.resumeAt ? [['pause', 'Cancel schedule and stay paused']] : []),
        ],
        'keep'
    );
    const date = el('input', 'cq-option-field');
    date.type = 'datetime-local';
    date.setAttribute('aria-label', 'Custom start time');
    date.hidden = true;
    starts.onchange = () => {
        date.hidden = starts.value !== 'custom';
    };
    const { fields, show } = settings(
        'Queue options',
        async () => {
            const values = { rounds: mode.value === '1', autoRetry: retry.checked };
            const choice = starts.value;
            if (choice === 'pause') values.resumeAt = null;
            else if (choice !== 'keep') {
                const now = Date.now();
                const night = new Date(now);
                night.setHours(23, 0, 0, 0);
                if (night.getTime() <= now) night.setDate(night.getDate() + 1);
                values.resumeAt =
                    choice === 'custom'
                        ? Date.parse(date.value)
                        : choice === 'night'
                          ? night.getTime()
                          : now + Number(choice) * 60000;
                if (!(values.resumeAt > now)) throw new Error('Choose a future date and time.');
            }
            await update('options', null, values);
        },
        'Save options'
    );
    fields.append(
        el('b', '', 'Generation order'),
        mode,
        el(
            'p',
            'cq-edit-hint',
            'Choose First replies first to save each choice and rotate between chats. Batches already started keep their mode.'
        ),
        el('b', '', 'Start time'),
        starts,
        date,
        el(
            'p',
            'cq-edit-hint',
            'Scheduling pauses after the current generation. Times are local to this device. Keep the server and model running. After a server restart, reopen SillyTavern once.'
        ),
        label,
        el(
            'p',
            'cq-edit-hint',
            'Retry a refused or busy connection after 30 seconds, then 2 minutes. Interrupted replies and chat conflicts need review.'
        )
    );
    show();
}

export function changeSwipes(job, update) {
    const previous = job.swipeCount ?? job.replyCount ?? 1;
    const start = (job.generated ?? 0) + 1;
    const choices = [];
    for (let count = start; count <= 10; count++) {
        const extra = job.kind === 'swipe' ? count : count - 1;
        choices.push([count, extra + ' extra swipe' + (extra === 1 ? '' : 's')]);
    }
    const field = picker('Extra swipes', choices, previous);
    const { fields, show } = settings(
        'Adjust swipes',
        () => update('resize', job.id, { count: Number(field.value), previous }),
        'Save count'
    );
    fields.append(
        el('div', 'cq-destination', job.label + ' · ' + job.chat),
        field,
        el(
            'p',
            'cq-edit-hint',
            'Choose the total extra swipes for this job, including any already generated. Stop the job to keep only finished choices.'
        )
    );
    show();
}
