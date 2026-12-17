import { el } from './dom.js';

// Outside the scrollable list so the first and last rows cannot clip the hint.
export function bindTooltips(panel) {
    const tip = el('div', 'cq-tooltip');
    tip.id = 'cq-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.append(tip);
    let anchor;
    function hide() {
        anchor?.removeAttribute('aria-describedby');
        anchor = null;
        tip.hidden = true;
    }
    function show(target) {
        hide();
        anchor = target;
        tip.textContent = target.dataset.tip;
        tip.hidden = false;
        target.setAttribute('aria-describedby', tip.id);
        const rect = target.getBoundingClientRect();
        const x = rect.left + (rect.width - tip.offsetWidth) / 2;
        tip.style.left = Math.max(8, Math.min(x, innerWidth - tip.offsetWidth - 8)) + 'px';
        const above = rect.top - tip.offsetHeight - 5;
        tip.style.top = (above >= 8 ? above : rect.bottom + 5) + 'px';
    }
    panel.addEventListener('pointerover', (e) => {
        const target = e.target.closest('[data-tip]');
        if (target && e.pointerType !== 'touch') show(target);
    });
    panel.addEventListener('pointerout', (e) => {
        if (e.pointerType !== 'touch' && anchor && !anchor.contains(e.relatedTarget)) hide();
    });
    panel.addEventListener('focusin', (e) => {
        if (e.target.matches('[data-tip]:focus-visible')) show(e.target);
    });
    panel.addEventListener('focusout', hide);
    panel.addEventListener('click', (e) => {
        const target = e.target.closest('[data-tip]');
        if (target && !target.dataset.key) {
            if (target === anchor && e.pointerType === 'touch') hide();
            else show(target);
        }
    });
    document.addEventListener(
        'pointerdown',
        (e) => {
            if (anchor && !anchor.contains(e.target)) hide();
        },
        true
    );
    document.addEventListener(
        'keydown',
        (e) => {
            if (anchor && e.key === 'Escape') {
                e.stopImmediatePropagation();
                e.preventDefault();
                hide();
            }
        },
        true
    );
    panel.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return hide;
}
