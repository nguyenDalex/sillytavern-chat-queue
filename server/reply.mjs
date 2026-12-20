import { Failure, Refused } from './failures.mjs';
export { Refused };

const MAX_BYTES = 32 * 1024 * 1024;
const TEXT_FINISH = new Set(['stop', 'end_turn', 'eos', 'length', 'max_tokens']);
const TOOL_FINISH = new Set(['tool_calls', 'tool_call', 'function_call', 'tool_use']);
const INCOMPLETE = 'The model did not finish a text reply. Retry when ready.';

// An empty list is normal on KoboldCpp and some vLLM versions. A single
// streamed entry, even just an index, is enough to invalidate the whole reply.
function hasToolCall(part) {
    if (!part) return false;
    if (part.role === 'tool' || part.role === 'function' || part.tool_call_id) return true;
    const calls = part.tool_calls;
    if (calls != null && (!Array.isArray(calls) || calls.length > 0)) return true;
    const legacy = part.function_call;
    if (legacy == null || legacy === '') return false;
    return typeof legacy !== 'object' || Array.isArray(legacy) || Object.keys(legacy).length > 0;
}

function isTextBlock(block) {
    return block?.type === 'text' && typeof block.text === 'string' && !hasToolCall(block);
}

function textContent(content) {
    if (content == null) return '';
    if (typeof content === 'string') return content;
    if (Array.isArray(content) && content.every(isTextBlock)) return content.map((block) => block.text).join('');
    // Never silently save just the text subset of a tool or multimedia reply.
    throw new Failure(
        'invalid',
        'The model returned non-text content. Use SillyTavern’s Send button for this reply.'
    );
}

function createReply() {
    let reply = '';
    let reasoning = '';
    let finish;
    let index;

    function accept(data) {
        if (data.error)
            throw new Failure('provider', 'The model reported an error. Check the connection and retry.');
        if (!Array.isArray(data.choices)) {
            if (data.usage) return;
            throw new Failure('invalid', 'The server returned an unexpected Chat Completion event.');
        }
        if (!data.choices.length) return; // Usage-only event.
        const choice = data.choices[0];
        if (!choice || typeof choice !== 'object') throw new Failure('invalid', INCOMPLETE);
        // Swipes are separate requests. Never concatenate interleaved choices.
        index ??= choice.index;
        if (data.choices.length > 1 || (choice.index != null && choice.index !== index))
            throw new Failure(
                'invalid',
                'The model returned multiple choices. Set the server to return one choice per request.'
            );
        const { delta, message, finish_reason: reason } = choice;
        if (TOOL_FINISH.has(reason) || hasToolCall(delta) || hasToolCall(message) || hasToolCall(choice))
            throw new Failure(
                'tools',
                'The model requested a tool. Use SillyTavern’s Send button to handle tools in the open chat.'
            );
        if (finish && (delta?.content || message?.content))
            throw new Failure('invalid', 'The model sent text after finishing the reply.');
        if (reason) {
            if (!TEXT_FINISH.has(reason) || (finish && finish !== reason))
                throw new Failure('incomplete', INCOMPLETE);
            finish = reason;
        }
        const part = delta ?? message;
        if (!part) return;
        reply += textContent(part.content);
        const thoughts = [part.reasoning_content, part.reasoning, part.thinking].find(
            (value) => typeof value === 'string' && value.length
        );
        if (thoughts) reasoning += thoughts;
    }

    function result(ended) {
        if ((!finish && !ended) || !reply.trim()) throw new Failure('incomplete', INCOMPLETE);
        return { reply: reply.trim(), reasoning: reasoning.trim(), finish: finish ?? 'stop' };
    }

    return {
        accept,
        result,
        get chars() {
            return reply.length;
        },
    };
}

function decode(value) {
    try {
        const data = JSON.parse(value);
        if (data && typeof data === 'object' && !Array.isArray(data)) return data;
    } catch {
        // JSON parser errors can include private excerpts of the model response.
    }
    throw new Failure(
        'invalid',
        'The model returned invalid Chat Completion data. Check the connection and retry.'
    );
}

async function checkStatus(response) {
    if (response.status === 429 || response.status === 503)
        throw new Refused('busy', response.headers.get('retry-after'));
    if (response.status === 502) {
        const data = await response.json().catch(() => null);
        if (data?.error?.code === 'ECONNREFUSED') throw new Refused();
    }
    if (!response.ok)
        throw new Failure(
            'http',
            'SillyTavern returned HTTP ' + response.status + '. Check your connection and retry.'
        );
}

export async function parseReply(response, stream, progress) {
    await checkStatus(response);
    const reply = createReply();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let tail = '';
    let ended = false;
    // SillyTavern can forward a stream without a Content-Type header. Some
    // endpoints ignore stream=true and return one ordinary JSON object.
    let format = stream ? 'detect' : 'json';
    function line(value) {
        if (!value.trim() || /^(?:event|id|retry)?:/.test(value)) return;
        if (!value.startsWith('data:')) throw new Failure('invalid', 'The server sent a malformed event stream.');
        const data = value.slice(5).trim();
        if (data === '[DONE]') ended = true;
        else if (data) {
            if (ended) throw new Failure('invalid', 'Unexpected data after the end of the stream.');
            reply.accept(decode(data));
        }
    }

    for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) throw new Failure('invalid', 'Response exceeded the queue size limit.');
        tail += decoder.decode(chunk, { stream: true });
        if (format === 'detect') {
            tail = tail.trimStart();
            if (tail) format = tail.startsWith('{') ? 'json' : 'sse';
        }
        if (format === 'sse') {
            const lines = tail.split('\n');
            tail = lines.pop();
            for (const value of lines) line(value);
        }
        progress({ chars: reply.chars, bytes });
    }
    tail += decoder.decode();
    if (format === 'sse') line(tail);
    else {
        const data = decode(tail);
        // Preserve SillyTavern's non-streaming busy response. Never retry an
        // in-stream error automatically, even after a JSON fallback.
        if (
            !stream &&
            data.quota_error === false &&
            ['Service Unavailable', 'Too Many Requests'].includes(data.error?.message)
        )
            throw new Refused('busy');
        reply.accept(data);
    }
    return reply.result(ended);
}
