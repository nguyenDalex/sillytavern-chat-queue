// Manager installs load this module one directory deeper than ZIP installs.
import * as ST from '/script.js';
import { openGroupById } from '/scripts/group-chats.js';
import { asSpeaker, planGroup, autoModeOn, confirmAutoModeOff } from './groups.js';
import { hasPendingFileAttachment } from '/scripts/chats.js';
import { getRegexedString, regex_placement } from '/scripts/extensions/regex/engine.js';
import { createGenerationParameters, getChatCompletionModel } from '/scripts/openai.js';
import { requestId } from './input.js';
import { pending, sameChat } from './state.js';
import { capturePrompt } from './prompt.js';

export const context = () => SillyTavern.getContext();
export const composer = () => document.getElementById('send_textarea');
export function active() {
    const c = context();
    if (!c.chatId) return null;
    if (c.groupId) {
        const group = c.groups.find((g) => g.id === c.groupId);
        if (!group) return null;
        return {
            avatar: 'group:' + c.groupId,
            groupId: String(c.groupId),
            chat: String(c.chatId),
            label: group.name,
            integrity: c.chatMetadata.integrity,
        };
    }
    const char = c.characters[c.characterId];
    if (!char?.avatar) return null;
    return { avatar: char.avatar, chat: c.chatId, label: c.name2, integrity: c.chatMetadata.integrity };
}
const matches = (job) => sameChat(job, active());
export function supportsQueue(c = context()) {
    return c.mainApi === 'openai' && c.chatCompletionSettings.chat_completion_source === 'custom';
}
const view = (c) => ({
    integrity: c.chatMetadata.integrity,
    history: c.chat.map((m) => [
        m.is_user,
        m.name,
        m.mes,
        m.swipe_id ?? null,
        ...(c.groupId ? [m.original_avatar ?? null] : []),
    ]),
    swipes: c.chat.at(-1)?.swipes?.slice() ?? [c.chat.at(-1)?.mes],
});
export function swipeTarget() {
    const c = context();
    const last = c.chat.at(-1);
    if (
        c.groupId ||
        !active() ||
        !supportsQueue(c) ||
        typeof last?.is_user !== 'boolean' ||
        (!last.is_user && c.chat.length < 2) ||
        last.is_system ||
        last.extra?.isSmallSys ||
        last.extra?.tool_invocations?.length ||
        last.extra?.media?.length ||
        last.extra?.file ||
        last.extra?.files?.length ||
        !last.mes?.trim()
    )
        return null;
    return { kind: last.is_user ? 'reply' : 'swipe', last, choices: last.swipes?.length || 1 };
}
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

export async function request(route, body = {}, signal) {
    const res = await fetch('/api/plugins/chat-queue/' + route, {
        method: 'POST',
        cache: 'no-store',
        headers: context().getRequestHeaders(),
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result) throw new Error(result?.error || 'Queue unavailable. Check the server plugin.');
    return result;
}

let preparing = false;
let lastAttempt;
export async function enqueue({ source, count = 1, groupOptions = false, text, signal } = {}) {
    const c = context();
    const target = active();
    const field = composer();
    // A Quick Reply can run with an unrelated draft in the composer. Never
    // stage command input there or clear the user's draft after submitting it.
    const original = field.value;
    const raw = text ?? original;
    const kind = target?.groupId ? 'group' : (source?.kind ?? 'normal');
    const swiping = kind === 'swipe';
    if (!target) throw new Error('Open a saved character or group chat first.');
    const continuation = Boolean(target.groupId && !raw.trim());
    if (groupOptions && !target.groupId) throw new Error('Reopen the group to choose speakers.');
    if (continuation && !c.chat.at(-1)?.mes?.trim()) throw new Error('Start the group with a message first.');
    if (source) {
        const current = swipeTarget();
        if (!current || current.kind !== kind || current.last !== source.last)
            throw new Error('The last message changed. Reopen the swipe picker.');
    } else if (!raw.trim() && !continuation) throw new Error('Type a message first.');
    if (target.groupId && autoModeOn()) {
        if (!(await confirmAutoModeOff(c))) return null;
        if (!matches(target) || composer().value !== original || c.chat !== context().chat)
            throw new Error('The group changed. Check the conversation and queue again.');
    }
    if (preparing || edited())
        throw new Error('Finish editing, saving or generating, and remove any attachments first.');
    if (!source && raw.trimStart().startsWith('/')) throw new Error('Send commands with the normal Send button.');
    if (!supportsQueue(c)) {
        throw new Error('Choose Chat Completion → Custom (OpenAI-compatible) in API Connections.');
    }
    const settings = structuredClone(c.chatCompletionSettings);
    if (target.groupId || source || count > 1) settings.n = 1;
    const model = getChatCompletionModel(settings);
    const key = JSON.stringify([target, kind, source ? null : raw, count, model, settings.custom_url]);
    const id = lastAttempt?.key === key ? lastAttempt.id : requestId();
    let message;
    if (!source && !continuation) {
        const filtered = getRegexedString(raw.trim(), regex_placement.USER_INPUT);
        // STscript already expanded the command. Expanding a pipe a second
        // time could turn literal {{input}} into a separate, unsent draft.
        message = text === undefined ? c.substituteParams(filtered) : filtered;
        if (text !== undefined && (!message.trim() || message.trimStart().startsWith('/')))
            throw new Error('The processed command must contain a plain text message.');
        // SillyTavern also substitutes macros while building the dry-run prompt.
        if (text !== undefined && message.includes('{{') && message.includes('}}'))
            throw new Error('Resolve macros in the script before passing text to Chat Queue.');
    }
    const persona =
        ST.user_avatar in c.powerUserSettings.personas ? c.getThumbnailUrl('persona', ST.user_avatar) : undefined;
    const last = c.chat.at(-1);
    const draft = continuation
        ? { ...last, extra: { ...last.extra, cq_draft: id } }
        : source
          ? undefined
          : {
                name: c.name1,
                mes: message,
                is_user: true,
                is_system: false,
                send_date: new Date().toISOString(),
                extra: { cq_draft: id },
                force_avatar: persona,
            };
    const userText = kind === 'reply' ? source.last.mes.trim() : message;
    const initialView = view(c);
    const assertCurrent = () => {
        if (signal?.aborted) throw new Error('Queue command stopped.');
        if (
            !matches(target) ||
            target.integrity !== active().integrity ||
            composer().value !== original ||
            (target.groupId && autoModeOn()) ||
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
    wait.textContent = source ? 'Preparing swipes…' : 'Preparing message…';
    wait.oncancel = (e) => e.preventDefault();
    document.body.append(wait);
    wait.showModal();
    preparing = true;
    try {
        const speakers = target.groupId ? await planGroup(c, raw, groupOptions) : undefined;
        if (speakers === null) return null;
        assertCurrent();
        const sequence = continuation || groupOptions;
        const { revision, groupSequences } = await request('anchor', { ...target, view: initialView });
        if (sequence && !groupSequences)
            throw new Error(
                'Group continuations and speaker selection need server plugin 1.14.1 or later. Open Queue options → Diagnostics.'
            );
        assertCurrent();
        const build = async (turn) => {
            const prompt = await capturePrompt(c, turn, continuation);
            assertCurrent();
            if (
                !Array.isArray(prompt) ||
                !prompt.length ||
                (!swiping &&
                    !continuation &&
                    !prompt.some(
                        (m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes(userText)
                    ))
            ) {
                throw new Error(
                    'Could not fit your message in the prompt. Check context size or prompt settings.'
                );
            }
            const { generate_data: payload } = await createGenerationParameters(
                settings,
                model,
                swiping ? 'swipe' : 'normal',
                prompt
            );
            assertCurrent();
            return payload;
        };
        const payloads = [];
        if (speakers) {
            // A repeated speaker reuses their native template. Earlier replies
            // are inserted by the worker at generation time.
            const templates = new Map();
            for (const speaker of speakers) {
                wait.textContent =
                    'Preparing ' + speaker.name + ' (' + (payloads.length + 1) + '/' + speakers.length + ')…';
                if (!templates.has(speaker.avatar))
                    templates.set(speaker.avatar, await asSpeaker(c, speaker, draft, build));
                payloads.push(templates.get(speaker.avatar));
            }
        } else payloads.push(await build(draft));
        const [payload, ...groupPayloads] = payloads;
        if (signal?.aborted) throw new Error('Queue command stopped.');
        lastAttempt = { id, key };
        const state = await request('enqueue', {
            ...target,
            id,
            kind,
            ...(speakers
                ? { speakers, groupPayloads, namesBehavior: settings.names_behavior, continuation, sequence }
                : swiping
                  ? { swipeCount: count }
                  : { replyCount: count }),
            revision,
            user: c.name1,
            message,
            persona: continuation ? undefined : persona,
            payload,
        });
        lastAttempt = null;
        if (text === undefined && !source && matches(target) && field.value === original) {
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

// A tab can miss the saving state entirely. Remember only the job ID and
// original integrity for the open chat, never a second copy of its contents.
const follows = (job, here) =>
    sameChat(job, here) &&
    (job.integrity === here.integrity ||
        job.steps?.includes(here.integrity) ||
        (job.kind === 'group' && job.freshGroupSize === context().chat.length));
let watched;
export function watchCurrent(jobs) {
    const here = active();
    if (!here || watched?.integrity !== here.integrity) watched = undefined;
    const job = jobs.find((j) => pending(j) && follows(j, here));
    if (job) watched = { id: job.id, integrity: here.integrity, kind: job.kind, continuation: job.continuation };
    if (watched && jobs.some((j) => j.id === watched.id && j.state === 'cancelled')) watched = undefined;
}

let syncing = false;
export async function syncCurrent(jobs) {
    const c = context();
    const here = active();
    if (!here || preparing || syncing || edited() || document.hidden || document.querySelector('dialog[open]'))
        return;
    const job = jobs.find(
        (j) => (j.state === 'completed' || j.savedCount) && follows(j, here) && j.savedIntegrity !== here.integrity
    );
    const missing =
        watched && watched.integrity === here.integrity && !jobs.some((j) => j.id === watched.id) ? watched : null;
    if (!job && !missing) return;
    syncing = true;
    try {
        const before = JSON.stringify(view(c));
        const target = job
            ? await request('target', { id: job.id, view: view(c) })
            : await request('saved', { ...here, ...missing, view: view(c) });
        if (!target.mayReload && watched === missing) watched = undefined;
        if (
            !target.mayReload ||
            !matches(here) ||
            active().integrity !== here.integrity ||
            document.hidden ||
            document.querySelector('dialog[open]') ||
            edited() ||
            preparing ||
            JSON.stringify(view(context())) !== before
        )
            return;
        const draft = composer().value;
        await c.reloadCurrentChat();
        if (watched?.id === (job ?? missing).id) {
            watched =
                job && pending(job) && matches(here)
                    ? { id: job.id, kind: job.kind, integrity: active().integrity }
                    : undefined;
        }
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
    if (edited() || composer().value.trim()) throw new Error('Finish editing before opening another chat.');
    if (target.groupId) {
        const group = c.groups.find((g) => String(g.id) === target.groupId);
        if (!group) throw new Error('The original group is unavailable.');
        if (c.groupId !== group.id && !(await openGroupById(group.id)))
            throw new Error('Could not switch groups. Try again.');
        if (!matches(target)) await c.openGroupChat(group.id, target.chat);
        if (!matches(target)) throw new Error('The group chat could not be opened.');
        return;
    }
    const index = c.characters.findIndex((ch) => ch.avatar === target.avatar);
    if (index < 0) throw new Error('The original character is unavailable.');
    await c.selectCharacterById(index, { switchMenu: false });
    if (active()?.avatar !== target.avatar) throw new Error('Could not switch characters. Try again.');
    if (!matches(target)) await c.openCharacterChat(target.chat);
    if (!matches(target)) throw new Error('The chat could not be opened.');
    ST.setActiveCharacter(target.avatar);
    c.saveSettingsDebounced();
}
