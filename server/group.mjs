import { Problem } from './chat.mjs';
import { capture } from './model.mjs';

function insertionPoint(payload, message, role = 'user') {
    const index = payload.messages.findLastIndex((m) => m.role === role && m.content.includes(message));
    if (index < 0) throw new Problem('A group prompt is missing the latest message. Check the context size.');
    return index + 1;
}

// Keep the current speaker in the normal payload slot for connection checks,
// holds and retries. Keep only future prompts beside it.
export function captureGroup(body, first, last) {
    const { continuation = false, sequence = false } = body;
    if (
        typeof continuation !== 'boolean' ||
        typeof sequence !== 'boolean' ||
        (continuation && (!sequence || body.message !== undefined))
    ) {
        throw new Problem('Invalid group continuation.', 400);
    }
    if (
        continuation &&
        (typeof last?.is_user !== 'boolean' ||
            last.is_system ||
            !last.mes?.trim() ||
            last.extra?.isSmallSys ||
            last.extra?.tool_invocations?.length ||
            last.extra?.media?.length ||
            last.extra?.file ||
            last.extra?.files?.length)
    ) {
        throw new Problem('Open a group ending with a saved text message to continue.');
    }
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

    // Record only offsets into the captured prompts. The last saved row may be
    // a character reply, and the entire conversation may have no user turns.
    const slots = [];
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
        slots.push(
            continuation
                ? insertionPoint(payload, last.mes.trim(), last.is_user ? 'user' : 'assistant')
                : insertionPoint(payload, body.message)
        );
        return { avatar, name };
    });
    return {
        kind: 'group',
        sequence,
        continuation,
        slots,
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
    // Jobs accepted by 1.14.0 have no stored offsets and always include user text.
    const slot = job.slots?.[job.generated] ?? insertionPoint(payload, job.message);
    messages.splice(slot, 0, ...replies);
    return capture({ ...payload, messages }, payload.custom_url);
}
