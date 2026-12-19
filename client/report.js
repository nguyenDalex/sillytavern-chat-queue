export const clientVersion = '1.11.0';
const version = (value) => (typeof value === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(value) ? value : null);
const models = new Map([
    ['available', ['Listed']],
    ['missing', ['No model', 'Choose a model in API Connections.']],
    ['unsaved', ['Unsaved', 'Save the connection in SillyTavern and run checks again.']],
    ['unsupported', ['Unsupported', 'Choose Chat Completion → Custom (OpenAI-compatible) in API Connections.']],
    [
        'endpoint',
        [
            'Invalid URL',
            'Use HTTP with localhost, 127.0.0.1, host.docker.internal, a private IPv4 address or a single Docker service name. Omit credentials, query strings and fragments.',
        ],
    ],
    [
        'unresolved',
        [
            'Name unavailable',
            'Check the service name and make sure SillyTavern and the model share a Docker network.',
        ],
    ],
    ['nonprivate', ['Blocked address', 'All model service addresses must be private IPv4 addresses.']],
    ['redirect', ['Redirect blocked', 'Save the final private model base URL in API Connections.']],
    ['proxy', ['Proxy enabled', 'LAN and Docker services require a direct connection without a request proxy.']],
    ['settings', ['Unavailable', 'Save your SillyTavern settings and try again.']],
    ['unlisted', ['Unlisted', 'The endpoint responded but did not list the selected model. Check its ID.']],
    [
        'unavailable',
        ['Unverified', 'Check the local model server and its /models support. Generation may still work.'],
    ],
]);

// Both display and clipboard use fixed vocabulary. No raw response fields,
// provider messages, local addresses or job content enter the report.
export function checks(health, fallbackVersion) {
    const rows = [];
    const add = (label, value, hint) => rows.push({ label, value, hint });
    add('Extension', clientVersion);
    const plugin = version(health?.pluginVersion);
    const st = version(health?.version) ?? version(fallbackVersion);
    add(
        'Server plugin',
        plugin ?? 'Unreachable',
        !plugin
            ? 'Install both components, set enableServerPlugins to true in config.yaml, restart SillyTavern and sign in again.'
            : plugin !== clientVersion
              ? 'Update both components, restart and refresh.'
              : undefined
    );
    add('SillyTavern', st ?? 'Unknown', st && !st.startsWith('1.19.') ? 'Use SillyTavern 1.19.x.' : undefined);
    if (!plugin) return rows;
    add(
        'Node.js',
        version(health.node) ?? 'Unknown',
        health.sqlite === false
            ? 'Use Node 22.13+, 24 or 26 with built-in SQLite. Check the startup log.'
            : undefined
    );
    if (health.http === false)
        add(
            'Server listener',
            'Unsupported',
            'The worker needs local HTTP. Keep external HTTPS on a reverse proxy.'
        );
    const flag = (label, state, yes, no, hint) => {
        if (state === true) add(label, yes);
        if (state === false) add(label, no, hint);
    };
    flag(
        'Chat integrity',
        health.integrity,
        'Enabled',
        'Disabled',
        'Enable backups.chat.checkIntegrity in config.yaml and restart.'
    );
    flag(
        'Queue database',
        health.database,
        'Readable',
        'Unavailable',
        'Check permissions on the queue data folder and restart.'
    );
    if (health.worker === 'paused') add('Background worker', 'Paused');
    else if (health.worker === 'ready') add('Background worker', 'Ready');
    else add('Background worker', 'Stopped', 'Check the SillyTavern startup log.');
    add('Selected model', ...(models.get(health.model) ?? ['Unchecked']));
    return rows;
}

export function reportText(rows) {
    return ['SillyTavern Chat Queue', ...rows.map(({ label, value }) => label + ': ' + value)].join('\n');
}
