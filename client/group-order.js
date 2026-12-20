// SillyTavern 1.19 keeps its activation helpers private. Match its mention
// priority, talkativeness rolls and fallback when nobody opts in.
export function naturalOrder(members, input, { words, shuffle, defaultTalk, random = Math.random }) {
    const chosen = new Set();
    const names = members.map((member) => words(member.name));
    for (const word of words(input)) {
        const index = names.findIndex((name) => name.includes(word));
        if (index !== -1) chosen.add(members[index]);
    }
    const chatty = [];
    for (const member of shuffle([...members])) {
        const value = Number(member.talkativeness);
        const talk = Number.isNaN(value) ? defaultTalk : value;
        if (talk >= random()) chosen.add(member);
        if (talk > 0) chatty.push(member);
    }
    if (!chosen.size) {
        const pool = chatty.length ? chatty : members;
        chosen.add(pool[Math.floor(random() * pool.length)]);
    }
    return Array.from(chosen);
}

export function repeatOrder(members, count) {
    if (!members.length) return [];
    return Array.from({ length: count }, (_, i) => members[i % members.length]);
}

// Freeze a bounded sequence while the chat is open. Future replies are
// unknown, so only the first selection can use mentions from the last turn.
export function suggestedOrder(members, history, input, mode, allowSelf, tools) {
    if (!members.length) throw new Error('Enable a group member first.');
    const last = history.at(-1);
    const previous = !input && !last?.is_user ? last?.original_avatar : undefined;
    const others = (avatar) => members.filter((m) => m.avatar !== avatar);
    switch (mode) {
        case 'list': {
            const start = members.findIndex((member) => member.avatar === previous) + 1;
            return repeatOrder([...members.slice(start), ...members.slice(0, start)], 10);
        }
        case 'pooled': {
            const used = new Set();
            if (!input) {
                for (let i = history.length - 1; i >= 0 && !history[i].is_user; i--) {
                    if (!history[i].is_system) used.add(history[i].original_avatar);
                }
            }
            const order = tools.shuffle(members.filter((m) => !used.has(m.avatar)));
            while (order.length < 10) {
                const pool = tools.shuffle([...members]);
                const prior = order.at(-1)?.avatar ?? previous;
                if (pool.length > 1 && pool[0].avatar === prior) pool.push(pool.shift());
                order.push(...pool);
            }
            return order.slice(0, 10);
        }
        case 'natural': {
            const order = [];
            while (order.length < 10) {
                const prior = order.at(-1)?.avatar ?? previous;
                const pool = allowSelf || members.length === 1 ? members : others(prior);
                order.push(...naturalOrder(pool, order.length ? '' : input || last?.mes || '', tools));
            }
            return order.slice(0, 10);
        }
        case 'manual':
            return [];
        default:
            throw new Error('Choose a supported group activation strategy.');
    }
}
