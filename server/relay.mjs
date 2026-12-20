import http from 'node:http';
import { Refused } from './failures.mjs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream';
import { EndpointProblem, resolveEndpoint } from './endpoint.mjs';

// SillyTavern prepares the model request and applies its Custom API key, but
// its HTTP client can follow redirects. For LAN requests give it a one-use
// loopback URL. The final hop uses its global HTTP agent (including the native
// private-address filter) and a fixed IP, method and path. No redirect follows.
export async function withEndpoint(value, operation, signal, run) {
    const target = await resolveEndpoint(value);
    signal.throwIfAborted();
    if (target.local) return run(value);

    const prefix = '/' + randomUUID();
    const status = operation === 'status';
    const method = status ? 'GET' : 'POST';
    const suffix = status ? '/models' : '/chat/completions';
    let used = false;
    let redirected = false;
    let refusal;
    const server = http.createServer((req, res) => {
        if (used || req.method !== method || req.url !== prefix + suffix) {
            res.writeHead(404).end();
            return;
        }
        used = true;
        server.close();
        const headers = { Host: target.host + ':' + target.port, 'Content-Type': 'application/json' };
        if (req.headers.authorization) headers.Authorization = req.headers.authorization;
        const upstream = http.request({
            hostname: target.address,
            port: target.port,
            path: target.path + suffix,
            method,
            headers,
            signal,
        });
        res.on('close', () => upstream.destroy());
        upstream.on('error', (error) => {
            // Only an explicit refusal before the model received any request
            // can use the queue's normal busy/refused retry path.
            if (error.code === 'ECONNREFUSED' && !res.headersSent) {
                if (!status) refusal = new Refused();
                res.writeHead(503).end('{"error":"Model connection refused"}');
            } else res.destroy();
        });
        upstream.on('response', (reply) => {
            if (reply.statusCode >= 300 && reply.statusCode < 400) {
                redirected = true;
                reply.destroy();
                res.writeHead(502).end('{"error":"Model redirects are blocked"}');
                return;
            }
            if (!status && [429, 503].includes(reply.statusCode))
                refusal = new Refused('busy', reply.headers['retry-after']);
            res.writeHead(reply.statusCode, {
                'Content-Type': reply.headers['content-type'] || 'application/json',
            });
            pipeline(reply, res, () => {});
        });
        pipeline(req, upstream, () => {});
    });
    try {
        server.listen(0, '127.0.0.1');
        await once(server, 'listening', { signal });
        return await run('http://127.0.0.1:' + server.address().port + prefix);
    } finally {
        if (server.listening) server.close();
        server.closeAllConnections();
        // SillyTavern may translate an upstream failure into a generic 200.
        if (refusal) throw refusal;
        if (redirected)
            throw new EndpointProblem('redirect', 'Model redirects are blocked. Save the final private base URL.');
    }
}
