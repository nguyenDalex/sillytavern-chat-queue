// SillyTavern expands greeting macros in place, even in a dry run. Use a
// temporary greeting and clean up only our own messages in the original chat.
export async function capturePrompt(context, draft) {
    const { chat, eventSource, eventTypes } = context;
    const event = eventTypes.GENERATE_AFTER_DATA;
    const greeting = chat[0];
    const temporary = greeting && { ...greeting };
    let prompt;
    const capture = (data, dry) => {
        if (dry && chat.at(-1) === draft) prompt = data.prompt;
    };
    eventSource.on(event, capture);
    try {
        if (temporary) chat[0] = temporary;
        chat.push(draft);
        await context.generate('normal', {}, true);
        return prompt;
    } finally {
        eventSource.removeListener(event, capture);
        const index = chat.indexOf(draft);
        if (index !== -1) chat.splice(index, 1);
        if (temporary && chat[0] === temporary) chat[0] = greeting;
    }
}
