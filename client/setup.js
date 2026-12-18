import { extensionTypes } from '/scripts/extensions.js';
import { getCurrentUserHandle, isAdmin } from '/scripts/user.js';
import { button, el, icon } from './dom.js';
import { request } from './integration.js';
import { clientVersion } from './report.js';
import { installCommand, repository, setupResult } from './setup-plan.js';

function instructions() {
    const section = el('div', 'cq-setup-steps');
    const admin = isAdmin();
    const scope = new URL(import.meta.url).pathname.endsWith('/' + repository + '/client/setup.js')
        ? extensionTypes['third-party/' + repository]
        : null;
    const command = installCommand(scope, getCurrentUserHandle(), admin);
    if (!command) {
        section.append(
            el('strong', '', admin ? 'Manual installation' : 'Ask your server administrator'),
            el(
                'div',
                '',
                admin
                    ? 'Use the installation guide below for a ZIP or custom folder. Install the server component only.'
                    : 'The server owner needs to install the matching plugin from a trusted copy and restart SillyTavern. Send them the guide below.'
            )
        );
        return section;
    }
    const code = el('code', 'cq-command', command);
    const copy = button('cq-control', 'Copy command', 'copy', 'Copy command');
    const notice = el('span', 'cq-diag-note');
    notice.setAttribute('role', 'status');
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(command);
            notice.textContent = 'Command copied.';
        } catch {
            const range = document.createRange();
            range.selectNodeContents(code);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            notice.textContent = 'Copy the selected text.';
        }
    };
    const row = el('div', 'cq-diag-line');
    row.append(copy, notice);
    section.append(
        el('strong', '', '1. Install the server plugin'),
        el(
            'div',
            '',
            'Open a terminal in the folder containing server.js. Run this as the user who starts SillyTavern.'
        ),
        code,
        row,
        el(
            'div',
            'cq-diag-note',
            'Review the terminal preview. Type yes to approve or press Enter to cancel. Setup backs up config.yaml before enabling plugins. Plugins have SillyTavern’s file access.'
        ),
        el('strong', '', '2. Restart SillyTavern'),
        el(
            'div',
            '',
            'Leave this window open. It checks automatically after restart. If your session expires, refresh and sign back in.'
        )
    );
    return section;
}

export function showSetup() {
    if (document.querySelector('dialog.cq-setup[open]')) return;
    const dialog = el('dialog', 'cq-review cq-diagnostics cq-setup');
    dialog.setAttribute('aria-label', 'Set up Chat Queue');
    const header = el('div', 'cq-diag-line');
    const close = button('cq-link', 'Close setup', 'xmark');
    close.onclick = () => dialog.close();
    header.append(el('strong', '', 'Set up Chat Queue'), close);
    const installed = el('div', 'cq-installed');
    installed.append(icon('circle-check'), 'Extension installed · ' + clientVersion);
    const steps = instructions();
    const status = el('div', 'cq-setup-status');
    status.setAttribute('role', 'status');
    const actions = el('div', 'cq-diag-actions');
    const guide = el('a', '', 'Docker & manual setup');
    guide.href = 'https://github.com/nguyenDalex/sillytavern-chat-queue#manual-setup';
    guide.target = '_blank';
    guide.rel = 'noopener noreferrer';
    const verify = button('cq-control', 'Verify setup', 'rotate', 'Verify setup');
    actions.append(guide, verify);
    let timer;
    async function check(manual = false) {
        clearTimeout(timer);
        if (!dialog.open) return;
        verify.disabled = true;
        if (manual) {
            status.hidden = false;
            status.textContent = 'Checking the server plugin…';
        }
        const health = await request('health').catch(() => null);
        if (!dialog.open) return;
        const result = setupResult(health);
        steps.hidden = !result.install;
        const message = !manual && !health ? 'Waiting for the server plugin…' : result.message;
        if (status.textContent !== message) status.textContent = message;
        status.classList.toggle('cq-installed', !!result.ready);
        if (result.ready) {
            verify.textContent = 'Done';
            verify.setAttribute('aria-label', 'Done');
            verify.title = 'Done';
            verify.onclick = close.onclick;
        } else {
            timer = setTimeout(check, 4000);
        }
        verify.disabled = false;
    }
    verify.onclick = () => check(true);
    steps.hidden = true;
    const privacy = el(
        'div',
        'cq-diag-note',
        'Chat Queue stores prompts and unsaved replies in plain text in a SQLite file on your SillyTavern server. Saving or cancelling removes message text from the queue. Recovery items expire after 24 hours by default. Change this in the queue gear. Your model receives the prompt. Chat Queue sends no chats to GitHub or the developer.'
    );
    dialog.append(header, installed, privacy, steps, status, actions);
    dialog.onclose = () => {
        clearTimeout(timer);
        dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
    check();
}
