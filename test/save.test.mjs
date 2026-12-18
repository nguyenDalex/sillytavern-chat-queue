import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { anchor, canReload, canReloadSaved, nativeSaveBarrier, saveTurn, readChat } from '../server/chat.mjs';

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-queue-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const dirs = { characters: root, chats: root };
    fs.mkdirSync(path.join(root, 'A'));
    fs.writeFileSync(path.join(root, 'A.png'), '');
    const file = path.join(root, 'A', 'chat.jsonl');
    const write = (rows, f) => fs.writeFileSync(f, rows.map((x) => JSON.stringify(x)).join('\n'));
    write(
        [{ chat_metadata: { integrity: 'before', note: 'Keep' } }, { mes: 'Hi', name: 'A', is_user: false }],
        file
    );
    const job = {
        avatar: 'A.png',
        chat: 'chat',
        owner: 'me',
        id: 'test',
        user: 'U',
        label: 'A',
        message: 'Question',
        reply: 'Answer',
        created: 1,
        started: 2,
        ended: 3,
    };
    job.revision = anchor(dirs, job, { integrity: 'before', history: [[false, 'A', 'Hi', null]] });
    const layer = {
        handle: async (req) => {
            await req.wait;
            write(req.body.chat, file);
        },
    };
    const barrier = nativeSaveBarrier({
        stack: [{ route: { path: '/save', methods: { post: true }, stack: [layer] } }],
    });
    return { file, dirs, job, layer, save: (fn = write) => saveTurn(dirs, job, fn, barrier, () => {}) };
}

test('rendering swipe zero is harmless but a changed selection or draft fails closed', (t) => {
    const { dirs, job } = fixture(t);
    const view = { integrity: 'before', history: [[false, 'A', 'Hi', 0]] };
    assert.equal(anchor(dirs, job, view), job.revision);
    view.history[0][3] = 1;
    assert.throws(() => anchor(dirs, job, view), /differ/);
    view.history[0] = [false, 'A', 'Yo', 0];
    assert.throws(() => anchor(dirs, job, view), /differ/);
});

test('a retry after a crash between chat and job writes cannot duplicate a pair', async (t) => {
    const { dirs, job, save } = fixture(t);
    const token = await save();
    assert.notEqual(token, 'before');
    assert.equal(await save(() => assert.fail('duplicate write')), token);
    const { rows } = readChat(dirs, job);
    assert.equal(rows[0].chat_metadata.note, 'Keep');
    assert.deepEqual(
        rows.slice(1).map((m) => m.mes),
        ['Hi', 'Question', 'Answer']
    );
    assert.equal(rows.at(-1).swipes[0], 'Answer');
});

test('native save already reading a chat wins, including a same-length edit', async (t) => {
    const { dirs, job, layer, save } = fixture(t);
    const { rows } = readChat(dirs, job);
    rows[1].mes = 'Yo';
    let finish;
    const saving = layer.handle({ body: { chat: rows }, wait: new Promise((r) => (finish = r)) });
    const queued = save();
    finish();
    await saving;
    await assert.rejects(queued, /changed/);
    assert.equal(readChat(dirs, job).rows[1].mes, 'Yo');
});

test('invalid targets, missing chats and silent write failures fail closed', async (t) => {
    const { file, dirs, job, save } = fixture(t);
    await assert.rejects(
        save(() => {}),
        /verified/
    );
    assert.throws(() => readChat(dirs, { ...job, chat: '../chat' }));
    fs.renameSync(file, file + '.moved');
    await assert.rejects(save(), /unavailable/);
    assert.equal(fs.existsSync(file), false);
    fs.symlinkSync(file + '.moved', file);
    await assert.rejects(save(), /unavailable/);
});

test('a native save cannot persist a temporary prompt draft', async (t) => {
    const { dirs, job, layer } = fixture(t);
    const { rows, revision } = readChat(dirs, job);
    rows.push({ is_user: true, mes: 'unsent', extra: { cq_draft: 'temp' } });
    const res = {
        status(n) {
            assert.equal(n, 409);
            return this;
        },
        json(value) {
            return value;
        },
    };
    const response = await layer.handle({ body: { chat: rows } }, res);
    assert.equal(response.error, 'queue_draft');
    assert.equal(readChat(dirs, job).revision, revision);
});

function swipeFixture(t, legacy = false) {
    const setup = fixture(t);
    const { job, dirs, file } = setup;
    const { rows } = readChat(dirs, job);
    rows.push({ is_user: true, mes: 'Question', name: 'U' });
    const last = { mes: 'Selected', is_user: false, name: 'A', extra: { model: 'old', custom: 12 } };
    if (!legacy)
        Object.assign(last, {
            swipe_id: 1,
            swipes: ['First', 'Selected'],
            swipe_info: [{ extra: { model: 'first' } }, { extra: { ...last.extra } }],
        });
    rows.push(last);
    fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n'));
    const view = {
        integrity: 'before',
        history: rows.slice(1).map((m) => [m.is_user, m.name, m.mes, m.swipe_id ?? 0]),
        swipes: last.swipes ?? [last.mes],
    };
    Object.assign(job, {
        integrity: 'before',
        revision: anchor(dirs, job, view),
        kind: 'swipe',
        swipeCount: 2,
        generated: 2,
        model: 'new',
        reply: null,
        alternatives: [
            { reply: 'New A', started: 1, ended: 2, reasoning: 'Test' },
            { reply: 'New B', started: 3, ended: 4 },
        ],
    });
    return { ...setup, view, original: rows };
}
test('swipes append to the existing reply without changing the selected text, previous metadata, or turn count', async (t) => {
    const { job, dirs, save, view, original } = swipeFixture(t);
    const token = await save();
    assert.equal(await save(() => assert.fail('duplicate write')), token);
    const { rows } = readChat(dirs, job);
    assert.equal(rows.length, original.length);
    assert.deepEqual(rows.slice(1, -1), original.slice(1, -1));
    const last = rows.at(-1);
    assert.equal(last.mes, 'Selected');
    assert.equal(last.swipe_id, 1);
    assert.deepEqual(last.extra, original.at(-1).extra);
    assert.deepEqual(last.swipes, ['First', 'Selected', 'New A', 'New B']);
    assert.deepEqual(last.swipe_info.slice(0, 2), original.at(-1).swipe_info);
    assert.equal(last.swipe_info[2].extra.reasoning, 'Test');
    assert.equal(last.swipe_info[3].extra.model, 'new');
    assert.equal(canReload(rows, job, view), true);
    assert.equal(canReloadSaved(rows, job, view), true);
    assert.equal(canReloadSaved(rows, { ...job, id: 'another' }, view), false);
    assert.equal(canReloadSaved(rows, job, { ...view, swipes: ['Edited', 'Selected'] }), false);
    assert.equal(canReload(rows, job, { ...view, swipes: ['Edited', 'Selected'] }), false);
    job.alternatives.pop();
    await assert.rejects(save(), /Missing swipe/);
});
test('older text replies get native swipe arrays and keep the original as choice zero', async (t) => {
    const { job, dirs, save, original } = swipeFixture(t, true);
    await save();
    const last = readChat(dirs, job).rows.at(-1);
    assert.deepEqual(last.swipes, ['Selected', 'New A', 'New B']);
    assert.equal(last.swipe_id, 0);
    assert.deepEqual(last.swipe_info[0].extra, original.at(-1).extra);
});
test('a changed chat or a greeting cannot receive queued swipes', async (t) => {
    const { job, dirs, save, file } = swipeFixture(t);
    fs.appendFileSync(file, '\n' + JSON.stringify({ is_user: true, mes: 'Something new' }));
    const altered = fs.readFileSync(file, 'utf8');
    await assert.rejects(save(), /changed/);
    assert.equal(fs.readFileSync(file, 'utf8'), altered);
    const fresh = fixture(t);
    Object.assign(fresh.job, { kind: 'swipe', generated: 2, alternatives: job.alternatives });
    await assert.rejects(fresh.save(), /saved text reply/);
});

test('a new message batch writes one turn with native swipe choices and retries without duplication', async (t) => {
    const { job, dirs, save } = fixture(t);
    Object.assign(job, {
        replyCount: 3,
        generated: 3,
        reply: 'First',
        alternatives: [
            { reply: 'First', started: 2, ended: 3 },
            { reply: 'Second', started: 4, ended: 5 },
            { reply: 'Third', started: 6, ended: 7 },
        ],
    });
    await save();
    await save(() => assert.fail('duplicate write'));
    const { rows } = readChat(dirs, job);
    assert.equal(rows.length, 4);
    assert.equal(rows.at(-2).mes, 'Question');
    assert.equal(rows.at(-1).mes, 'First');
    assert.equal(rows.at(-1).swipe_id, 0);
    assert.deepEqual(rows.at(-1).swipes, ['First', 'Second', 'Third']);
    assert.equal(rows.at(-1).swipe_info.length, 3);
    job.alternatives[2].reply = 'Changed';
    await assert.rejects(save(), /changed/);
});

test('a committed round can be replayed once without duplication, and any intervening edit stops the next append', async (t) => {
    const { job, dirs, file, save } = fixture(t);
    Object.assign(job, {
        integrity: 'before',
        incremental: true,
        generated: 1,
        replyCount: 3,
        alternatives: [{ reply: job.reply, started: 2, ended: 3 }],
        nextIntegrity: 'round-one',
    });
    const first = await save();
    assert.equal(first.integrity, 'round-one');
    assert.equal(job.expectedRevision, first.revision);
    assert.deepEqual(await save(() => assert.fail('duplicate pair')), first);
    const view = {
        integrity: first.integrity,
        history: readChat(dirs, job)
            .rows.slice(1)
            .map((m) => [m.is_user, m.name, m.mes, 0]),
        swipes: ['Answer'],
    };
    Object.assign(job, {
        steps: [first.integrity],
        savedCount: 1,
        generated: 2,
        expectedRevision: undefined,
        revision: first.revision,
        reply: undefined,
        alternatives: [{ reply: 'B', started: 4, ended: 5 }],
        nextIntegrity: 'round-two',
    });
    const second = await save();
    assert.deepEqual(await save(() => assert.fail('duplicate swipe')), second);
    const rows = readChat(dirs, job).rows;
    assert.equal(rows.length, 4);
    assert.deepEqual(rows[3].swipes, ['Answer', 'B']);
    assert.equal(canReload(rows, job, view), true);
    assert.equal(canReloadSaved(rows, { ...job, integrity: view.integrity }, view), true);
    assert.equal(canReload(rows, job, { ...view, swipes: ['Changed'] }), false);
    assert.equal(canReload(rows, job, { ...view, integrity: 'unrelated' }), false);
    Object.assign(job, {
        steps: [first.integrity, second.integrity],
        savedCount: 2,
        generated: 3,
        expectedRevision: undefined,
        revision: second.revision,
        alternatives: [{ reply: 'C', started: 6, ended: 7 }],
        nextIntegrity: 'round-three',
    });
    rows.push({ is_user: true, mes: 'I continued here.' });
    const edited = rows.map((row) => JSON.stringify(row)).join('\n');
    fs.writeFileSync(file, edited);
    await assert.rejects(save(), /changed/);
    assert.equal(fs.readFileSync(file, 'utf8'), edited);
});

test('incremental swipe-only writes keep the selected alternative and append to the verified revision', async (t) => {
    const { job, dirs, save, view } = swipeFixture(t);
    const [a, b] = job.alternatives;
    Object.assign(job, { incremental: true, generated: 1, alternatives: [a], nextIntegrity: 'new-a' });
    const first = await save();
    Object.assign(job, {
        savedCount: 1,
        revision: first.revision,
        generated: 2,
        alternatives: [b],
        expectedRevision: undefined,
        nextIntegrity: 'new-b',
    });
    await save();
    const { rows } = readChat(dirs, job);
    assert.equal(rows.at(-1).mes, 'Selected');
    assert.deepEqual(rows.at(-1).swipes, ['First', 'Selected', 'New A', 'New B']);
    assert.equal(canReload(rows, job, view), true);
});

function unanswered(t, overrides = {}) {
    const site = fixture(t);
    const { dirs, job, file } = site;
    const user = { name: 'U', is_user: true, mes: 'Already sent', extra: { note: 'Keep' }, ...overrides };
    fs.appendFileSync(file, '\n' + JSON.stringify(user));
    const view = {
        integrity: 'before',
        history: [
            [false, 'A', 'Hi', 0],
            [user.is_user, 'U', user.mes, 0],
        ],
        swipes: [user.mes],
    };
    Object.assign(job, {
        kind: 'reply',
        message: 'Last saved message',
        integrity: 'before',
        revision: anchor(dirs, job, view),
        replyCount: 2,
        generated: 2,
        alternatives: [
            { reply: job.reply, started: 2, ended: 3 },
            { reply: 'Second', started: 4, ended: 5 },
        ],
    });
    return { ...site, view, user };
}

test('reply-only writes preserve the saved user row and reload only an unchanged view', async (t) => {
    const { dirs, job, user, view, save } = unanswered(t);
    const token = await save();
    assert.equal(await save(() => assert.fail('duplicate reply')), token);
    const { rows } = readChat(dirs, job);
    assert.equal(rows.length, 4);
    assert.deepEqual(rows[2], user);
    assert.deepEqual(rows[3].swipes, ['Answer', 'Second']);
    assert.equal(rows[3].swipe_id, 0);
    assert.equal(canReload(rows, job, view), true);
    assert.equal(canReloadSaved(rows, job, view), true);
    view.history[1][2] = 'Edited locally';
    assert.equal(canReloadSaved(rows, job, view), false);
    job.alternatives[1].reply = 'Different';
    await assert.rejects(save(), /changed/);
});

test('reply-only saves reject changed chats, assistant targets, blank turns, media and system messages', async (t) => {
    for (const overrides of [
        { is_user: false },
        { is_system: true },
        { mes: '  ' },
        { extra: { media: [{}] } },
        { extra: { file: {} } },
    ]) {
        const { save } = unanswered(t, overrides);
        await assert.rejects(
            save(() => assert.fail('unexpected write')),
            /saved plain text/
        );
    }
    const { file, save } = unanswered(t);
    fs.appendFileSync(file, '\n' + JSON.stringify({ is_user: true, mes: 'Later' }));
    await assert.rejects(
        save(() => assert.fail('unexpected write')),
        /changed/
    );
});

test('first replies first saves one reply to the existing message and appends later choices', async (t) => {
    const { dirs, job, user, view, save } = unanswered(t);
    const second = job.alternatives.pop();
    Object.assign(job, { incremental: true, generated: 1, nextIntegrity: 'first' });
    const first = await save();
    assert.deepEqual(await save(() => assert.fail('duplicate first reply')), first);
    Object.assign(job, {
        generated: 2,
        savedCount: 1,
        steps: ['first'],
        revision: first.revision,
        expectedRevision: undefined,
        alternatives: [second],
        reply: undefined,
        nextIntegrity: 'second',
    });
    await save();
    const { rows } = readChat(dirs, job);
    assert.equal(rows.length, 4);
    assert.deepEqual(rows[2], user);
    assert.deepEqual(rows[3].swipes, ['Answer', 'Second']);
    assert.equal(canReload(rows, job, view), true);
    assert.equal(
        canReload(rows, job, {
            integrity: 'first',
            history: [...view.history, [false, 'A', 'Answer', 0]],
            swipes: ['Answer'],
        }),
        true
    );
});
