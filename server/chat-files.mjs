import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export class Problem extends Error {
    constructor(message, status = 409) {
        super(message);
        this.status = status;
    }
}

const hash = (value) => createHash('sha256').update(value).digest('hex');
const part = (s) => typeof s === 'string' && s.trim() && !/[/\\\x00-\x1f]/.test(s) && !['.', '..'].includes(s);
const groupPart = (s) => part(s) && !/[:*?"<>|\x7f-\x9f]/.test(s);

// Native group chats share a flat folder. Validate ownership against the
// user's group record, even if the group has since switched its active chat.
function readGroup(dirs, ref) {
    if (!groupPart(ref.groupId) || !groupPart(ref.chat) || ref.avatar !== 'group:' + ref.groupId)
        throw new Problem('Select an existing group chat.', 400);
    let group;
    try {
        const file = path.join(dirs.groups, ref.groupId + '.json');
        if (!fs.lstatSync(dirs.groups).isDirectory() || !fs.lstatSync(file).isFile()) throw new Error();
        group = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        throw new Problem('The original group is unavailable.', 404);
    }
    if (
        group?.id == null ||
        String(group.id) !== ref.groupId ||
        !Array.isArray(group.chats) ||
        !group.chats.some((id) => id != null && String(id) === ref.chat) ||
        !Array.isArray(group.members) ||
        !Array.isArray(group.disabled_members ?? [])
    )
        throw new Problem('This chat no longer belongs to the selected group.');
    return group;
}

// Ignore bookkeeping such as chat_id, last activity, and other chat names.
// A changed roster or generation configuration invalidates a prepared round.
export function revisionFor(raw, group) {
    if (!group) return hash(raw);
    const settings = [
        group.id,
        group.name,
        group.members,
        group.disabled_members ?? [],
        group.activation_strategy ?? 0,
        group.allow_self_responses ?? false,
        group.generation_mode ?? 0,
        group.generation_mode_join_prefix ?? '',
        group.generation_mode_join_suffix ?? '',
    ];
    return hash(JSON.stringify(settings) + '\0' + raw);
}

export function checkSpeakers(dirs, group, speakers, sequence = false) {
    const enabled = [...new Set(group.members)].filter((avatar) => !group.disabled_members?.includes(avatar));
    if (
        !Array.isArray(speakers) ||
        !speakers.length ||
        speakers.length > 10 ||
        (!sequence && new Set(speakers.map((speaker) => speaker?.avatar)).size !== speakers.length) ||
        speakers.some(
            (speaker) =>
                !groupPart(speaker?.avatar) ||
                !speaker.avatar.endsWith('.png') ||
                !part(speaker.avatar.slice(0, -4)) ||
                !enabled.includes(speaker.avatar) ||
                typeof speaker.name !== 'string' ||
                !speaker.name.trim()
        )
    )
        throw new Problem('Choose enabled group members to reply.');
    // A finite speaker plan may repeat or override the native order for
    // this job. Membership, muted status and revision checks still apply.
    // Native activation modes: natural, list, manual, pooled.
    const mode = Number(group.activation_strategy ?? 0);
    if (
        !sequence &&
        mode === 1 &&
        (speakers.length !== enabled.length || speakers.some((speaker, i) => speaker.avatar !== enabled[i]))
    )
        throw new Problem('Group speakers no longer match the list order.');
    if (!sequence && mode === 3 && speakers.length !== 1) throw new Problem('Pooled groups require one speaker.');
    if (![0, 1, 2, 3].includes(mode)) throw new Problem('Unsupported group activation strategy.');
    try {
        if (
            !fs.lstatSync(dirs.characters).isDirectory() ||
            speakers.some(({ avatar }) => !fs.lstatSync(path.join(dirs.characters, avatar)).isFile())
        )
            throw new Error();
    } catch {
        throw new Problem('A queued group member is unavailable.', 404);
    }
}

// The browser sends identifiers, never a filesystem path. Reject symlinks even
// inside a user's own chat folder. Never create a missing or renamed chat.
export function readChat(dirs, ref) {
    const group = ref?.groupId != null || ref?.kind === 'group' ? readGroup(dirs, ref) : undefined;
    if (
        !group &&
        (!part(ref?.avatar) || !ref.avatar.endsWith('.png') || !part(ref.avatar.slice(0, -4)) || !part(ref.chat))
    ) {
        throw new Problem('Select an existing character chat.', 400);
    }
    const card = group ? ref.chat : ref.avatar.slice(0, -4);
    const folder = group ? dirs.groupChats : path.join(dirs.chats, card);
    const file = path.join(folder, ref.chat + '.jsonl');
    let raw;
    try {
        if (
            !fs.lstatSync(folder).isDirectory() ||
            !fs.lstatSync(file).isFile() ||
            (!group && !fs.lstatSync(path.join(dirs.characters, ref.avatar)).isFile())
        )
            throw new Error();
        raw = fs.readFileSync(file, 'utf8');
    } catch {
        throw new Problem('The original chat or character is unavailable.', 404);
    }
    const rows = parseRows(raw, group);
    return { file, card, rows, revision: revisionFor(raw, group), group };
}

function parseRows(raw, group) {
    try {
        const rows = raw
            .replace(/^\uFEFF/, '')
            .trimEnd()
            .split(/\r?\n/)
            .map((line) => JSON.parse(line));
        const metadata = rows[0]?.chat_metadata;
        if (
            !metadata ||
            typeof metadata !== 'object' ||
            Array.isArray(metadata) ||
            (!metadata.integrity && !(group && metadata.integrity == null)) ||
            rows.slice(1).some((m) => typeof m?.mes !== 'string')
        )
            throw new Error();
        return rows;
    } catch {
        throw new Problem('Could not verify the chat. Save it in SillyTavern first.');
    }
}

// A second tab can finish writing first greetings after our round commits.
// Without an incoming integrity ID, SillyTavern skips its integrity check.
// Only intercede when that write would replace an existing queued turn.
function staleGroupCreation(req) {
    const { chat, id, force } = req.body ?? {};
    const folder = req.user?.directories?.groupChats;
    if (!folder || force || !Array.isArray(chat) || chat[0]?.chat_metadata?.integrity) return false;
    const name = typeof id === 'number' ? String(id) : id;
    if (!groupPart(name)) return false;
    const file = path.join(folder, name + '.jsonl');
    try {
        if (!fs.lstatSync(folder).isDirectory() || !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile())
            return false;
        const rows = parseRows(fs.readFileSync(file, 'utf8'), true);
        return Boolean(rows[0].chat_metadata.integrity && rows.some((row) => row.extra?.chat_queue?.id));
    } catch {
        // Leave unrelated or unrecognized files to the native handler.
        return false;
    }
}

// Native /save and /group/save await a header read before writing. Track that promise even
// if the client disconnects, so a save already in flight cannot race our commit.
// Leave SillyTavern's own checks, error handling and explicit overwrite UI intact.
export function nativeSaveBarrier(router) {
    const lastHandler = (path) =>
        router.stack.find((l) => l.route?.path === path && l.route.methods.post)?.route.stack.at(-1);
    const single = lastHandler('/save');
    const group = lastHandler('/group/save');
    const layers = group ? [single, group] : [single];
    if (layers.some((layer) => layer?.handle?.constructor.name !== 'AsyncFunction')) {
        throw new Error('Unsupported SillyTavern chat save handler. Queue disabled.');
    }
    const writing = new Set();
    const originals = new Map(layers.map((layer) => [layer, layer.handle]));
    for (const [layer, original] of originals) {
        layer.handle = async function guardedSave(req, res, next) {
            if (Array.isArray(req.body?.chat) && req.body.chat.some((m) => m?.extra?.cq_draft)) {
                return res.status(409).json({ error: 'queue_draft' });
            }
            if (layer === group && staleGroupCreation(req)) {
                return res.status(400).json({ error: 'integrity' });
            }
            const saving = original.call(this, req, res, next);
            writing.add(saving);
            try {
                return await saving;
            } finally {
                writing.delete(saving);
            }
        };
    }
    return {
        group: Boolean(group),
        async run(write) {
            while (writing.size) await Promise.allSettled([...writing]);
            return write();
        },
        detach() {
            for (const [layer, original] of originals) layer.handle = original;
        },
    };
}
