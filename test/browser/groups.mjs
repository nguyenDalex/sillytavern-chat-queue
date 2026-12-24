import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { examples, fixture, until } from './fixture.mjs';

const question = 'Piper and Rowan, where should we watch the stars tonight?';

async function open(browser, site, mobile = false) {
    const page = await browser.newPage({
        viewport: mobile ? { width: 320, height: 700 } : { width: 1200, height: 800 },
        isMobile: mobile,
        hasTouch: mobile,
        deviceScaleFactor: process.env.CAPTURE_DIR ? 2 : 1,
    });
    page.setDefaultTimeout(12000);
    await page.goto(site.url);
    await page.locator('#cq-badge').waitFor();
    await page.locator('#loader').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => {
        const c = window.SillyTavern?.getContext();
        return c?.characters.length >= 3 && c.onlineStatus !== 'no_connection';
    });
    return page;
}

async function selectMira(page) {
    await page.evaluate(async () => {
        const c = SillyTavern.getContext();
        await c.selectCharacterById(
            c.characters.findIndex((ch) => ch.name === 'Mira'),
            { switchMenu: false }
        );
        if (SillyTavern.getContext().chatId !== 'Moonrise') await c.openCharacterChat('Moonrise');
    });
    await page.locator('#cq-add:enabled').waitFor();
    await page.locator('.cq-arrow').waitFor();
}

// Create and open a real group, including SillyTavern's first-message save.
// Use a chat ID distinct from the group ID and a muted member between responders.
async function createGroup(page, strategy, name = 'Field team', chat = 'Stargazing', joined = false) {
    const group = await page.evaluate(
        async ({ strategy, name, chat, joined }) => {
            const { getGroups, openGroupById } = await import('/scripts/group-chats.js');
            const response = await fetch('/api/groups/create', {
                method: 'POST',
                headers: SillyTavern.getContext().getRequestHeaders(),
                body: JSON.stringify({
                    name,
                    members: ['Rowan.png', 'Mira.png', 'Piper.png'],
                    disabled_members: joined ? [] : ['Mira.png'],
                    generation_mode: joined ? 1 : 0,
                    activation_strategy: strategy,
                    auto_mode_delay: 90,
                    chat_id: chat,
                    chats: [chat],
                }),
            });
            if (!response.ok) throw Error('Group creation failed: ' + response.status);
            const group = await response.json();
            await getGroups();
            if (!(await openGroupById(group.id))) throw Error('Group did not open');
            return group;
        },
        { strategy, name, chat, joined }
    );
    await page.locator('#cq-add:enabled').waitFor();
    await page.getByRole('button', { name: /Group options/ }).waitFor();
    assert.equal(await page.locator('.cq-extra').isVisible(), false);
    return group;
}

function groupRows(site, group) {
    const file = path.join(site.root, 'data/default-user/group chats', group.chat_id + '.jsonl');
    return fs
        .readFileSync(file, 'utf8')
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line));
}

async function pause(page) {
    await page.locator('#cq-badge').click();
    await page.getByRole('button', { name: 'Pause queue' }).click();
    await page.getByRole('button', { name: 'Resume queue' }).waitFor();
    await page.getByRole('button', { name: 'Close queue' }).click();
}

async function queueGroup(page, mobile = false) {
    const field = page.locator('#send_textarea');
    await field.fill(question);
    const response = page.waitForResponse((r) => r.url().endsWith('/chat-queue/enqueue'));
    if (mobile) await page.locator('#cq-add').tap();
    else await field.press('Enter');
    const result = await response;
    assert.ok(result.ok(), await result.text());
    await page.waitForFunction(() => document.querySelector('#send_textarea').value === '');
}

function checkTurn(rows, calls, speakers) {
    const [user, first, second] = rows;
    assert.deepEqual(
        rows.map((m) => m.name),
        ['Alex', ...speakers]
    );
    assert.equal(user.is_user, true);
    assert.equal(user.mes, question);
    assert.ok(user.extra.chat_queue.id);
    assert.ok(first.extra.gen_id);
    assert.equal(first.extra.gen_id, second.extra.gen_id);
    for (const [index, reply] of [first, second].entries()) {
        assert.equal(reply.is_user, false);
        assert.equal(reply.original_avatar, reply.name + '.png');
        assert.ok(reply.force_avatar.includes(reply.original_avatar));
        assert.equal(reply.extra.chat_queue.id, user.extra.chat_queue.id);
        assert.equal(reply.extra.chat_queue.index, index);
        assert.equal(reply.swipe_id, 0);
        assert.deepEqual(reply.swipes, [reply.mes]);
        assert.equal(reply.swipe_info[0].extra.gen_id, first.extra.gen_id);
        const messages = calls[index].messages;
        const descriptions = messages.filter((m) => m.content.includes('is the expedition guide.'));
        assert.deepEqual(
            descriptions.map((m) => m.content),
            [reply.name + ' is the expedition guide.']
        );
        assert.equal(messages.at(-1).content, '[Write the next reply only as ' + reply.name + '.]');
        assert.equal(messages.filter((m) => m.role === 'user' && m.content.includes(question)).length, 1);
    }
    // An independent model request for each speaker, with the preceding answer in context.
    const previous = (m) => m.role === 'assistant' && m.content === first.name + ': ' + first.mes;
    assert.equal(calls[0].messages.filter(previous).length, 0);
    assert.equal(calls[1].messages.filter(previous).length, 1);
}

test('native group and character jobs finish in order after Chromium exits', { timeout: 90000 }, async (t) => {
    let browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser, { stream: true, distinctCards: true });
    const page = await open(browser, site);
    await selectMira(page);
    await pause(page);
    // An existing swipe preference must never turn a group reply into extra swipes.
    await page.locator('.cq-arrow').click();
    await page.locator('.cq-choice').nth(2).click();
    const group = await createGroup(page, 1); // List order overrides mention order.
    const before = groupRows(site, group);
    await queueGroup(page);
    assert.deepEqual(groupRows(site, group).slice(1), before.slice(1));
    // A group may own multiple files. Neither saving nor history navigation
    // should follow the group's current chat after the user switches away.
    const other = await page.evaluate(async (id) => {
        const { createNewGroupChat } = await import('/scripts/group-chats.js');
        await createNewGroupChat(id);
        return { chat_id: SillyTavern.getContext().chatId };
    }, group.id);
    assert.notEqual(other.chat_id, group.chat_id);
    const untouched = groupRows(site, other);
    await selectMira(page);
    assert.equal(await page.locator('.cq-extra').textContent(), '+2');
    const field = page.locator('#send_textarea');
    await field.fill(examples[0][3]);
    await field.press('Enter');
    await page.locator('#cq-badge').click();
    await page.locator('.cq-waiting').nth(1).waitFor();
    const row = page.locator('.cq-waiting').filter({ hasText: group.name });
    await row.locator('.cq-group-photo').waitFor();
    assert.equal(await row.locator('[data-key="resize"], [data-key="edit"]').count(), 0);
    assert.equal(site.calls.length, 0);
    await page.getByRole('button', { name: 'Resume queue' }).click();
    await until(() => site.calls.length === 1, 'first group request');
    await page.locator('.cq-running .cq-preview').filter({ hasText: 'Rowan · 1 of 2' }).waitFor();
    if (process.env.CAPTURE_DIR) {
        await page.locator('#cq-menu').screenshot({ path: path.join(process.env.CAPTURE_DIR, 'group.png') });
    }

    // The model cannot return a single token until every page and Chromium itself have exited.
    await browser.close();
    assert.equal(browser.isConnected(), false);
    assert.equal(site.calls.length, 1);
    site.release();
    await until(() => groupRows(site, group).length === before.length + 3, 'one user turn and two group replies');
    await until(() => site.rows(examples[0]).at(-1).swipes?.length === 3, 'character reply and its two swipes');
    assert.equal(site.calls.length, 5);
    const saved = groupRows(site, group);
    assert.deepEqual(groupRows(site, other), untouched);
    assert.ok(saved[0].chat_metadata.integrity);
    assert.deepEqual(saved.slice(1, before.length), before.slice(1));
    checkTurn(saved.slice(before.length), site.calls, ['Rowan', 'Piper']);
    assert.equal(site.rows(examples[0])[2].mes, examples[0][3]);
    for (const card of examples.slice(1)) assert.equal(site.rows(card).length, 2);

    browser = await chromium.launch();
    const reopened = await open(browser, site);
    await selectMira(reopened);
    await reopened.locator('#cq-badge').click();
    const history = reopened.locator('.cq-completed').filter({ hasText: group.name });
    await history.locator('.cq-group-photo').waitFor();
    await history.locator('.cq-result').waitFor();
    await history.locator('.cq-open').click();
    await reopened.waitForFunction(({ id, chat_id }) => {
        const c = SillyTavern.getContext();
        return c.groupId === id && c.chatId === chat_id;
    }, group);
    await reopened
        .locator('#chat .mes.last_mes')
        .filter({ hasText: saved.at(-1).mes })
        .waitFor();
    assert.equal(await reopened.locator('#chat .mes').filter({ hasText: question }).count(), 1);
    await reopened.locator('#cq-menu').waitFor({ state: 'hidden' });
    await reopened.locator('#cq-badge').click();
    await history.waitFor();
    await history.locator('.cq-result').waitFor({ state: 'hidden' });
    assert.equal(site.calls.length, 5);
});

test('group slash commands reject swipes and save after Chromium exits', { timeout: 60000 }, async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser, { distinctCards: true });
    const page = await open(browser, site, true);
    const group = await createGroup(page, 1);
    const before = groupRows(site, group);
    await pause(page);
    const send = async (command) => {
        await page.locator('#send_textarea').fill(command);
        await page.locator('#send_but').tap();
    };
    let submissions = 0;
    page.on('request', (request) => {
        if (request.url().endsWith('/chat-queue/enqueue')) submissions++;
    });
    await send('/chatqueue-send swipes=2 This must not be sent.');
    await page.locator('.toast-message').filter({ hasText: /swipe.*group|group.*swipe/i }).waitFor();
    await page.locator('#form_sheld.isExecutingCommandsFromChatInput').waitFor({ state: 'hidden' });
    assert.equal(submissions, 0);

    const accepted = page.waitForResponse((r) => r.url().endsWith('/chat-queue/enqueue'));
    await send('/chatqueue-send ' + question);
    const response = await accepted;
    assert.ok(response.ok(), await response.text());
    await page.locator('#form_sheld.isExecutingCommandsFromChatInput').waitFor({ state: 'hidden' });
    assert.equal(submissions, 1);
    assert.equal(site.calls.length, 0);
    assert.deepEqual(groupRows(site, group).slice(1), before.slice(1));

    await send('/chatqueue-resume');
    await until(() => site.calls.length === 1, 'first group request');
    await browser.close();
    site.release();
    await until(() => groupRows(site, group).length === before.length + 3, 'queued group turn');
    assert.equal(site.calls.length, 2);
    checkTurn(groupRows(site, group).slice(before.length), site.calls, ['Rowan', 'Piper']);
});

test('mobile group Queue and native Send stay independent', { timeout: 60000 }, async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser, { distinctCards: true });
    site.release();
    const page = await open(browser, site, true);
    const group = await createGroup(page, 0); // Natural order follows explicit mentions.
    const before = groupRows(site, group);
    await pause(page);
    const field = page.locator('#send_textarea');
    await field.fill('Rowan and Piper, tell me about the night sky.');
    await page.locator('#send_but').tap();
    await until(() => groupRows(site, group).length === before.length + 3, 'native group turn while paused');
    const native = groupRows(site, group);
    assert.equal(site.calls.length, 2);
    assert.ok(native.every((m) => !m.extra?.chat_queue));
    assert.deepEqual(
        native.slice(-2).map((m) => m.name),
        ['Rowan', 'Piper']
    );
    await page.locator('#cq-add:enabled').waitFor();
    await queueGroup(page, true);
    await field.fill('Save this draft for later.');
    await page.locator('#cq-badge').tap();
    await page.locator('.cq-waiting .cq-group-photo').waitFor();
    assert.equal(await page.locator('.cq-row').count(), 1);
    assert.ok(await page.locator('.cq-list').evaluate((el) => el.scrollWidth <= el.clientWidth));
    assert.equal(site.calls.length, 2);
    await page.getByRole('button', { name: 'Resume queue' }).tap();
    await page.getByRole('button', { name: 'Close queue' }).tap();
    await until(() => groupRows(site, group).length === native.length + 3, 'queued group turn');
    const saved = groupRows(site, group);
    assert.equal(site.calls.length, 4);
    assert.deepEqual(saved.slice(1, native.length), native.slice(1));
    checkTurn(saved.slice(native.length), site.calls.slice(2), ['Piper', 'Rowan']);
    await page
        .locator('#chat .mes.last_mes')
        .filter({ hasText: saved.at(-1).mes })
        .waitFor();
    assert.equal(await field.inputValue(), 'Save this draft for later.');
});

test(
    'Manual preserves a cancelled draft and Pooled selects one enabled speaker',
    { timeout: 60000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { distinctCards: true });
        const page = await open(browser, site, true);
        const manual = await createGroup(page, 2);
        const before = groupRows(site, manual);
        await pause(page);
        const field = page.locator('#send_textarea');
        const picker = page.locator('dialog[open]').filter({ has: page.locator('.cq-speakers') });
        await field.fill(question);
        await page.locator('#cq-add').tap();
        await picker.waitFor();
        assert.deepEqual(await picker.locator('label').allTextContents(), ['Rowan', 'Piper']);
        await picker.getByRole('checkbox', { name: 'Rowan' }).tap();
        await picker.locator('.popup-button-cancel').tap();
        await page.locator('dialog.cq-wait').waitFor({ state: 'hidden' });
        assert.equal(await field.inputValue(), question);
        assert.deepEqual(groupRows(site, manual), before);
        await field.press('Enter');
        await picker.getByRole('checkbox', { name: 'Piper' }).tap();
        assert.equal(await picker.getByRole('checkbox', { name: 'Rowan' }).isChecked(), false);
        if (process.env.CAPTURE_DIR)
            await picker.screenshot({ path: path.join(process.env.CAPTURE_DIR, 'group-manual.png') });
        await picker.locator('.popup-button-ok').tap();
        await page.waitForFunction(() => document.querySelector('#send_textarea').value === '');

        const pooled = await createGroup(page, 3, 'Trail team', 'Hiking');
        const original = groupRows(site, pooled);
        await queueGroup(page, true);
        await page.locator('#cq-badge').tap();
        const jobs = page.locator('.cq-waiting');
        await jobs.nth(1).waitFor();
        assert.equal(await jobs.count(), 2);
        assert.match(await jobs.first().locator('.cq-preview').textContent(), /Piper · 1 of 1/);
        const preview = await jobs.last().locator('.cq-preview').textContent();
        assert.match(preview, /^(Rowan|Piper) · 1 of 1/);
        assert.equal(site.calls.length, 0);
        site.release();
        await page.getByRole('button', { name: 'Resume queue' }).tap();
        await page.locator('.cq-completed').nth(1).waitFor();
        assert.equal(site.calls.length, 2);
        const expected = ['Piper', preview.split(' · ')[0]];
        for (const [i, group] of [manual, pooled].entries()) {
            const saved = groupRows(site, group);
            assert.equal(saved.length, [before, original][i].length + 2);
            assert.equal(saved.at(-2).mes, question);
            assert.equal(saved.at(-1).original_avatar, expected[i] + '.png');
            assert.equal(
                site.calls[i].messages.at(-1).content,
                '[Write the next reply only as ' + expected[i] + '.]'
            );
        }
    }
);

test('joined cards retain all speakers and refresh a reopened fresh group', { timeout: 60000 }, async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser, { distinctCards: true });
    const page = await open(browser, site);
    const group = await createGroup(page, 1, 'Team', 'Skywatch', true);
    const before = groupRows(site, group);
    await pause(page);
    const selection = () =>
        page.evaluate(async () => {
            const { this_chid, name2, menu_type } = await import('/script.js');
            return { this_chid, name2, menu_type, length: SillyTavern.getContext().chat.length };
        });
    const original = await selection();
    await queueGroup(page);
    assert.deepEqual(await selection(), original);
    // The first native header can lack an integrity ID. Another tab will
    // generate its own, but must still see the saved turn once it completes.
    const second = await open(browser, site);
    await second.evaluate(async (id) => {
        const { openGroupById } = await import('/scripts/group-chats.js');
        if (SillyTavern.getContext().groupId !== id) await openGroupById(id);
    }, group.id);
    await second.locator('#cq-badge').click();
    await second.locator('.cq-waiting .cq-group-photo').waitFor();
    site.release();
    await second.getByRole('button', { name: 'Resume queue' }).click();
    await second.getByRole('button', { name: 'Close queue' }).click();
    await until(() => groupRows(site, group).length === before.length + 4, 'all three speakers');
    const replies = groupRows(site, group).slice(before.length + 1);
    assert.deepEqual(
        replies.map((m) => m.name),
        ['Rowan', 'Mira', 'Piper']
    );
    assert.equal(site.calls.length, 3);
    for (const [i, call] of site.calls.entries()) {
        const text = call.messages.map((m) => m.content).join('\n');
        for (const reply of replies) assert.ok(text.includes(reply.name + ' is the expedition guide.'));
        assert.equal(call.messages.at(-1).content, '[Write the next reply only as ' + replies[i].name + '.]');
        const expected = replies.slice(0, i).map((r) => r.name + ': ' + r.mes);
        const user = call.messages.findLastIndex((m) => m.role === 'user');
        assert.deepEqual(
            call.messages.slice(user + 1, -1).map((m) => m.content),
            expected
        );
    }
    await second
        .locator('#chat .mes.last_mes')
        .filter({ hasText: replies.at(-1).mes })
        .waitFor();
});

test(
    'an empty Queue click adds just the next character reply, then a typed plan overrides List once',
    { timeout: 60000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { distinctCards: true });
        site.release();
        const page = await open(browser, site);
        const group = await createGroup(page, 1);
        const initial = groupRows(site, group);
        assert.equal(initial.at(-1).name, 'Piper');
        const next = page.getByRole('button', { name: 'Queue next group reply' });
        const res = page.waitForResponse((r) => r.url().endsWith('/chat-queue/enqueue'));
        await next.click();
        const response = await res;
        assert.ok(response.ok(), await response.text());
        await until(() => groupRows(site, group).length === initial.length + 1, 'single continuation');
        const first = groupRows(site, group).at(-1);
        assert.equal(first.name, 'Rowan');
        assert.equal(first.is_user, false);
        assert.ok(first.extra.chat_queue.id);
        assert.equal(site.calls[0].messages.filter((m) => m.role === 'user').length, 0);
        assert.ok(site.calls[0].messages.some((m) => m.content.includes(initial.at(-1).mes)));
        await page.locator('#chat .mes.last_mes').filter({ hasText: first.mes }).waitFor();
        await page.locator('#send_textarea').fill(question);
        const options = page.getByRole('button', { name: /Group options/ });
        await options.click();
        const dialog = page.locator('dialog.cq-group-options');
        await dialog.getByRole('button', { name: 'Piper' }).click();
        await dialog.getByRole('button', { name: 'Queue 1 reply' }).click();
        await until(
            () => groupRows(site, group).length === initial.length + 3,
            'one typed message + chosen speaker'
        );
        const rows = groupRows(site, group);
        assert.deepEqual(
            rows.slice(initial.length).map((m) => m.name),
            ['Rowan', 'Alex', 'Piper']
        );
        assert.equal(rows.at(-2).mes, question);
        assert.equal(site.calls.length, 2);
        assert.equal(
            await page.evaluate(() => {
                const c = SillyTavern.getContext();
                return c.groups.find((g) => g.id === c.groupId).activation_strategy;
            }),
            1
        );
    }
);

test(
    'mobile group plan repeats speakers after Chromium exits without a user turn',
    { timeout: 90000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { distinctCards: true, stream: true });
        const page = await open(browser, site, true);
        const group = await createGroup(page, 0);
        const initial = groupRows(site, group);
        await pause(page);
        const options = page.getByRole('button', { name: /Group options/ });
        await options.tap();
        const dialog = page.locator('dialog.cq-group-options');
        assert.equal(await dialog.getByRole('button', { name: 'Mira' }).count(), 0);
        await dialog.getByRole('button', { name: '4 replies', exact: true }).tap();
        await dialog.getByRole('button', { name: 'Rowan' }).tap();
        await dialog.getByRole('button', { name: 'Piper' }).tap();
        assert.equal(await dialog.locator('.cq-plan').textContent(), 'Rowan → Piper → Rowan → Piper');
        assert.ok(
            await dialog.evaluate(
                (d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth
            )
        );
        if (process.env.CAPTURE_DIR)
            await dialog.screenshot({ path: path.join(process.env.CAPTURE_DIR, 'group-options.png') });
        const res = page.waitForResponse((r) => r.url().endsWith('/chat-queue/enqueue'));
        await dialog.getByRole('button', { name: 'Queue 4 replies' }).tap();
        const response = await res;
        assert.ok(response.ok(), await response.text());
        assert.deepEqual(groupRows(site, group), initial);
        await page.locator('#cq-badge').tap();
        await page.locator('.cq-waiting').filter({ hasText: '1 of 4' }).waitFor();
        await page.getByRole('button', { name: 'Resume queue' }).tap();
        await until(() => site.calls.length === 1, 'first request');
        await browser.close();
        assert.equal(browser.isConnected(), false);
        site.release();
        await until(
            () => groupRows(site, group).length === initial.length + 4,
            'four replies with no added user turn'
        );
        const saved = groupRows(site, group);
        assert.deepEqual(saved.slice(1, initial.length), initial.slice(1));
        const replies = saved.slice(initial.length);
        assert.deepEqual(
            replies.map((m) => m.name),
            ['Rowan', 'Piper', 'Rowan', 'Piper']
        );
        assert.equal(new Set(replies.map((m) => m.extra.gen_id)).size, 4);
        assert.equal(site.calls.length, 4);
        for (const [i, call] of site.calls.entries()) {
            assert.equal(call.messages.filter((m) => m.role === 'user').length, 0);
            assert.equal(call.messages.at(-1).content, '[Write the next reply only as ' + replies[i].name + '.]');
            assert.deepEqual(
                call.messages.slice(-i - 1, -1).map((m) => m.content),
                replies.slice(0, i).map((m) => m.name + ': ' + m.mes)
            );
        }
    }
);

test(
    'native Auto Mode has a visible shortcut and cancelling a group plan keeps the draft',
    { timeout: 60000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser);
        const page = await open(browser, site);
        const group = await createGroup(page, 1);
        const before = groupRows(site, group);
        await page.locator('#rm_group_automode').evaluate((button) => button.click());
        const warning = page.getByRole('button', { name: 'Turn off Auto Mode to use the queue' });
        await warning.click();
        await warning.waitFor({ state: 'hidden' });
        assert.equal(await page.locator('#rm_group_automode').isChecked(), false);
        await page.locator('#rm_group_automode').evaluate((button) => button.click());
        await page.locator('#cq-add').click();
        const popup = page.locator('dialog[open]').filter({ hasText: 'Auto Mode is on' });
        await popup.locator('.popup-button-cancel').click();
        // Native popups keep the composer inert during their closing animation.
        await popup.waitFor({ state: 'hidden' });
        assert.equal(await page.locator('#rm_group_automode').isChecked(), true);
        await page.locator('#send_textarea').fill(question);
        assert.equal(await page.locator('#send_textarea').inputValue(), question);
        await page.getByRole('button', { name: /Group options/ }).click();
        await popup.locator('.popup-button-ok').click();
        const dialog = page.getByRole('dialog', { name: 'Queue a group message' });
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        assert.equal(await page.locator('#rm_group_automode').isChecked(), false);
        await page.locator('dialog.cq-wait').waitFor({ state: 'hidden' });
        assert.equal(await page.locator('#send_textarea').inputValue(), question);
        assert.deepEqual(groupRows(site, group), before);
        assert.equal(site.calls.length, 0);
    }
);
