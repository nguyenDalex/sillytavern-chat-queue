import { Problem } from './chat.mjs';
import { capture } from './model.mjs';

function insertionPoint(payload, message) {
    const index = payload.messages.findLastIndex((m) => m.role === 'user' && m.content.includes(message));
    if (index < 0) throw new Problem('A group prompt is missing your message. Check the context size.');
    return index + 1;
}

// Keep the current speaker in the normal payload slot for connection checks,
// holds and retries. Keep only future prompts beside it.
export function captureGroup(body, first) {
    const { speakers, groupId, groupPayloads, namesBehavior = 0 } = body;
    if (
        typeof groupId !== 'string' ||
        !groupId ||
        body.avatar !== 'group:' + groupId ||
        !Array.isArray(speakers) ||
        !speakers.length ||
        speakers.length > 10 ||
        !Array.isArray(groupPayloads) ||
        groupPayloads.length !== speakers.length - 1 ||
        body.swipeCount !== undefined ||
        body.replyCount !== undefined ||
        ![-1, 0, 1, 2].includes(namesBehavior)
    )
        throw new Problem('Invalid group turn. Queue between 1 and 10 speakers.', 400);

    const payloads = [first, ...groupPayloads.map((data) => capture(data, first.custom_url))];
    if (Buffer.byteLength(JSON.stringify(payloads)) > 12_000_000)
        throw new Problem('The group prompts are too large. Choose fewer speakers or reduce the context size.');

    const members = speakers.map((speaker, index) => {
        const { avatar, name } = speaker ?? {};
        const payload = payloads[index];
        if (
            typeof avatar !== 'string' ||
            !avatar ||
            avatar.length > 256 ||
            typeof name !== 'string' ||
            !name.trim() ||
            name.length > 256 ||
            payload.char_name !== name ||
            payload.model !== first.model
        )
            throw new Problem('The group speaker or model changed. Queue the message again.', 400);
        insertionPoint(payload, body.message);
        return { avatar, name };
    });
    return {
        kind: 'group',
        groupId,
        speakers: members,
        speakerCount: members.length,
        groupPayloads: payloads.slice(1),
        namesBehavior,
        generated: 0,
        alternatives: [],
        incremental: false,
    };
}

// Match SillyTavern's Chat Completion names setting. Prior speakers contribute
// visible replies only. Never replay reasoning or evaluate model text as macros.
function asAssistant(name, reply, behavior, user) {
    const content = reply.replace(/\r/g, '');
    if (behavior === 1)
        return { role: 'assistant', content, name: name.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 64) };
    const prefix = behavior === 2 || (behavior === 0 && name !== user);
    return { role: 'assistant', content: prefix ? name + ': ' + content : content };
}

export function groupPayload(job) {
    if (!job.generated) return { ...job.payload };
    const payload = job.payload;
    const messages = payload.messages.slice();
    const replies = job.alternatives.map((result, index) =>
        asAssistant(job.speakers[index].name, result.reply, job.namesBehavior, job.user)
    );
    // Preserve the native group nudge and any post-history instructions.
    messages.splice(insertionPoint(payload, job.message), 0, ...replies);
    return capture({ ...payload, messages }, payload.custom_url);
}
