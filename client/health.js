import { request } from './integration.js';
import { compatiblePlugin, versionGap } from './report.js';

export const versionChanges = new EventTarget();
let latest = 0;

// Share the version observed by setup, diagnostics and the queue. A failed
// request during restart cannot confirm an update or erase an existing warning.
export async function readHealth(body = {}) {
    const id = ++latest;
    const health = await request('health', body).catch(() => null);
    const version = health?.pluginVersion;
    const gap = versionGap(version);
    if (id === latest && (gap || compatiblePlugin(version)))
        versionChanges.dispatchEvent(new CustomEvent('change', { detail: gap }));
    return health;
}
