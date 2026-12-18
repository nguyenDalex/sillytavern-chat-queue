export const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
};
export const icon = (name) => {
    const i = el('i', 'fa-solid fa-' + name);
    i.setAttribute('aria-hidden', 'true');
    return i;
};
export function button(cls, title, glyph, text) {
    const b = el('button', cls);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    if (glyph) b.append(icon(glyph));
    if (text) b.append(text);
    return b;
}

export function actionButton(text, { title = text, glyph, variant = 'secondary' } = {}) {
    const action = button('cq-control', title, glyph, text);
    action.dataset.variant = variant;
    return action;
}

export function iconButton(title, glyph) {
    return button('cq-icon', title, glyph);
}

export function formActions(text, { cancelTitle = 'Cancel', glyph } = {}) {
    const actions = el('div', 'cq-edit-actions');
    const cancel = actionButton('Cancel', { title: cancelTitle });
    const save = actionButton(text, { variant: 'primary', glyph });
    actions.append(cancel, save);
    return { actions, cancel, save };
}
