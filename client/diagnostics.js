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

function privacyOverview() {
    const details = el('details', 'cq-privacy');
    const heading = el('summary', '', 'Privacy overview');
    details.append(heading);
    for (const [title, text] of [
        [
            'Where prompts go',
            'Chat Queue runs on your SillyTavern server. It sends no chat content to GitHub or the developer and collects no analytics. Your model service receives the prompt and may forward it to another provider.',
        ],
        [
            'While waiting',
            'A local SQLite file stores prompts, chat context and unsaved replies in plain text. Paused jobs stay there until resumed or cancelled. Recovery items follow the deadline shown on each item.',
        ],
        [
            'After saving',
            'Messages and swipes stay in the original chat. The queue drops saved replies. The original prompt stays until the job finishes. History can keep chat names, model and timing unless you choose No history. No history also removes unread dots. Separate timing samples still include model names and durations.',
        ],
        [
            'Your controls',
            'Clear data removes history, recovery items and timing samples for this account. It leaves pending jobs, saved chats, backups and provider logs alone. Preview report shows exactly what you can copy. Nothing is sent automatically to support.',
        ],
    ]) {
        details.append(el('strong', '', title), el('p', '', text));
    }
    return details;
}

function reportPreview() {
    const toggle = button('cq-control', 'Preview report', 'file-lines', 'Preview report');
    const panel = el('section', 'cq-report');
    panel.hidden = true;
    const content = el('pre', '');
    const message = el('div', 'cq-diag-note');
    message.setAttribute('role', 'status');
    const copy = button('cq-control', 'Copy diagnostics', 'copy', 'Copy diagnostics');
    const footer = el('div', 'cq-diag-line');
    footer.append(message, copy);
    panel.append(content, footer);
    function show(visible) {
        panel.hidden = !visible;
        toggle.setAttribute('aria-expanded', String(visible));
        const name = visible ? 'Hide report' : 'Preview report';
        toggle.title = name;
        toggle.setAttribute('aria-label', name);
        toggle.replaceChildren(icon('file-lines'), name);
        message.textContent = 'Only this text will be copied.';
        if (visible) panel.scrollIntoView({ block: 'nearest' });
    }
    toggle.onclick = () => show(panel.hidden);
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(content.textContent);
            message.textContent = 'Diagnostics copied.';
        } catch {
            message.textContent = 'Select and copy the text above.';
        }
    };
    return {
        toggle,
        panel,
        reset(rows) {
            content.textContent = rows ? reportText(rows) : '';
            toggle.disabled = !rows;
            show(false);
        },
    };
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
    const preview = reportPreview();
    actions.append(setup, run, preview.toggle);
    const storage = createStorage(dialog, run, onChange);
    async function refresh() {
        run.disabled = storage.section.hidden = setup.hidden = true;
        preview.reset();
        status.textContent = 'Checking installation and model list…';
        list.replaceChildren();
        const { rows, matches, available, warnings } = await inspect();
        if (!dialog.open) return;
        preview.reset(rows);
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
        run.disabled = false;
    }
    run.onclick = refresh;
    dialog.append(header, status, list, privacyOverview(), actions, preview.panel, storage.section);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    refresh();
}
