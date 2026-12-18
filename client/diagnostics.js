import { conflictWarnings } from './conflicts.js';
import { button, el, icon } from './dom.js';
import { context, request, supportsQueue } from './integration.js';
import { checks, clientVersion, reportText } from './report.js';
import { showSetup } from './setup.js';
import { createStorage } from './storage.js';

async function inspect() {
    const c = context();
    const { custom_url, custom_model } = c.chatCompletionSettings;
    const body = supportsQueue(c) ? { custom: true, url: custom_url, model: custom_model } : {};
    const health = await request('health', body).catch(() => null);
    const warnings = await conflictWarnings(health);
    if (health)
        return {
            rows: checks(health),
            warnings,
            matches: health.pluginVersion === clientVersion,
            available: health.database,
        };
    const info = await fetch('/version', { signal: AbortSignal.timeout(4000) })
        .then((r) => r.json())
        .catch(() => null);
    return { rows: checks(null, info?.pkgVersion), matches: false, warnings };
}

export function showDiagnostics(onChange) {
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
        showSetup(true);
    };
    const actions = el('div', 'cq-diag-actions');
    const run = button('cq-control', 'Run checks', 'rotate', 'Run checks');
    const copy = button('cq-control', 'Copy diagnostics', 'copy', 'Copy diagnostics');
    actions.append(setup, run, copy);
    const storage = createStorage(dialog, run, onChange);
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
        run.disabled = copy.disabled = storage.section.hidden = manual.hidden = setup.hidden = true;
        status.textContent = 'Checking installation and model list…';
        list.replaceChildren();
        const { rows, matches, available, warnings } = await inspect();
        if (!dialog.open) return;
        report = reportText(rows);
        setup.hidden = false;
        const title = matches ? 'Setup guide' : 'Set up server plugin';
        setup.textContent = setup.title = title;
        setup.setAttribute('aria-label', title);
        for (const warning of warnings) list.append(el('div', 'cq-conflict', warning));
        const issue = await storage.load(matches && available);
        if (!dialog.open) return;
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
        status.textContent =
            issue ??
            (warnings.length || rows.some((row) => row.hint)
                ? 'Review the highlighted checks.'
                : 'Checks complete.');
        run.disabled = copy.disabled = false;
    }
    run.onclick = refresh;
    dialog.append(
        header,
        status,
        list,
        el('div', 'cq-diag-note', 'Copies only versions and check results. No chats, names, addresses or keys.'),
        actions,
        manual,
        storage.section
    );
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    refresh();
}
