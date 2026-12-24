const scriptArguments = new Set(['_scope', '_parserFlags', '_abortController', '_debugController', '_hasUnnamedArgument']);

// STscript resolves variables and pipes before calling us. Only pass a plain
// message or an existing chat target into the same path as the Queue button.
function message(value) {
    if (typeof value !== 'string' || !value.trim() || value.trimStart().startsWith('/'))
        throw new Error('Provide a plain text message for /chatqueue-send.');
    return value.trim();
}

function extras(value) {
    if (value === undefined) return 0;
    if (typeof value !== 'string' || !/^[0-9]$/.test(value))
        throw new Error('Use swipes=0 through swipes=9 for extra swipes.');
    return Number(value);
}

export function registerQueueCommands(st, handlers) {
    const {
        SlashCommandParser: parser,
        SlashCommand,
        SlashCommandArgument,
        SlashCommandNamedArgument,
        ARGUMENT_TYPE: type,
    } = st;
    if (!parser || !SlashCommand) return;

    function add(name, helpString, run, options = {}) {
        // SillyTavern accepts duplicate names, including other extensions' aliases.
        if (Object.hasOwn(parser.commands, name)) return;
        const callback = async (args = {}, value) => {
            const controller = args._abortController;
            if (controller != null && (!controller.signal || typeof controller.abort !== 'function'))
                throw new Error('Invalid STscript controller.');
            try {
                if (controller?.signal.aborted) return '';
                const unknown = Object.keys(args).some(
                    (key) => !scriptArguments.has(key) && !options.namedArgumentList?.some((arg) => arg.name === key)
                );
                if (unknown || (name !== 'chatqueue' && !options.unnamedArgumentList && value))
                    throw new Error('Check the arguments for /' + name + ' in /help slash.');
                return (await run(args, value, controller?.signal)) ?? '';
            } catch (error) {
                // Stop subsequent commands without repeating the script or its text in a toast.
                handlers.warn(error);
                controller?.abort('Chat Queue command failed.', true);
                return '';
            }
        };
        parser.addCommandObject(SlashCommand.fromProps({ name, helpString, callback, ...options }));
    }

    add('chatqueue', 'Open the chat queue.', handlers.open);
    if (!SlashCommandArgument || !SlashCommandNamedArgument || !type) return;
    const swipes = SlashCommandNamedArgument.fromProps({
        name: 'swipes',
        description: 'Extra swipes after the first reply, from 0 to 9. Character chats only.',
        typeList: [type.NUMBER],
        defaultValue: '0',
    });
    const argument = (description, kind) =>
        SlashCommandArgument.fromProps({ description, typeList: [kind], isRequired: true });

    add(
        'chatqueue-send',
        'Queue a message in the current character or group chat. Accepts text from a pipe.',
        (args, value, signal) => handlers.submit('send', message(value), extras(args.swipes), signal),
        { namedArgumentList: [swipes], unnamedArgumentList: [argument('Message', type.STRING)] }
    );
    add(
        'chatqueue-reply',
        'Answer the last saved user message or continue a group without sending a new message.',
        (args, _, signal) => handlers.submit('reply', '', extras(args.swipes), signal),
        { namedArgumentList: [swipes] }
    );
    add(
        'chatqueue-swipes',
        'Add swipes to the last saved character reply.',
        (_, value, signal) => {
            if (typeof value !== 'string' || !/^(?:[1-9]|10)$/.test(value.trim()))
                throw new Error('Choose 1 to 10 swipes for the last character reply.');
            return handlers.submit('swipe', '', Number(value), signal);
        },
        { unnamedArgumentList: [argument('Number of new swipes, 1 to 10', type.NUMBER)] }
    );
    add('chatqueue-pause', 'Pause after the current generation. Keep any scheduled start.', (_, __, signal) =>
        handlers.control('pause', signal)
    );
    add('chatqueue-resume', 'Start the queue now and clear any scheduled start.', (_, __, signal) =>
        handlers.control('resume', signal)
    );
    add(
        'chatqueue-status',
        'Show queue progress and return counts without chat names or messages.',
        async () => {
            const { summary, paused, waiting, running, needs, unread } = await handlers.control('status');
            handlers.info(summary);
            return JSON.stringify({ paused, waiting, active: running, needsReview: needs.length, unread });
        },
        { returns: 'Queue status as JSON' }
    );
}
