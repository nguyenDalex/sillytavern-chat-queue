import test from 'node:test';
import assert from 'node:assert/strict';
import { bindQueueInput, requestId } from '../client/input.js';

function setup() {
    const field = new EventTarget();
    field.value = 'Test message';
    let submissions = 0;
    let enabled = true;
    bindQueueInput(
        field,
        () => enabled,
        () => submissions++
    );
    function fire(type, props = {}) {
        const e = Object.assign(new Event(type, { cancelable: true }), props);
        field.dispatchEvent(e);
        return e.defaultPrevented;
    }
    return {
        field,
        fire,
        key: (props) => fire('keydown', { key: 'Enter', ...props }),
        line: () => fire('beforeinput', { inputType: 'insertLineBreak' }),
        disable: () => {
            enabled = false;
        },
        count: () => submissions,
    };
}
test('Enter handles one submission, repeated keydown cannot requeue the draft', () => {
    const ui = setup();
    assert.equal(ui.key(), true);
    assert.equal(ui.key({ repeat: true }), true);
    assert.equal(ui.count(), 1);
});
test('native shortcuts, commands and empty input stay available', () => {
    const ui = setup();
    for (const modifier of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey']) {
        assert.equal(ui.key({ [modifier]: true }), false);
        assert.equal(ui.line(), false);
        ui.fire('keyup');
    }
    for (const text of ['', '  ', ' /help']) {
        ui.field.value = text;
        assert.equal(ui.key(), false);
        assert.equal(ui.line(), false);
    }
    ui.field.value = 'message';
    ui.disable();
    assert.equal(ui.key(), false);
    assert.equal(ui.line(), false);
    assert.equal(ui.count(), 0);
});
test('mobile line-break events queue, IME confirmation does not', () => {
    const ui = setup();
    ui.fire('compositionstart');
    assert.equal(ui.line(), false);
    assert.equal(ui.key({ isComposing: true }), false);
    ui.fire('compositionend');
    ui.fire('keyup');
    assert.equal(ui.fire('beforeinput', { inputType: 'insertText' }), false);
    assert.equal(ui.line(), true);
    assert.equal(ui.fire('beforeinput', { inputType: 'insertParagraph' }), true);
    assert.equal(ui.count(), 2);
});
test('HTTP LAN browsers without randomUUID still generate distinct valid v4 request IDs', () => {
    const source = { getRandomValues: (data) => crypto.getRandomValues(data) };
    const id = requestId(source);
    assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.notEqual(requestId(source), id);
});
