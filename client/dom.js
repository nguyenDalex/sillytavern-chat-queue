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

export function selectField(title, entries, selected) {
    const label = el('label', 'cq-field');
    const select = el('select', 'cq-input');
    select.setAttribute('aria-label', title);
    for (const [value, text] of entries) select.add(new Option(text, String(value)));
    if (selected !== undefined) select.value = String(selected);
    label.append(el('span', 'cq-field-label', title), select);
    return { label, select };
}

// A new turn counts the first response in the total. A swipe-only job doesn't.
export function swipeField(selected, minimum = 1, includesFirst = false) {
    const entries = [];
    for (let total = minimum; total <= 10; total++) {
        const extra = includesFirst ? total - 1 : total;
        entries.push([total, extra + (extra === 1 ? ' extra swipe' : ' extra swipes')]);
    }
    return selectField('Extra swipes', entries, selected);
}
