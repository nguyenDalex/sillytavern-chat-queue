import * as ST from '/script.js';
import { group_activation_strategy as strategy, is_group_automode_enabled } from '/scripts/group-chats.js';
import { extractAllWords, shuffle } from '/scripts/utils.js';
import { el } from './dom.js';
import { naturalOrder, suggestedOrder } from './group-order.js';
import { chooseGroupReplies } from './group-options.js';

export const autoModeOn = () => is_group_automode_enabled;

export function turnOffAutoMode() {
    const toggle = document.getElementById('rm_group_automode');
    if (is_group_automode_enabled && toggle?.checked) toggle.click();
    if (is_group_automode_enabled) throw new Error('Uncheck Auto Mode in Character Management → Group Controls.');
}

export async function confirmAutoModeOff(c) {
    const note = el('div', '');
    note.append(
        el('h3', '', 'Auto Mode is on'),
        el(
            'p',
            '',
            'Auto Mode can change the conversation while a queued reply is being prepared. Turn it off to use the queue. Any reply in progress can finish.'
        )
    );
    const answer = await c.callGenericPopup(note, c.POPUP_TYPE.CONFIRM, '', {
        okButton: ST.isGenerating() ? 'Turn off Auto Mode' : 'Turn off and continue',
        cancelButton: 'Cancel',
    });
    if (answer !== c.POPUP_RESULT.AFFIRMATIVE || SillyTavern.getContext().groupId !== c.groupId) return false;
    turnOffAutoMode();
    if (ST.isGenerating()) throw new Error('Auto Mode is off. Let the current reply finish, then select Queue.');
    return true;
}

async function manual(c, members) {
    const form = el('div', 'cq-speakers');
    form.append(el('h3', '', 'Who should reply?'), el('p', '', 'Select speakers to reply in list order.'));
    const options = members.map(({ name }) => {
        const label = el('label', 'checkbox_label');
        const input = el('input', '');
        input.type = 'checkbox';
        label.append(input, el('span', '', name));
        form.append(label);
        return input;
    });
    const response = await c.callGenericPopup(form, c.POPUP_TYPE.CONFIRM, '', {
        okButton: 'Queue',
        cancelButton: 'Cancel',
    });
    if (response !== c.POPUP_RESULT.AFFIRMATIVE) return null;
    const selected = members.filter((_, i) => options[i].checked);
    if (!selected.length) throw new Error('Choose at least one speaker for a Manual group.');
    return selected;
}

export async function planGroup(c, raw, options) {
    if (is_group_automode_enabled) throw new Error('Turn off group Auto mode before queuing a message.');
    await c.unshallowGroupMembers(c.groupId);
    const group = c.groups.find((g) => g.id === c.groupId);
    if (!group) throw new Error('Reopen this group in SillyTavern.');
    const members = [...new Set(group.members)]
        .filter((avatar) => !group.disabled_members?.includes(avatar))
        .map((avatar) => c.characters.find((ch) => ch.avatar === avatar));
    if (!members.length || members.some((ch) => !ch?.name || ch.shallow))
        throw new Error('Check the group for missing characters and enable at least one speaker.');
    const activation = Number(group.activation_strategy ?? strategy.NATURAL);
    const tools = { words: extractAllWords, shuffle, defaultTalk: ST.talkativeness_default };
    if (options || !raw.trim()) {
        const mode = Object.keys(strategy)
            .find((key) => strategy[key] === activation)
            ?.toLowerCase();
        const automatic = suggestedOrder(members, c.chat, raw.trim(), mode, group.allow_self_responses, tools);
        const order =
            options || !automatic.length
                ? await chooseGroupReplies(members, automatic, Boolean(raw.trim()))
                : automatic.slice(0, 1);
        return order?.map(({ avatar, name }) => ({ avatar, name })) ?? null;
    }
    let selected;
    switch (activation) {
        case strategy.LIST:
            selected = members;
            break;
        case strategy.NATURAL:
            selected = naturalOrder(members, raw, tools);
            break;
        case strategy.POOLED:
            selected = [members[Math.floor(Math.random() * members.length)]];
            break;
        case strategy.MANUAL:
            selected = await manual(c, members);
            if (!selected) return null;
            break;
        default:
            throw new Error('Choose a supported group activation strategy.');
    }
    if (selected.length > 10) throw new Error('Choose up to 10 group speakers per turn.');
    return selected.map(({ avatar, name }) => ({ avatar, name }));
}

// In 1.19 a group dry run normally uses the first enabled card and clears
// name2. Character edit mode lets us select the card. The dry run checks the
// temporary last message's user flag immediately after clearing name2, before
// expanding card macros. Scope that restoration to our private draft only.
export async function asSpeaker(c, speaker, draft, build) {
    const previous = { id: ST.this_chid, name: ST.name2, menu: ST.menu_type };
    const index = c.characters.findIndex((ch) => ch.avatar === speaker.avatar && ch.name === speaker.name);
    if (index < 0) throw new Error('A group member changed. Reopen the group.');
    const current = () => SillyTavern.getContext().groupId === c.groupId && Number(ST.this_chid) === index;
    try {
        ST.setMenuType('character_edit');
        ST.setCharacterId(index);
        ST.setCharacterName(speaker.name);
        const payload = await build({
            ...draft,
            get is_user() {
                if (c.chat.at(-1) === this && !ST.name2 && current()) ST.setCharacterName(speaker.name);
                return draft.is_user;
            },
        });
        if (!current() || ST.name2 !== speaker.name)
            throw new Error('Could not prepare the selected group speaker. Reopen the group.');
        return { ...payload, char_name: speaker.name };
    } finally {
        if (SillyTavern.getContext().groupId === c.groupId) {
            ST.setCharacterId(previous.id);
            ST.setCharacterName(previous.name);
            ST.setMenuType(previous.menu);
        }
    }
}
