import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { examples, fixture, until } from './fixture.mjs';

// Optional captures always come from this disposable profile.
async function capture(target, name, options = {}) {
    if (!process.env.CAPTURE_DIR) return;
    await target.screenshot({ path: path.join(process.env.CAPTURE_DIR, name + '.png'), ...options });
}

async function open(browser, url, mobile = false) {
    const page = await browser.newPage(
        mobile
            ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
            : { viewport: { width: 1200, height: 800 } }
    );
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                writeText: async (value) => {
                    window.copied = value;
                },
            },
        });
    });
    await page.goto(url);
    await page.locator('#cq-badge').waitFor();
    await page.waitForFunction(() => window.SillyTavern?.getContext().characters.length >= 3);
    await page.locator('#loader').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => SillyTavern.getContext().onlineStatus !== 'no_connection');
    return page;
}

async function select(page, [name, chat]) {
    await page.evaluate(
        async ([name, chat]) => {
            const c = SillyTavern.getContext();
            await c.selectCharacterById(
                c.characters.findIndex((ch) => ch.name === name),
                { switchMenu: false }
            );
            if (SillyTavern.getContext().chatId !== chat) await c.openCharacterChat(chat);
        },
        [name, chat]
    );
    await page.locator('#cq-add:enabled').waitFor();
}

async function choose(page, item, count, touch = false) {
    const field = page.locator('#send_textarea');
    await field.fill(item[3]);
    const click = touch ? 'tap' : 'click';
    await page.locator('.cq-arrow')[click]();
    if (!touch) await capture(page, 'options', { clip: { x: 300, y: 540, width: 600, height: 260 } });
    await page.locator('.cq-choice').nth(count)[click]();
    if (!touch) {
        await page.locator('.cq-arrow').click();
        await capture(page, 'extra', { clip: { x: 300, y: 540, width: 600, height: 260 } });
        await page.keyboard.press('Escape');
    }
    assert.equal(await field.inputValue(), item[3]);
    assert.equal(await page.locator('.cq-extra').textContent(), count ? '+' + count : '');
    assert.equal(await page.locator('#chat .mes').count(), 1);
}

test('queue runs across three native chats after Chromium exits', { timeout: 100000 }, async (t) => {
    let browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser);
    const page = await open(browser, site.url);
    await select(page, examples[0]);
    await page.locator('#cq-badge').click();
    await page.getByRole('button', { name: 'Queue diagnostics' }).click();
    await page.getByText('Checks complete.').waitFor();
    await capture(page.locator('.cq-diagnostics'), 'diagnostics');
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByText('Checks complete.').waitFor();
    await page.getByRole('button', { name: 'Copy diagnostics' }).click();
    await page.getByText('Diagnostics copied.').waitFor();
    const report = await page.evaluate(() => window.copied);
    assert.match(report, /Selected model: Listed/);
    assert.doesNotMatch(report, /Mira|Local demo|127\.0\.0\.1|Moonrise/);
    await page.getByRole('button', { name: 'Close diagnostics' }).click();
    await page.getByRole('button', { name: 'Close queue' }).click();
    await choose(page, examples[0], 3);
    assert.equal(site.calls.length, 0);
    await page.locator('#send_textarea').press('Enter');
    await page.locator('.cq-strip:visible').waitFor();
    await until(() => site.calls.length === 1, 'first model request');
    const mobile = await open(browser, site.url, true);
    for (const item of examples.slice(1)) {
        await select(mobile, item);
        await choose(mobile, item, 0, true);
        if (item === examples[1]) await mobile.locator('#cq-add').tap();
        else
            await mobile.locator('#send_textarea').evaluate((field) =>
                field.dispatchEvent(
                    new InputEvent('beforeinput', {
                        bubbles: true,
                        cancelable: true,
                        inputType: 'insertParagraph',
                    })
                )
            );
        await mobile.locator('.cq-strip:visible').waitFor();
    }
    await mobile.locator('#cq-badge').tap();
    await mobile.locator('.cq-waiting').nth(1).waitFor();
    await capture(mobile, 'mobile');
    await mobile.getByRole('button', { name: 'Queue diagnostics' }).tap();
    await mobile.getByText('Checks complete.').waitFor();
    assert.ok(
        await mobile
            .locator('.cq-diagnostics')
            .evaluate((d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth)
    );
    await page.locator('#cq-badge').click();
    await page.locator('.cq-waiting').nth(1).waitFor();
    await capture(page.locator('#cq-menu'), 'queue');
    await browser.close();
    assert.equal(site.calls.length, 1);
    site.release();
    await until(() => examples.every((item) => site.rows(item).length === 4), 'all three saved pairs');
    assert.equal(site.calls.length, 6);
    for (const item of examples) {
        const rows = site.rows(item);
        assert.equal(rows[2].mes, item[3]);
        assert.ok(rows[2].extra.chat_queue.id);
        assert.equal(rows[2].extra.chat_queue.id, rows[3].extra.chat_queue.id);
        assert.equal(rows[3].swipes.length, item === examples[0] ? 4 : 1);
    }
    browser = await chromium.launch();
    const reopened = await open(browser, site.url);
    await reopened.locator('#cq-badge').click();
    await reopened.locator('.cq-completed').nth(2).waitFor();
    await capture(reopened.locator('#cq-menu'), 'complete');
    const info = reopened.getByRole('button', { name: 'What does Clear history remove?' });
    const tip = reopened.getByRole('tooltip');
    await info.hover();
    await tip.waitFor();
    const help = await tip.textContent();
    assert.match(help, /saved in their original chats/);
    assert.match(help, /blue dot means unread/);
    assert.match(help, /Chats and pending jobs stay intact/);
    await reopened.keyboard.press('Escape');
    await tip.waitFor({ state: 'hidden' });
    await reopened.locator('#cq-menu').waitFor();
    await info.focus();
    await tip.waitFor();
    await reopened.keyboard.press('Escape');
    const unread = reopened.locator('.cq-unread .cq-result').first();
    await unread.hover();
    await tip.waitFor();
    assert.equal(await tip.textContent(), 'Unread reply');
    assert.ok(await unread.evaluate((el) => !el.closest('button') && getComputedStyle(el).cursor === 'default'));
    assert.equal(await reopened.locator('.cq-unread').count(), 3);
    await reopened.getByRole('button', { name: /Open Piper/ }).click();
    await reopened.locator('#cq-menu').waitFor({ state: 'hidden' });
    await reopened.locator('#cq-badge').click();
    await reopened.locator('.cq-completed:not(.cq-unread)').waitFor();
    assert.equal(await reopened.locator('.cq-completed:not(.cq-unread) .cq-result').count(), 0);
    assert.equal(await reopened.locator('.cq-result').count(), 2);
    await reopened.mouse.move(0, 0);
    await tip.waitFor({ state: 'hidden' });
    await capture(reopened.locator('#cq-menu'), 'history');
    const dismiss = reopened.getByRole('button', { name: 'Dismiss from queue' }).first();
    const colors = () =>
        dismiss.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
    const idle = await colors();
    await dismiss.hover();
    await tip.waitFor();
    assert.equal(await tip.textContent(), 'Dismiss from queue');
    const hovered = await colors();
    assert.notEqual(hovered[0], idle[0]);
    assert.notEqual(hovered[1], idle[1]);
    await capture(reopened.locator('#cq-menu'), 'dismiss');
    await reopened.mouse.move(0, 0);
    await reopened.getByRole('button', { name: /Open Piper/ }).focus();
    await reopened.keyboard.press('Tab');
    assert.ok(await dismiss.evaluate((el) => el.matches(':focus-visible')));
    assert.deepEqual(await colors(), hovered);
    await reopened.keyboard.press('Escape');
    await reopened.locator('#cq-badge').focus();
    const phone = await open(browser, site.url, true);
    await phone.locator('#cq-badge').tap();
    await phone.getByRole('button', { name: 'What does Clear history remove?' }).tap();
    await phone.getByRole('tooltip').waitFor();
    assert.equal(await phone.getByRole('tooltip').textContent(), help);
    // Include the floating tooltip and the queue, excluding unrelated welcome tips.
    if (process.env.CAPTURE_DIR) {
        const menu = await phone.locator('#cq-menu').boundingBox();
        await capture(phone, 'mobile-info', {
            clip: { x: 0, y: 0, width: phone.viewportSize().width, height: Math.ceil(menu.y + menu.height + 6) },
        });
    }
    await phone.getByRole('button', { name: 'What does Clear history remove?' }).tap();
    await phone.getByRole('tooltip').waitFor({ state: 'hidden' });
    await phone.locator('.cq-unread .cq-result').first().tap();
    assert.equal(await phone.getByRole('tooltip').textContent(), 'Unread reply');
    const before = examples.map(site.rows);
    const mark = phone.getByRole('button', { name: 'Mark all read' });
    await phone.setViewportSize({ width: 320, height: 700 });
    assert.ok(await phone.locator('.cq-list').evaluate((el) => el.scrollWidth <= el.clientWidth));
    await mark.tap();
    await mark.waitFor({ state: 'detached' });
    assert.equal(await phone.locator('.cq-unread').count(), 0);
    assert.equal(await phone.locator('.cq-result').count(), 0);
    assert.equal(await phone.locator('.cq-completed').count(), 3);
    await reopened.getByRole('button', { name: 'Mark all read' }).waitFor({ state: 'detached' });
    await phone.getByRole('button', { name: 'Dismiss from queue' }).first().tap();
    await phone.locator('.cq-completed').nth(2).waitFor({ state: 'detached' });
    assert.equal(await phone.locator('.cq-completed').count(), 2);
    assert.deepEqual(examples.map(site.rows), before);
    await phone.close();
    await reopened.getByRole('button', { name: /Open Mira/ }).click();
    await reopened.locator('#chat .swipes-counter').filter({ hasText: '1/4' }).waitFor();
    await capture(reopened, 'saved', { clip: { x: 300, y: 0, width: 600, height: 280 } });
    await reopened.locator('#chat .mes.last_mes .swipe_right').click();
    await reopened.locator('#chat .swipes-counter').filter({ hasText: '2/4' }).waitFor();
    await reopened.getByText('There’s a comet just above the pines.').waitFor();
    await reopened.waitForFunction(() => {
        const messages = document.querySelectorAll('#chat .mes .mesAvatarWrapper');
        return messages[2]?.getBoundingClientRect().left === messages[0]?.getBoundingClientRect().left;
    });
    await capture(reopened, 'second', { clip: { x: 300, y: 0, width: 600, height: 280 } });
    await reopened.locator('#cq-badge').click();
    assert.equal(await reopened.locator('#cq-menu').getByText('Add swipes').count(), 0);
    await reopened.getByRole('button', { name: 'Close queue' }).click();
    await reopened.locator('#extensionsMenuButton').click();
    await reopened.locator('#cq-wand-swipes').click();
    await reopened.getByRole('button', { name: 'Add swipes' }).waitFor();
    await capture(reopened.getByRole('dialog', { name: 'Queue swipes for last reply' }), 'last-reply');
    await reopened.getByRole('button', { name: 'Cancel', exact: true }).click();
    await reopened.route('**/api/plugins/chat-queue/*', (route) =>
        route.fulfill({ status: 404, body: 'missing' })
    );
    await reopened.locator('#cq-badge').click();
    await reopened.getByText('Queue offline').waitFor();
    await reopened.getByRole('button', { name: 'Queue diagnostics' }).click();
    await reopened.getByText(/Install both components/).waitFor();
});

test('integrity disabled leaves only diagnostics available', { timeout: 60000 }, async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser, { integrity: false });
    const page = await open(browser, site.url);
    await page.locator('#cq-badge').click();
    await page.getByText('Queue offline').waitFor();
    await page.getByRole('button', { name: 'Queue diagnostics' }).click();
    await page.getByText(/Enable backups.chat.checkIntegrity/).waitFor();
    await page.evaluate(() => {
        navigator.clipboard.writeText = undefined;
    });
    await page.getByRole('button', { name: 'Copy diagnostics' }).click();
    await page.locator('.cq-diagnostics pre').waitFor();
    assert.match(await page.locator('.cq-diagnostics pre').textContent(), /Chat integrity: Disabled/);
    assert.equal(site.calls.length, 0);
});

test(
    'pause holds swipes and accepts a new message in each other chat before resume',
    { timeout: 90000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser);
        site.release();
        const page = await open(browser, site.url);
        await select(page, examples[0]);
        const field = page.locator('#send_textarea');
        await field.fill(examples[0][3]);
        await field.press('Enter');
        await page.locator('#chat .mes.last_mes').filter({ hasText: 'Saturn' }).waitFor();
        const circle = page.locator('#cq-badge');
        await circle.click();
        await page.getByRole('button', { name: 'Pause queue' }).click();
        await page.locator('.cq-strip.cq-held').waitFor();
        await page.locator('#extensionsMenuButton').click();
        await page.locator('#cq-wand-swipes').click();
        await page.locator('.cq-swipe-count').selectOption('2');
        await page.getByRole('button', { name: 'Add swipes' }).click();
        await page.locator('.cq-strip').filter({ hasText: 'Swipes queued' }).waitFor();
        await field.fill('Keep this draft');
        await field.press('Enter');
        assert.equal(await field.inputValue(), 'Keep this draft');
        await page.getByText(/One pending job per chat/).waitFor();
        await page.getByRole('button', { name: 'Close queue' }).click();
        await field.fill('');
        for (const item of examples.slice(1)) {
            await select(page, item);
            await page.locator('.cq-strip').filter({ hasText: 'Queue now' }).waitFor();
            await field.fill(item[3]);
            if (item === examples[1]) await field.press('Enter');
            else await page.locator('#cq-add').click();
            await page.locator('.cq-strip').filter({ hasText: 'Message queued' }).waitFor();
            assert.equal(await field.inputValue(), '');
        }
        await circle.click();
        await page.locator('.cq-waiting').nth(2).waitFor();
        const before = site.rows(examples[0]);
        await page.getByRole('button', { name: 'Clear history', exact: true }).click();
        await page.locator('.cq-section').waitFor({ state: 'hidden' });
        assert.equal(await page.locator('.cq-waiting').count(), 3);
        assert.deepEqual(site.rows(examples[0]), before);
        await capture(page.locator('#cq-menu'), 'paused');
        assert.equal(site.calls.length, 1);
        await page.getByRole('button', { name: 'Resume queue' }).click();
        await until(() => examples.every((item) => site.rows(item).length === 4), 'staged jobs to finish');
        assert.equal(site.rows(examples[0])[3].swipes.length, 3);
        assert.equal(site.calls.length, 5);
    }
);
