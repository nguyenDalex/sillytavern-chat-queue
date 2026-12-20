import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    anchor,
    canReload,
    canReloadSaved,
    checkTarget,
    hasJob,
    nativeSaveBarrier,
    readChat,
    saveTurn,
} from '../server/chat.mjs';

function fixture(t, { fresh = false, mode = 1 } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'group-queue-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const dirs = {};
    for (const name of ['characters', 'groups', 'groupChats', 'backups']) {
        dirs[name] = path.join(root, name);
        fs.mkdirSync(dirs[name]);
    }
    const speakers = [
        { name: 'Ada', avatar: 'A + B.png' },
        { name: 'Bo', avatar: 'Bo.png' },
    ];
    const group = {
        id: '123',
        name: 'Team',
        members: [speakers[0].avatar, 'Muted.png', speakers[1].avatar],
        disabled_members: ['Muted.png'],
        activation_strategy: mode,
        chats: ['123', 'day two'],
        chat_id: 'day two',
    };
    for (const avatar of group.members) fs.writeFileSync(path.join(dirs.characters, avatar), '');
    const file = path.join(dirs.groupChats, 'day two.jsonl');
    const groupFile = path.join(dirs.groups, '123.json');
    const update = (values) => fs.writeFileSync(groupFile, JSON.stringify({ ...group, ...values }));
    update();
    const view = { integrity: 'before', history: [[false, 'Ada', 'Hello', 0, speakers[0].avatar]] };
    const job = {
        kind: 'group',
        groupId: group.id,
        avatar: 'group:' + group.id,
        chat: group.chat_id,
        label: group.name,
        owner: 'me',
        id: 'round',
        user: 'U',
        message: 'Question',
        persona: '/thumbnail?type=persona&file=U.png',
        integrity: view.integrity,
        model: 'local',
        created: 100,
        speakers,
        alternatives: [
            { reply: 'First', started: 101, ended: 102, finish: 'stop', reasoning: 'Why' },
            { reply: 'Second', started: 103, ended: 104, finish: 'length' },
        ],
        generated: 2,
    };
    const write = (rows, dest = file) => fs.writeFileSync(dest, rows.map((row) => JSON.stringify(row)).join('\n'));
    write([
        { chat_metadata: fresh ? {} : { integrity: view.integrity, note: 'Keep' } },
        { mes: 'Hello', name: 'Ada', original_avatar: speakers[0].avatar, is_user: false },
    ]);
    job.revision = anchor(dirs, job, view);
    const single = { handle: async () => {} };
    const original = async (req) => {
        await req.wait;
        write(req.body.chat);
    };
    const layer = { handle: original };
    const route = (path, handler) => ({ route: { path, methods: { post: true }, stack: [handler] } });
    const barrier = nativeSaveBarrier({ stack: [route('/save', single), route('/group/save', layer)] });
    const save = (fn = write, checkpoint) => saveTurn(dirs, job, fn, barrier, checkpoint);
    const read = () => readChat(dirs, job).rows;
    return { dirs, job, view, file, groupFile, update, layer, barrier, original, write, save, read };
}

test('a native group round is one verified write with distinct messages, avatars and a shared generation ID', async (t) => {
    const { dirs, job, view, file, update, save, read, write } = fixture(t);
    // Switching to another chat in this group must not redirect a pending save.
    update({ chat_id: '123', date_last_chat: 300 });
    let checkpoint;
    const integrity = await save(
        (rows, dest, skip, owner, card, backups) => {
            assert.ok(checkpoint?.expectedRevision);
            assert.deepEqual([dest, skip, owner, card, backups], [file, true, 'me', 'day two', dirs.backups]);
            write(rows, dest);
        },
        (value) => {
            checkpoint = structuredClone(value);
        }
    );
    const rows = read();
    const [head, greeting, user, first, second] = rows;
    assert.equal(rows.length, 5);
    assert.notEqual(integrity, view.integrity);
    assert.deepEqual(head.chat_metadata, { integrity, note: 'Keep', tainted: true });
    assert.equal(greeting.mes, 'Hello');
    assert.equal(user.mes, 'Question');
    assert.equal(user.force_avatar, job.persona);
    assert.equal(first.force_avatar, '/thumbnail?type=avatar&file=A%20%2B%20B.png');
    assert.equal(first.extra.reasoning, 'Why');
    assert.equal(second.extra.reasoning, undefined);
    for (const [i, row] of [first, second].entries()) {
        assert.equal(row.name, job.speakers[i].name);
        assert.equal(row.original_avatar, job.speakers[i].avatar);
        assert.equal(row.extra.gen_id, job.created);
        assert.equal(row.extra.chat_queue.finish, job.alternatives[i].finish);
        assert.equal(row.mes, job.alternatives[i].reply);
        assert.deepEqual(row.swipes, [row.mes]);
        assert.deepEqual(row.swipe_info[0].extra, row.extra);
        assert.equal(hasJob(row, job.id), true);
    }
    assert.equal(canReload(rows, job, view), true);
    assert.equal(canReloadSaved(rows, job, view), true);
    assert.equal(canReload(rows, job, { ...view, integrity: 'other' }), false);
    assert.equal(canReload(rows, job, { ...view, history: [[false, 'Ada', 'Edited', 0, 'A + B.png']] }), false);
    assert.equal(canReload(rows, job, { ...view, history: [[false, 'Ada', 'Hello', 0, 'Bo.png']] }), false);
    assert.equal(canReloadSaved([...rows, { mes: 'Later' }], job, view), false);
    assert.equal(canReload(rows.slice(0, -1), job, view), false);
    assert.equal(checkTarget(dirs, checkpoint).saved, true);
    assert.equal(await save(() => assert.fail('duplicate save')), integrity);
    second.original_avatar = 'Different.png';
    write(rows);
    assert.throws(() => checkTarget(dirs, checkpoint), /changed/);
});

test('new native group headers without integrity still require matching visible history', async (t) => {
    const { dirs, job, view, read, save } = fixture(t, { fresh: true });
    assert.throws(() => anchor(dirs, job, { ...view, integrity: undefined }), /out of date/);
    assert.throws(() => anchor(dirs, job, { ...view, history: [] }), /differ/);
    assert.throws(() => anchor(dirs, job, { ...view, history: [[false, 'Ada', 'Hello', 0]] }), /differ/);
    assert.throws(() => anchor(dirs, job, { ...view, history: [[false, 'Ada', 'Hello', 0, 'Bo.png']] }), /differ/);
    job.freshGroupSize = view.history.length;
    const reopened = { ...view, integrity: 'second-browser-uuid' };
    assert.equal(anchor(dirs, job, reopened), job.revision);
    const integrity = await save();
    const rows = read();
    assert.equal(rows[0].chat_metadata.integrity, integrity);
    assert.notEqual(integrity, view.integrity);
    assert.equal(canReload(rows, job, reopened), true);
    assert.equal(canReload(rows, { ...job, freshGroupSize: 0 }, reopened), false);
    assert.equal(canReload(rows, job, { ...reopened, integrity: '' }), false);
    assert.equal(canReload(rows, job, { ...reopened, history: [[false, 'Ada', 'Hello', 0, 'Bo.png']] }), false);
    assert.equal(canReload([...rows, { mes: 'Later' }], job, reopened), false);
    assert.throws(() => anchor(dirs, job, view), /out of date/);
});

test('a native save by a reopened fresh group wins even if only the new header changed', async (t) => {
    const { read, write, save } = fixture(t, { fresh: true });
    const rows = read();
    rows[0].chat_metadata.integrity = 'second-browser-uuid';
    write(rows);
    await assert.rejects(save(), /changed/);
    assert.deepEqual(read(), rows);
});

test('a late first-greeting save cannot silently replace a queued turn, but native overwrite still works', async (t) => {
    const { dirs, job, layer, read, save } = fixture(t, { fresh: true });
    const chat = read();
    const request = { body: { chat, id: job.chat }, user: { directories: dirs } };
    const response = { status: (code) => ({ json: (body) => ({ code, body }) }) };
    // No queued turn yet. The native greeting save remains untouched.
    assert.equal(await layer.handle(request, response), undefined);
    await save();
    const committed = read();
    const rejected = await layer.handle(request, response);
    assert.deepEqual(rejected, { code: 400, body: { error: 'integrity' } });
    assert.deepEqual(read(), committed);
    request.body.force = true;
    await layer.handle(request, response);
    assert.deepEqual(read(), chat);
});

test('stop saves only completed speakers, never a placeholder or a partial checkpoint', async (t) => {
    const { job, view, save, read } = fixture(t);
    job.alternatives.pop();
    await assert.rejects(save(), /Missing/);
    job.generated = 1;
    await save();
    const rows = read();
    assert.deepEqual(
        rows.slice(1).map((row) => row.mes),
        ['Hello', 'Question', 'First']
    );
    assert.equal(canReload(rows, job, view), true);
});

test('group membership, activation rules and speaker files are checked before model calls and writes', async (t) => {
    const { dirs, job, update, save } = fixture(t);
    const [ada, bo] = job.speakers;
    const check = (speakers) => checkTarget(dirs, { ...job, speakers });
    for (const speakers of [
        [],
        [ada, ada],
        [{ name: 'Muted', avatar: 'Muted.png' }],
        [{ name: 'X', avatar: 'X.png' }],
    ])
        assert.throws(() => check(speakers), /enabled/);
    assert.throws(() => check([bo, ada]), /list order/);
    assert.throws(() => check([ada]), /list order/);
    for (const change of [
        { disabled_members: [] },
        { generation_mode: 2 },
        { members: ['Bo.png'] },
        { activation_strategy: 2 },
    ]) {
        update(change);
        await assert.rejects(save(), /changed/);
    }
    update({ chats: ['123'] });
    await assert.rejects(save(), /no longer belongs/);
    update();
    const card = path.join(dirs.characters, bo.avatar);
    fs.renameSync(card, card + '.old');
    await assert.rejects(save(), /unavailable/);
    fs.symlinkSync(card + '.old', card);
    await assert.rejects(save(), /unavailable/);
});

test('manual and natural groups allow enabled subsets, pooled requires exactly one speaker', (t) => {
    for (const mode of [0, 2, 3]) {
        const { dirs, job } = fixture(t, { mode });
        if (mode === 3) assert.throws(() => checkTarget(dirs, job), /one speaker/);
        else assert.doesNotThrow(() => checkTarget(dirs, job));
        assert.doesNotThrow(() => checkTarget(dirs, { ...job, speakers: [job.speakers[1]] }));
    }
});

test('invalid group references, symlinks and non-group job types fail closed', (t) => {
    const { dirs, job, file, groupFile } = fixture(t);
    for (const ref of [
        { groupId: '../123' },
        { groupId: undefined },
        { avatar: 'Bo.png' },
        { chat: '../day two' },
        { chat: 'unrelated' },
    ])
        assert.throws(() => readChat(dirs, { ...job, ...ref }));
    assert.throws(() => checkTarget(dirs, { ...job, kind: 'swipe' }));
    assert.throws(() => checkTarget(dirs, { ...job, incremental: true }));
    for (const dest of [file, groupFile]) {
        fs.renameSync(dest, dest + '.old');
        fs.symlinkSync(dest + '.old', dest);
        assert.throws(() => readChat(dirs, job), /unavailable/);
        fs.renameSync(dest + '.old', dest);
    }
});

test('an in-flight /group/save wins and the native draft guard detaches cleanly', async (t) => {
    const { layer, barrier, original, read, save } = fixture(t);
    const result = await layer.handle(
        { body: { chat: [{ extra: { cq_draft: true } }] } },
        { status: (code) => ({ json: (body) => ({ code, body }) }) }
    );
    assert.deepEqual(result, { code: 409, body: { error: 'queue_draft' } });
    const rows = read();
    rows[1].mes = 'Hallo';
    let release;
    const wait = new Promise((resolve) => {
        release = resolve;
    });
    const saving = layer.handle({ body: { chat: rows }, wait });
    const queued = save();
    release();
    await saving;
    await assert.rejects(queued, /changed/);
    assert.deepEqual(read(), rows);
    barrier.detach();
    assert.equal(layer.handle, original);
});

test('a silent write failure or truncated output cannot be mistaken for a completed group', async (t) => {
    const { save, write } = fixture(t);
    await assert.rejects(
        save(() => {}),
        /verified/
    );
    await assert.rejects(
        save((rows) => write(rows.slice(0, -1))),
        /changed/
    );
    await assert.rejects(save(), /changed/);
});

test('counted continuation writes only completed character turns and refreshes with or without History', async (t) => {
    const { job, dirs, view, save, read } = fixture(t);
    const [ada, bo] = job.speakers;
    job.sequence = job.continuation = true;
    delete job.message;
    job.speakers = [bo, ada, bo];
    job.speakerCount = 3;
    const original = read()[1];
    assert.doesNotThrow(() => checkTarget(dirs, job));
    assert.throws(
        () => checkTarget(dirs, { ...job, speakers: [{ name: 'Muted', avatar: 'Muted.png' }] }),
        /enabled/
    );
    assert.throws(() => checkTarget(dirs, { ...job, speakers: Array(11).fill(ada) }), /enabled/);
    await save();
    const rows = read();
    assert.deepEqual(rows[1], original);
    assert.deepEqual(
        rows.slice(2).map((m) => [m.name, m.is_user, m.mes]),
        [
            ['Bo', false, 'First'],
            ['Ada', false, 'Second'],
        ]
    );
    assert.notEqual(rows[2].extra.gen_id, rows[3].extra.gen_id);
    assert.equal(canReload(rows, job, view), true);
    assert.equal(canReloadSaved(rows, job, view), true);
    assert.equal(canReload(rows, { ...job, continuation: false }, view), false);
    assert.equal(canReload(rows, job, { ...view, history: [] }), false);
    assert.equal(canReload(rows.slice(0, -1), job, view), false);
    assert.equal(await save(() => assert.fail('duplicate write')), rows[0].chat_metadata.integrity);
});
