import { actionButton, button, el, formActions, iconButton } from './dom.js';
import { selectField, swipeField } from './select.js';
import { createDiagnostics } from './diagnostics.js';
import { getPlacement, resetFloatingPosition, setPlacement } from './placement.js';

function settings(title, submit, saveLabel) {
    const dialog = el('dialog', 'cq-review cq-editor cq-job-settings');
    dialog.setAttribute('aria-label', title);
    const fields = el('div', 'cq-fields');
    const error = el('div', 'cq-problem');
    error.setAttribute('role', 'alert');
    const { actions, cancel, save } = formActions(saveLabel);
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

function displaySettings() {
    const panel = el('div', 'cq-settings-body');
    const { label, select } = selectField(
        'Queue indicator position',
        [
            ['auto', 'Automatic'],
            ['toolbar', 'Top toolbar'],
            ['chat', 'Chat Top Info Bar'],
            ['floating', 'Floating badge'],
            ['composer', 'Above message box'],
        ],
        getPlacement()
    );
    const hint = el('p', 'cq-edit-hint');
    hint.id = select.id + '-hint';
    hint.setAttribute('role', 'status');
    const scope = el('p', 'cq-edit-hint', 'Applies now in this browser only.');
    scope.id = select.id + '-scope';
    select.setAttribute('aria-describedby', hint.id + ' ' + scope.id);
    const reset = actionButton('Reset floating position', { glyph: 'rotate-left' });
    function describe() {
        const actual = document.querySelector('.cq-slot')?.dataset.placement;
        const descriptions = {
            auto: 'The circle floats if the top toolbar is hidden or too narrow.',
            toolbar: 'Follow the toolbar when it hides. Use /chatqueue to open the queue anytime.',
            chat:
                actual === 'chat'
                    ? 'Show the circle next to the chat title.'
                    : 'Chat Top Info Bar is unavailable. Automatic applies until the bar is visible.',
            floating: 'Drag the circle or use the arrow keys to move it. Tap it to open the queue.',
            composer: 'Show queue progress above the message box. Tap the strip to open the queue.',
        };
        hint.textContent = descriptions[select.value];
        reset.hidden = select.value !== 'floating' && actual !== 'floating';
    }
    select.onchange = () => {
        setPlacement(select.value);
        describe();
    };
    reset.onclick = () => {
        resetFloatingPosition();
        hint.textContent = 'Floating position reset. Drag the circle to move it.';
    };
    describe();
    panel.append(label, hint, reset, scope);
    return panel;
}

function addTabs({ dialog, heading, body, save }, available, refresh) {
    dialog.classList.add('cq-diagnostics', 'cq-tabbed');
    const close = iconButton('Close options', 'xmark');
    heading.append(close);

    const tabs = el('div', 'cq-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Queue options');
    const panels = [body, el('div', 'cq-settings-body'), displaySettings()];
    const first = available ? 0 : 1;
    const last = panels.length - 1;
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
    const buttons = ['General', 'Diagnostics', 'Display'].map((name, i) => {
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
            if (save.disabled) return;
            const keys = {
                ArrowLeft: i === first ? last : i - 1,
                ArrowRight: i === last ? first : i + 1,
                Home: first,
                End: last,
            };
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
    dialog.append(...panels.slice(1));
    select(first);
    buttons[first].autofocus = true;
    close.onclick = () => {
        if (!save.disabled) dialog.close();
    };
}

export function queueOptions(view, update, refresh) {
    const mode = selectField(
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
    const reliability = el('details', 'cq-reliability');
    const group = el('summary', '', 'Queue protection');
    const hint = (text) => el('p', 'cq-edit-hint', text);
    reliability.append(group);
    function toggle(name, checked) {
        const field = el('label', 'cq-retry');
        const input = el('input', '');
        input.type = 'checkbox';
        input.checked = checked;
        field.append(input, name);
        reliability.append(field);
        return input;
    }
    const protect = toggle('Protect queue during outages', view.protect ?? true);
    const autoResume = toggle('Resume when the model returns', view.autoResume ?? true);
    autoResume.disabled = !protect.checked;
    protect.onchange = () => {
        autoResume.disabled = !protect.checked;
    };
    reliability.append(
        hint(
            'Checks run on the server with the browser closed. Pausing the queue suspends checks. Turning off protection releases held jobs.'
        )
    );
    const stallWarnings = toggle('Warn after 2 minutes without data', view.stallWarnings ?? true);
    const limit = selectField(
        'Maximum automatic retries',
        [
            [1, '1 retry'],
            [2, '2 retries'],
            [3, '3 retries'],
        ],
        view.retryLimit ?? 2
    );
    reliability.append(limit.label);
    reliability.hidden = view.protect === undefined;
    const form = settings(
        'Queue options',
        async () => {
            await update('options', null, {
                rounds: mode.select.value === '1',
                autoRetry: retry.checked,
                reliability: {
                    protect: protect.checked,
                    autoResume: autoResume.checked,
                    stallWarnings: stallWarnings.checked,
                    retryLimit: Number(limit.select.value),
                },
            });
        },
        'Save options'
    );
    form.fields.append(
        mode.label,
        el(
            'p',
            'cq-edit-hint',
            'Choose First replies first to save each choice and rotate between chats. Batches already started keep their mode.'
        ),
        label,
        el(
            'p',
            'cq-edit-hint',
            'Retry busy requests after 30 seconds, then 2 and 5 minutes, up to your limit. Interrupted replies need review.'
        ),
        reliability
    );
    addTabs(form, !view.offline && view.rounds !== undefined, refresh);
    form.show();
}

export function changeSwipes(job, update) {
    const previous = job.swipeCount ?? job.replyCount ?? 1;
    const start = (job.generated ?? 0) + 1;
    const { label, select } = swipeField(previous, start, job.kind !== 'swipe');
    const { fields, show } = settings(
        'Adjust swipes',
        () => update('resize', job.id, { count: Number(select.value), previous }),
        'Save count'
    );
    fields.append(
        el('div', 'cq-destination', job.label + ' · ' + job.chat),
        label,
        el(
            'p',
            'cq-edit-hint',
            'Choose the total extra swipes for this job, including any already generated. Stop the job to keep only finished choices.'
        )
    );
    show();
}
