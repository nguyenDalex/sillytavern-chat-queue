import { actionButton, el, icon } from './dom.js';
import { versionChanges } from './health.js';
import { installation, showSetup } from './setup.js';
import { installCommand } from './setup-plan.js';

function copyOptions(actions, notice, open) {
    const { scope, handle, admin } = installation();
    if (!installCommand(scope, handle, admin)) return;
    const toggle = actionButton('Copy update command', { glyph: 'copy' });
    const choices = el('div', 'cq-update-actions');
    const status = el('div', 'cq-update-status');
    status.setAttribute('role', 'status');
    choices.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.onclick = () => {
        choices.hidden = !choices.hidden;
        toggle.setAttribute('aria-expanded', String(!choices.hidden));
        status.textContent = choices.hidden ? '' : 'Choose where you run SillyTavern.';
    };
    for (const [layout, name] of [
        ['native', 'Standard'],
        ['docker', 'Docker Compose'],
    ]) {
        const copy = actionButton(name);
        copy.onclick = async () => {
            open.onclick = () => showSetup(true, layout);
            try {
                await navigator.clipboard.writeText(installCommand(scope, handle, admin, layout));
                status.textContent =
                    layout === 'docker'
                        ? 'Copied. Run in your Compose folder. Review, confirm and restart the service.'
                        : 'Copied. Run in your SillyTavern folder. Review, confirm and restart SillyTavern.';
                choices.hidden = true;
                toggle.setAttribute('aria-expanded', 'false');
                toggle.focus();
            } catch {
                showSetup(true, layout);
            }
        };
        choices.append(copy);
    }
    actions.append(toggle);
    notice.append(status, choices);
}

export function createUpdateNotice(onChange) {
    const notice = el('div', 'cq-update');
    notice.setAttribute('role', 'status');
    notice.hidden = true;
    let displayed;
    versionChanges.addEventListener('change', ({ detail: gap }) => {
        if (displayed === gap?.versions) return;
        displayed = gap?.versions;
        notice.hidden = !gap;
        notice.replaceChildren();
        if (gap) {
            const title = el('strong', '');
            title.append(icon('triangle-exclamation'), ' ' + gap.title);
            notice.append(title, el('div', 'cq-versions', gap.versions));
            if (gap.target === 'client') {
                notice.append(el('div', '', gap.hint));
            } else {
                const actions = el('div', 'cq-update-actions');
                const open = actionButton('View update instructions', { variant: 'primary' });
                open.onclick = () => showSetup(true);
                actions.append(open);
                notice.append(actions);
                copyOptions(actions, notice, open);
            }
        }
        onChange(gap?.title);
    });
    return notice;
}
