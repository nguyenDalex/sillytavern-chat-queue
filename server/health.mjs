import fs from 'node:fs';
import path from 'node:path';
import { session } from './model.mjs';
import { EndpointProblem } from './endpoint.mjs';
import { withEndpoint } from './relay.mjs';

export const pluginVersion = '1.15.0';

// Only query the saved local connection through SillyTavern's normal model
// list route. Never return model names, addresses, credentials or raw errors.
export async function modelStatus(req) {
    if (!req.body?.custom) return 'unsupported';
    let url;
    try {
        const file = path.join(req.user.directories.root, 'settings.json');
        url = JSON.parse(fs.readFileSync(file, 'utf8')).oai_settings?.custom_url;
    } catch {
        return 'settings';
    }
    if (url !== req.body.url) return 'unsaved';
    if (!req.body.model) return 'missing';
    return probeModel({ custom_url: url, model: req.body.model }, session(req), AbortSignal.timeout(5000));
}

// Use the captured connection and the existing authenticated SillyTavern
// status route. A probe never contains the chat or invokes generation.
export async function probeModel({ custom_url: url, model }, { port, headers }, signal) {
    try {
        return await withEndpoint(url, 'status', signal, async (custom_url) => {
            const response = await fetch('http://127.0.0.1:' + port + '/api/backends/chat-completions/status', {
                method: 'POST',
                headers,
                redirect: 'error',
                signal,
                body: JSON.stringify({ chat_completion_source: 'custom', custom_url }),
            });
            const data = await response.json();
            if (!response.ok || data?.error || !Array.isArray(data?.data)) return 'unavailable';
            return data.data.some((entry) => entry?.id === model) ? 'available' : 'unlisted';
        });
    } catch (error) {
        if (error instanceof EndpointProblem) return error.code;
        return 'unavailable';
    }
}

// SillyTavern hides a global copy when a profile has a folder with the same name.
export function duplicateClient(
    local,
    shared = path.resolve(import.meta.dirname, '../../public/scripts/extensions/third-party')
) {
    let count = 0;
    for (const folder of [local, shared]) {
        if (!folder) continue;
        for (const name of ['ChatQueue', 'sillytavern-chat-queue']) {
            if (fs.existsSync(path.join(folder, name, 'manifest.json'))) count++;
        }
    }
    return count > 1;
}

export function registerHealth(router, startup, getQueue) {
    router.post('/health', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const owner = req.user?.profile?.handle;
        if (!owner || !req.user.directories) return res.status(403).json({ error: 'Sign in to SillyTavern.' });
        const queue = getQueue();
        const result = {
            ...startup,
            pluginVersion,
            node: process.versions.node,
            http: !req.socket.encrypted,
            duplicateClient: duplicateClient(req.user.directories.extensions),
        };
        if (queue && !queue.closed) {
            try {
                result.worker = queue.store.isPaused(owner) ? 'paused' : 'ready';
                result.database = true;
                if (req.body?.diagnostics && queue.failureCounts) result.failures = queue.failureCounts(owner);
            } catch {
                result.database = false;
            }
            if (result.http && result.database) result.model = await modelStatus(req);
        }
        res.json(result);
    });
}
