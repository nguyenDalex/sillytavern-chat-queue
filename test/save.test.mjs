import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { anchor, nativeSaveBarrier, saveTurn, readChat } from '../server/chat.mjs';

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
    return { file, dirs, job, layer, save: (fn = write) => saveTurn(dirs, job, fn, barrier) };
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
