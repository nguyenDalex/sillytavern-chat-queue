import { conflictWarnings } from './conflicts.js';
import { extensionTypes } from '/scripts/extensions.js';
import { getCurrentUserHandle, isAdmin } from '/scripts/user.js';
import { actionButton, el, icon, iconButton, selectField } from './dom.js';
import { request } from './integration.js';
import { clientVersion } from './report.js';
import { installCommand, managerPath, repository, setupResult } from './setup-plan.js';

const project = 'https://github.com/nguyenDalex/' + repository;

function manualSteps(source, scope) {
    const archive = el('a', 'cq-source-link', 'GitHub source ZIP · v' + clientVersion);
    archive.href = project + '/archive/refs/tags/v' + clientVersion + '.zip';
    archive.target = '_blank';
    archive.rel = 'noopener noreferrer';
    const steps = [el('strong', '', '1. Find the server files')];
    if (source) {
        steps.push(
            el('div', '', 'Open this folder in your installed extension'),
            el('code', 'cq-command', source + '/server/')
        );
        if (scope === 'global')
            steps.push(
                el(
                    'div',
                    'cq-diag-note',
                    'On a Docker host, look in your extensions mount for ' + repository + '/server/.'
                )
            );
        steps.push(el('div', '', 'If you can’t access that folder, extract server/ from the matching ZIP.'));
    } else {
        steps.push(
            el('div', '', 'Extract the matching ZIP and open server/. The browser extension is already installed.')
        );
    }
    steps.push(
        archive,
        el('strong', '', '2. Copy the files'),
        el(
            'div',
            '',
            'Copy the contents of server/ into plugins/ChatQueue/. Check that index.mjs sits directly inside ChatQueue.'
        ),
        el('code', 'cq-command', 'plugins/ChatQueue/index.mjs'),
        el(
            'div',
            'cq-diag-note',
            'Use the mounted plugins folder for Docker. Back up an existing installation before updating. Manual copies have no installer rollback.'
        ),
        el('strong', '', '3. Enable plugins and restart'),
        el(
            'div',
            '',
            'Review every plugin in plugins/ first. This setting enables all of them. Back up and edit config.yaml (usually config/config.yaml on Docker). Change the existing line and save.'
        ),
        el('code', 'cq-command', 'enableServerPlugins: true'),
        el(
            'div',
            '',
            'Keep backups.chat.checkIntegrity enabled. Restart SillyTavern from your server or hosting panel.'
        )
    );
    return steps;
}

function dockerConfigStep() {
    return [
        el('strong', '', '1. Enable server plugins'),
        el('div', '', 'Review every plugin in plugins/ first. This setting enables all of them.'),
        el(
            'div',
            '',
            'In your Compose folder, back up and open config/config.yaml. Change the existing enableServerPlugins line from false to true and save.'
        ),
        el('code', 'cq-command', 'enableServerPlugins: true'),
        el(
            'div',
            'cq-diag-note',
            'If your mounts differ, use the host folder mapped to /home/node/app/config. Keep backups.chat.checkIntegrity enabled. The Docker installer leaves this file unchanged.'
        ),
    ];
}

function instructions() {
    const section = el('div', 'cq-setup-steps');
    const admin = isAdmin();
    const scope = new URL(import.meta.url).pathname.endsWith('/' + repository + '/client/setup.js')
        ? extensionTypes['third-party/' + repository]
        : null;
    if (!admin) {
        section.append(
            el('strong', '', 'Ask your server administrator'),
            el(
                'div',
                '',
                'The server owner needs to install the matching plugin from a trusted copy and restart SillyTavern. Send them the guide below.'
            )
        );
        return section;
    }
    const handle = getCurrentUserHandle();
    const source = managerPath(scope, handle);
    const { label: picker, select: layout } = selectField(
        'Installation type',
        [
            ['native', 'Standard'],
            ['docker', 'Docker Compose'],
            ['manual', 'Manual (no terminal)'],
        ],
        source ? 'native' : 'manual'
    );
    const body = el('div', 'cq-setup-body');
    section.append(picker, body);
    const directions = el('div', '');
    const code = el('code', 'cq-command');
    const copy = actionButton('Copy command', { glyph: 'copy' });
    const notice = el('span', 'cq-diag-note');
    notice.setAttribute('role', 'status');
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(code.textContent);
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
    const review = el('div', 'cq-diag-note');
    const restart = el('div', '');
    const restartCommand = el('code', 'cq-command', 'docker compose restart sillytavern');
    const verifyNote = el(
        'div',
        'cq-diag-note',
        'Keep this guide open for automatic verification. Refresh and sign back in if your session expires.'
    );
    function updateLayout() {
        if (layout.value === 'manual') {
            body.replaceChildren(...manualSteps(source, scope), verifyNote);
            return;
        }
        const docker = layout.value === 'docker';
        const command = installCommand(scope, handle, admin, layout.value);
        notice.textContent = '';
        row.hidden = !command;
        if (docker && !command) {
            body.replaceChildren(el('div', '', 'For a ZIP or custom layout, select Manual (no terminal).'));
            return;
        }
        code.textContent = command ?? 'node install.mjs "/path/to/SillyTavern" server';
        let note;
        if (docker) {
            note = 'Mount /home/node/app/plugins to keep the plugin across container replacements.';
            directions.textContent =
                'Run from the Compose folder. This uses Node.js inside the container. Check the service name with docker compose ps --services and replace sillytavern in both commands if needed.';
        } else {
            note = command
                ? 'If needed, --configure backs up config.yaml and sets enableServerPlugins: true. If other plugins would be enabled, setup stops for your review.'
                : 'The installer leaves configuration unchanged. Plugins have SillyTavern’s file access.';
            directions.textContent = command
                ? 'Run this as the server owner in the SillyTavern folder containing server.js.'
                : 'Review all plugins. Set enableServerPlugins and backups.chat.checkIntegrity to true in config.yaml. From the trusted extracted ZIP, replace the example path with your SillyTavern folder. Install the server component only.';
        }
        review.textContent = 'Review the preview and type yes to approve or press Enter to cancel. ' + note;
        restart.textContent = docker
            ? 'Run from the same Compose folder after installation.'
            : 'Restart SillyTavern as usual.';
        body.replaceChildren(
            ...(docker ? dockerConfigStep() : []),
            el('strong', '', (docker ? '2' : '1') + '. Install the server plugin'),
            directions,
            code,
            row,
            review,
            el('strong', '', (docker ? '3' : '2') + '. Restart SillyTavern'),
            restart,
            ...(docker ? [restartCommand] : []),
            verifyNote
        );
    }
    layout.onchange = updateLayout;
    updateLayout();
    return section;
}

export function showSetup(showGuide = false) {
    if (document.querySelector('dialog.cq-setup[open]')) return;
    const dialog = el('dialog', 'cq-review cq-diagnostics cq-setup');
    dialog.setAttribute('aria-label', 'Set up Chat Queue');
    const header = el('div', 'cq-diag-line');
    const close = iconButton('Close setup', 'xmark');
    close.onclick = () => dialog.close();
    header.append(el('strong', '', 'Set up Chat Queue'), close);
    const installed = el('div', 'cq-installed');
    installed.append(icon('circle-check'), 'Extension installed · ' + clientVersion);
    const steps = instructions();
    const conflicts = el('div', 'cq-conflict');
    conflicts.hidden = true;
    const status = el('div', 'cq-setup-status');
    status.setAttribute('role', 'status');
    const actions = el('div', 'cq-diag-actions');
    const guide = el('a', '', 'Installation guide');
    guide.href = project + '#install';
    guide.target = '_blank';
    guide.rel = 'noopener noreferrer';
    const verify = actionButton('Verify setup', { glyph: 'rotate', variant: 'primary' });
    actions.append(guide, verify);
    let timer;
    let checked = false;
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
        steps.hidden = !result.install && showGuide !== true;
        if (manual || !checked || result.ready) {
            const warnings = await conflictWarnings(health);
            if (!dialog.open) return;
            checked = true;
            conflicts.hidden = !warnings.length;
            conflicts.textContent = warnings.join(' ');
        }
        const message = !manual && !health ? 'Waiting for the server plugin…' : result.message;
        if (status.textContent !== message) status.textContent = message;
        status.classList.toggle('cq-installed', !!result.ready);
        if (result.ready && !conflicts.hidden) {
            status.textContent = 'Worker connected. Review the warnings above before queuing.';
            status.classList.remove('cq-installed');
        } else if (result.ready) {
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
        'Chat Queue stores prompts and unsaved replies in plain text in a SQLite file on your SillyTavern server. Saving or cancelling removes message text from the queue. Recovery items expire after 24 hours by default. Change this in Options → Diagnostics. Your model receives the prompt. Chat Queue sends no chats to GitHub or the developer.'
    );
    dialog.append(header, installed, conflicts, privacy, steps, status, actions);
    dialog.onclose = () => {
        clearTimeout(timer);
        dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
    check();
}
