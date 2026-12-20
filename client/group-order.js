// SillyTavern 1.19 keeps its activation helpers private. A queued turn always
// starts with user input, so pooled order starts fresh and mentions can select
// the previous speaker. Freeze the selection before accepting the job.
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
