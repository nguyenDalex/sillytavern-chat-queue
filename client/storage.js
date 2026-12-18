import { button, el } from './dom.js';
import { request } from './integration.js';

const REFRESH_MS = 5000;
const NO_HISTORY = -1;
const hours = new Map([
    [1, '1 hour'],
    [24, '24 hours'],
    [168, '7 days'],
    [720, '30 days'],
]);

function selector(name, title, choices) {
    const label = el('label', 'cq-diag-line');
    const select = el('select', '');
    select.name = name;
    select.setAttribute('aria-label', title);
    for (const value of choices) {
        select.add(
            new Option(
                hours.get(value) ??
                    (name === 'recovery' ? 'Until dismissed' : value === NO_HISTORY ? 'No history' : 'Latest 20'),
                String(value)
            )
        );
    }
    label.append(el('strong', '', title), select);
    return { label, select };
}

function size(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KiB';
    return (bytes / 1048576).toFixed(1) + ' MiB';
}

function usageLine(label, { count, bytes }) {
    const line = el('div', 'cq-diag-line');
    line.append(el('span', '', label + ' (' + count + ')'), el('b', '', size(bytes)));
    return line;
}

function confirmClear(items) {
    const history = items.filter(({ state }) => state === 'completed' || state === 'cancelled').length;
    const recovery = items.length - history;
    const warning = recovery ? ' This permanently discards unsaved text in recovery items.' : '';
    return confirm(
        [
            'Clear queue data now for this account?',
            '',
            'History entries: ' + history,
            'Recovery items: ' + recovery,
            'Timing estimates will reset.' + warning,
            '',
            'Saved chats, pending jobs and settings stay intact.',
        ].join('\n')
    );
}

export function createStorage(dialog, panel, run, onChange) {
    const section = el('section', 'cq-storage');
    section.setAttribute('aria-label', 'Queue storage');
    const usage = el('div', 'cq-usage');
    const freshness = el('div', 'cq-diag-note');
    const recovery = selector('recovery', 'Recovery window', [1, 24, 168, 0]);
    const history = selector('history', 'History retention', [0, NO_HISTORY, 1, 24, 168, 720]);
    const note = el('div', 'cq-diag-note');
    const status = el('div', 'cq-diag-note');
    status.setAttribute('role', 'status');
    const footer = el('div', 'cq-diag-line cq-manual-clear');
    const clear = button('cq-control', 'Clear data now', 'trash-can', 'Clear data now');
    footer.append(
        el(
            'span',
            'cq-diag-note',
            'Manually remove history and unsaved recovery items and reset timing estimates. Saved chats and pending jobs stay intact.'
        ),
        clear
    );
    section.append(usage, freshness, recovery.label, history.label, note, footer, status);

    let current;
    function renderUsage(totals) {
        const { pending, recovery: unsaved, history: saved } = totals;
        freshness.textContent = 'Updates every 5 seconds while visible.';
        usage.replaceChildren(
            el('strong', '', 'Estimated queue storage · ' + size(pending.bytes + unsaved.bytes + saved.bytes)),
            usageLine('Pending', pending),
            usageLine('Recovery with unsaved text', unsaved),
            usageLine('History', saved)
        );
    }

    function render(data) {
        current = data;
        renderUsage(data.usage);
        history.select.value = String(data.history);
        recovery.select.value = String(data.recovery);
        const recoveryRule = data.recovery
            ? 'New recovery items expire automatically after ' + hours.get(data.recovery) + '.'
            : 'New recovery items stay until resolved or dismissed.';
        const historyRule =
            data.history === NO_HISTORY
                ? 'Completed and cancelled items disappear immediately.'
                : data.history
                  ? 'History expires after ' + hours.get(data.history) + ', including unread entries.'
                  : 'Only the latest 20 history entries are kept.';
        note.textContent = recoveryRule + ' ' + historyRule;
    }

    // Refresh only the figures. Leave focused controls, confirmations and status messages alone.
    let poll;
    function stopPoll() {
        poll?.abort();
        poll = undefined;
    }
    async function refreshUsage() {
        if (poll || panel.hidden || document.hidden || !dialog.open || section.hidden || run.disabled) return;
        const controller = new AbortController();
        poll = controller;
        try {
            const data = await request('storage', { usageOnly: true }, controller.signal);
            if (poll !== controller || panel.hidden || !dialog.open || section.hidden) return;
            current.usage = data.usage;
            renderUsage(data.usage);
        } catch {
            if (!controller.signal.aborted) freshness.textContent = 'Showing last known figures. Retrying…';
        } finally {
            if (poll === controller) poll = undefined;
        }
    }
    const visibility = () => (document.hidden ? stopPoll() : refreshUsage());
    const timer = setInterval(refreshUsage, REFRESH_MS);
    document.addEventListener('visibilitychange', visibility);
    dialog.addEventListener(
        'close',
        () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', visibility);
            stopPoll();
        },
        { once: true }
    );

    async function update(operation) {
        stopPoll();
        run.disabled = clear.disabled = history.select.disabled = recovery.select.disabled = true;
        status.textContent = '';
        try {
            await operation();
        } catch (error) {
            if (current) render(current);
            status.textContent = error.message;
        } finally {
            run.disabled = clear.disabled = history.select.disabled = recovery.select.disabled = false;
        }
    }

    for (const { select } of [recovery, history]) {
        select.onchange = () =>
            update(async () => {
                const value = Number(select.value);
                if (
                    select === history.select &&
                    value &&
                    !confirm(
                        value === NO_HISTORY
                            ? 'Clear all history for this account, including unread entries? Future completed and cancelled items will disappear immediately. Saved chats, pending jobs and recovery items stay intact.'
                            : 'Remove existing and future history entries after ' +
                                  hours.get(value) +
                                  '? Older entries, including unread ones, will disappear now. Saved chats and recovery items stay intact.'
                    )
                ) {
                    render(current);
                    return;
                }
                render(await request('retention', { name: select.name, hours: value }));
                status.textContent =
                    select === recovery.select
                        ? 'Saved. Applies to future recovery items on this account.'
                        : 'History retention saved.';
                if (select === history.select) onChange();
            });
    }
    clear.onclick = () =>
        update(async () => {
            const { items } = await request('clear-preview');
            if (!dialog.open || panel.hidden || !confirmClear(items)) return;
            render(await request('clear-data', { items }));
            status.textContent = 'Queue data cleared. Saved chats and pending jobs are unchanged.';
            onChange();
        });

    async function load(enabled) {
        stopPoll();
        section.hidden = true;
        if (!enabled) return;
        status.textContent = '';
        try {
            render(await request('storage'));
            section.hidden = false;
        } catch {
            return 'Storage unavailable. Run checks again.';
        }
    }
    return { section, load, setVisible: (visible) => (visible ? refreshUsage() : stopPoll()) };
}
