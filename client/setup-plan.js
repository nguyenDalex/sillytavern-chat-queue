import { compatiblePlugin, checks, versionGap } from './report.js';

export const repository = 'sillytavern-chat-queue';

// Only use a known checkout and a safe profile name for paths and commands.
export function managerPath(scope, handle) {
    if (scope === 'global') return 'public/scripts/extensions/third-party/' + repository;
    if (scope === 'local' && typeof handle === 'string' && /^[a-zA-Z0-9_-]+$/.test(handle)) {
        return 'data/' + handle + '/extensions/' + repository;
    }
    return null;
}

export function installCommand(scope, handle, admin, layout = 'native') {
    const source = managerPath(scope, handle);
    if (!admin || !source || !['native', 'docker'].includes(layout)) return null;
    // Compose executes Node in the app directory. Host bind-mount names can differ.
    const install = 'node ./' + source + '/install.mjs . server';
    return (layout === 'docker' ? 'docker compose exec sillytavern ' : '') + install + ' --configure';
}

export function setupResult(health) {
    if (!health)
        return {
            install: true,
            message:
                'Server plugin unreachable. If installed, check for enableServerPlugins: true in the active config.yaml, then restart SillyTavern and refresh.',
        };
    const gap = versionGap(health.pluginVersion);
    if (gap) return { install: gap.target === 'server', message: gap.hint };
    if (!compatiblePlugin(health.pluginVersion))
        return { message: 'Could not verify the server plugin version. Check Options → Diagnostics.' };
    // Setup checks the worker without sending model addresses or generating a prompt.
    const issue = checks({ ...health, model: undefined }).find((row) => row.hint);
    if (issue) return { message: issue.hint };
    if (!health.database || !health.integrity || !health.http || !health.sqlite)
        return { message: 'Could not verify the server. Open Options → Diagnostics for details.' };
    return {
        ready: true,
        message:
            health.worker === 'paused'
                ? 'Setup complete. Resume the queue when ready.'
                : 'Setup complete. The background worker is ready.',
    };
}
