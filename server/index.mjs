import fs from 'node:fs';
import path from 'node:path';
import { captureGroup } from './group.mjs';
import { resolveEndpoint } from './endpoint.mjs';
import { probeModel, registerHealth } from './health.mjs';
import { capture, generate, session } from './model.mjs';
import {
    anchor,
    canReload,
    canReloadSaved,
    checkTarget,
    hasJob,
    nativeSaveBarrier,
    Problem,
    readChat,
    saveTurn,
} from './chat.mjs';

export const info = {
    id: 'chat-queue',
    name: 'SillyTavern Chat Queue',
    description: 'Queue local chat replies and save them in the background.',
};
let queue, barrier;
const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
const idPattern = /^[a-f0-9-]{36}$/i;

export function jobDetail(job) {
    if (job.kind === 'group')
        return {
            message: job.message,
            groupReplies: job.alternatives?.map(({ reply }, i) => ({ name: job.speakers[i].name, reply })),
        };
    // For a new turn, the first checkpoint is also stored as the primary
    // response. For Add swipes, every checkpoint is an additional choice.
    const extras = job.alternatives?.slice(job.replyCount && !job.savedCount ? 1 : 0);
    return {
        message: job.kind === 'reply' ? undefined : job.message,
        reply: job.reply,
        swipes: extras?.map((item) => item.reply),
    };
}

function openQueue(Queue, getUserDirectories, trySaveChat) {
    const store = path.join(globalThis.DATA_ROOT, '_chat-queue');
    fs.mkdirSync(store, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(store).isDirectory()) throw new Error('Invalid queue directory.');
    const file = path.join(store, 'jobs.sqlite');
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) throw new Error('Invalid queue database.');
    fs.closeSync(fs.openSync(file, 'a', 0o600));
    fs.chmodSync(file, 0o600);

    return new Queue(file, {
        check: (job) => checkTarget(getUserDirectories(job.owner), job),
        save: (job, checkpoint) => saveTurn(getUserDirectories(job.owner), job, trySaveChat, barrier, checkpoint),
        generate,
        probe: probeModel,
    });
}

export async function init(router) {
    // Keep diagnostics available if a prerequisite fails. Do not register
    // any job routes until the database and native save barrier are ready.
    const startup = {};
    registerHealth(router, startup, () => queue);
    try {
        startup.version = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url))).version;
        if (!/^1\.19\./.test(startup.version)) throw new Error('Unsupported SillyTavern version.');
        const { getConfigValue } = await import('../../src/util.js');
        startup.integrity = getConfigValue('backups.chat.checkIntegrity', true, 'boolean');
        if (!startup.integrity) throw new Error('Chat integrity checks are required.');
        startup.sqlite = false;
        const { Queue } = await import('./queue.mjs');
        startup.sqlite = true;
        const { getUserDirectories } = await import('../../src/users.js');
        const { router: chats, trySaveChat } = await import('../../src/endpoints/chats.js');
        barrier = nativeSaveBarrier(chats);
        startup.database = false;
        queue = openQueue(Queue, getUserDirectories, trySaveChat);
    } catch (err) {
        barrier?.detach();
        console.error('[chat-queue] Disabled. Open Queue diagnostics.', err.message);
        return;
    }

    // Use the authenticated request's profile. No owner, credential, folder or
    // upstream path may be supplied by the caller.
    function post(route, fn, { connect = true } = {}) {
        router.post(route, async (req, res) => {
            res.set('Cache-Control', 'no-store');
            try {
                const owner = req.user?.profile?.handle;
                if (!owner || !req.user.directories) throw new Problem('Sign in to SillyTavern.', 403);
                const connection = connect ? session(req) : null;
                const data = fn(owner, req.user.directories, req.body ?? {});
                const result = data instanceof Promise ? await data : data;
                if (connection) queue.connect(owner, connection);
                res.json(result ?? queue.list(owner));
            } catch (err) {
                if (err instanceof Problem) return res.status(err.status).json({ error: err.message });
                console.error('[chat-queue] Request error', err.code ?? err.name);
                res.status(500).json({ error: 'Unable to update the queue. Check the server log.' });
            }
        });
    }
    post('/list', (owner) => queue.list(owner));
    post('/anchor', (owner, dirs, body) => {
        if (body.groupId && !barrier.group) throw new Problem('Native group saves are unavailable.');
        return { revision: anchor(dirs, body, body.view), groupSequences: barrier.group };
    });
    post('/enqueue', async (owner, dirs, body) => {
        if (body.kind === 'group' && !barrier.group) throw new Problem('Native group saves are unavailable.');
        const swiping = body.kind === 'swipe';
        const replying = body.kind === 'reply';
        const continuation = body.kind === 'group' && body.continuation === true;
        const replyCount = body.replyCount ?? 1;
        if (
            ![undefined, 'normal', 'reply', 'swipe', 'group'].includes(body.kind) ||
            typeof body.avatar !== 'string' ||
            (body.kind !== 'group' &&
                (body.continuation !== undefined ||
                    body.sequence !== undefined ||
                    body.groupId !== undefined ||
                    body.speakers !== undefined ||
                    body.groupPayloads !== undefined ||
                    body.avatar.startsWith('group:'))) ||
            typeof body.id !== 'string' ||
            !idPattern.test(body.id) ||
            !Number.isInteger(replyCount) ||
            replyCount < 1 ||
            replyCount > 10 ||
            (swiping && (!Number.isInteger(body.swipeCount) || body.swipeCount < 1 || body.swipeCount > 10)) ||
            (replying && body.message !== undefined) ||
            (!swiping && !replying && !continuation && !text(body.message, 32000)) ||
            !text(body.label, 256) ||
            !text(body.user, 256) ||
            !text(body.integrity, 128) ||
            !text(body.revision, 64)
        ) {
            throw new Problem('Invalid chat or message.', 400);
        }
        const savedURL = () =>
            JSON.parse(fs.readFileSync(path.join(dirs.root, 'settings.json'), 'utf8')).oai_settings?.custom_url;
        const payload = capture(body.payload, savedURL(), swiping ? 'swipe' : 'normal');
        const last = continuation ? readChat(dirs, body).rows.at(-1) : undefined;
        const group = body.kind === 'group' ? captureGroup(body, payload, last) : {};
        await resolveEndpoint(payload.custom_url);
        if (savedURL() !== payload.custom_url)
            throw new Problem('Connection changed. Check your model and queue again.');
        const { id, chat, avatar, label, user, message, integrity, revision } = body;
        const persona =
            typeof body.persona === 'string' && /^\/?thumbnail\?type=persona&file=[^/]+$/.test(body.persona)
                ? body.persona
                : undefined;
        queue.add({
            id,
            owner,
            chat,
            avatar,
            label,
            user,
            message: swiping
                ? 'Add ' + body.swipeCount + (body.swipeCount === 1 ? ' swipe' : ' swipes')
                : replying
                  ? 'Last saved message'
                  : message,
            ...group,
            ...(replying ? { kind: 'reply' } : {}),
            ...(swiping ? { kind: 'swipe', swipeCount: body.swipeCount, generated: 0, alternatives: [] } : {}),
            ...(!swiping && (replying || replyCount > 1) ? { replyCount, generated: 0, alternatives: [] } : {}),
            integrity,
            revision,
            persona,
            model: payload.model,
            payload,
        });
    });
    // Reading storage totals must never supply credentials to the worker or start a waiting job.
    post(
        '/storage',
        (owner, dirs, body) => {
            const retention = queue.store.retention;
            return body.usageOnly === true ? { usage: retention.usage(owner) } : retention.summary(owner);
        },
        { connect: false }
    );
    post('/retention', (owner, dirs, body) => queue.store.updateRetention(owner, body.name, body.hours));
    post('/clear-preview', (owner) => ({ items: queue.clearPreview(owner) }));
    post('/clear-data', (owner, dirs, body) => queue.clearData(owner, body.items));
    post('/retry-selected', (owner, dirs, body) => {
        const retryResult = queue.retrySelected(owner, body);
        return { ...queue.list(owner), retryResult };
    });
    post('/action', (owner, dirs, body) => {
        if (body.action === 'retry' && typeof body.recoveryId !== 'string')
            throw new Problem('Refresh Chat Queue to review this retry.');
        queue.action(owner, body.id, body.action, body);
    });
    post('/edit', (owner, dirs, body) => queue.edit(owner, body));
    post('/read', (owner, dirs, body) => queue.markRead(owner, body.ids));
    post('/detail', (owner, dirs, body) => jobDetail(queue.get(owner, body.id)));
    // No history row is required. Only the authenticated profile's saved
    // chat can confirm the job ID and the unchanged portion of the open chat.
    post(
        '/saved',
        (owner, dirs, body) => {
            if (typeof body.id !== 'string' || !idPattern.test(body.id) || !text(body.integrity, 128))
                throw new Problem('Invalid saved job reference.', 400);
            const { rows } = readChat(dirs, body);
            return { mayReload: canReloadSaved(rows, body, body.view) };
        },
        { connect: false }
    );
    post('/target', (owner, dirs, body) => {
        const job = queue.get(owner, body.id);
        const { rows, revision } = readChat(dirs, job);
        const integrity = rows[0].chat_metadata.integrity;
        if (
            integrity !== job.integrity &&
            (!job.savedIntegrity || integrity !== job.savedIntegrity) &&
            !(job.kind === 'group' && !integrity && job.revision && revision === job.revision) &&
            !rows.some((row) => hasJob(row, job.id))
        ) {
            throw new Problem('This chat has been replaced. Open it in SillyTavern to review it.');
        }
        const mayReload = canReload(rows, job, body.view);
        return { avatar: job.avatar, groupId: job.groupId, chat: job.chat, integrity, mayReload };
    });
    console.info('[chat-queue] Ready');
}
export async function exit() {
    await queue?.close();
    barrier?.detach();
}
