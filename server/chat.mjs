import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export class Problem extends Error {
    constructor(message, status = 409) {
        super(message);
        this.status = status;
    }
}
const changed = () => new Problem('Chat changed. Review the queued turn before using it.');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const part = (s) => typeof s === 'string' && s.trim() && !/[/\\\x00-\x1f]/.test(s) && !['.', '..'].includes(s);

// The browser sends identifiers, never a filesystem path. Reject symlinks even
// inside a user's own chat folder. Never create a missing or renamed chat.
export function readChat(dirs, ref) {
    if (!part(ref?.avatar) || !ref.avatar.endsWith('.png') || !part(ref.avatar.slice(0, -4)) || !part(ref.chat)) {
        throw new Problem('Select an existing character chat.', 400);
    }
    const card = ref.avatar.slice(0, -4);
    const folder = path.join(dirs.chats, card);
    const file = path.join(folder, ref.chat + '.jsonl');
    let raw, rows;
    try {
        if (
            !fs.lstatSync(folder).isDirectory() ||
            !fs.lstatSync(file).isFile() ||
            !fs.lstatSync(path.join(dirs.characters, ref.avatar)).isFile()
        )
            throw new Error();
        raw = fs.readFileSync(file, 'utf8');
    } catch {
        throw new Problem('The original chat or character is unavailable.', 404);
    }
    try {
        rows = raw
            .replace(/^\uFEFF/, '')
            .trimEnd()
            .split(/\r?\n/)
            .map((line) => JSON.parse(line));
        if (!rows[0]?.chat_metadata?.integrity || rows.slice(1).some((m) => typeof m?.mes !== 'string'))
            throw new Error();
    } catch {
        throw new Problem('Could not verify the chat. Save it in SillyTavern first.');
    }
    return { file, card, rows, revision: hash(raw) };
}

// SillyTavern initializes swipe zero in memory when it renders messages
// that never had an alternate reply. The original file stays byte-for-byte guarded.
export function matchesHistory(messages, history) {
    return (
        Array.isArray(history) &&
        messages.length === history.length &&
        messages.every((m, i) => {
            const row = history[i];
            return (
                Array.isArray(row) &&
                row.length === 4 &&
                row[0] === m.is_user &&
                row[1] === m.name &&
                row[2] === m.mes &&
                (row[3] ?? 0) === (m.swipe_id ?? 0)
            );
        })
    );
}

export function anchor(dirs, ref, view) {
    const chat = readChat(dirs, ref);
    const [head, ...messages] = chat.rows;
    if (head.chat_metadata.integrity !== view?.integrity) {
        throw new Problem('The open chat is out of date. Reopen it and try again.');
    }
    if (!matchesHistory(messages, view.history))
        throw new Problem('Chat messages differ from the saved version. Finish saving or reopen the chat.');
    return chat.revision;
}

export function checkTarget(dirs, job) {
    const chat = readChat(dirs, job);
    // Each incremental write records its exact output digest before calling
    // SillyTavern. A crash after the rename can be verified without retaining
    // previous swipe text or accepting unrelated changes in the same chat.
    if (job.incremental) {
        if (job.expectedRevision === chat.revision) return { ...chat, saved: true };
        if (chat.revision !== job.revision) throw changed();
        if (job.kind === 'swipe' || job.savedCount) validateSwipeTarget(chat.rows);
        else if (job.kind === 'reply') validateUserTarget(chat.rows);
        return chat;
    }
    if (job.kind === 'swipe') {
        const last = chat.rows.at(-1);
        const ids = swipeSlots(last, job.id);
        if (ids.length) {
            if (
                ids.length !== job.alternatives?.length ||
                ids.some(
                    (slot, i) =>
                        last.swipes?.[slot] !== job.alternatives[i].reply ||
                        last.swipe_info[slot].extra.chat_queue.index !== i
                )
            )
                throw changed();
            return { ...chat, saved: true };
        }
        if (chat.revision !== job.revision) throw changed();
        validateSwipeTarget(chat.rows);
        return chat;
    }
    const matches = chat.rows.filter((m) => m.extra?.chat_queue?.id === job.id);
    // A reply to a saved user message owns only the new assistant row.
    const replyOnly = job.kind === 'reply';
    const response = matches.at(-1);
    const validTurn = replyOnly
        ? matches.length === 1 && response === chat.rows.at(-1) && chat.rows.at(-2)?.is_user === true
        : matches.length === 2 && matches[0].is_user && matches[0].mes === job.message;
    if (
        validTurn &&
        response.is_user === false &&
        response.mes === job.reply &&
        (!job.replyCount ||
            (response.swipes?.length === job.alternatives?.length &&
                response.swipes.every((text, i) => text === job.alternatives[i].reply)))
    )
        return { ...chat, saved: true };
    if (matches.length || chat.revision !== job.revision) throw changed();
    if (replyOnly) validateUserTarget(chat.rows);
    return chat;
}

function swipeSlots(message, id) {
    if (!Array.isArray(message?.swipe_info)) return [];
    return message.swipe_info.flatMap((item, index) => (item?.extra?.chat_queue?.id === id ? [index] : []));
}

export function hasJob(message, id) {
    return message.extra?.chat_queue?.id === id || swipeSlots(message, id).length > 0;
}

export function canReloadSaved(rows, { id, integrity, kind }, view) {
    if (rows[0].chat_metadata.integrity === integrity) return false;
    if (canReloadSwipes(rows, id, view)) return true;
    const generated = kind === 'swipe' ? swipeSlots(rows.at(-1), id).length : undefined;
    return canReload(rows, { id, integrity, kind, generated }, view);
}

// A tab may have missed several rounds. Reload only when every new
// choice belongs to this job and the full visible history is unchanged.
function canReloadSwipes(rows, id, view) {
    const last = rows.at(-1);
    const before = view?.swipes?.length;
    return Boolean(
        before &&
        before < last.swipes?.length &&
        matchesHistory(rows.slice(1), view.history) &&
        JSON.stringify(last.swipes.slice(0, before)) === JSON.stringify(view.swipes) &&
        last.swipes.slice(before).every((_, i) => last.swipe_info?.[before + i]?.extra?.chat_queue?.id === id)
    );
}

export function canReload(rows, job, view) {
    if (
        job.incremental &&
        view &&
        (view.integrity === job.integrity || job.steps?.includes(view.integrity)) &&
        canReloadSwipes(rows, job.id, view)
    )
        return true;
    if (!view || view.integrity !== job.integrity) return false;
    if (job.kind === 'swipe') {
        const last = rows.at(-1);
        const slots = swipeSlots(last, job.id);
        return (
            slots.length === job.generated &&
            slots.length > 0 &&
            slots[0] + slots.length === last.swipes?.length &&
            matchesHistory(rows.slice(1), view.history) &&
            JSON.stringify(last.swipes.slice(0, slots[0])) === JSON.stringify(view.swipes)
        );
    }
    if (job.kind === 'reply') {
        const last = rows.at(-1);
        return (
            rows.at(-2)?.is_user === true &&
            last.is_user === false &&
            last.extra?.chat_queue?.id === job.id &&
            matchesHistory(rows.slice(1, -1), view.history)
        );
    }
    const tail = rows.slice(-2);
    return (
        tail.length === 2 &&
        tail.every((m) => m.extra?.chat_queue?.id === job.id) &&
        matchesHistory(rows.slice(1, -2), view.history)
    );
}

function validateUserTarget(rows) {
    const last = rows.at(-1);
    if (
        rows.length < 2 ||
        last.is_user !== true ||
        last.is_system ||
        !last.mes?.trim() ||
        last.extra?.isSmallSys ||
        last.extra?.tool_invocations?.length ||
        last.extra?.media?.length ||
        last.extra?.file ||
        last.extra?.files?.length
    )
        throw new Problem('Open a chat ending with a saved plain text user message.');
}

function validateSwipeTarget(rows) {
    const last = rows.at(-1);
    if (
        rows.length < 3 ||
        last.is_user !== false ||
        last.is_system ||
        last.extra?.isSmallSys ||
        last.extra?.tool_invocations?.length ||
        last.extra?.media?.length ||
        !last.mes?.trim()
    ) {
        throw new Problem('Open a chat that ends with a saved text reply to add swipes.');
    }
    const choices = last.swipes ?? [last.mes];
    const selected = last.swipe_id ?? 0;
    if (
        !Array.isArray(choices) ||
        choices.some((text) => typeof text !== 'string') ||
        !Number.isInteger(selected) ||
        choices[selected] !== last.mes ||
        (last.swipe_info != null && (!Array.isArray(last.swipe_info) || last.swipe_info.length > choices.length))
    ) {
        throw new Problem('The current swipe does not match the saved reply. Save and reopen the chat.');
    }
}

function replyInfo(job, reply, index) {
    const stamp = (t) => new Date(t).toISOString();
    const extra = { api: 'custom', model: job.model, chat_queue: { id: job.id, finish: reply.finish } };
    if (index !== undefined) extra.chat_queue.index = index;
    if (reply.reasoning) extra.reasoning = reply.reasoning;
    return {
        send_date: stamp(reply.ended),
        gen_started: stamp(reply.started),
        gen_finished: stamp(reply.ended),
        extra,
    };
}

function appendSwipes(message, job) {
    message.swipe_id ??= 0;
    message.swipes ??= [message.mes];
    // Older chats may lack swipe_info. Preserve existing entries and the
    // selected reply's metadata so switching back restores the same message.
    message.swipe_info = message.swipes.map(
        (_, i) =>
            message.swipe_info?.[i] ?? {
                send_date: message.send_date,
                gen_started: message.gen_started,
                gen_finished: message.gen_finished,
                extra: i === message.swipe_id ? { ...message.extra } : {},
            }
    );
    job.alternatives.forEach((choice, i) => {
        message.swipes.push(choice.reply);
        message.swipe_info.push(replyInfo(job, choice, (job.savedCount ?? 0) + i));
    });
}

export function turn(job) {
    const choices = job.replyCount ? job.alternatives : [job];
    const info = replyInfo(job, choices[0]);
    const response = {
        name: job.label,
        is_user: false,
        is_system: false,
        ...info,
        mes: job.reply,
        swipe_id: 0,
        swipes: choices.map((choice) => choice.reply),
        swipe_info: choices.map((choice) => replyInfo(job, choice)),
    };
    if (job.kind === 'reply') return [response];
    const user = {
        name: job.user,
        is_user: true,
        is_system: false,
        send_date: new Date(job.created).toISOString(),
        mes: job.message,
        extra: { chat_queue: { id: job.id }, isSmallSys: false },
    };
    if (job.persona) user.force_avatar = job.persona;
    return [user, response];
}

// Native /save awaits a header read before writing. Track that promise even
// if the client disconnects, so a save already in flight cannot race our commit.
// Leave SillyTavern's own checks, error handling and explicit overwrite UI intact.
export function nativeSaveBarrier(router) {
    const route = router.stack.find((l) => l.route?.path === '/save' && l.route.methods.post)?.route;
    const layer = route?.stack.at(-1);
    if (!layer || layer.handle?.constructor.name !== 'AsyncFunction') {
        throw new Error('Unsupported SillyTavern chat save handler. Queue disabled.');
    }
    const original = layer.handle;
    const writing = new Set();
    layer.handle = async function guardedSave(req, res, next) {
        if (Array.isArray(req.body?.chat) && req.body.chat.some((m) => m?.extra?.cq_draft)) {
            return res.status(409).json({ error: 'queue_draft' });
        }
        const saving = original.call(this, req, res, next);
        writing.add(saving);
        try {
            return await saving;
        } finally {
            writing.delete(saving);
        }
    };
    return {
        async run(write) {
            while (writing.size) await Promise.allSettled([...writing]);
            return write();
        },
        detach() {
            layer.handle = original;
        },
    };
}

// In 1.19.1 trySaveChat with skipIntegrityCheck=true writes synchronously and
// atomically and schedules native backups. We compare the full file instead of
// just its header, then rotate the integrity ID so old tabs fail native checks.
// No await between the revision check and the atomic replacement.
export async function saveTurn(dirs, job, nativeSave, barrier, checkpoint) {
    const append = job.kind === 'swipe' || job.savedCount;
    if (append) {
        if (
            !job.alternatives?.length ||
            job.alternatives.length !== job.generated - (job.savedCount ?? 0) ||
            job.alternatives.some((choice) => !choice.reply?.trim())
        )
            throw new Problem('Missing swipe text.');
    } else if (!job.reply?.trim()) throw new Problem('No reply was received.');
    return barrier.run(async () => {
        const current = checkTarget(dirs, job);
        if (!current.saved) {
            const metadata = current.rows[0].chat_metadata;
            metadata.integrity = job.nextIntegrity ?? randomUUID();
            metadata.tainted = true;
            if (append) appendSwipes(current.rows.at(-1), job);
            else current.rows.push(...turn(job));
            if (job.incremental) {
                job.expectedRevision = hash(current.rows.map((row) => JSON.stringify(row)).join('\n'));
                checkpoint(job);
            }
            await nativeSave(current.rows, current.file, true, job.owner, current.card, dirs.backups);
        }
        const verified = checkTarget(dirs, job);
        if (!verified.saved) throw new Problem('Save could not be verified. Your reply was retained.');
        const integrity = verified.rows[0].chat_metadata.integrity;
        return job.incremental ? { integrity, revision: verified.revision } : integrity;
    });
}
