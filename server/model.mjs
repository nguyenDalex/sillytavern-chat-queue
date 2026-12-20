import { Problem } from './chat.mjs';
import { endpoint } from './endpoint.mjs';
import { withEndpoint } from './relay.mjs';

const MAX_BYTES = 32 * 1024 * 1024;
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

// Only explicit refusals before generation are safe to repeat. A timeout,
// broken stream or generic gateway failure can have an unknown outcome.
export class Refused extends Problem {
    constructor() {
        super('The model connection was refused or busy. Check the model and retry.');
    }
}

export async function parseReply(response, stream, progress) {
    if (response.status === 429 || response.status === 503) throw new Refused();
    if (response.status === 502) {
        const data = await response.json().catch(() => null);
        if (data?.error?.code === 'ECONNREFUSED') throw new Refused();
    }
    if (!response.ok) fail('SillyTavern returned HTTP ' + response.status + '. Check your connection and retry.');
    let reply = '',
        reasoning = '',
        finish = '',
        tail = '',
        bytes = 0;
    const decoder = new TextDecoder();
    function accept(obj) {
        if (
            !stream &&
            obj.quota_error === false &&
            ['Service Unavailable', 'Too Many Requests'].includes(obj.error?.message)
        )
            throw new Refused();
        if (obj.error) fail('The model reported an error. Check the connection and retry.');
        const choice = obj.choices?.[0];
        if (!choice) return;
        const part = choice.delta ?? choice.message;
        // KoboldCpp includes tool_calls: [] on ordinary text replies.
        const calls = part?.tool_calls;
        if (
            (calls != null && (!Array.isArray(calls) || calls.length > 0)) ||
            part?.function_call != null ||
            choice.finish_reason === 'tool_calls' ||
            choice.finish_reason === 'function_call'
        ) {
            fail('The model requested a tool. Use SillyTavern’s Send button to handle tools in the open chat.');
        }
        if (typeof part?.content === 'string') reply += part.content;
        const thoughts = part?.reasoning_content ?? part?.reasoning;
        if (typeof thoughts === 'string') reasoning += thoughts;
        if (choice.finish_reason) finish = choice.finish_reason;
    }
    let ended = false;
    function line(value) {
        if (!value.startsWith('data:')) return;
        const data = value.slice(5).trim();
        if (data === '[DONE]') {
            ended = true;
            return;
        }
        if (data) accept(JSON.parse(data));
    }
    for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) fail('Response exceeded the queue size limit.');
        tail += decoder.decode(chunk, { stream: true });
        if (stream) {
            const lines = tail.split('\n');
            tail = lines.pop();
            for (const value of lines) line(value);
        }
        progress({ chars: reply.length, bytes });
    }
    tail += decoder.decode();
    if (stream) line(tail);
    else accept(JSON.parse(tail));
    if (!finish && ended) finish = 'stop';
    if (!['stop', 'end_turn', 'eos', 'length', 'max_tokens'].includes(finish) || !reply.trim()) {
        fail('The model did not finish a text reply. Retry when ready.');
    }
    return { reply: reply.trim(), reasoning: reasoning.trim(), finish };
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
