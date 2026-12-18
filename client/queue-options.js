import { button, el } from './dom.js';
import { createDiagnostics } from './diagnostics.js';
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
    const heading = el('div', 'cq-diag-line');
    heading.append(el('strong', '', title));
    const body = el('div', 'cq-settings-body');
    body.append(fields, error, actions);
    dialog.append(heading, body);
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
    return { dialog, heading, body, fields, save, show: () => dialog.showModal() };
}

function addTabs({ dialog, heading, body, save }, available, refresh) {
    dialog.classList.add('cq-diagnostics', 'cq-tabbed');
    const close = button('cq-link', 'Close options', 'xmark');
    heading.append(close);

    const tabs = el('div', 'cq-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Queue options');
    const panels = [body, el('div', 'cq-settings-body')];
    let diagnostics;
    function select(index) {
        if (save.disabled) return;
        for (const [i, tab] of buttons.entries()) {
            tab.setAttribute('aria-selected', String(i === index));
            tab.tabIndex = i === index ? 0 : -1;
            panels[i].hidden = i !== index;
        }
        if (index === 1 && !diagnostics) {
            diagnostics = createDiagnostics(dialog, panels[1], refresh);
            diagnostics.refresh();
        } else diagnostics?.setVisible(index === 1);
    }
    const buttons = ['General', 'Diagnostics'].map((name, i) => {
        const tab = button('cq-tab', name, null, name);
        const panel = panels[i];
        tab.id = 'cq-tab-' + i;
        panel.id = 'cq-panel-' + i;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', panel.id);
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', tab.id);
        tab.disabled = i === 0 && !available;
        tab.onclick = () => select(i);
        tab.onkeydown = (event) => {
            if (!available || save.disabled) return;
            const keys = { ArrowLeft: 1 - i, ArrowRight: 1 - i, Home: 0, End: 1 };
            if (!Object.hasOwn(keys, event.key)) return;
            event.preventDefault();
            const next = keys[event.key];
            select(next);
            buttons[next].focus();
        };
        tabs.append(tab);
        return tab;
    });
    dialog.insertBefore(tabs, body);
    dialog.append(panels[1]);
    select(available ? 0 : 1);
    buttons[available ? 0 : 1].autofocus = true;
    close.onclick = () => {
        if (!save.disabled) dialog.close();
    };
}

export function queueOptions(view, update, refresh) {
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
    const form = settings(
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
    form.fields.append(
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
    addTabs(form, !view.offline && view.rounds !== undefined, refresh);
    form.show();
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
