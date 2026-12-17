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
    const matches = chat.rows.filter((m) => m.extra?.chat_queue?.id === job.id);
    if (
        matches.length === 2 &&
        matches[0].is_user &&
        !matches[1].is_user &&
        matches[0].mes === job.message &&
        matches[1].mes === job.reply
    )
        return { ...chat, saved: true };
    if (matches.length || chat.revision !== job.revision) throw changed();
    return chat;
}

export function turn(job) {
    const stamp = (t) => new Date(t).toISOString();
    const user = {
        name: job.user,
        is_user: true,
        is_system: false,
        send_date: stamp(job.created),
        mes: job.message,
        extra: { chat_queue: { id: job.id }, isSmallSys: false },
    };
    if (job.persona) user.force_avatar = job.persona;
    const extra = { api: 'custom', model: job.model, chat_queue: { id: job.id, finish: job.finish } };
    if (job.reasoning) extra.reasoning = job.reasoning;
    const times = { send_date: stamp(job.ended), gen_started: stamp(job.started), gen_finished: stamp(job.ended) };
    return [
        user,
        {
            name: job.label,
            is_user: false,
            is_system: false,
            ...times,
            mes: job.reply,
            swipe_id: 0,
            swipes: [job.reply],
            swipe_info: [{ ...times, extra }],
            extra,
        },
    ];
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
export async function saveTurn(dirs, job, nativeSave, barrier) {
    if (!job.reply?.trim()) throw new Problem('No reply was received.');
    return barrier.run(async () => {
        const current = checkTarget(dirs, job);
        if (!current.saved) {
            const metadata = current.rows[0].chat_metadata;
            metadata.integrity = job.nextIntegrity ?? randomUUID();
            metadata.tainted = true;
            current.rows.push(...turn(job));
            await nativeSave(current.rows, current.file, true, job.owner, current.card, dirs.backups);
        }
        const verified = checkTarget(dirs, job);
        if (!verified.saved) throw new Problem('Save could not be verified. Your reply was retained.');
        return verified.rows[0].chat_metadata.integrity;
    });
}
