import { el, icon } from './dom.js';

let nextId = 0;

// Keep the list in the dialog's DOM, above its scrolling panels.
function place(trigger, list) {
    const rect = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const left = viewport?.offsetLeft ?? 0;
    const width = (viewport?.width ?? window.innerWidth) - 16;
    const above = rect.top - top - 13;
    const below = top + (viewport?.height ?? window.innerHeight) - rect.bottom - 13;
    list.style.width = Math.min(width, rect.width) + 'px';
    const up = below < Math.min(list.scrollHeight + 2, 284) && above > below;
    list.style.maxHeight = Math.min(284, up ? above : below) + 'px';
    list.style.left = Math.max(left + 8, Math.min(rect.left, left + 8 + width - rect.width)) + 'px';
    list.style.top = (up ? rect.top - list.offsetHeight - 5 : rect.bottom + 5) + 'px';
}

export function selectField(title, entries, selected) {
    const id = 'cq-select-' + ++nextId;
    const label = el('div', 'cq-field');
    const caption = el('label', 'cq-field-label', title);
    caption.htmlFor = id;
    const select = el('button', 'cq-input cq-select');
    select.type = 'button';
    select.id = id;
    select.setAttribute('role', 'combobox');
    select.setAttribute('aria-expanded', 'false');
    select.setAttribute('aria-controls', id + '-list');
    const text = el('span', '');
    select.append(text, icon('chevron-down'));
    const list = el('div', 'cq-select-list');
    list.id = id + '-list';
    list.hidden = true;
    list.setAttribute('popover', 'manual');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', title + ' choices');
    label.append(caption, select, list);

    const options = entries.map(([value, name], index) => {
        const item = el('div', 'cq-select-option', name);
        item.id = id + '-' + index;
        item.dataset.value = String(value);
        item.setAttribute('role', 'option');
        item.append(icon('check'));
        item.onclick = () => commit(index);
        list.append(item);
        return item;
    });
    let active;
    let listeners;
    let search = '';
    let lastKey = 0;

    // Programmatic updates (including cancelled retention changes) are silent.
    function setValue(value) {
        const current = options.find((item) => item.dataset.value === String(value));
        if (!current) return;
        select.value = current.dataset.value;
        text.textContent = current.textContent;
        for (const item of options) item.setAttribute('aria-selected', String(item === current));
    }
    setValue(selected);
    if (!select.value) setValue(entries[0][0]);

    function highlight(index) {
        options[active]?.classList.remove('cq-highlight');
        active = index;
        const item = options[index];
        item.classList.add('cq-highlight');
        select.setAttribute('aria-activedescendant', item.id);
        const offset = item.offsetTop - list.scrollTop;
        if (offset < 4) list.scrollTop = item.offsetTop - 4;
        else if (offset + item.offsetHeight > list.clientHeight - 4)
            list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight + 4;
    }

    function close() {
        listeners?.abort();
        listeners = undefined;
        search = '';
        select.setAttribute('aria-expanded', 'false');
        select.removeAttribute('aria-activedescendant');
        if (list.isConnected) list.hidePopover?.();
        list.hidden = true;
    }

    function commit(index) {
        close();
        select.focus({ preventScroll: true });
        if (select.disabled || options[index].dataset.value === select.value) return;
        setValue(options[index].dataset.value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function open() {
        select.focus({ preventScroll: true });
        list.hidden = false;
        list.showPopover?.();
        select.setAttribute('aria-expanded', 'true');
        const position = () => place(select, list);
        position();
        highlight(options.findIndex((item) => item.dataset.value === select.value));
        listeners = new AbortController();
        const { signal } = listeners;
        const outside = (event) => {
            if (!label.contains(event.target)) close();
        };
        document.addEventListener('pointerdown', outside, { capture: true, signal });
        document.addEventListener('focusin', outside, { signal });
        document.addEventListener(
            'scroll',
            (event) => {
                if (event.target.contains(select)) close();
            },
            { capture: true, signal }
        );
        window.addEventListener('resize', position, { signal });
        window.visualViewport?.addEventListener('resize', position, { signal });
        window.visualViewport?.addEventListener('scroll', position, { signal });
        const dialog = select.closest('dialog');
        dialog.addEventListener('close', close, { signal });
        dialog.addEventListener(
            'cancel',
            (event) => {
                event.preventDefault();
                close();
            },
            { signal }
        );
    }

    // Keep focus on the trigger. Only explicit selection can change retention.
    list.onmousedown = (event) => event.preventDefault();
    select.onclick = () => (list.hidden ? open() : close());
    select.onkeydown = (event) => {
        const { key } = event;
        if (event.isComposing || event.ctrlKey || event.metaKey) return;
        if (key === 'Tab') {
            if (!list.hidden) close();
            return;
        }
        if (key === 'Escape' && list.hidden) return;
        const typing = key.length === 1 && key !== ' ' && !event.altKey;
        if (!typing && !['Escape', 'Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (key === 'Escape') return close();
        if (key === 'Enter' || key === ' ') {
            if (event.repeat) return;
            if (list.hidden) open();
            else commit(active);
            return;
        }
        if (list.hidden) open();
        if (typing) {
            const now = performance.now();
            search = (now - lastKey > 650 ? '' : search) + key.toLowerCase();
            lastKey = now;
            const index = options.findIndex((item) => item.textContent.toLowerCase().startsWith(search));
            if (index !== -1) highlight(index);
        } else if (key === 'Home') highlight(0);
        else if (key === 'End') highlight(options.length - 1);
        else highlight(Math.max(0, Math.min(options.length - 1, active + (key === 'ArrowDown' ? 1 : -1))));
    };
    return { label, select, setValue };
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
