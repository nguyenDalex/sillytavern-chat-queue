import assert from 'node:assert/strict';
import test from 'node:test';
import { registerQueueCommands } from '../client/commands.js';

function registry(commands = {}) {
    const fromProps = (props) => props;
    const st = {
        SlashCommand: { fromProps },
        SlashCommandArgument: { fromProps },
        SlashCommandNamedArgument: { fromProps },
        ARGUMENT_TYPE: { STRING: 'string', NUMBER: 'number' },
        SlashCommandParser: {
            commands,
            addCommandObject(command) {
                commands[command.name] = command;
            },
        },
    };
    return st;
}

test('registration preserves existing commands and aliases and leaves generic names free', () => {
    const existing = { name: 'other', aliases: ['chatqueue-send'] };
    const st = registry({ 'chatqueue-send': existing });
    const { commands } = st.SlashCommandParser;
    registerQueueCommands(st, {});
    const status = commands['chatqueue-status'];
    registerQueueCommands(st, {});
    assert.equal(commands['chatqueue-send'], existing);
    assert.equal(commands['chatqueue-status'], status);
    assert.ok(Object.values(commands).every((command) => command === existing || !command.aliases?.length));
    assert.deepEqual(Object.keys(commands).sort(), [
        'chatqueue',
        'chatqueue-pause',
        'chatqueue-reply',
        'chatqueue-resume',
        'chatqueue-send',
        'chatqueue-status',
        'chatqueue-swipes',
    ]);
});

test('commands reject scripts, closures, unexpected options and invalid counts before submission', async () => {
    const st = registry();
    const { commands } = st.SlashCommandParser;
    let warnings = 0;
    let stops = 0;
    let submissions = 0;
    const controller = { signal: {}, abort: () => stops++ };
    registerQueueCommands(st, {
        submit: () => submissions++,
        warn: () => warnings++,
    });
    const invalid = [
        ['send', {}, '   '],
        ['send', {}, ' \n /gen test'],
        ['send', {}, { execute: () => assert.fail() }],
        ['send', { swipes: '10' }, 'Hello'],
        ['send', { swipes: '2.5' }, 'Hello'],
        ['send', { swipe: '1' }, 'Hello'],
        ['send', { _swipes: '1' }, 'Hello'],
        ['reply', {}, 'unexpected text'],
        ['reply', { swipes: '-1' }, ''],
        ['swipes', {}, '0'],
        ['swipes', {}, '11'],
        ['swipes', {}, '1e0'],
    ];
    for (const [name, args, value] of invalid) {
        await commands['chatqueue-' + name].callback({ ...args, _abortController: controller }, value);
    }
    await assert.rejects(
        commands['chatqueue-send'].callback({ _abortController: 'invalid' }, 'Hello'),
        /Invalid STscript controller/
    );
    assert.equal(warnings, invalid.length);
    assert.equal(stops, invalid.length);
    assert.equal(submissions, 0);
});

test('explicit counts are independent of the picker and an aborted script cannot enqueue', async () => {
    const st = registry();
    const { commands } = st.SlashCommandParser;
    const calls = [];
    registerQueueCommands(st, { submit: (...args) => calls.push(args) });
    await commands['chatqueue-send'].callback({}, 'one');
    await commands['chatqueue-send'].callback({ swipes: '9' }, 'two');
    await commands['chatqueue-reply'].callback({ swipes: '1' }, '');
    await commands['chatqueue-swipes'].callback({}, '10');
    const controller = new AbortController();
    controller.abort();
    await commands['chatqueue-send'].callback({ _abortController: controller }, 'three');
    assert.deepEqual(calls.map(([kind, text, count]) => [kind, text, count]), [
        ['send', 'one', 0],
        ['send', 'two', 9],
        ['reply', '', 1],
        ['swipe', '', 10],
    ]);
});
