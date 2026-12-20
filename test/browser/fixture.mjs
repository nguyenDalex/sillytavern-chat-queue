import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export async function until(condition, description) {
    for (let i = 0; i < 300; i++) {
        if (await condition()) return;
        await delay(100);
    }
    throw Error('Timed out waiting for ' + description);
}

async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
}

export const examples = [
    ['Mira', 'Moonrise', 'The telescope is ready. Shall we start?', 'What can we see tonight?'],
    ['Rowan', 'North trail', 'The last train leaves at dusk.', 'Which trail leads to the lake?'],
    ['Piper', 'The observatory', 'I found a sealed envelope under the door.', 'Read me the first line.'],
];
const answers = [
    'Saturn. Look for the little gap between its rings.',
    'There’s a comet just above the pines.',
    'A meteor shower. Give your eyes a minute to adjust.',
    'The Moon is bright enough to cast a shadow.',
    'Follow the silver birches past the old mill.',
    '“Meet me where the two rivers cross.”',
];

async function initials(browser) {
    const page = await browser.newPage();
    const avatars = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 128;
        const ctx = canvas.getContext('2d');
        ctx.font = '600 62px sans-serif';
        ctx.textAlign = 'center';
        return ['#94dfcf', '#c6bafa', '#ffbc85', '#9bc8f8'].map((color, i) => {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 128, 128);
            ctx.fillStyle = '#192333';
            ctx.fillText('MRPA'[i], 64, 86);
            return canvas.toDataURL().split(',')[1];
        });
    });
    await page.close();
    return avatars.map((data) => Buffer.from(data, 'base64'));
}

// Exercise SillyTavern's real Git installer against a disposable snapshot.
// Never fetch or execute code from the public repository in this test.
export const extensionUrl = 'https://github.com/nguyenDalex/sillytavern-chat-queue';
function managerEnvironment(root) {
    const source = path.resolve(import.meta.dirname, '../..');
    const remote = path.join(root, 'fixture-repo');
    fs.mkdirSync(remote);
    for (const name of ['manifest.json', 'client', 'server', 'install.mjs', 'configure.mjs', 'package.json'])
        fs.cpSync(path.join(source, name), path.join(remote, name), { recursive: true });
    const env = {
        ...process.env,
        GIT_ALLOW_PROTOCOL: 'file',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
    };
    const git = (...args) => execFileSync('git', args, { cwd: remote, env });
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-qm', 'Install fixture');
    return {
        ...env,
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'url.' + pathToFileURL(remote).href + '.insteadOf',
        GIT_CONFIG_VALUE_0: extensionUrl,
    };
}

export async function fixture(
    t,
    browser,
    {
        integrity = true,
        manager = false,
        busyOnce = false,
        unanswered = false,
        stream = false,
        busyCount = 0,
        outage = false,
        distinctCards = false,
    } = {}
) {
    if (!process.env.ST_DIR)
        throw Error('Set ST_DIR to a clean SillyTavern 1.19.1 checkout with dependencies installed.');
    const src = path.resolve(process.env.ST_DIR);
    const root = fs.mkdtempSync(path.join(tmpdir(), 'cq-browser-'));
    let child;
    const gate = Promise.withResolvers();
    async function stop() {
        if (child && child.exitCode === null && !child.signalCode) {
            const exit = once(child, 'exit');
            child.kill();
            await exit;
        }
    }
    t.after(async () => {
        gate.resolve();
        await stop();
        fs.rmSync(root, { recursive: true, force: true });
    });
    // No live configuration, profiles, third-party extensions or plugins.
    for (const item of ['server.js', 'src', 'default', 'package.json', 'public', 'webpack.config.js']) {
        fs.cpSync(path.join(src, item), path.join(root, item), {
            recursive: true,
            filter: (file) => path.basename(file) !== 'third-party',
        });
    }
    fs.symlinkSync(path.join(src, 'node_modules'), path.join(root, 'node_modules'), 'junction');
    const env = manager ? managerEnvironment(root) : process.env;
    if (!manager)
        execFileSync(process.execPath, [path.resolve(import.meta.dirname, '../../install.mjs'), root], {
            input: 'y\n',
        });
    const config = fs
        .readFileSync(path.join(root, 'default/config.yaml'), 'utf8')
        .replace('checkIntegrity: true', 'checkIntegrity: ' + integrity)
        .replace('enableServerPlugins: false', 'enableServerPlugins: ' + !manager)
        .replace('enableServerPluginsAutoUpdate: true', 'enableServerPluginsAutoUpdate: false');
    fs.writeFileSync(path.join(root, 'config.yaml'), config);
    const calls = [];
    let probes = 0;
    const api = createServer(async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/v1/models') probes++;
        if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'Local demo' }] }));
        if (req.url !== '/v1/chat/completions') return res.writeHead(404).end();
        let body = '';
        for await (const chunk of req) body += chunk;
        const i = calls.push(JSON.parse(body)) - 1;
        if (!busyOnce || i > 0) await gate.promise;
        if ((busyOnce && i === 0) || i < busyCount)
            return res.writeHead(503).end(JSON.stringify({ error: 'Busy' }));
        if (outage && i === 0) {
            res.setHeader('Connection', 'close');
            api.close();
        }
        // Some servers ignore stream=true and send one complete JSON object.
        if (!calls[i].stream || i === 0) {
            const message = { role: 'assistant', content: answers[i], tool_calls: [] };
            return res.end(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] }));
        }
        res.setHeader('Content-Type', 'text/event-stream');
        const send = (choices) => res.write('data: ' + JSON.stringify({ choices }) + '\n\n');
        send([{ delta: { role: 'assistant', content: null, tool_calls: [] } }]);
        send([{ delta: { content: [{ type: 'text', text: answers[i] }], tool_calls: null } }]);
        send([{ delta: {}, finish_reason: 'stop' }]);
        send([]);
        res.end('data: [DONE]\n\n');
    });
    const modelPort = await listen(api);
    t.after(() => {
        api.close();
        api.closeAllConnections();
    });
    const profile = path.join(root, 'data/default-user');
    const avatars = await initials(browser);
    fs.writeFileSync(path.join(root, 'default/content/user-default.png'), avatars.pop());
    const settings = JSON.parse(fs.readFileSync(path.join(root, 'default/content/settings.json')));
    Object.assign(settings, {
        firstRun: false,
        username: 'Alex',
        main_api: 'openai',
        active_character: 'Mira.png',
        currentVersion: '1.19.1',
    });
    Object.assign(settings.power_user, {
        auto_connect: true,
        timestamps_enabled: false,
        timestamp_model_icon: false,
        blur_tint_color: 'rgba(25, 31, 43, 1)',
        chat_tint_color: 'rgba(19, 24, 34, 1)',
        main_text_color: 'rgba(235, 240, 249, 1)',
    });
    Object.assign(settings.oai_settings, {
        chat_completion_source: 'custom',
        custom_url: 'http://127.0.0.1:' + modelPort + '/v1',
        custom_model: 'Local demo',
        stream_openai: stream,
    });
    fs.mkdirSync(path.join(profile, 'characters'), { recursive: true });
    fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify(settings));
    const { write } = await import(pathToFileURL(path.join(root, 'src/character-card-parser.js')));
    const chatFile = ([name, chat]) => path.join(profile, 'chats', name, chat + '.jsonl');
    for (const item of examples) {
        const [name, chat, first_mes] = item;
        const card = {
            name,
            chat,
            first_mes,
            description: distinctCards ? name + ' is the expedition guide.' : 'A friendly guide.',
            personality: '',
            scenario: '',
            mes_example: '',
        };
        const img = avatars.shift();
        fs.writeFileSync(
            path.join(profile, 'characters', name + '.png'),
            write(img, JSON.stringify({ ...card, data: card }))
        );
        fs.mkdirSync(path.dirname(chatFile(item)), { recursive: true });
        const rows = [
            { chat_metadata: { integrity: randomUUID() }, user_name: 'Alex', character_name: name },
            {
                name,
                is_user: false,
                is_system: false,
                send_date: new Date().toISOString(),
                mes: first_mes,
                extra: {},
            },
        ];
        if (unanswered)
            rows.push({
                name: 'Alex',
                is_user: true,
                is_system: false,
                mes: item[3],
                send_date: new Date().toISOString(),
                extra: { note: 'Keep my original user turn' },
            });
        fs.writeFileSync(chatFile(item), rows.map((row) => JSON.stringify(row)).join('\n'));
    }
    const probe = createServer();
    const port = await listen(probe);
    probe.close();
    const url = 'http://127.0.0.1:' + port;
    async function start(expectPlugin) {
        child = spawn(
            process.execPath,
            ['server.js', '--port', String(port), '--browserLaunchEnabled=false', '--listen=false'],
            { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] }
        );
        let log = '';
        for (const stream of [child.stdout, child.stderr])
            stream.on('data', (chunk) => {
                log += chunk;
            });
        await until(async () => {
            if (child.exitCode !== null) throw Error('Test server exited. ' + log.slice(-600));
            return (
                (!expectPlugin || log.includes(integrity ? '[chat-queue] Ready' : '[chat-queue] Disabled')) &&
                (await fetch(url)
                    .then((r) => r.ok)
                    .catch(() => false))
            );
        }, 'SillyTavern startup');
    }
    await start(!manager);
    return {
        root,
        stop,
        start,
        url,
        calls,
        probes: () => probes,
        async reconnect() {
            api.listen(modelPort, '127.0.0.1');
            await once(api, 'listening');
        },
        release: gate.resolve,
        rows: (item) =>
            fs
                .readFileSync(chatFile(item), 'utf8')
                .trimEnd()
                .split('\n')
                .map((line) => JSON.parse(line)),
    };
}
