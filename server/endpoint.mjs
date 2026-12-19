import { lookup } from 'node:dns/promises';
import http from 'node:http';
import { isIPv4 } from 'node:net';
import { Problem } from './chat.mjs';

const local = new Set(['localhost', '127.0.0.1', 'host.docker.internal']);
const service = /^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$/i;
const format = /^http:\/\/([a-z0-9._-]+)(?::([1-9]\d{0,4}))?((?:\/[\w.-]+)*\/?)$/i;
const privateIP = (ip) => isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);

export class EndpointProblem extends Problem {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

// Check the literal spelling before URL parsing can normalize numeric hosts,
// dot segments, escaped characters or whitespace into a different destination.
export function endpoint(value) {
    const match = typeof value === 'string' && value.length <= 2048 && format.exec(value);
    if (match) {
        const [, raw, port = '80', path] = match;
        const host = raw.toLowerCase();
        const safePath = !path.split('/').some((part) => part === '.' || part === '..');
        const singleName = service.test(host) && !/^(?:\d+|0x[a-f0-9]*)$/.test(host);
        if (safePath && Number(port) <= 65535 && (local.has(host) || privateIP(host) || singleName)) {
            return { host, port: Number(port), path: path.replace(/\/$/, ''), local: local.has(host) };
        }
    }
    throw new EndpointProblem(
        'endpoint',
        'Use an HTTP base URL with localhost, 127.0.0.1, host.docker.internal, a private IPv4 address or a single Docker service name. Remove credentials, query strings and fragments.'
    );
}

// Recheck on admission and immediately before every outbound request, including
// retries and swipes. Never pass a service name to a second DNS lookup.
export async function resolveEndpoint(value, resolve = lookup) {
    const target = endpoint(value);
    if (target.local) return target;
    if (globalThis.COMMAND_LINE_ARGS?.requestProxyEnabled || http.globalAgent.options?.proxyEnv) {
        throw new EndpointProblem(
            'proxy',
            'LAN and Docker service connections require direct access without a request proxy.'
        );
    }
    if (privateIP(target.host)) return { ...target, address: target.host };
    let answers, timer;
    try {
        answers = await Promise.race([
            resolve(target.host, { all: true }),
            new Promise((_, reject) => {
                timer = setTimeout(reject, 3000);
            }),
        ]);
    } catch {
        throw new EndpointProblem(
            'unresolved',
            'SillyTavern could not resolve the model service. Check its name and shared Docker network.'
        );
    } finally {
        clearTimeout(timer);
    }
    if (!answers?.length || !answers.every(({ address }) => privateIP(address))) {
        throw new EndpointProblem('nonprivate', 'The model service must resolve only to private IPv4 addresses.');
    }
    return { ...target, address: answers[0].address };
}
