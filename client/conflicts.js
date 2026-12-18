import { extensionNames, extension_settings } from '/scripts/extensions.js';

// Probe only the known local health route. BackgroundGen can still run when its
// browser extension is disabled. Never copy its response into a diagnostic report.
async function backgroundServer() {
    try {
        const response = await fetch('/api/plugins/bg-gen/health', {
            cache: 'no-store',
            redirect: 'error',
            signal: AbortSignal.timeout(2500),
        });
        if (response.status === 404) return false;
        if (response.ok && (await response.json()).ok === true) return true;
    } catch {
        // A proxy or offline server can prevent a definitive result.
    }
    return null;
}

export async function conflictWarnings(health) {
    const disabled = extension_settings.disabledExtensions ?? [];
    const browser = extensionNames.some(
        (name) => /^third-party\/(?:sillytavern-)?backgroundgen$/i.test(name) && !disabled.includes(name)
    );
    const copies = extensionNames.filter((name) =>
        /^third-party\/(chatqueue|sillytavern-chat-queue)$/i.test(name)
    );
    const server = await backgroundServer();
    const warnings = [];
    if (health?.duplicateClient || copies.length > 1) {
        warnings.push(
            'Multiple Chat Queue browser copies detected. Keep one installation for this account, then refresh.'
        );
    }
    if (browser)
        warnings.push('BackgroundGen is enabled. Disable it in Manage extensions before using Chat Queue.');
    if (server)
        warnings.push(
            'The BackgroundGen server plugin is running. Finish its jobs, move its folder outside plugins and restart SillyTavern.'
        );
    if (server === null)
        warnings.push('Could not check the BackgroundGen server. Check the SillyTavern startup log.');
    return warnings;
}
