import { button, el } from './dom.js';
import { recoveryNotice, label } from './state.js';
import { request } from './integration.js';

const RENEW_INTERVAL_MS = 25_000;

export async function editMessage(job, { perform, accept }) {
    const { message, token } = await request('edit', { action: 'begin', id: job.id });
    const dialog = el('dialog', 'cq-review cq-editor');
    dialog.setAttribute('aria-label', 'Edit queued message');
    const title = el('strong', '', 'Edit queued message');
    const text = el('textarea', 'cq-text');
    text.setAttribute('aria-label', 'Queued message');
    text.maxLength = 32000;
    text.value = message;
    const info = el(
        'p',
        'cq-edit-hint',
        'Your place is held while you edit. The model and chat context stay the same. Text is sent as written.'
    );
    const error = el('div', 'cq-problem');
    error.setAttribute('role', 'alert');
    const buttons = el('div', 'cq-edit-actions');
    const cancel = button('cq-control', 'Cancel edit', null, 'Cancel');
    const save = button('cq-control cq-save', 'Save changes', null, 'Save changes');
    buttons.append(cancel, save);
    dialog.append(title, el('div', 'cq-destination', job.label + ' · ' + job.chat), text, info, error, buttons);
    document.body.append(dialog);
    let saved = false,
        saving = false;
    const edit = (action, extra = {}) => request('edit', { id: job.id, action, token, ...extra });
    const keep = window.setInterval(async () => {
        if (saving) return;
        try {
            await edit('renew');
        } catch {
            error.textContent = 'Could not confirm your hold. Copy your text before closing.';
        }
    }, RENEW_INTERVAL_MS);
    dialog.onclose = () => {
        clearInterval(keep);
        dialog.remove();
        if (!saved)
            perform(async () => {
                accept(await edit('discard'));
            });
    };
    dialog.oncancel = (e) => {
        if (saving) e.preventDefault();
    };
    cancel.onclick = () => dialog.close();
    save.onclick = () =>
        perform(async () => {
            saving = true;
            save.disabled = cancel.disabled = text.readOnly = true;
            try {
                accept(await edit('save', { message: text.value }));
                saved = true;
                dialog.close();
            } catch (e) {
                error.textContent = e.message;
                save.disabled = cancel.disabled = text.readOnly = saving = false;
            }
        });
    dialog.onkeydown = (e) => {
        e.stopPropagation();
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            save.click();
        }
    };
    dialog.showModal();
    text.focus();
    text.setSelectionRange(text.value.length, text.value.length);
}

export async function review(job) {
    const detail = await request('detail', { id: job.id });
    const dialog = el('dialog', 'cq-review');
    dialog.append(el('strong', '', job.label + ' · ' + label[job.state]));
    if (job.error) dialog.append(el('p', 'cq-problem', recoveryNotice(job)));
    const done = button('cq-control', 'Close details', null, 'Close');
    done.onclick = () => dialog.close();
    for (const [name, value] of [
        ['Message', detail.message],
        ['First response', detail.reply],
        ...(detail.swipes ?? []).map((reply, i) => ['Swipe ' + (i + 1), reply]),
    ]) {
        if (!value) continue;
        const line = el('div', 'cq-section', name);
        const copy = button('cq-link', 'Copy ' + name.toLowerCase(), 'copy', 'Copy');
        copy.onclick = async () => {
            try {
                await navigator.clipboard.writeText(value);
                copy.textContent = 'Copied';
            } catch {
                copy.textContent = 'Select text to copy';
            }
        };
        line.append(copy);
        dialog.append(line, el('pre', '', value));
    }
    dialog.append(done);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
}
