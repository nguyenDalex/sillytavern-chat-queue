import { Problem } from './chat.mjs';
import { endpoint } from './endpoint.mjs';
import { withEndpoint } from './relay.mjs';
import { parseReply, Refused } from './reply.mjs';

export { parseReply, Refused };

const fail = (reason) => {
    throw new Problem(reason);
};

// Persist a narrow subset of Chat Completion fields. Connection credentials
// are applied by SillyTavern, never copied into the job or into browser storage.
export function capture(data, configuredURL, type = 'normal') {
    if (
        !data ||
        data.chat_completion_source !== 'custom' ||
        data.type !== type ||
        !['normal', 'swipe'].includes(type) ||
        data.custom_url !== configuredURL
    ) {
        fail('Choose Chat Completion → Custom (OpenAI-compatible) and save the connection before queuing.');
    }
    endpoint(configuredURL);
    if (
        !Array.isArray(data.messages) ||
        !data.messages.length ||
        !data.model ||
        typeof data.model !== 'string' ||
        data.model.length > 256 ||
        data.messages.some(
            (m) => !['user', 'assistant', 'system', 'developer'].includes(m?.role) || typeof m.content !== 'string'
        )
    ) {
        fail('Queue supports plain text chats with a selected model.');
    }
    if (
        data.tools?.length ||
        data.n > 1 ||
        data.request_images ||
        data.custom_include_headers ||
        data.custom_exclude_body ||
        data.custom_prompt_post_processing ||
        data.reverse_proxy ||
        (data.custom_include_body &&
            !/^\s*reasoning_effort:\s*(none|minimal|low|medium|high|xhigh)\s*$/.test(data.custom_include_body))
    ) {
        fail('Tools, extra headers, custom transformations and multiple replies are unsupported.');
    }
    const fields = [
        'type',
        'messages',
        'model',
        'temperature',
        'frequency_penalty',
        'presence_penalty',
        'top_p',
        'top_k',
        'max_tokens',
        'max_completion_tokens',
        'stream',
        'logit_bias',
        'stop',
        'chat_completion_source',
        'user_name',
        'char_name',
        'include_reasoning',
        'reasoning_effort',
        'verbosity',
        'seed',
        'custom_url',
        'custom_include_body',
    ];
    const payload = Object.fromEntries(fields.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));
    if (Buffer.byteLength(JSON.stringify(payload)) > 3_000_000) fail('The prompt is too large to queue.');
    return payload;
}

// Change only the queued user turn, retaining any SillyTavern name wrapper,
// system instructions, prior turns, connection and sampling settings.
export function editSlot(job) {
    const messages = job.payload?.messages;
    const index = messages?.findLastIndex((m) => m.role === 'user');
    const content = messages?.[index]?.content;
    const offset = content?.indexOf(job.message) ?? -1;
    if (offset < 0 || offset !== content.lastIndexOf(job.message)) {
        throw new Problem('This prompt has no unambiguous final user message. Cancel it and queue a new one.');
    }
    return { index, offset, content };
}

export function withMessage(job, text) {
    const message = typeof text === 'string' && text.trim();
    if (!message || message.length > 32000 || message.startsWith('/')) {
        throw new Problem('Use a plain text message of up to 32,000 characters.', 400);
    }
    const { index, offset, content } = editSlot(job);
    const messages = job.payload.messages.slice();
    messages[index] = {
        ...messages[index],
        content: content.slice(0, offset) + message + content.slice(offset + job.message.length),
    };
    const payload = capture({ ...job.payload, messages }, job.payload.custom_url);
    return { ...job, message, payload };
}

export function session(req) {
    if (req.socket.encrypted) fail('This build requires a local HTTP listener on SillyTavern.');
    const headers = { 'Content-Type': 'application/json' };
    for (const name of ['cookie', 'x-csrf-token', 'authorization']) {
        if (req.headers[name]) headers[name] = req.headers[name];
    }
    return { port: req.socket.localPort, headers };
}

export async function generate(payload, connection, signal, progress) {
    // A fresh request owned by the worker. Closing the page does not abort it.
    const url = 'http://127.0.0.1:' + connection.port + '/api/backends/chat-completions/generate';
    return withEndpoint(payload.custom_url, 'generate', signal, async (custom_url) => {
        const response = await fetch(url, {
            method: 'POST',
            headers: connection.headers,
            redirect: 'error',
            signal,
            body: JSON.stringify({ ...payload, custom_url }),
        }).catch((error) => {
            if (error.cause?.code === 'ECONNREFUSED') throw new Refused();
            throw error;
        });
        const result = await parseReply(response, payload.stream, progress);
        if (!payload.include_reasoning) result.reasoning = '';
        return result;
    });
}
