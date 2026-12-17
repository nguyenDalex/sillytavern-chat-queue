// The software keyboard on some mobile browsers sends beforeinput instead
// of a usable Enter keydown. Keep modified hardware keys and IME composition
// out of the queue, including the line break following Shift+Enter.
export function bindQueueInput(field, enabled, submit) {
    let composing = false;
    let nativeEnter = false;
    const eligible = () => enabled() && field.value.trim() && !field.value.trimStart().startsWith('/');
    const intercept = (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) submit();
    };
    field.addEventListener('compositionstart', () => {
        composing = true;
    });
    field.addEventListener('compositionend', () => {
        composing = false;
    });
    field.addEventListener('blur', () => {
        nativeEnter = composing = false;
    });
    field.addEventListener(
        'keydown',
        (event) => {
            nativeEnter = false;
            if (event.key !== 'Enter') return;
            nativeEnter = Boolean(
                event.shiftKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.altKey ||
                event.isComposing ||
                composing ||
                event.defaultPrevented
            );
            if (nativeEnter || !eligible()) return;
            intercept(event);
        },
        true
    );
    field.addEventListener('keyup', () => {
        nativeEnter = false;
    });
    field.addEventListener(
        'beforeinput',
        (event) => {
            if (!['insertLineBreak', 'insertParagraph'].includes(event.inputType)) return;
            if (
                !nativeEnter &&
                event.cancelable &&
                !event.defaultPrevented &&
                !event.isComposing &&
                !composing &&
                eligible()
            ) {
                intercept(event);
            }
        },
        true
    );
}

// randomUUID is unavailable over plain HTTP on a LAN. getRandomValues is
// available there and still supplies cryptographically random bytes.
export function requestId(source = crypto) {
    if (source.randomUUID) return source.randomUUID();
    const bytes = source.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return Array.from(
        bytes,
        (b, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0')
    ).join('');
}
