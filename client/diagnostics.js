import { button, el, icon } from './dom.js';
import { context, request, supportsQueue } from './integration.js';
import { checks, clientVersion, reportText } from './report.js';
import { showSetup } from './setup.js';
import { pending } from './state.js';

async function inspect() {
    const c = context();
    const { custom_url, custom_model } = c.chatCompletionSettings;
    const body = supportsQueue(c) ? { custom: true, url: custom_url, model: custom_model } : {};
    const health = await request('health', body).catch(() => null);
    if (health) return {
        rows: checks(health),
        matches: health.pluginVersion === clientVersion,
        hours: health.recoveryHours,
    };
    const info = await fetch('/version', { signal: AbortSignal.timeout(4000) })
        .then((r) => r.json())
        .catch(() => null);
    return { rows: checks(null, info?.pkgVersion), matches: false };
}

export function showDiagnostics(onClear) {
    const dialog = el('dialog', 'cq-review cq-diagnostics');
    dialog.setAttribute('aria-label', 'Queue diagnostics');
    const header = el('div', 'cq-diag-line');
    const close = button('cq-link', 'Close diagnostics', 'xmark');
    close.onclick = () => dialog.close();
    header.append(el('strong', '', 'Queue diagnostics'), close);
    const status = el('div', 'cq-diag-note');
    status.setAttribute('role', 'status');
    const list = el('div', 'cq-diag-list');
    const setup = button('cq-control', 'Set up server plugin', null, 'Set up server plugin');
    setup.onclick = () => {
        dialog.close();
        showSetup();
    };
    const actions = el('div', 'cq-diag-actions');
    const run = button('cq-control', 'Run checks', 'rotate', 'Run checks');
    const copy = button('cq-control', 'Copy diagnostics', 'copy', 'Copy diagnostics');
    actions.append(run, copy);
    const storage = el('div', 'cq-storage');
    const row = el('label', 'cq-diag-line');
    const windowSelect = el('select', '');
    windowSelect.setAttribute('aria-label', 'Recovery window');
    for (const [hours, name] of [[1, '1 hour'], [24, '24 hours'], [168, '7 days'], [0, 'Until dismissed']]) {
        windowSelect.add(new Option(name, String(hours)));
    }
    row.append(el('strong', '', 'Recovery window'), windowSelect);
    const note = el('div', 'cq-diag-note');
    note.setAttribute('role', 'status');
    let savedHours;
    function displayHours(hours, saved = false) {
        savedHours = hours;
        windowSelect.value = String(hours);
        note.textContent = (saved ? 'Saved. ' : '') + (hours
            ? 'Applies to future failures, interruptions and replies needing review on this account.'
            : 'Future recovery items can keep unsaved text indefinitely. Existing deadlines stay unchanged.');
    }
    windowSelect.onchange = async () => {
        windowSelect.disabled = run.disabled = true;
        try {
            const result = await request('recovery', { hours: Number(windowSelect.value) });
            displayHours(result.recoveryHours, true);
        } catch (error) {
            windowSelect.value = String(savedHours);
            note.textContent = error.message;
        } finally {
            windowSelect.disabled = run.disabled = false;
        }
    };
    const cleanup = el('div', 'cq-diag-line');
    const clear = button('cq-control', 'Clear data', 'trash-can', 'Clear data');
    const feedback = el('div', 'cq-diag-note', 'Remove history, recovery items and timing estimates for this account.');
    feedback.setAttribute('role', 'status');
    cleanup.append(feedback, clear);
    storage.append(row, note, cleanup);
    clear.onclick = async () => {
        clear.disabled = true;
        try {
            const { jobs } = await request('list');
            if (!dialog.open) return;
            const inactive = jobs.filter((job) => !pending(job));
            const recovery = inactive.filter((job) => job.error).length;
            const warning = recovery ? ' This permanently discards unsaved text in recovery items.' : '';
            const question = 'Clear queue data for this account?\n\nHistory entries: ' +
                (inactive.length - recovery) + '\nRecovery items: ' + recovery +
                '\nTiming estimates will reset.' + warning +
                '\n\nSaved chats, pending jobs and settings stay intact.';
            if (!confirm(question)) return;
            const items = inactive.map(({ id, state, expiresAt }) => ({ id, state, expiresAt }));
            await request('clear-data', { items });
            feedback.textContent = 'Queue data cleared. Saved chats and pending jobs are unchanged.';
            onClear();
        } catch (error) {
            feedback.textContent = error.message;
        } finally {
            clear.disabled = false;
        }
    };
    const manual = el('pre', '');
    manual.hidden = true;
    let report;
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(report);
            status.textContent = 'Diagnostics copied.';
        } catch {
            manual.textContent = report;
            manual.hidden = false;
            manual.scrollIntoView({ block: 'nearest' });
            status.textContent = 'Select and copy the report below.';
        }
    };
    async function refresh() {
        run.disabled = copy.disabled = storage.hidden = manual.hidden = setup.hidden = true;
        status.textContent = 'Checking installation and model list…';
        list.replaceChildren();
        const { rows, matches, hours } = await inspect();
        if (!dialog.open) return;
        report = reportText(rows);
        setup.hidden = matches;
        storage.hidden = !matches || !Number.isInteger(hours);
        if (!storage.hidden) displayHours(hours);
        for (const { label, value, hint } of rows) {
            const row = el('div', 'cq-diag-line');
            const name = el('span', '');
            name.append(icon(hint ? 'triangle-exclamation' : value === 'Unchecked' ? 'minus' : 'check'), label);
            row.append(name, el('b', '', value));
            list.append(row);
            if (hint) {
                row.classList.add('cq-diag-warn');
                list.append(el('div', 'cq-diag-hint', hint));
            }
        }
        status.textContent = rows.some((row) => row.hint) ? 'Review the highlighted checks.' : 'Checks complete.';
        run.disabled = copy.disabled = false;
    }
    run.onclick = refresh;
    dialog.append(
        header,
        status,
        list,
        setup,
        el('div', 'cq-diag-note', 'Copies only versions and check results. No chats, names, addresses or keys.'),
        actions,
        manual,
        storage
    );
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    refresh();
}
