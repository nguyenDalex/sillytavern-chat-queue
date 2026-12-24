// Save the relative position so the button stays reachable after rotation or
// when a phone's keyboard reduces the usable part of the screen.
const key = 'chat-queue.floating.v1';
const initial = { x: 1, y: 0.36 };
const clamp = (value) => Math.min(1, Math.max(0, value));

function load() {
    try {
        const saved = JSON.parse(localStorage.getItem(key));
        if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y))
            return { x: clamp(saved.x), y: clamp(saved.y) };
    } catch {
        // A corrupt or inaccessible preference must not block the queue.
    }
    return initial;
}

export function floatingBadge(slot, badge, onMove) {
    let point = load();
    let drag;
    let suppressClick = false;
    const active = () => slot.dataset.placement === 'floating';

    function bounds() {
        const v = window.visualViewport;
        const margin = 14;
        return {
            left: (v?.offsetLeft ?? 0) + margin,
            top: (v?.offsetTop ?? 0) + margin,
            width: Math.max(1, (v?.width ?? innerWidth) - slot.offsetWidth - 2 * margin),
            height: Math.max(1, (v?.height ?? innerHeight) - slot.offsetHeight - 2 * margin),
        };
    }
    function position() {
        const area = bounds();
        slot.style.left = Math.round(area.left + point.x * area.width) + 'px';
        slot.style.top = Math.round(area.top + point.y * area.height) + 'px';
        onMove();
    }
    function save() {
        try {
            localStorage.setItem(key, JSON.stringify(point));
        } catch {
            // Session only.
        }
    }
    function move(start, dx, dy) {
        const { width, height } = bounds();
        point = { x: clamp(start.x + dx / width), y: clamp(start.y + dy / height) };
        position();
    }

    badge.addEventListener('pointerdown', (event) => {
        suppressClick = false;
        if (!active() || !event.isPrimary || event.button !== 0) return;
        badge.setPointerCapture(event.pointerId);
        drag = { id: event.pointerId, start: point, x: event.clientX, y: event.clientY };
    });
    badge.addEventListener('pointermove', (event) => {
        if (drag?.id !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!suppressClick && Math.hypot(dx, dy) < 6) return;
        suppressClick = true;
        move(drag.start, dx, dy);
    });
    function finish(event) {
        if (drag?.id !== event.pointerId) return;
        if (suppressClick) save();
        drag = null;
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) badge.addEventListener(type, finish);
    badge.addEventListener(
        'click',
        (event) => {
            if (suppressClick && event.detail) event.stopImmediatePropagation();
            suppressClick = false;
        },
        true
    );
    badge.addEventListener('keydown', (event) => {
        const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
        if (!active() || !Object.hasOwn(delta, event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        move(point, ...delta[event.key]);
        save();
    });

    return {
        position,
        reset() {
            point = initial;
            save();
            if (active()) position();
        },
    };
}
