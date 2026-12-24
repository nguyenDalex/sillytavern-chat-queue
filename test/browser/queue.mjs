import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { clientVersion } from '../../client/report.js';
import { examples, fixture, until, extensionUrl } from './fixture.mjs';

// Capture at Retina density without changing layout or touch target sizes.
const deviceScaleFactor = process.env.CAPTURE_DIR ? 2 : 1;

// Optional captures always come from this disposable profile.
async function capture(target, name, options = {}) {
    if (!process.env.CAPTURE_DIR) return;
    await target.screenshot({ path: path.join(process.env.CAPTURE_DIR, name + '.png'), ...options });
}

async function open(browser, url, mobile = false) {
    const page = await browser.newPage({
        deviceScaleFactor,
        viewport: mobile ? { width: 390, height: 844 } : { width: 1200, height: 800 },
        isMobile: mobile,
        hasTouch: mobile,
    });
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

async function pickOption(field, value) {
    const click = (await field.evaluate(() => navigator.maxTouchPoints > 0)) ? 'tap' : 'click';
    await field[click]();
    const list = field.locator('..').getByRole('listbox');
    await list.waitFor();
    const box = await list.boundingBox();
    const viewport = field.page().viewportSize();
    assert.ok(
        box.x >= 0 &&
            box.y >= 0 &&
            box.x + box.width <= viewport.width + 1 &&
            box.y + box.height <= viewport.height + 1
    );
    assert.equal(await list.getByRole('option', { selected: true }).count(), 1);
    await list.locator('[data-value="' + value + '"]')[click]();
    await list.waitFor({ state: 'hidden' });
}

// Catch theme or dialog overrides that change otherwise identical controls.
async function checkControls(dialog) {
    assert.equal(await dialog.locator('select').count(), 0);
    const controls = await dialog
        .locator('button.cq-select:visible, button.cq-control:visible')
        .evaluateAll((elements) =>
            elements.map((el) => {
                const css = getComputedStyle(el);
                return {
                    name: el.getAttribute('aria-label'),
                    height: el.getBoundingClientRect().height,
                    radius: css.borderRadius,
                    border: css.borderTopWidth,
                    dropdown: el.getAttribute('role') === 'combobox',
                    arrow: !!el.querySelector('.fa-chevron-down'),
                    fits: el.scrollWidth <= el.clientWidth + 1,
                };
            })
        );
    assert.ok(controls.some((c) => c.dropdown));
    assert.ok(controls.some((c) => !c.dropdown));
    for (const c of controls) {
        assert.equal(c.height, 44, c.name);
        assert.equal(c.radius, '8px', c.name);
        assert.equal(c.border, '1px', c.name);
        if (c.dropdown) assert.ok(c.arrow, c.name);
        assert.ok(c.fits, c.name);
    }
}

async function diagnostics(page, method) {
    await page.getByRole('button', { name: 'Queue options' })[method]();
    const tab = page.getByRole('tab', { name: 'Diagnostics' });
    if ((await tab.getAttribute('aria-selected')) !== 'true') await tab[method]();
    await page.getByRole('tabpanel', { name: 'Diagnostics' }).waitFor();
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

async function checkSwipeMenu(page, name) {
    const menu = page.locator('#cq-options');
    await menu.getByRole('button', { name, exact: true }).waitFor();
    assert.equal(await menu.getByRole('button').count(), 11);
    assert.ok(
        await menu.evaluate((el) => {
            const bounds = el.getBoundingClientRect();
            return (
                bounds.left >= 0 &&
                bounds.right <= innerWidth &&
                bounds.top >= 0 &&
                bounds.bottom <= innerHeight &&
                el.scrollWidth <= el.clientWidth &&
                [...el.querySelectorAll('button')].every((b) => b.offsetHeight >= 44 && b.offsetWidth >= 44)
            );
        })
    );
}

async function choose(page, item, count, touch = false) {
    const field = page.locator('#send_textarea');
    await field.fill(item[3]);
    const click = touch ? 'tap' : 'click';
    await page.locator('.cq-arrow')[click]();
    assert.equal(await page.locator('#cq-options .cq-swipe-footer').isVisible(), false);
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

async function checkDismissStyles(page, tip) {
    const firstRow = page.locator('.cq-completed').first();
    const dismiss = firstRow.getByRole('button', { name: 'Dismiss from queue' });
    const colors = (el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color];
    const idle = await dismiss.evaluate(colors);
    await dismiss.hover();
    await tip.waitFor();
    assert.equal(await tip.textContent(), 'Dismiss from queue');
    const hovered = await dismiss.evaluate(colors);
    assert.notEqual(hovered[0], idle[0]);
    assert.notEqual(hovered[1], idle[1]);
    await capture(page.locator('#cq-menu'), 'dismiss');
    await page.mouse.move(0, 0);
    await firstRow.getByRole('button', { name: /^Open / }).press('Tab');
    const focused = dismiss.and(page.locator(':focus-visible'));
    assert.deepEqual(await focused.evaluate(colors), hovered);
    await page.keyboard.press('Escape');
    await tip.waitFor({ state: 'hidden' });
    await page.locator('#cq-menu').waitFor();
}

test('queue runs across three native chats after Chromium exits', { timeout: 100000 }, async (t) => {
    let browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser, { stream: true });
    const page = await open(browser, site.url);
    await select(page, examples[0]);
    await page.locator('#cq-badge').click();
    assert.equal(await page.locator('#cq-menu .fa-gear').count(), 0);
    await page.getByRole('button', { name: 'Queue options' }).click();
    const order = page.getByRole('combobox', { name: 'Generation order' });
    await order.press('Enter');
    const listbox = page.getByRole('listbox');
    await listbox.waitFor();
    await order.press('ArrowDown');
    assert.equal(await order.getAttribute('value'), '0');
    await order.press('Escape');
    await listbox.waitFor({ state: 'hidden' });
    assert.equal(await order.getAttribute('value'), '0');
    assert.ok(await order.evaluate((el) => document.activeElement === el));
    await order.press('Space');
    await order.press('End');
    await order.press('Enter');
    await checkControls(page.locator('dialog.cq-tabbed'));
    assert.equal(await order.textContent(), 'First replies first');
    assert.equal(await page.locator('.cq-diag-list').count(), 0);
    const general = page.getByRole('tab', { name: 'General' });
    const diagnosticTab = page.getByRole('tab', { name: 'Diagnostics' });
    await general.press('ArrowRight');
    await page.getByText('Checks complete.').waitFor();
    await checkControls(page.locator('dialog.cq-tabbed'));
    await diagnosticTab.press('ArrowLeft');
    assert.equal(await order.getAttribute('value'), '1');
    assert.equal(await page.getByRole('button', { name: 'Clear data now' }).count(), 0);
    const polls = [];
    const watchStorage = (req) => {
        if (req.url().endsWith('/chat-queue/storage')) polls.push(req);
    };
    page.on('request', watchStorage);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.getByRole('tab', { name: 'General', selected: true }).waitFor();
    const pollResponse = page.waitForResponse(
        (r) => r.url().endsWith('/chat-queue/storage') && r.request().postDataJSON().usageOnly
    );
    await diagnosticTab.click();
    await pollResponse;
    await page.getByRole('tab', { name: 'Diagnostics', selected: true }).waitFor();
    page.off('request', watchStorage);
    assert.equal(polls.length, 1);
    if (process.env.CAPTURE_DIR) {
        const viewport = page.viewportSize();
        await page.setViewportSize({ ...viewport, height: 1160 });
        await capture(page.locator('.cq-diagnostics'), 'diagnostics');
        await page.setViewportSize(viewport);
    }
    await page.getByText('Privacy overview', { exact: true }).click();
    await page.getByText(/local SQLite file/).waitFor();
    await capture(page.locator('.cq-privacy'), 'privacy');
    await page.getByText('Privacy overview', { exact: true }).click();
    await page.route('**/api/plugins/bg-gen/health', (route) =>
        route.fulfill({ json: { ok: true, user: 'private-profile' } })
    );
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByText(/BackgroundGen server plugin is running/).waitFor();
    await page.getByRole('button', { name: 'Preview report' }).click();
    assert.equal(await page.evaluate(() => window.copied), undefined);
    await page.getByRole('button', { name: 'Copy diagnostics' }).click();
    await page.getByText('Diagnostics copied.').waitFor();
    assert.doesNotMatch(await page.evaluate(() => window.copied), /private-profile|BackgroundGen/);
    await page.unroute('**/api/plugins/bg-gen/health');
    const duplicate = path.join(site.root, 'data/default-user/extensions/sillytavern-chat-queue');
    fs.mkdirSync(duplicate, { recursive: true });
    fs.writeFileSync(path.join(duplicate, 'manifest.json'), '{}');
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByText(/Multiple Chat Queue browser copies/).waitFor();
    fs.renameSync(duplicate, path.join(site.root, 'retired-client'));
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByText('Checks complete.').waitFor();
    const historySelect = page.getByRole('combobox', { name: 'History retention' });
    assert.equal(await historySelect.getAttribute('value'), '0');
    page.once('dialog', (dialog) => dialog.dismiss());
    await pickOption(historySelect, '24');
    assert.equal(await historySelect.getAttribute('value'), '0');
    page.once('dialog', (dialog) => dialog.accept());
    await pickOption(historySelect, '168');
    await page.getByText('History retention saved.').waitFor();
    const windowSelect = page.getByRole('combobox', { name: 'Recovery window' });
    assert.equal(await windowSelect.getAttribute('value'), '24');
    await pickOption(windowSelect, '168');
    await page.getByText(/Saved. Applies to future/).waitFor();
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByText('Checks complete.').waitFor();
    await page.getByRole('button', { name: 'Preview report' }).click();
    await page.getByRole('button', { name: 'Copy diagnostics' }).click();
    await page.getByText('Diagnostics copied.').waitFor();
    const report = await page.evaluate(() => window.copied);
    assert.equal(await page.locator('.cq-report pre').textContent(), report);
    await capture(page.locator('.cq-report'), 'report');
    assert.match(report, /Selected model: Listed/);
    assert.doesNotMatch(
        report,
        /History retention|Estimated queue|Recovery window|KiB|Mira|Local demo|127\.0\.0\.1|Moonrise/
    );
    await page.getByRole('button', { name: 'Close options' }).click();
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
    await diagnostics(mobile, 'tap');
    await mobile.getByText('Checks complete.').waitFor();
    assert.equal(await mobile.getByRole('combobox', { name: 'History retention' }).getAttribute('value'), '168');
    await mobile.getByText('Pending (3)', { exact: true }).waitFor();
    await mobile.setViewportSize({ width: 320, height: 700 });
    await checkControls(mobile.locator('dialog.cq-tabbed'));
    await pickOption(mobile.getByRole('combobox', { name: 'History retention' }), '0');
    await mobile.getByText('History retention saved.').waitFor();
    mobile.once('dialog', (dialog) => dialog.accept());
    await pickOption(mobile.getByRole('combobox', { name: 'History retention' }), '168');
    await mobile.getByText('History retention saved.').waitFor();
    assert.equal(await mobile.getByRole('combobox', { name: 'Recovery window' }).getAttribute('value'), '168');
    await pickOption(mobile.getByRole('combobox', { name: 'Recovery window' }), '1');
    await mobile.getByText(/Saved. Applies to future/).waitFor();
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
    assert.ok(site.calls.every((request) => request.stream));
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
    // Check Tab and hover on a stable history row before opening a chat.
    // A chat switch can refocus the composer and update the unread rows.
    await reopened.mouse.move(0, 0);
    await tip.waitFor({ state: 'hidden' });
    await checkDismissStyles(reopened, tip);
    await reopened.getByRole('button', { name: /Open Piper/ }).click();
    await reopened.locator('#cq-menu').waitFor({ state: 'hidden' });
    await reopened.locator('#cq-badge').click();
    await reopened.locator('.cq-completed:not(.cq-unread)').waitFor();
    assert.equal(await reopened.locator('.cq-completed:not(.cq-unread) .cq-result').count(), 0);
    assert.equal(await reopened.locator('.cq-result').count(), 2);
    await reopened.mouse.move(0, 0);
    await tip.waitFor({ state: 'hidden' });
    await capture(reopened.locator('#cq-menu'), 'history');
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
    await diagnostics(reopened, 'click');
    await reopened.getByText('History (3)', { exact: true }).waitFor();
    const watch = reopened.getByRole('combobox', { name: 'Recovery window' });
    await watch.focus();
    const auto = reopened.waitForResponse(
        (r) => r.url().endsWith('/chat-queue/storage') && r.request().postDataJSON().usageOnly
    );
    await phone.getByRole('button', { name: 'Dismiss from queue' }).first().tap();
    await phone.locator('.cq-completed').nth(2).waitFor({ state: 'detached' });
    assert.equal(await phone.locator('.cq-completed').count(), 2);
    assert.deepEqual(examples.map(site.rows), before);
    const totals = await (await auto).json();
    assert.deepEqual(Object.keys(totals), ['usage']);
    assert.equal(totals.usage.history.count, 2);
    await reopened.getByText('History (2)', { exact: true }).waitFor();
    assert.ok(await watch.evaluate((el) => document.activeElement === el));
    await reopened.getByRole('button', { name: 'Close options' }).click();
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
    assert.equal(await reopened.locator('#cq-wand-swipes').count(), 0);
    await reopened.locator('.cq-arrow').click();
    await reopened.locator('.cq-choice').nth(2).click();
    const swipeMenu = reopened.locator('#cq-options');
    await swipeMenu.getByRole('button', { name: 'Add swipes to last reply' }).waitFor();
    await swipeMenu.getByText('4 saved + 2 = 6 choices').waitFor();
    await capture(swipeMenu, 'last-reply');
    await reopened.keyboard.press('Escape');
    assert.equal(await swipeMenu.isVisible(), false);
    assert.ok(await reopened.locator('.cq-arrow').evaluate((el) => el === document.activeElement));
    await reopened.locator('#cq-badge').click();
    await diagnostics(reopened, 'click');
    const clear = reopened.getByRole('button', { name: 'Clear data now', exact: true });
    await clear.waitFor();
    assert.equal(await reopened.getByRole('combobox', { name: 'Recovery window' }).getAttribute('value'), '1');
    assert.equal(await reopened.getByRole('combobox', { name: 'History retention' }).getAttribute('value'), '168');
    await reopened.getByText('History (2)', { exact: true }).waitFor();
    // SillyTavern renders the new swipe before its debounced chat save reaches disk.
    await until(() => site.rows(examples[0])[3]?.swipe_id === 1, 'native swipe selection saved');
    const savedChats = examples.map(site.rows);
    async function answerClear(accept) {
        const prompt = reopened.waitForEvent('dialog');
        const click = clear.click();
        const dialog = await prompt;
        const message = dialog.message();
        if (accept) await dialog.accept();
        else await dialog.dismiss();
        await click;
        assert.match(message, /History entries: 2/);
        assert.match(message, /Saved chats, pending jobs and settings stay intact/);
    }
    await answerClear(false);
    await reopened.locator('.cq-completed').nth(1).waitFor();
    await answerClear(true);
    await reopened.getByText(/Queue data cleared/).waitFor();
    await reopened.getByText('History (0)', { exact: true }).waitFor();
    assert.equal(await reopened.getByRole('combobox', { name: 'History retention' }).getAttribute('value'), '168');
    await reopened.locator('.cq-completed').first().waitFor({ state: 'detached' });
    assert.deepEqual(examples.map(site.rows), savedChats);
    await reopened.getByRole('button', { name: 'Close options' }).click();
    await reopened.getByRole('button', { name: 'Close queue' }).click();
    await reopened.route('**/api/plugins/chat-queue/*', (route) =>
        route.fulfill({ status: 404, body: 'missing' })
    );
    await reopened.locator('#cq-badge').click();
    await reopened.getByText('Queue offline').waitFor();
    await diagnostics(reopened, 'click');
    await reopened.getByText(/Install both components/).waitFor();
});

test(
    'queue placement follows a theme, handles touch drags and survives reloads',
    { timeout: 70000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser);
        const page = await open(browser, site.url, true);
        await select(page, examples[0]);
        const menu = page.locator('#cq-menu');
        const badge = page.locator('#cq-badge');
        const toolbar = page.locator('#top-settings-holder');
        const slot = (mode) => page.locator('.cq-slot[data-placement="' + mode + '"]').waitFor();
        const close = () => menu.getByRole('button', { name: 'Close queue' }).tap();
        async function display() {
            await badge.tap();
            await page.getByRole('button', { name: 'Queue options' }).tap();
            await page.getByRole('tab', { name: 'Display' }).tap();
            return page.getByRole('combobox', { name: 'Queue indicator position' });
        }
        async function done() {
            await page.getByRole('button', { name: 'Close options' }).tap();
            await close();
        }

        await slot('toolbar');
        // Reproduce a theme with a vertical, bottom-aligned toolbar.
        await page.setViewportSize({ width: 1280, height: 720 });
        const rail = await page.addStyleTag({
            content: `
        #top-settings-holder { position: fixed; inset: 0 auto auto 0; width: 64px;
            height: 710px; flex-direction: column; justify-content: end; }
        #top-settings-holder .drawer { flex: none; height: 54px }
    `,
        });
        await badge.tap();
        const panel = await menu.boundingBox();
        const box = await badge.boundingBox();
        assert.ok(panel.x > box.x + box.width && panel.height > 200 && panel.y + panel.height <= 720);
        await close();
        await page.setViewportSize({ width: 1280, height: 600 });
        await slot('floating');
        await rail.evaluate((el) => el.remove());
        await slot('toolbar');

        await page.setViewportSize({ width: 320, height: 640 });
        await toolbar.evaluate((el) => (el.style.display = 'none'));
        await slot('floating');
        await toolbar.evaluate((el) => el.style.removeProperty('display'));
        await slot('toolbar');
        const field = await display();
        if (process.env.CAPTURE_DIR) {
            await field.tap();
            await page.getByRole('listbox').waitFor();
            await capture(page, 'indicator');
            await page.keyboard.press('Escape');
        }
        await pickOption(field, 'chat');
        await slot('toolbar'); // The optional bar is absent.
        await done();
        await page.evaluate(() => {
            const bar = document.createElement('div');
            bar.id = 'extensionTopBar';
            bar.innerHTML = '<span id="extensionTopBarChatName">Test</span>';
            document.getElementById('sheld').prepend(bar);
        });
        await slot('chat');
        assert.equal(await page.locator('#extensionTopBar #cq-badge').count(), 1);
        await page.locator('#extensionTopBar').evaluate((el) => el.remove());
        await slot('toolbar');

        await pickOption(await display(), 'composer');
        await done();
        await slot('composer');
        await badge.tap();
        const above = await menu.boundingBox();
        assert.ok(above.y >= 0 && above.y + above.height <= (await badge.boundingBox()).y);
        await close();
        await pickOption(await display(), 'floating');
        await done();
        const original = await badge.boundingBox();
        const devtools = await page.context().newCDPSession(page);
        const touch = (type, ...touchPoints) => devtools.send('Input.dispatchTouchEvent', { type, touchPoints });
        await touch('touchStart', { x: original.x + original.width / 2, y: original.y + original.height / 2 });
        await touch('touchMove', { x: 45, y: 515 });
        await touch('touchEnd');
        await devtools.detach();
        assert.ok(await menu.isHidden(), 'drag must not click');
        const moved = await badge.boundingBox();
        assert.ok(moved.x < 60 && moved.y > 450);

        await page.reload();
        await page.locator('#loader').waitFor({ state: 'hidden' });
        await slot('floating');
        assert.deepEqual(await badge.boundingBox(), moved);
        await display();
        await page.getByRole('button', { name: 'Reset floating position' }).tap();
        await done();
        assert.deepEqual(await badge.boundingBox(), original);
        await pickOption(await display(), 'toolbar');
        await done();
        await toolbar.evaluate((el) => (el.style.display = 'none'));
        await page.locator('#send_textarea').fill('/chatqueue');
        await page.locator('#send_but').tap();
        await menu.waitFor();
        await close();
        assert.equal(site.calls.length, 0);
    }
);

test('Queue accepts STscript drafts and leaves slash commands to Send', { timeout: 60000 }, async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser);
    const page = await open(browser, site.url, true);
    const chat = examples[0];
    await select(page, chat);
    const input = page.locator('#send_textarea');
    const queue = page.locator('#cq-add');
    const question = chat[3];
    const script = `/pass ${question} | /setinput`;
    await input.fill(script);
    await queue.tap();
    await page.locator('.toast-message')
        .filter({ hasText: 'Send commands with the normal Send button.' })
        .waitFor();
    assert.equal(await input.inputValue(), script);
    assert.equal(site.calls.length, 0);

    await page.locator('#send_but').tap();
    await until(async () => (await input.inputValue()).trim() === question, 'STscript to prepare the draft');
    assert.equal(site.calls.length, 0);
    await queue.tap();
    await page.locator('.cq-strip:visible').filter({ hasText: /Queued|Generating/ }).waitFor();
    await until(() => site.calls.length === 1, 'one queued request');
    await browser.close();

    const prompt = JSON.stringify(site.calls[0].messages);
    assert.ok(prompt.includes(question));
    assert.doesNotMatch(prompt, /\/setinput|\/pass /);
    site.release();
    await until(() => site.rows(chat).length === 4, 'draft and reply saved after browser exit');
    assert.equal(site.rows(chat)[2].mes, question);
    assert.match(site.rows(chat)[3].mes, /Saturn/);
    assert.equal(site.calls.length, 1);
});

async function execute(page, script) {
    return page.evaluate(async (text) => {
        const result = await SillyTavern.getContext().executeSlashCommandsWithOptions(text);
        return { aborted: result.isAborted, pipe: result.pipe };
    }, script);
}

test('Quick Replies queue piped text and preserve drafts and schedules', { timeout: 60000 }, async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser);
    const page = await open(browser, site.url);
    const chat = examples[0];
    await select(page, chat);
    const input = page.locator('#send_textarea');
    const draft = 'Keep my unsent draft';
    await input.fill(draft);
    await execute(page, '/chatqueue-pause | /chatqueue');
    await page.getByRole('button', { name: 'Schedule', exact: true }).click();
    await page.getByText('In 30 minutes', { exact: true }).click();
    const start = page.locator('.cq-eta').filter({ hasText: 'Starts' });
    const scheduled = await start.textContent();
    await execute(page, '/chatqueue-pause');
    assert.equal(await start.textContent(), scheduled);
    await page.getByRole('button', { name: 'Close queue' }).click();
    for (const invalid of ['/gen hello', 'swipes=10 hello', 'swipe=3 hello', '']) {
        const result = await execute(page, '/chatqueue-send ' + invalid + ' | /setinput unexpected');
        assert.equal(result.aborted, true);
        assert.equal(await input.inputValue(), draft);
    }
    await page.evaluate(() => SillyTavern.getContext().variables.global.set('queueTest', 'Literal {{input}}'));
    const literal = await execute(page, '/getglobalvar queueTest | /chatqueue-send');
    assert.equal(literal.aborted, true);
    await page.locator('.toast-message').filter({ hasText: 'Resolve macros' }).waitFor();
    await page.evaluate(async (question) => {
        const api = window.quickReplyApi;
        await api.createSet('Test queue');
        api.createQuickReply('Test queue', 'Ask', { message: '/pass ' + question + ' | /chatqueue-send swipes=2' });
        await api.executeQuickReply('Test queue', 'Ask');
    }, chat[3]);
    const duplicate = await execute(page, '/chatqueue-send duplicate | /chatqueue-resume');
    assert.equal(duplicate.aborted, true);
    const result = await execute(page, '/chatqueue-status');
    assert.deepEqual(JSON.parse(result.pipe), { paused: true, waiting: 1, active: 0, needsReview: 0, unread: 0 });
    assert.equal(await input.inputValue(), draft);
    assert.equal(site.calls.length, 0);
    await execute(page, '/chatqueue-resume');
    await until(() => site.calls.length === 1, 'first extra swipe batch request');
    await browser.close();
    site.release();
    await until(() => site.rows(chat)[3]?.swipes?.length === 3, 'three saved choices');
    assert.equal(site.rows(chat)[2].mes, chat[3]);
    assert.equal(site.rows(chat).length, 4);
    assert.equal(site.calls.length, 3);
    for (const call of site.calls) {
        assert.doesNotMatch(JSON.stringify(call.messages), /unsent draft|chatqueue-|\/pass|duplicate/);
    }
});

test('mobile commands answer a saved turn and add swipes without resending it', { timeout: 60000 }, async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser, { unanswered: true });
    const page = await open(browser, site.url, true);
    await select(page, examples[0]);
    const user = site.rows(examples[0])[2];
    const send = async (command) => {
        await page.locator('#send_textarea').fill(command);
        await page.locator('#send_but').tap();
    };
    site.release();
    assert.equal((await execute(page, '/chatqueue-swipes 2')).aborted, true);
    await send('/chatqueue-reply swipes=1');
    await page.locator('#chat .mes.last_mes .swipes-counter').filter({ hasText: '1/2' }).waitFor();
    assert.equal((await execute(page, '/chatqueue-reply')).aborted, true);
    await send('/chatqueue-swipes 2');
    await until(() => site.rows(examples[0])[3]?.swipes?.length === 4, 'two additional swipes');
    assert.deepEqual(site.rows(examples[0])[2], user);
    assert.equal(site.rows(examples[0]).length, 4);
    assert.equal(site.calls.length, 4);
});

test('Moonlit Echoes keeps the toolbar and mobile chat controls reachable', { timeout: 60000 }, async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser);
    const page = await open(browser, site.url, true);
    await select(page, examples[0]);

    // Reproduce the theme's content-sized toolbar and two-row mobile grid
    // without installing third-party extensions or fetching remote styles.
    await page.evaluate(() => {
        const style = document.createElement('style');
        style.id = 'MoonlitEchosTheme-style';
        style.textContent = `
            #top-settings-holder { width: auto; position: relative }
            .drawer-icon { transition: none !important }
            .drawer { width: auto; padding-inline: 5px }
            .drawer-icon.fa-fw { width: auto !important }
            #rightNavHolder > .drawer-toggle { width: 22px }
            @media (max-width: 1000px) {
                #send_form { padding-inline: 15px }
                #nonQRFormItems {
                    display: grid;
                    grid-template: 'textarea textarea' auto 'left right' auto / 1fr 1fr;
                    gap: 0;
                }
                #send_textarea { grid-area: textarea; width: 100% }
                #leftSendForm { grid-area: left }
                #rightSendForm { grid-area: right; justify-content: flex-end }
                .stih--buttons { position: absolute; bottom: 3px; right: 50px; width: 86px; height: 32px }
            }`;
        document.head.append(style);
        const history = document.createElement('div');
        history.className = 'stih--buttons';
        document.querySelector('#send_textarea').after(history);
    });
    await page.evaluate(() => document.fonts.ready);
    await page.setViewportSize({ width: 2000, height: 900 });
    const last = await page.locator('#rightNavDrawerIcon').boundingBox();
    const badge = await page.locator('#cq-badge').boundingBox();
    assert.ok(badge.x > last.x && badge.x - last.x < 100, 'badge stays next to Character Management');

    for (const width of [412, 320]) {
        await page.setViewportSize({ width, height: 800 });
        for (const compact of [false, true]) {
            await page.locator('#send_form').evaluate((form, on) => form.classList.toggle('compact', on), compact);
            const problems = await page.evaluate(() => {
                const failures = [];
                const controls = document.querySelectorAll(
                    '#top-settings-holder > .drawer > .drawer-toggle, #cq-badge, #cq-add, .cq-arrow, #send_but, .stih--buttons'
                );
                for (const el of controls) {
                    const r = el.getBoundingClientRect();
                    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                    if (!el.contains(hit) || r.left < 0 || r.right > innerWidth)
                        failures.push(el.id || el.className);
                }
                const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
                const queue = rect('.cq-split');
                const send = rect('#send_but');
                if (rect('.stih--buttons').right > queue.left) failures.push('history overlaps queue');
                if (send.left < queue.right || send.top >= queue.bottom) failures.push('send wrapped');
                return failures;
            });
            assert.deepEqual(problems, [], 'width ' + width + ', compact ' + compact);
        }
    }
    await page.locator('#cq-badge').tap();
    await page.getByRole('button', { name: 'Close queue' }).tap();
    await page.locator('#send_textarea').fill('Keep this draft visible');
    await page.locator('.cq-arrow').tap();
    const picker = await page.locator('#cq-options').boundingBox();
    const draft = await page.locator('#send_textarea').boundingBox();
    assert.ok(picker.y + picker.height <= draft.y, 'swipe picker clears the draft');
    await page.getByRole('button', { name: '9 extra swipes', exact: true }).tap();
    assert.equal(await page.locator('.cq-extra').textContent(), '+9');
    await page.locator('#send_but').tap({ trial: true });
    await page.locator('#cq-add').tap({ trial: true });
    assert.equal(site.calls.length, 0);
});

test('integrity disabled leaves only diagnostics available', { timeout: 60000 }, async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const site = await fixture(t, browser, { integrity: false });
    const page = await open(browser, site.url);
    await page.locator('#cq-badge').click();
    await page.getByText('Queue offline').waitFor();
    await diagnostics(page, 'click');
    await page.getByText(/Enable backups.chat.checkIntegrity/).waitFor();
    await page.evaluate(() => {
        navigator.clipboard.writeText = undefined;
    });
    await page.getByRole('button', { name: 'Preview report' }).click();
    await page.getByRole('button', { name: 'Copy diagnostics' }).click();
    await page.getByText('Select and copy the text above.').waitFor();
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
        const arrow = page.getByRole('button', { name: 'Schedule', exact: true });
        const schedule = page.locator('#cq-schedule');
        assert.equal(await arrow.count(), 0);
        await page.getByRole('button', { name: 'Pause queue' }).click();
        await arrow.click();
        await field.evaluate((el) => el.focus());
        await page.keyboard.press('ArrowDown');
        assert.equal(await page.locator(':focus').innerText(), 'In 1 hour');
        await page.keyboard.press('Escape');
        assert.equal(await arrow.getAttribute('aria-expanded'), 'false');
        await field.evaluate((el) => el.focus());
        assert.ok(await arrow.evaluate((el) => el === document.activeElement));
        await page.locator('.cq-strip.cq-held').waitFor();
        await field.click();
        assert.ok(await field.evaluate((el) => el === document.activeElement));
        await field.fill('Keep this draft');
        await page.locator('.cq-arrow').click();
        const append = page.getByRole('button', { name: 'Add swipes to last reply' });
        assert.ok(await append.isDisabled());
        await page.locator('.cq-choice').nth(2).click();
        assert.equal(site.calls.length, 1);
        await append.click();
        assert.equal(await field.inputValue(), 'Keep this draft');
        await page.locator('.cq-strip').filter({ hasText: 'Swipes queued' }).waitFor();
        await field.press('Enter');
        assert.equal(await field.inputValue(), 'Keep this draft');
        await page.getByText(/One pending job per chat/).waitFor();
        await page.getByRole('button', { name: 'Adjust swipes' }).click();
        const count = page.getByRole('combobox', { name: 'Extra swipes' });
        await count.press('End');
        const last = page.getByRole('option', { name: '10 extra swipes' });
        assert.ok(
            await last.evaluate((item) => {
                const menu = item.parentElement.getBoundingClientRect();
                const rect = item.getBoundingClientRect();
                return rect.top >= menu.top && rect.bottom <= menu.bottom;
            })
        );
        await count.press('Tab');
        assert.equal(await count.getAttribute('aria-expanded'), 'false');
        assert.equal(await count.getAttribute('value'), '2');
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await page.getByRole('button', { name: 'Close queue' }).click();
        await field.fill('');
        for (const item of examples.slice(1)) {
            await select(page, item);
            await page.locator('.cq-strip').filter({ hasText: 'Queue now' }).waitFor();
            await field.fill(item[3]);
            if (item === examples[1]) {
                await page.locator('.cq-arrow').click();
                await page.locator('.cq-choice').first().click();
                await field.press('Enter');
            } else await page.locator('#cq-add').click();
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
        await arrow.click();
        await capture(page.locator('#cq-menu'), 'schedule');
        await schedule.getByText('In 30 minutes').click();
        const start = page.locator('.cq-eta').filter({ hasText: 'Starts' });
        await start.waitFor();
        await arrow.click();
        await schedule.getByText('Cancel schedule and stay paused').click();
        await start.waitFor({ state: 'hidden' });
        await schedule.waitFor({ state: 'hidden' });
        assert.equal(site.calls.length, 1);
        await page.getByRole('button', { name: 'Resume queue' }).click();
        await until(() => examples.every((item) => site.rows(item).length === 4), 'staged jobs to finish');
        assert.equal(site.rows(examples[0])[3].swipes.length, 3);
        assert.equal(site.calls.length, 5);
    }
);

async function managerInstall(browser, site, scope) {
    const page = await browser.newPage({ deviceScaleFactor, viewport: { width: 1200, height: 800 } });
    page.setDefaultTimeout(12000);
    await page.goto(site.url);
    await page.locator('#loader').waitFor({ state: 'hidden' });
    await page.locator('#extensions-settings-button .drawer-toggle').click();
    await page.locator('#third_party_extension_button').click();
    await page.locator('dialog[open] .popup-input').fill(extensionUrl);
    await page.getByText(scope, { exact: true }).click();
    const response = page.waitForResponse((r) => r.url().endsWith('/api/extensions/install'));
    await page.getByText('Yes, install it', { exact: true }).click();
    const installed = await response;
    assert.equal(installed.status(), 200, await installed.text());
    const dialog = page.getByRole('dialog', { name: 'Set up Chat Queue' });
    await dialog.locator('code').waitFor();
    return { page, dialog };
}

test(
    'extension manager installs the UI, guides a native server install and reconnects after restart',
    { timeout: 100000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { manager: true });
        const { page, dialog } = await managerInstall(browser, site, 'Install just for me');
        const command =
            'node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --configure';
        assert.equal(await dialog.locator('code').textContent(), command);
        const layout = dialog.getByRole('combobox', { name: 'Installation type' });
        await page.setViewportSize({ width: 1200, height: 1100 });
        await dialog.getByText('Waiting for the server plugin…').waitFor();
        await dialog.getByText(/--configure backs up config.yaml and sets enableServerPlugins: true/).waitFor();
        await capture(dialog, 'setup');
        await layout.click();
        await capture(dialog, 'select-open');
        await dialog.getByText('Set up Chat Queue', { exact: true }).click();
        assert.equal(await layout.getAttribute('aria-expanded'), 'false');
        await pickOption(layout, 'docker');
        const dockerCommand =
            'docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --configure';
        await page.setViewportSize({ width: 1200, height: 1400 });
        await dialog.getByText(/--configure backs up config.yaml and sets enableServerPlugins: true/).waitFor();
        await dialog.getByText(/config\/\.chat-queue-backups/).waitFor();
        assert.deepEqual(await dialog.locator('code').allTextContents(), [
            dockerCommand,
            'docker compose restart sillytavern',
        ]);
        await dialog.getByText(/Node.js inside the container/).waitFor();
        await dialog.getByText('docker compose restart sillytavern').waitFor();
        await checkControls(dialog);
        await capture(dialog, 'docker-setup');
        await page.evaluate(() =>
            Object.defineProperty(navigator, 'clipboard', {
                value: { writeText: async (v) => (window.copied = v) },
            })
        );
        await dialog.getByRole('button', { name: 'Copy command' }).click();
        assert.equal(await page.evaluate(() => window.copied), dockerCommand);
        await page.setViewportSize({ width: 320, height: 650 });
        assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth));
        await pickOption(layout, 'manual');
        await dialog
            .getByText('data/default-user/extensions/sillytavern-chat-queue/server/', { exact: true })
            .waitFor();
        await dialog.getByText('plugins/ChatQueue/index.mjs', { exact: true }).waitFor();
        await dialog.getByText('enableServerPlugins: true', { exact: true }).waitFor();
        assert.equal(await dialog.getByRole('button', { name: 'Copy command' }).count(), 0);
        assert.equal(
            await dialog.getByRole('link', { name: /GitHub source ZIP/ }).getAttribute('href'),
            extensionUrl + '/archive/refs/tags/v' + clientVersion + '.zip'
        );
        assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth));
        await page.setViewportSize({ width: 1200, height: 1300 });
        await capture(dialog, 'manual-setup');
        await layout.press('s');
        await layout.press('Enter');
        assert.equal(await layout.textContent(), 'Standard');
        await page.setViewportSize({ width: 1200, height: 800 });
        await dialog.getByRole('button', { name: 'Copy command' }).click();
        assert.equal(await page.evaluate(() => window.copied), command);
        await dialog.getByRole('button', { name: 'Close setup' }).click();
        assert.equal(await page.locator('#cq-add').isVisible(), false);
        assert.equal(await page.locator('#cq-badge').count(), 1);
        // A listener registered after Chat Queue must still receive native Enter
        // while setup is pending. Suppress the test keystroke before normal Send.
        assert.ok(
            await page.locator('#send_textarea').evaluate((field) => {
                field.value = 'Draft during setup';
                let received = false;
                field.addEventListener(
                    'keydown',
                    (e) => {
                        received = !e.defaultPrevented;
                        e.preventDefault();
                        e.stopImmediatePropagation();
                    },
                    { once: true, capture: true }
                );
                field.dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
                );
                field.value = '';
                return received;
            })
        );
        await page.locator('#cq-badge').click();
        await page.getByText('Set up server plugin', { exact: true }).click();
        await dialog.getByRole('button', { name: 'Verify setup' }).click();
        await dialog.getByText(/Server plugin unreachable/).waitFor();
        await dialog.locator('code').waitFor();
        await page.setViewportSize({ width: 320, height: 650 });
        assert.ok(
            await dialog.evaluate(
                (d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth
            )
        );
        await page.evaluate(() => {
            navigator.clipboard.writeText = undefined;
        });
        await dialog.getByRole('button', { name: 'Copy command' }).click();
        await dialog.getByText('Copy the selected text.').waitFor();
        assert.equal(await page.evaluate(() => window.getSelection().toString()), command);

        await site.stop();
        const file = path.join(site.root, 'config.yaml');
        const before = fs
            .readFileSync(file, 'utf8')
            .replace('enableServerPlugins: false', 'enableServerPlugins: false # preserve this comment')
            .replaceAll('\n', '\r\n');
        fs.writeFileSync(file, before);
        const run = () =>
            execFileSync(process.execPath, command.split(' ').slice(1), {
                cwd: site.root,
                encoding: 'utf8',
                stdio: 'pipe',
                input: 'yes\n',
            });
        const manage = (...args) =>
            execFileSync(process.execPath, [...command.split(' ').slice(1, -1), ...args], {
                cwd: site.root,
                encoding: 'utf8',
                input: 'yes\n',
                stdio: 'pipe',
            });
        assert.match(manage('--configure', '--dry-run'), /enableServerPlugins from false to true/);
        assert.equal(fs.readFileSync(file, 'utf8'), before);
        assert.ok(!fs.existsSync(path.join(site.root, 'plugins/ChatQueue')));
        assert.match(run(), /Enabled server plugins/);
        assert.equal(
            fs.readFileSync(file, 'utf8'),
            before.replace('enableServerPlugins: false', 'enableServerPlugins: true')
        );
        const backups = path.join(site.root, 'backups');
        const copies = () =>
            fs.readdirSync(backups).filter((name) => name.startsWith('config-before-chat-queue-'));
        assert.equal(copies().length, 1);
        assert.equal(fs.readFileSync(path.join(backups, copies()[0]), 'utf8'), before);
        assert.equal(fs.statSync(path.join(backups, copies()[0])).mode & 0o077, 0);
        assert.doesNotMatch(run(), /Enabled server plugins/);
        assert.equal(copies().length, 1);
        assert.ok(!fs.existsSync(path.join(site.root, 'public/scripts/extensions/third-party/ChatQueue')));
        const enabled = fs.readFileSync(file, 'utf8');
        fs.writeFileSync(file, enabled + '\n# local edit');
        assert.throws(() => manage('--rollback'), /Configuration changed/);
        fs.writeFileSync(file, enabled);
        assert.match(manage('--rollback'), /Restored enableServerPlugins/);
        assert.equal(fs.readFileSync(file, 'utf8'), before);
        assert.ok(!fs.existsSync(path.join(site.root, 'plugins/ChatQueue')));
        assert.match(run(), /Enabled server plugins/);
        await site.start(true);
        await dialog.getByText(/Setup complete/).waitFor();
        await dialog.getByRole('button', { name: 'Done' }).click();
        await page.close();
        const ready = await open(browser, site.url, true);
        assert.equal(await ready.locator('dialog.cq-setup').count(), 0);
        await select(ready, examples[0]);
        assert.equal(site.calls.length, 0);
        site.release();
        await ready.locator('#send_textarea').fill(examples[0][3]);
        await ready.locator('#send_textarea').press('Enter');
        await until(() => site.rows(examples[0]).length === 4, 'manager-installed queue to save one pair');
        assert.ok(site.rows(examples[0])[3].extra.chat_queue.id);
    }
);

test(
    'version mismatch guides a mobile manager update without misdiagnosing the model',
    { timeout: 80000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { manager: true });
        const installed = await managerInstall(browser, site, 'Install just for me');
        const command = await installed.dialog.locator('code').textContent();
        await installed.page.close();
        await site.stop();
        execFileSync(process.execPath, command.split(' ').slice(1), {
            cwd: site.root,
            stdio: 'pipe',
            input: 'yes\n',
        });
        await site.start(true);
        const page = await open(browser, site.url, true);
        await select(page, examples[0]);
        await page.setViewportSize({ width: 320, height: 650 });
        const health = '**/api/plugins/chat-queue/health';
        const bodies = [];
        const version = '1.10.3';
        await page.route(health, (route) => {
            bodies.push(route.request().postDataJSON());
            return route.fulfill({
                json: { pluginVersion: version, worker: 'ready', model: 'unsupported', database: true },
            });
        });
        const badge = page.locator('#cq-badge');
        await badge.tap();
        const menu = page.locator('#cq-menu');
        const notice = menu.locator('.cq-update');
        await notice.getByText('Server plugin update required').waitFor();
        await notice.getByText('Extension ' + clientVersion + ' · Server 1.10.3').waitFor();
        await capture(menu, 'update');
        await notice.getByText('Copy update command').tap();
        assert.ok(await menu.evaluate((d) => d.scrollWidth <= d.clientWidth));
        await notice.getByText('Docker Compose').tap();
        await notice.getByText(/^Copied/).waitFor();
        assert.equal(await page.evaluate(() => window.copied), 'docker compose exec sillytavern ' + command);
        await notice.getByText('View update instructions').tap();
        const guide = page.locator('dialog.cq-setup');
        await guide.getByText('docker compose restart sillytavern').waitFor();
        assert.ok(await guide.evaluate((d) => d.scrollWidth <= d.clientWidth));
        await pickOption(guide.getByRole('combobox'), 'manual');
        await guide.getByText('2. Replace the server files').waitFor();
        await guide.getByRole('button', { name: 'Close setup' }).tap();
        await menu.getByRole('button', { name: 'Queue options' }).tap();
        await page.getByRole('tab', { name: 'Diagnostics' }).tap();
        const options = page.locator('dialog.cq-tabbed');
        await options.getByText('Unchecked', { exact: true }).waitFor();
        assert.doesNotMatch(await options.innerText(), /Unsupported|Choose Chat Completion/);
        await options.getByText('View update instructions').tap();
        await guide.getByText('1. Update the server plugin').waitFor();
        assert.ok(bodies.length >= 4);
        assert.ok(bodies.every((body) => Object.keys(body).every((key) => key === 'diagnostics')));
        await page.unroute(health);
        await guide.getByText(/Setup complete/).waitFor();
        await guide.getByRole('button', { name: 'Done' }).tap();
        await notice.waitFor({ state: 'hidden' });
        await menu.getByRole('button', { name: 'Close queue' }).tap();
        await page.route(health, (route) => route.fulfill({ json: { pluginVersion: '99.0.0' } }));
        await badge.tap();
        await notice.getByText('Browser extension update required').waitFor();
        assert.match(await notice.innerText(), /Manage extensions/);
        assert.equal(await notice.getByRole('button').count(), 0);
        assert.equal(site.calls.length, 0);
    }
);

test(
    'global manager install protects other plugins, integrity and malformed configuration',
    { timeout: 70000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { manager: true });
        const { dialog } = await managerInstall(browser, site, 'Install for all users');
        const command =
            'node ./public/scripts/extensions/third-party/sillytavern-chat-queue/install.mjs . server --configure';
        assert.equal(await dialog.locator('code').textContent(), command);
        await pickOption(dialog.getByRole('combobox', { name: 'Installation type' }), 'manual');
        await dialog
            .getByText('public/scripts/extensions/third-party/sillytavern-chat-queue/server/', { exact: true })
            .waitFor();
        await pickOption(dialog.getByRole('combobox', { name: 'Installation type' }), 'docker');
        assert.deepEqual(await dialog.locator('code').allTextContents(), [
            'docker compose exec sillytavern node ./public/scripts/extensions/third-party/sillytavern-chat-queue/install.mjs . server --configure',
            'docker compose restart sillytavern',
        ]);
        await site.stop();
        const file = path.join(site.root, 'config.yaml');
        const original = fs.readFileSync(file, 'utf8');
        const run = () =>
            execFileSync(process.execPath, command.split(' ').slice(1), {
                cwd: site.root,
                encoding: 'utf8',
                stdio: 'pipe',
                input: 'yes\n',
            });
        function blocked(config, reason) {
            fs.writeFileSync(file, config);
            assert.throws(run, reason);
            assert.equal(fs.readFileSync(file, 'utf8'), config);
            assert.ok(!fs.existsSync(path.join(site.root, 'plugins/ChatQueue')));
        }
        blocked(original.replace('checkIntegrity: true', 'checkIntegrity: false'), /checkIntegrity/);
        blocked(original + '\nenableServerPlugins: true\n', /duplicate settings/);
        blocked(
            original.replace('enableServerPlugins: false', 'enableServerPlugins: &shared false'),
            /plain boolean/
        );
        fs.mkdirSync(path.join(site.root, 'plugins'), { recursive: true });
        fs.writeFileSync(path.join(site.root, 'plugins/other.mjs'), '');
        blocked(original, /other plugins/);
        fs.writeFileSync(file, original.replace('enableServerPlugins: false', 'enableServerPlugins: true'));
        assert.match(run(), /Installed/);
        assert.equal(fs.readFileSync(path.join(site.root, 'plugins/other.mjs'), 'utf8'), '');
    }
);

test(
    'no history keeps a fresh native chat and swipes visible without storing queue entries',
    { timeout: 65000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser);
        const page = await open(browser, site.url, true);
        await select(page, examples[0]);
        await page.locator('#cq-badge').tap();
        await diagnostics(page, 'tap');
        const history = page.getByRole('combobox', { name: 'History retention' });
        await history.waitFor();
        page.once('dialog', (d) => d.dismiss());
        await pickOption(history, '-1');
        assert.equal(await history.getAttribute('value'), '0');
        page.once('dialog', (d) => d.accept());
        await pickOption(history, '-1');
        await page.getByText('History retention saved.').waitFor();
        await page.getByRole('button', { name: 'Preview report' }).tap();
        assert.equal(await page.evaluate(() => window.copied), undefined);
        assert.ok(await page.locator('dialog.cq-diagnostics').evaluate((el) => el.scrollWidth <= el.clientWidth));
        await page.getByRole('button', { name: 'Close options' }).tap();
        await page.getByRole('button', { name: 'Close queue' }).tap();
        const field = page.locator('#send_textarea');
        await field.fill(examples[0][3]);
        await field.press('Enter');
        await until(() => site.calls.length === 1, 'first job');
        await field.fill('Preserve this draft');
        site.release();
        await page.locator('#chat .mes.last_mes').filter({ hasText: 'Saturn' }).waitFor();
        assert.equal(await field.inputValue(), 'Preserve this draft');
        await field.fill('');
        await page.locator('#cq-badge').tap();
        await page.getByRole('button', { name: 'Queue options' }).tap();
        await pickOption(page.getByRole('combobox', { name: 'Generation order' }), '1');
        await page.getByRole('button', { name: 'Save options' }).tap();
        await page.getByRole('button', { name: 'Close queue' }).tap();
        await page.setViewportSize({ width: 320, height: 640 });
        await field.fill('Keep this mobile draft');
        await page.locator('.cq-arrow').tap();
        await page.locator('.cq-choice').nth(2).tap();
        await checkSwipeMenu(page, 'Add swipes to last reply');
        await capture(page, 'swipe-mobile');
        await field.tap();
        assert.equal(await page.locator('#cq-options').isVisible(), false);
        await page.locator('.cq-arrow').tap();
        assert.equal(await page.locator('.cq-choice[aria-pressed=true]').innerText(), '2');
        await page.getByRole('button', { name: 'Add swipes to last reply' }).tap();
        await page.locator('#chat .swipes-counter').filter({ hasText: '1/3' }).waitFor();
        assert.equal(await field.inputValue(), 'Keep this mobile draft');
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('#cq-badge').tap();
        await page.getByText('Your queue is empty').waitFor();
        await diagnostics(page, 'tap');
        await page.getByText('History (0)', { exact: true }).waitFor();
        assert.equal(await history.getAttribute('value'), '-1');
        assert.equal(site.rows(examples[0])[3].swipes.length, 3);
    }
);

test(
    'rounds save each choice, resize and prioritize on mobile, and start with Chromium closed',
    { timeout: 80000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser);
        const page = await open(browser, site.url, true);
        const tap = (name) => page.getByRole('button', { name, exact: true }).tap();
        await select(page, examples[0]);
        await page.locator('#cq-badge').tap();
        // A short, empty queue must not clip the last item in the dropdown.
        await tap('Pause queue');
        await tap('Schedule');
        // Reproduce SillyTavern's delayed focus after switching characters.
        await page.locator('#send_textarea').evaluate((field) => field.focus());
        await tap('Custom date and time');
        await tap('Cancel');
        await tap('Schedule');
        await tap('In 30 minutes');
        const start = page.locator('.cq-eta').filter({ hasText: 'Starts' });
        await start.waitFor();
        const scheduled = await start.textContent();
        assert.equal(await page.locator('.cq-footer .cq-configured').count(), 0);
        await tap('Queue options');
        const dialog = page.locator('dialog.cq-job-settings');
        assert.equal(await dialog.getByLabel('Schedule', { exact: true }).count(), 0);
        assert.equal(await dialog.locator('input[type="datetime-local"]').count(), 0);
        await pickOption(dialog.getByRole('combobox', { name: 'Generation order' }), '1');
        await dialog.getByRole('checkbox', { name: 'Retry temporary connection failures' }).check();
        await dialog
            .getByRole('checkbox', { name: 'Retry temporary connection failures' })
            .evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => a.finish()));
        await checkControls(dialog);
        await capture(dialog, 'queue-options');
        await tap('Save options');
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(await start.textContent(), scheduled, 'Saving options preserves the scheduled start');
        await tap('Close queue');
        for (const item of examples) {
            if (item !== examples[0]) await select(page, item);
            await choose(page, item, 1, true);
            await page.locator('#send_textarea').press('Enter');
            await until(async () => (await page.locator('#send_textarea').inputValue()) === '', 'submitted');
        }
        await page.locator('#cq-badge').tap();
        const rows = page.locator('.cq-waiting');
        await rows.nth(2).waitFor();
        await rows.nth(2).getByRole('button', { name: 'Generate next' }).tap();
        await rows.first().filter({ hasText: 'Piper' }).waitFor();
        await rows.nth(1).getByRole('button', { name: 'Adjust swipes' }).tap();
        const extras = dialog.getByRole('combobox', { name: 'Extra swipes' });
        await extras.tap();
        await capture(page, 'select-mobile');
        await extras.tap();
        await pickOption(extras, '1');
        await checkControls(dialog);
        await capture(dialog, 'adjust');
        await tap('Save count');
        await rows.nth(1).filter({ hasText: 'First response only' }).waitFor();
        await page.setViewportSize({ width: 320, height: 720 });
        assert.ok(await page.locator('.cq-list').evaluate((el) => el.scrollWidth <= el.clientWidth));
        assert.ok(
            await page
                .locator('.cq-heading strong')
                .evaluate((el) => el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))),
            'Queue title fits on one line at 320px'
        );
        await capture(page.locator('#cq-menu'), 'rounds-mobile');
        const schedule = page.locator('#cq-schedule');
        await tap('Schedule');
        await schedule.getByText('Cancel schedule and stay paused').waitFor();
        await capture(page.locator('#cq-menu'), 'schedule-mobile');
        assert.ok(
            await schedule.evaluate((el) => {
                const rect = el.getBoundingClientRect();
                return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth;
            })
        );
        await tap('Custom date and time');
        const draft = schedule.getByLabel('Custom start time');
        await draft.fill('2035-07-19T20:15');
        await page.waitForResponse('**/api/plugins/chat-queue/list');
        assert.equal(await draft.inputValue(), '2035-07-19T20:15');
        assert.ok(await schedule.evaluate((el) => el.scrollWidth <= el.clientWidth));
        await capture(page.locator('#cq-menu'), 'schedule-draft');
        await page.locator('.cq-heading strong').tap();
        await schedule.waitFor({ state: 'hidden' });
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(site.calls.length, 0);
        await tap('Resume queue');
        await until(() => site.calls.length === 1, 'priority generation');
        assert.match(JSON.stringify(site.calls[0]), /first line/);
        await page.locator('.cq-running').getByRole('button', { name: 'Adjust swipes' }).tap();
        await pickOption(dialog.getByRole('combobox', { name: 'Extra swipes' }), '3');
        await tap('Save count');
        await dialog.waitFor({ state: 'hidden' });
        await tap('Pause queue');
        await page.getByRole('button', { name: 'Resume queue' }).waitFor();
        site.release();
        await page.locator('#chat .mes.last_mes').filter({ hasText: 'Saturn' }).waitFor();
        await page.getByText('First reply saved', { exact: true }).waitFor();
        assert.equal(site.calls.length, 1);
        assert.equal(site.rows(examples[2])[3].swipes.length, 1);
        await tap('Queue options');
        assert.equal(await dialog.getByRole('combobox', { name: 'Generation order' }).getAttribute('value'), '1');
        assert.ok(await dialog.getByRole('checkbox', { name: 'Retry temporary connection failures' }).isChecked());
        assert.equal(await dialog.getByRole('combobox').count(), 1);
        await tap('Cancel');
        await tap('Schedule');
        await tap('Custom date and time');
        const saveTime = schedule.getByRole('button', { name: 'Schedule', exact: true });
        await saveTime.tap();
        await schedule.getByText(/future date/).waitFor();
        await capture(page.locator('#cq-menu'), 'schedule-custom');
        await schedule.getByLabel('Custom start time').evaluate((el) => {
            const time = new Date(Date.now() + 5000);
            el.value = new Date(time - time.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
        });
        await saveTime.tap();
        await page.locator('.cq-eta').filter({ hasText: 'Finish' }).waitFor();
        await browser.close();
        assert.equal(site.calls.length, 1);
        await until(() => site.rows(examples[2])[3]?.swipes.length === 3, 'scheduled swipes');
        assert.deepEqual(
            examples.map((item) => site.rows(item)[3].swipes.length),
            [1, 2, 3]
        );
        assert.deepEqual(
            site.calls.map((call) => examples.findIndex((item) => JSON.stringify(call).includes(item[3]))),
            [2, 0, 1, 2, 1, 2]
        );
    }
);

test(
    'a busy model retries with the browser closed and keeps the original prompt',
    { timeout: 85000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { busyOnce: true });
        const page = await open(browser, site.url);
        await select(page, examples[0]);
        await page.locator('#cq-badge').click();
        await page.getByRole('button', { name: 'Queue options' }).click();
        await page
            .locator('.cq-job-settings')
            .getByRole('checkbox', { name: 'Retry temporary connection failures' })
            .check();
        await page.getByRole('button', { name: 'Save options' }).click();
        await page.getByRole('button', { name: 'Close queue' }).click();
        await page.locator('#send_textarea').fill(examples[0][3]);
        await page.locator('#send_textarea').press('Enter');
        await page.locator('.cq-strip').filter({ hasText: 'Retry 1/2' }).waitFor();
        await browser.close();
        assert.equal(site.calls.length, 1);
        site.release();
        await new Promise((r) => setTimeout(r, 5000));
        assert.equal(site.calls.length, 1);
        await until(() => site.rows(examples[0]).length === 4, 'retry after 30 seconds');
        assert.equal(site.calls.length, 2);
        assert.deepEqual(site.calls[0].messages, site.calls[1].messages);
        assert.equal(site.rows(examples[0])[3].swipes.length, 1);
    }
);

test(
    'reply to a saved user message with native swipes without resending it or using the draft',
    { timeout: 65000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { unanswered: true });
        const page = await open(browser, site.url);
        await select(page, examples[0]);
        const before = site.rows(examples[0]);
        const field = page.locator('#send_textarea');
        const draft = 'Unsent draft for later';
        await field.fill(draft);
        await page.locator('#cq-badge').click();
        await page.getByRole('button', { name: 'Pause queue' }).click();
        await page.getByRole('button', { name: 'Resume queue' }).waitFor();
        await page.getByRole('button', { name: 'Close queue' }).click();
        await page.locator('.cq-arrow').click();
        await page.locator('.cq-choice').nth(2).click();
        const menu = page.locator('#cq-options');
        await menu.getByText('First response + 2 = 3 choices').waitFor();
        await capture(menu, 'last-user');
        await menu.getByRole('button', { name: 'Queue reply to last message' }).click();
        await page.locator('.cq-strip').filter({ hasText: 'Reply queued' }).waitFor();
        assert.equal(await field.inputValue(), draft);
        assert.deepEqual(site.rows(examples[0]), before);
        await page.locator('#cq-badge').click();
        assert.equal(await page.getByRole('button', { name: 'Edit queued message' }).count(), 0);
        await page.getByRole('button', { name: 'Resume queue' }).click();
        await until(() => site.calls.length === 1, 'first response to saved message');
        await page.getByRole('button', { name: 'Close queue' }).click();
        site.release();
        await page.locator('#chat .mes.last_mes .swipes-counter').filter({ hasText: '1/3' }).waitFor();
        assert.equal(await field.inputValue(), draft);
        const rows = site.rows(examples[0]);
        assert.equal(rows.length, before.length + 1);
        assert.deepEqual(rows.slice(1, -1), before.slice(1));
        assert.equal(rows.at(-1).swipes.length, 3);
        assert.equal(rows.at(-1).is_user, false);
        assert.equal(site.calls.length, 3);
        for (const { messages } of site.calls) {
            assert.equal(
                messages.filter((m) => m.role === 'user' && m.content.includes(examples[0][3])).length,
                1
            );
            assert.ok(!JSON.stringify(messages).includes(draft));
        }
        const mobile = await open(browser, site.url, true);
        await select(mobile, examples[1]);
        await mobile.locator('#send_textarea').fill('');
        await mobile.locator('.cq-arrow').tap();
        await mobile.locator('.cq-choice').nth(1).tap();
        // SillyTavern can refocus the composer after a chat switch.
        await mobile.locator('#send_textarea').evaluate((field) => field.focus());
        await checkSwipeMenu(mobile, 'Queue reply to last message');
        await mobile.setViewportSize({ width: 568, height: 320 });
        await mobile.waitForFunction(
            () => document.querySelector('#cq-options').getBoundingClientRect().bottom <= innerHeight
        );
        await checkSwipeMenu(mobile, 'Queue reply to last message');
        await mobile.getByRole('button', { name: 'Queue reply to last message' }).tap();
        await mobile.locator('#chat .mes.last_mes .swipes-counter').filter({ hasText: '1/2' }).waitFor();
        const second = site.rows(examples[1]);
        assert.equal(second.length, 4);
        assert.equal(second[2].mes, examples[1][3]);
        assert.equal(second[3].swipes.length, 2);
        assert.equal(site.calls.length, 5);
    }
);

test(
    'closed browser automatically recovers after an actual model outage without a prompt probe',
    { timeout: 85000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { outage: true });
        const page = await open(browser, site.url);
        for (const item of examples) {
            await select(page, item);
            const field = page.locator('#send_textarea');
            await field.fill(item[3]);
            await field.press('Enter');
            await until(async () => (await field.inputValue()) === '', 'accepted job');
        }
        await until(() => site.calls.length === 1, 'first generation');
        await browser.close();
        const before = site.probes();
        site.release();
        await until(() => site.rows(examples[0]).length === 4, 'saved first pair');
        await new Promise((r) => setTimeout(r, 4000));
        assert.equal(site.calls.length, 1);
        await site.reconnect();
        await until(
            () => examples.every((item) => site.rows(item).length === 4),
            'remaining two replies after server-side check'
        );
        assert.equal(site.probes(), before + 1);
        assert.equal(site.calls.length, 3);
        for (const item of examples) assert.equal(site.rows(item)[2].mes, item[3]);
    }
);

test(
    'mobile connection hold and selected retries work without disturbing a manual pause',
    { timeout: 65000 },
    async (t) => {
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const site = await fixture(t, browser, { busyCount: 2 });
        const page = await open(browser, site.url, true);
        const menu = page.locator('#cq-menu');
        const badge = page.locator('#cq-badge');
        const tap = (name) => page.getByRole('button', { name, exact: true }).tap();
        for (const item of examples) {
            await select(page, item);
            const field = page.locator('#send_textarea');
            await field.fill(item[3]);
            await field.press('Enter');
            await until(async () => (await field.inputValue()) === '', 'accepted job');
        }
        await badge.tap();
        await tap('Queue options');
        const dialog = page.locator('.cq-tabbed');
        await dialog.getByText('Queue protection', { exact: true }).tap();
        assert.ok(await dialog.getByLabel('Protect queue during outages').isChecked());
        assert.ok(await dialog.getByLabel('Resume when the model returns').isChecked());
        await pickOption(dialog.getByRole('combobox', { name: 'Maximum automatic retries' }), '3');
        await capture(dialog, 'reliability');
        await tap('Save options');
        site.release();
        await menu.getByText('Model busy', { exact: true }).waitFor();
        await capture(menu, 'hold');
        await tap('Stay paused');
        await menu.getByText('Waiting for you to resume this connection.').waitFor();
        await tap('Check now');
        await menu.getByText('Model available', { exact: true }).waitFor();
        assert.equal(site.calls.length, 1);
        await tap('Resume connection');
        await menu.getByRole('button', { name: 'Select jobs to retry' }).waitFor();
        await tap('Pause queue');
        await tap('Select jobs to retry');
        const bulk = page.locator('.cq-bulk');
        await tap('Select retryable');
        assert.equal(await bulk.getByRole('checkbox', { checked: true }).count(), 2);
        await capture(bulk, 'selected', { animations: 'disabled' });
        await page.setViewportSize({ width: 320, height: 580 });
        assert.ok(await bulk.evaluate((el) => el.scrollWidth <= el.clientWidth));
        await tap('Retry generation (2)');
        await bulk.getByText('2 queued · 0 skipped').waitFor();
        await tap('Close selection');
        await menu.locator('.cq-waiting').nth(2).waitFor();
        assert.equal(site.calls.length, 2);
        await tap('Resume queue');
        await tap('Check now');
        await until(() => examples.every((item) => site.rows(item).length === 4), 'all three replies');
        assert.equal(site.calls.length, 5);
    }
);
