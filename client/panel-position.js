const gap = 8;
const shortHeight = 370;

// Pick the available space first. The panel's actual height depends on that
// limit, so resolve its top edge only after the browser lays out the list.
export function panelBounds(viewport, width, anchor, vertical = false) {
    const left = (viewport.offsetLeft ?? 0) + gap;
    const top = (viewport.offsetTop ?? 0) + gap;
    const right = left + Math.max(0, viewport.width - 2 * gap);
    const bottom = top + Math.max(0, viewport.height - 2 * gap);
    const centered = (x = (left + right - width) / 2, y = (top + bottom) / 2) => ({
        left: x,
        available: bottom - top,
        top: (height) => Math.max(top, Math.min(y - height / 2, bottom - height)),
    });

    if (!anchor?.width || !anchor.height) return centered();
    if (anchor.right <= left || anchor.left >= right || anchor.bottom <= top || anchor.top >= bottom)
        return centered();

    const above = anchor.top - gap - top;
    const below = bottom - anchor.bottom - gap;
    const available = Math.max(above, below);
    // A theme can turn the entire toolbar into a vertical rail.
    if (vertical || available < shortHeight) {
        const before = anchor.left - gap - left;
        const after = right - anchor.right - gap;
        if (Math.max(before, after) >= width) {
            const x = after >= before ? anchor.right + gap : anchor.left - gap - width;
            return centered(x, (anchor.top + anchor.bottom) / 2);
        }
    }
    // Leave room for at least the header, one row and a scroll target.
    if (available < 180) return centered();
    return {
        left: Math.max(left, Math.min(anchor.right + 5 - width, right - width)),
        available,
        top: (height) => (below >= above ? anchor.bottom + gap : anchor.top - gap - height),
    };
}

export function positionPanel(panel, anchor) {
    if (panel.hidden) return;
    const viewport = window.visualViewport ?? { width: window.innerWidth, height: window.innerHeight };
    panel.style.maxWidth = Math.max(0, viewport.width - 2 * gap) + 'px';
    const bar = anchor?.closest('#top-settings-holder');
    const vertical = bar && bar.clientHeight > bar.clientWidth;
    const width = panel.getBoundingClientRect().width;
    const bounds = panelBounds(viewport, width, anchor?.getBoundingClientRect(), vertical);
    panel.classList.toggle('cq-short', bounds.available < shortHeight);
    panel.style.setProperty('--cq-available', bounds.available + 'px');
    panel.style.left = bounds.left + 'px';
    panel.style.top = bounds.top(panel.getBoundingClientRect().height) + 'px';
}
