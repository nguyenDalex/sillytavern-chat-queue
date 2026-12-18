import { button, el } from './dom.js';
import { request } from './integration.js';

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
            new Option(hours.get(value) ?? (name === 'history' ? 'Off' : 'Until dismissed'), String(value))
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
            'Clear queue data for this account?',
            '',
            'History entries: ' + history,
            'Recovery items: ' + recovery,
            'Timing estimates will reset.' + warning,
            '',
            'Saved chats, pending jobs and settings stay intact.',
        ].join('\n')
    );
}

export function createStorage(dialog, run, onChange) {
    const section = el('section', 'cq-storage');
    section.setAttribute('aria-label', 'Queue storage');
    const usage = el('div', 'cq-usage');
    const recovery = selector('recovery', 'Recovery window', [1, 24, 168, 0]);
    const history = selector('history', 'History cleanup', [0, 1, 24, 168, 720]);
    const note = el('div', 'cq-diag-note');
    const status = el('div', 'cq-diag-note');
    status.setAttribute('role', 'status');
    const footer = el('div', 'cq-diag-line');
    const clear = button('cq-control', 'Clear data', 'trash-can', 'Clear data');
    footer.append(el('span', 'cq-diag-note', 'Remove history, recovery items and timing estimates.'), clear);
    section.append(usage, recovery.label, history.label, note, footer, status);

    let current;
    function render(data) {
        current = data;
        const { pending, recovery: unsaved, history: saved } = data.usage;
        usage.replaceChildren(
            el('strong', '', 'Estimated queue storage · ' + size(pending.bytes + unsaved.bytes + saved.bytes)),
            usageLine('Pending', pending),
            usageLine('Recovery with unsaved text', unsaved),
            usageLine('History', saved)
        );
        history.select.value = String(data.history);
        recovery.select.value = String(data.recovery);
        note.textContent =
            (data.recovery
                ? 'Recovery applies to future errors.'
                : 'Future recovery items keep text indefinitely.') +
            (data.history
                ? ' Cleanup includes unread history. Saved chats stay intact.'
                : ' History keeps up to 20 entries.');
    }

    async function update(operation) {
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
                        'Remove existing and future history entries after ' +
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
                        : 'History cleanup saved.';
                if (select === history.select) onChange();
            });
    }
    clear.onclick = () =>
        update(async () => {
            const { items } = await request('clear-preview');
            if (!dialog.open || !confirmClear(items)) return;
            render(await request('clear-data', { items }));
            status.textContent = 'Queue data cleared. Saved chats and pending jobs are unchanged.';
            onChange();
        });

    async function load(enabled) {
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
    return { section, load };
}
