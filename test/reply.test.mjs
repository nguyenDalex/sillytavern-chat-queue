import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReply, Refused } from '../server/reply.mjs';
import { Problem } from '../server/chat.mjs';

test('handles split UTF-8 streaming chunks and refuses a disconnected partial reply', async () => {
    const source = 'data: {"choices":[{"delta":{"content":"hello 🌙"}}]}\r\n\n';
    const end = 'data: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n';
    const chunks = new ReadableStream({
        start(c) {
            for (const b of Buffer.from(source + end)) c.enqueue(Uint8Array.of(b));
            c.close();
        },
    });
    const response = await parseReply(new Response(chunks), true, () => {});
    assert.equal(response.reply, 'hello 🌙');
    assert.equal(response.finish, 'length');
    await assert.rejects(
        parseReply(new Response(source), true, () => {}),
        /did not finish/
    );
});

test('KoboldCpp empty tool lists allow ordinary replies and streamed text', async () => {
    const message = { role: 'assistant', content: 'Hello', tool_calls: [], function_call: null };
    const json = JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] });
    const events = [
        { delta: { role: 'assistant', tool_calls: [] } },
        { delta: { content: 'Hel', tool_calls: null } },
        { delta: { content: 'lo', tool_calls: [] }, finish_reason: 'stop' },
    ].map((choice) => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n');
    for (const [body, stream] of [
        [json, false],
        [events.join('') + 'data: [DONE]\n\n', true],
    ]) {
        const parsed = await parseReply(new Response(body), stream, () => {});
        assert.deepEqual(parsed, { reply: 'Hello', reasoning: '', finish: 'stop' });
    }
});

test('tool requests and fragments reject even partial text, without exposing tool arguments', async () => {
    for (const extra of [
        { tool_calls: [{ function: { name: 'example', arguments: 'private' } }] },
        { tool_calls: [{ index: 0 }] },
        { tool_calls: {} },
        { function_call: { name: 'example' }, tool_calls: [] },
        { finish_reason: 'tool_calls', tool_calls: [] },
        { finish_reason: 'function_call' },
    ]) {
        const { finish_reason = 'stop', ...fields } = extra;
        for (const stream of [false, true]) {
            const part = stream ? 'delta' : 'message';
            const json = JSON.stringify({
                choices: [{ [part]: { content: 'partial', ...fields }, finish_reason }],
            });
            const body = stream ? 'data: ' + json + '\n\ndata: [DONE]\n' : json;
            await assert.rejects(
                parseReply(new Response(body), stream, () => {}),
                (error) => {
                    assert.match(error.message, /Use SillyTavern’s Send button/);
                    assert.doesNotMatch(error.message, /private/);
                    return true;
                }
            );
        }
    }
});

const parse = (body, stream = false) => parseReply(new Response(body), stream, () => {});
const completion = (message, finish_reason = 'stop') =>
    JSON.stringify({ choices: [{ index: 0, message, finish_reason }] });
const event = (...choices) => 'data: ' + JSON.stringify({ choices }) + '\n\n';
const done = 'data: [DONE]\n\n';

test('text completions tolerate missing, null and empty tool metadata without parsing chat text as commands', async () => {
    const content = 'Literal {"tool_calls":[{"index":0}]}';
    for (const metadata of [
        {},
        { tool_calls: null, function_call: null },
        { tool_calls: [], function_call: {} },
        { function_call: '' },
    ]) {
        const message = { role: 'assistant', content, ...metadata };
        assert.equal((await parse(completion(message))).reply, content);
        assert.equal((await parse(event({ delta: message }) + done, true)).reply, content);
    }
});

test('a complete JSON reply works even when streaming was requested and no Content-Type is forwarded', async () => {
    const json = completion({ content: 'Ready.', tool_calls: [] }, 'length');
    const body = new ReadableStream({
        start(controller) {
            for (const part of [' \r\n', '{', json.slice(1)]) controller.enqueue(Buffer.from(part));
            controller.close();
        },
    });
    assert.deepEqual(await parse(body, true), { reply: 'Ready.', reasoning: '', finish: 'length' });
    await assert.rejects(parse(completion({ content: 'partial' }, null), true), /did not finish/);
    const busy = JSON.stringify({ quota_error: false, error: { message: 'Service Unavailable' } });
    await assert.rejects(parse(busy, true), (error) => error instanceof Problem && !(error instanceof Refused));
    await assert.rejects(parse(busy), Refused);
});

test('text blocks preserve whitespace and reasoning stays separate across aliases', async () => {
    const blocks = [
        { type: 'text', text: '  A ' },
        { type: 'text', text: 'B ' },
    ];
    const expected = { reply: 'A B', reasoning: 'notes', finish: 'stop' };
    const message = { content: blocks, reasoning_content: '', reasoning: 'notes', thinking: 'duplicate' };
    assert.deepEqual(await parse(completion(message)), expected);
    const stream = [
        ': keep-alive\n\n',
        event({ delta: { role: 'assistant', content: null, tool_calls: [] } }),
        event({ delta: { reasoning_content: 'no', reasoning: 'duplicate' } }),
        event({ delta: { thinking: 'tes', content: [] } }),
        event({ delta: { content: blocks } }),
        event({ delta: {}, finish_reason: 'stop' }),
        event(),
        done,
    ];
    const progress = [];
    const body = new ReadableStream({
        start(controller) {
            for (const frame of stream) controller.enqueue(Buffer.from(frame));
            controller.close();
        },
    });
    assert.deepEqual(await parseReply(new Response(body), true, (update) => progress.push(update)), expected);
    assert.equal(progress.at(-1).chars, 6);
    assert.equal(progress.at(-1).bytes, Buffer.byteLength(stream.join('')));
});

test('late tool calls, filtered output and interrupted streams cannot save an earlier text fragment', async () => {
    const partial = event({ delta: { content: 'partial' } });
    for (const last of [
        { delta: { tool_calls: [{ index: 0 }] } },
        { delta: { role: 'tool', content: 'private' } },
        { delta: { tool_call_id: 'private' } },
        { delta: { role: 'function' } },
        { delta: {}, message: { tool_calls: [{ index: 0 }] } },
        { delta: {}, function_call: { arguments: 'private' } },
        { delta: { function_call: { arguments: 'private' } } },
        { finish_reason: 'tool_use' },
        { finish_reason: 'tool_call' },
        { finish_reason: 'content_filter' },
        { finish_reason: 'server_interrupted' },
        { finish_reason: 'abort' },
    ]) {
        const body = partial + event(last) + event({ delta: {}, finish_reason: 'stop' }) + done;
        await assert.rejects(
            parse(body, true),
            (error) => error instanceof Problem && !/private|partial/.test(error.message)
        );
    }
});

test('unsupported content and malformed frames fail without retaining provider excerpts', async () => {
    const text = { type: 'text', text: 'private' };
    for (const block of [
        { type: 'text', text: 'private', tool_calls: [{}] },
        { type: 'tool_use' },
        { type: 'image_url' },
        null,
        { type: 'text', text: 5 },
    ]) {
        await assert.rejects(parse(completion({ content: [text, block] })), /non-text/);
        await assert.rejects(
            parse(event({ delta: { content: 'private' } }) + event({ delta: { content: [block] } }) + done, true),
            /non-text/
        );
    }
    await assert.rejects(
        parse('data: {"private":\n\n' + done, true),
        (error) => error instanceof Problem && !error.message.includes('private')
    );
});

test('rejects multiple choices instead of combining independent replies', async () => {
    const delta = { content: 'text' };
    const a = { delta, index: 0 };
    const b = { delta, index: 1 };
    await assert.rejects(parse(event(a, b) + done, true), /multiple choices/);
    await assert.rejects(parse(event(a) + event(b) + done, true), /multiple choices/);
});
