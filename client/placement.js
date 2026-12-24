import { floatingBadge } from './floating.js';

const preference = 'chat-queue.placement.v1';
const choices = ['auto', 'toolbar', 'chat', 'composer', 'floating'];
const changes = new EventTarget();
let placement = 'auto';
try {
    const saved = localStorage.getItem(preference);
    if (choices.includes(saved)) placement = saved;
} catch {
    // Storage may be unavailable in private browsing.
}

export const getPlacement = () => placement;
export const resetFloatingPosition = () => changes.dispatchEvent(new Event('reset'));

export function setPlacement(value) {
    if (!choices.includes(value)) return;
    placement = value;
    try {
        localStorage.setItem(preference, placement);
    } catch {
        // Session only.
    }
    changes.dispatchEvent(new Event('change'));
}

// Measure the actual toolbar, including vertical themes. Avoid hit testing
// through temporary overlays such as the Options dialog or a native drawer.
function fits(host, badge) {
    const area = host.getBoundingClientRect();
    const rect = badge.getBoundingClientRect();
    // Allow a few pixels for borders and rounding at non-integer zoom.
    return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.top >= Math.max(-1, area.top - 3) &&
        rect.bottom <= Math.min(innerHeight + 1, area.bottom + 3) &&
        rect.left >= Math.max(-1, area.left - 3) &&
        rect.right <= Math.min(innerWidth + 1, area.right + 3)
    );
}

export function placeIndicator(slot, badge, onMove) {
    const floating = floatingBadge(slot, badge, onMove);
    const toolbar = () => document.getElementById('top-settings-holder');
    let frame;
    function mount(mode, host, before = null) {
        if (slot.dataset.placement === mode && slot.parentNode === host) return;
        slot.dataset.placement = mode;
        slot.classList.toggle('drawer', mode === 'toolbar');
        slot.style.removeProperty('left');
        slot.style.removeProperty('top');
        host.insertBefore(slot, before);
    }
    function tryHost(mode, host) {
        if (!host) return false;
        const style = getComputedStyle(host);
        const hidden =
            !host.clientHeight ||
            !host.clientWidth ||
            style.visibility !== 'visible' ||
            style.opacity === '0' ||
            style.pointerEvents === 'none';
        // A pinned toolbar follows the theme's intentional hide/reveal gesture.
        // An offscreen last item in an otherwise visible rail still needs a fallback.
        if (hidden && placement !== 'toolbar') return false;
        const title = host.querySelector(':scope > #extensionTopBarChatName');
        mount(mode, host, mode === 'composer' ? host.firstChild : title);
        if (hidden) return true;
        const button = getComputedStyle(badge);
        return button.visibility === 'visible' && button.pointerEvents !== 'none' && fits(host, badge);
    }
    function layout() {
        frame = null;
        if (placement === 'chat' && tryHost('chat', document.getElementById('extensionTopBar'))) return onMove();
        if (placement === 'composer' && tryHost('composer', document.getElementById('send_form'))) return onMove();
        if (placement !== 'floating' && tryHost('toolbar', toolbar())) return onMove();
        mount('floating', document.body);
        floating.position();
    }
    function schedule() {
        if (!frame) frame = requestAnimationFrame(layout);
    }

    changes.addEventListener('change', layout);
    changes.addEventListener('reset', floating.reset);
    layout();

    // Watch only the hosts that can move our control. The chat transcript
    // changes continuously during streaming and must not trigger relayout.
    const hosts = ['extensionTopBar', 'top-settings-holder', 'send_form'];
    const mutations = new MutationObserver((records) => {
        for (const record of records) {
            if (record.type === 'attributes' || record.target === document.head) return schedule();
            for (const node of [...record.addedNodes, ...record.removedNodes]) {
                if (hosts.includes(node.id)) {
                    observeHosts();
                    return schedule();
                }
            }
        }
    });
    const sizes = new ResizeObserver(schedule);
    function observeHosts() {
        mutations.disconnect();
        sizes.disconnect();
        const attrs = { attributes: true, attributeFilter: ['class', 'style', 'hidden'] };
        mutations.observe(document.documentElement, attrs);
        mutations.observe(document.head, { childList: true });
        for (const node of [
            document.body,
            document.getElementById('sheld'),
            document.getElementById('form_sheld'),
        ]) {
            if (node) mutations.observe(node, { ...attrs, childList: true });
        }
        for (const id of hosts) {
            const host = document.getElementById(id);
            if (!host) continue;
            mutations.observe(host, attrs);
            sizes.observe(host);
        }
    }
    observeHosts();
    document.addEventListener('transitionend', (event) => {
        if (hosts.includes(event.target.id)) schedule();
    });
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
}
