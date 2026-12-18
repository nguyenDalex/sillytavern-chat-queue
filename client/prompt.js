// SillyTavern expands greeting macros in place, even in a dry run. Use a
// temporary greeting and clean up only our own messages in the original chat.
export async function capturePrompt(context, draft) {
    const { chat, eventSource, eventTypes } = context;
    const event = eventTypes.GENERATE_AFTER_DATA;
    const greeting = chat[0];
    const temporary = greeting && !greeting.is_user && { ...greeting };
    // In swipe mode SillyTavern removes the final assistant turn from the
    // prompt itself. The current selection and composer stay untouched.
    const expected = draft ?? chat.at(-1);
    let prompt;
    const capture = (data, dry) => {
        if (dry && chat.at(-1) === expected) prompt = data.prompt;
    };
    eventSource.on(event, capture);
    try {
        if (temporary) chat[0] = temporary;
        if (draft) chat.push(draft);
        // A saved user turn is already in context. Keep it exactly once.
        await context.generate(draft || expected?.is_user ? 'normal' : 'swipe', {}, true);
        return prompt;
    } finally {
        eventSource.removeListener(event, capture);
        const index = draft ? chat.indexOf(draft) : -1;
        if (index !== -1) chat.splice(index, 1);
        if (temporary && chat[0] === temporary) chat[0] = greeting;
    }
}
