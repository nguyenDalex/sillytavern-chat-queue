// Pointer capture keeps a drag on the grip, while the rest of the list
// stays available for touch scrolling. The server validates the original
// order in one transaction so a generation starting mid-drag cannot be moved.
export function bindReordering(panel, list, onMove) {
    let drag;
    let frame;
    function clearTarget() {
        drag.target?.classList.remove('cq-before', 'cq-after');
        drag.target = null;
    }
    function preview() {
        const d = drag;
        if (!d?.moved) return;
        const rect = d.scroller.getBoundingClientRect();
        clearTarget();
        if (d.x < rect.left - 16 || d.x > rect.right + 16 || d.y < rect.top - 20 || d.y > rect.bottom + 20) return;
        const row = d.rows.find((r) => {
            const bounds = r.getBoundingClientRect();
            return d.y >= bounds.top && d.y < bounds.bottom;
        });
        if (row && row !== d.source) {
            d.target = row;
            row.classList.add(d.rows.indexOf(row) < d.rows.indexOf(d.source) ? 'cq-before' : 'cq-after');
        }
        const amount = d.y < rect.top + 34 ? -8 : d.y > rect.bottom - 34 ? 8 : 0;
        if (amount && !frame) {
            frame = requestAnimationFrame(() => {
                frame = null;
                if (drag !== d) return;
                const top = d.scroller.scrollTop;
                d.scroller.scrollTop += amount;
                if (top !== d.scroller.scrollTop) preview();
            });
        }
    }
    function finish(apply) {
        if (!drag) return;
        const { source, grip, target, rows, pointerId } = drag;
        clearTarget();
        cancelAnimationFrame(frame);
        frame = null;
        drag = null;
        source.classList.remove('cq-dragging');
        if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId);
        if (apply && target)
            onMove(
                source.dataset.id,
                target.dataset.id,
                rows.map((row) => row.dataset.id)
            );
    }
    list.addEventListener('pointerdown', (e) => {
        const grip = e.target.closest('.cq-grip');
        if (!grip || drag || !e.isPrimary || e.button !== 0) return;
        e.preventDefault();
        grip.setPointerCapture(e.pointerId);
        drag = {
            grip,
            pointerId: e.pointerId,
            source: grip.closest('.cq-waiting'),
            rows: [...list.querySelectorAll('.cq-waiting')],
            scroller: panel.classList.contains('cq-short') ? panel : list,
            startX: e.clientX,
            startY: e.clientY,
        };
    });
    list.addEventListener('pointermove', (e) => {
        if (drag?.pointerId !== e.pointerId) return;
        if (!drag.moved && Math.hypot(e.clientY - drag.startY, e.clientX - drag.startX) < 4) return;
        drag.moved = true;
        drag.source.classList.add('cq-dragging');
        drag.x = e.clientX;
        drag.y = e.clientY;
        preview();
    });
    list.addEventListener('pointerup', (e) => {
        if (e.pointerId !== drag?.pointerId) return;
        if (drag.moved) {
            drag.x = e.clientX;
            drag.y = e.clientY;
            preview();
        }
        finish(true);
    });
    for (const type of ['pointercancel', 'lostpointercapture'])
        list.addEventListener(type, (e) => {
            if (drag?.pointerId === e.pointerId) finish(false);
        });
    window.addEventListener('blur', () => finish(false));
    return () => finish(false);
}
