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
            'For standard installs only. This copies the plugin and backs up config.yaml before enabling server plugins. Only run trusted code. Plugins have SillyTavern’s file access.'
        ),
        el('strong', '', '2. Restart SillyTavern'),
        el(
            'div',
            '',
            'Start the server again, then choose Verify setup. If you signed out, refresh the page and sign back in.'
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
    async function check(initial = false) {
        verify.disabled = true;
        status.hidden = false;
        status.textContent = 'Checking the server plugin…';
        const health = await request('health').catch(() => null);
        if (!dialog.open) return;
        const result = setupResult(health);
        steps.hidden = !result.install;
        status.hidden = initial && !health;
        status.textContent = result.message;
        status.classList.toggle('cq-installed', !!result.ready);
        if (result.ready) {
            verify.textContent = 'Done';
            verify.setAttribute('aria-label', 'Done');
            verify.title = 'Done';
            verify.onclick = close.onclick;
        }
        verify.disabled = false;
    }
    verify.onclick = () => check();
    steps.hidden = true;
    dialog.append(header, installed, steps, status, actions);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    check(true);
}
