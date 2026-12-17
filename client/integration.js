import * as ST from '../../../../script.js';
import { hasPendingFileAttachment } from '../../../chats.js';
import { getRegexedString, regex_placement } from '../../regex/engine.js';
import { createGenerationParameters, getChatCompletionModel } from '../../../openai.js';
import { requestId } from './input.js';
import { sameChat } from './state.js';
import { capturePrompt } from './prompt.js';

export const context = () => SillyTavern.getContext();
export const composer = () => document.getElementById('send_textarea');
export function active() {
    const c = context();
    const char = c.characters[c.characterId];
    if (c.groupId || !char?.avatar || !c.chatId) return null;
    return { avatar: char.avatar, chat: c.chatId, label: c.name2, integrity: c.chatMetadata.integrity };
}
const matches = (job) => sameChat(job, active());
export function supportsQueue(c = context()) {
    return c.mainApi === 'openai' && c.chatCompletionSettings.chat_completion_source === 'custom';
}
const view = (c) => ({
    integrity: c.chatMetadata.integrity,
    history: c.chat.map((m) => [m.is_user, m.name, m.mes, m.swipe_id ?? null]),
});
const occupied = () => ST.isGenerating() || ST.isChatSaving || !!document.querySelector('#chat .edit_textarea');
const edited = () => occupied() || hasPendingFileAttachment();

export function canQueueWithEnter() {
    const c = context();
    return Boolean(
        active() &&
        supportsQueue(c) &&
        !hasPendingFileAttachment() &&
        !ST.isGenerating() &&
        !document.querySelector('dialog[open], #form_sheld.isExecutingCommandsFromChatInput, #chat .edit_textarea')
    );
}

export async function request(route, body = {}) {
    const res = await fetch('/api/plugins/chat-queue/' + route, {
        method: 'POST',
        cache: 'no-store',
        headers: context().getRequestHeaders(),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result) throw new Error(result?.error || 'Queue unavailable. Check the server plugin.');
    return result;
}

let preparing = false;
let lastAttempt;
export async function enqueue() {
    const c = context();
    const target = active();
    const field = composer();
    const raw = field.value;
    if (!target) throw new Error('Open a saved character chat first.');
    if (!raw.trim()) throw new Error('Type a message first.');
    if (preparing || edited())
        throw new Error('Finish editing, saving or generating, and remove any attachments first.');
    if (raw.trimStart().startsWith('/')) throw new Error('Send commands with the normal Send button.');
    if (!supportsQueue(c)) {
        throw new Error('Choose your local Custom Chat Completion connection.');
    }
    const settings = structuredClone(c.chatCompletionSettings);
    const model = getChatCompletionModel(settings);
    const key = JSON.stringify([target, raw, model, settings.custom_url]);
    const id = lastAttempt?.key === key ? lastAttempt.id : requestId();
    const message = c.substituteParams(getRegexedString(raw.trim(), regex_placement.USER_INPUT));
    const persona =
        ST.user_avatar in c.powerUserSettings.personas ? c.getThumbnailUrl('persona', ST.user_avatar) : undefined;
    const draft = {
        name: c.name1,
        mes: message,
        is_user: true,
        is_system: false,
        send_date: new Date().toISOString(),
        extra: { cq_draft: id },
        force_avatar: persona,
    };
    const initialView = view(c);
    const assertCurrent = () => {
        if (
            !matches(target) ||
            target.integrity !== active().integrity ||
            composer().value !== raw ||
            occupied() ||
            c.chat !== context().chat ||
            JSON.stringify(view(context())) !== JSON.stringify(initialView)
        ) {
            throw new Error('The chat changed. Check your message and retry.');
        }
    };

    // While preparing, isolate the temporary turn from user input and normal
    // saves. The server also refuses a native save carrying this draft marker.
    const wait = document.createElement('dialog');
    wait.className = 'cq-wait';
    wait.textContent = 'Preparing message…';
    wait.oncancel = (e) => e.preventDefault();
    document.body.append(wait);
    wait.showModal();
    preparing = true;
    try {
        const { revision } = await request('anchor', { ...target, view: initialView });
        assertCurrent();
        const prompt = await capturePrompt(c, draft);
        assertCurrent();
        if (
            !Array.isArray(prompt) ||
            !prompt.some((m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes(message))
        ) {
            throw new Error('Could not fit your message in the prompt. Check context size or prompt settings.');
        }
        const { generate_data: payload } = await createGenerationParameters(settings, model, 'normal', prompt);
        assertCurrent();
        lastAttempt = { id, key };
        const state = await request('enqueue', {
            ...target,
            id,
            revision,
            user: c.name1,
            message,
            persona,
            payload,
        });
        lastAttempt = null;
        if (matches(target) && field.value === raw) {
            field.value = '';
            field.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return state;
    } finally {
        preparing = false;
        wait.close();
        wait.remove();
    }
}

let syncing = false;
export async function syncCurrent(jobs) {
    const c = context();
    const here = active();
    if (!here || preparing || syncing || edited() || document.hidden || document.querySelector('dialog[open]'))
        return;
    const job = jobs.find((j) => j.state === 'completed' && sameChat(j, here) && j.integrity === here.integrity);
    if (!job) return;
    syncing = true;
    try {
        const before = JSON.stringify(view(c));
        const target = await request('target', { id: job.id, view: view(c) });
        if (
            !target.mayReload ||
            !matches(here) ||
            edited() ||
            preparing ||
            JSON.stringify(view(context())) !== before
        )
            return;
        const draft = composer().value;
        await c.reloadCurrentChat();
        if (matches(here) && draft && !composer().value) {
            composer().value = draft;
            composer().dispatchEvent(new Event('input', { bubbles: true }));
        }
    } finally {
        syncing = false;
    }
}

export async function openChat(job) {
    if (preparing || syncing || edited())
        throw new Error('Finish editing or generating before opening another chat.');
    const c = context();
    if (matches(job)) {
        await syncCurrent([job]);
        return;
    }
    if (composer().value.trim()) throw new Error('Queue or clear your current draft before switching chats.');
    const target = await request('target', { id: job.id });
    const index = c.characters.findIndex((ch) => ch.avatar === target.avatar);
    if (index < 0) throw new Error('The original character is unavailable.');
    if (edited() || composer().value.trim()) throw new Error('Finish editing before opening another chat.');
    await c.selectCharacterById(index, { switchMenu: false });
    if (active()?.avatar !== target.avatar) throw new Error('Could not switch characters. Try again.');
    if (!matches(target)) await c.openCharacterChat(target.chat);
    if (!matches(target)) throw new Error('The chat could not be opened.');
    ST.setActiveCharacter(target.avatar);
    c.saveSettingsDebounced();
}
