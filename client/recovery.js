import { actionButton, button, el, icon, iconButton } from './dom.js';
import { clock, label } from './state.js';

const confirmGeneration = () =>
    confirm(
        'The model may have processed an interrupted or uncertain request. Generate the selected replies again? Finished replies and swipes will be kept.'
    );

export function retryOne(job, handlers) {
    const confirmed = job.recovery === 'confirm';
    if (confirmed && !confirmGeneration()) return;
    handlers.action('retry', job.id, { recoveryId: job.recoveryId, confirmed });
}

export function appendProtection(fragment, view, handlers) {
    const affected = new Map();
    for (const job of view.live) {
        if (!job.hold) continue;
        const id = job.hold.id;
        if (!affected.has(id)) affected.set(id, []);
        affected.get(id).push(job);
    }
    for (const [holdId, jobs] of affected) {
        const { id, hold, model } = jobs[0];
        const note = el('section', 'cq-protection');
        const heading = el('strong', '');
        heading.append(
            icon(hold.available ? 'circle-check' : 'plug-circle-xmark'),
            ' ',
            hold.available ? 'Model available' : hold.reason === 'busy' ? 'Model busy' : 'Connection on hold'
        );
        const details = el('div', '', model + ' · ' + jobs.length + ' waiting');
        const noteText = view.paused
            ? 'Queue paused.'
            : hold.next && hold.next <= Date.now()
              ? 'Checking availability…'
              : hold.manual
                ? 'Waiting for you to resume this connection.'
                : 'Next check at ' + clock(hold.next) + '.';
        const actions = el('div', 'cq-recovery-actions');
        const command = (text, action, prompt) => {
            const btn = actionButton(text);
            btn.onclick = () => {
                if (!prompt || confirm(prompt)) handlers.action(action, id, { holdId });
            };
            actions.append(btn);
        };
        note.append(heading, details, el('div', '', noteText));
        if (hold.checks && !hold.available)
            note.append(el('div', '', 'The model list could not confirm availability.'));
        if (!view.paused) {
            const cooling = hold.until > Date.now();
            if (!hold.available && !cooling) command('Check now', 'probe');
            if (!hold.manual) command('Stay paused', 'stay');
            if (!cooling && (hold.manual || hold.checks))
                command(
                    hold.available ? 'Resume connection' : 'Try anyway',
                    'try',
                    hold.available
                        ? null
                        : 'The model list could not confirm availability. Try generating on this connection now?'
                );
            if (actions.childElementCount) note.append(actions);
        }
        fragment.append(note);
    }
}

export function appendRecoveryHeading(fragment, jobs, handlers) {
    const bar = el('div', 'cq-section', 'Needs attention');
    if (jobs.length > 1 && jobs.some((j) => j.recovery && j.recovery !== 'blocked')) {
        const select = button('cq-link', 'Select jobs to retry', null, 'Select');
        select.onclick = () => selectJobs(jobs, handlers.retrySelected);
        bar.append(select);
    }
    fragment.append(bar);
}

function selectJobs(jobs, submit) {
    const dialog = el('dialog', 'cq-review cq-editor cq-bulk');
    dialog.setAttribute('aria-label', 'Retry selected jobs');
    const header = el('div', 'cq-diag-line');
    const close = iconButton('Close selection', 'xmark');
    header.append(el('strong', '', 'Retry selected jobs'), close);
    const list = el('div', 'cq-recovery-list');
    const info = el(
        'div',
        'cq-edit-hint',
        '“Select retryable” picks requests refused before generation. Retry saves separately to keep finished replies.'
    );
    const all = button('cq-link', 'Select retryable', null, 'Select retryable');
    const status = el('div', 'cq-problem');
    status.setAttribute('role', 'status');
    const actions = el('div', 'cq-recovery-actions');
    const selected = new Set();
    const boxes = new Map();
    const save = actionButton('Retry saves');
    const generate = actionButton('Retry generation', { variant: 'primary' });
    const eligible = (j) => j.recovery && j.recovery !== 'blocked' && !(j.notBefore > Date.now());
    let safe = jobs.filter((j) => eligible(j) && j.recovery === 'safe');
    all.disabled = !safe.length;
    const group = (saving) => [...selected].filter((j) => (j.recovery === 'save') === saving);
    function update() {
        for (const [job, input] of boxes) input.checked = selected.has(job);
        for (const [btn, saving, name] of [
            [generate, false, 'Retry generation'],
            [save, true, 'Retry saves'],
        ]) {
            const count = group(saving).length;
            btn.hidden = ![...boxes.keys()].some(
                (job) => job.recovery && (job.recovery === 'save') === saving && job.recovery !== 'blocked'
            );
            btn.disabled = count === 0;
            btn.textContent = name + (count ? ' (' + count + ')' : '');
            btn.setAttribute('aria-label', btn.textContent);
        }
        all.textContent =
            safe.length && safe.every((job) => selected.has(job)) ? 'Deselect retryable' : 'Select retryable';
        all.setAttribute('aria-label', all.textContent);
    }
    all.onclick = () => {
        const remove = safe.every((job) => selected.has(job));
        for (const job of safe) remove ? selected.delete(job) : selected.add(job);
        update();
    };
    for (const job of jobs) {
        const row = el('label', 'cq-recovery-row');
        const input = el('input', '');
        input.type = 'checkbox';
        input.disabled = !eligible(job);
        const copy = el('span', '');
        const kind =
            job.notBefore > Date.now()
                ? 'Retry after ' + clock(job.notBefore)
                : ({
                      save: 'Save only',
                      confirm: 'Confirmation needed',
                      safe: 'Ready to retry',
                      blocked: 'Review individually',
                  }[job.recovery] ?? label[job.state]);
        copy.append(el('b', '', job.label + ' · ' + job.chat), el('span', '', kind), el('small', '', job.error));
        row.append(input, copy);
        list.append(row);
        boxes.set(job, input);
        input.onchange = () => {
            if (input.checked) selected.add(job);
            else selected.delete(job);
            update();
        };
    }
    async function retry(saving) {
        const chosen = group(saving);
        const confirmed = chosen.some((job) => job.recovery === 'confirm');
        if (!chosen.length || (confirmed && !confirmGeneration())) return;
        dialog.inert = true;
        try {
            const items = chosen.map(({ id, recoveryId }) => ({ id, recoveryId }));
            const { accepted, skipped } = await submit({ kind: saving ? 'save' : 'generation', items, confirmed });
            for (const job of chosen) {
                selected.delete(job);
                boxes.get(job).closest('label').remove();
                boxes.delete(job);
            }
            status.replaceChildren(el('div', '', accepted + ' queued · ' + skipped.length + ' skipped'));
            for (const { id, reason } of skipped)
                status.append(el('div', '', jobs.find((j) => j.id === id)?.label + ' — ' + reason));
            safe = safe.filter((job) => boxes.has(job));
            all.hidden = !safe.length;
            update();
            if (!boxes.size) {
                actions.hidden = true;
                info.hidden = true;
            }
            status.scrollIntoView({ block: 'nearest' });
        } catch (error) {
            status.textContent = error.message;
        } finally {
            dialog.inert = false;
        }
    }
    generate.onclick = () => retry(false);
    save.onclick = () => retry(true);
    close.onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.oncancel = (e) => {
        if (dialog.inert) e.preventDefault();
    };
    actions.append(save, generate);
    dialog.append(header, info, all, list, status, actions);
    update();
    document.body.append(dialog);
    dialog.showModal();
}
