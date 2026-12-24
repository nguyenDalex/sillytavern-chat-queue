import test from 'node:test';
import assert from 'node:assert/strict';
import { panelBounds } from '../client/panel-position.js';

const desktop = { width: 1280, height: 720 };
const phone = { width: 320, height: 640 };
const rect = (left, top, width = 32, height = 32) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
});

test('the regular toolbar opens below the circle and stays inside either edge', () => {
    const menu = panelBounds(desktop, 382, rect(1248, 0));
    assert.equal(menu.left + 382, 1272);
    assert.equal(menu.top(288), 40);
    assert.equal(menu.top(600), 40);
    assert.equal(panelBounds(phone, 304, rect(0, 0)).left, 8);
});

test('a sidebar near the bottom of a 720px screen uses the full height beside the badge', () => {
    for (const x of [16, 1232]) {
        const menu = panelBounds(desktop, 382, rect(x, 651), true);
        assert.equal(menu.left, x === 16 ? x + 40 : x - 390);
        assert.equal(menu.available, 704);
        assert.equal(menu.top(288), 424);
        assert.equal(menu.top(500), 212);
    }
});

test('a composer strip opens upwards and stays anchored when the list grows', () => {
    const menu = panelBounds(phone, 304, rect(0, 515, 320, 40));
    assert.equal(menu.left, 8);
    assert.equal(menu.available, 499);
    assert.equal(menu.top(210), 297);
    assert.equal(menu.top(499), 8);
});

test('the floating badge can open beside or above with a short or panned viewport', () => {
    const wide = panelBounds({ width: 850, height: 320 }, 382, rect(14, 165));
    assert.equal(wide.left, 54);
    assert.equal(wide.available, 304);
    const zoom = { width: 320, height: 380, offsetLeft: 80, offsetTop: 230 };
    const menu = panelBounds(zoom, 304, rect(360, 550));
    assert.equal(menu.left, 88);
    assert.equal(menu.top(menu.available), 238);
    assert.equal(menu.top(260) + 260, 542);
});

test('missing, hidden and offscreen anchors or insufficient space use a centered scrollable panel', () => {
    const small = { width: 320, height: 260, offsetLeft: 20, offsetTop: 30 };
    for (const anchor of [null, rect(45, 50, 0, 0), rect(300, 400), rect(500, 45), rect(160, 144)]) {
        const menu = panelBounds(small, 300, anchor);
        assert.equal(menu.left, 30);
        assert.equal(menu.available, 244);
        assert.equal(menu.top(180), 70);
        assert.equal(menu.top(menu.available), 38);
    }
});
