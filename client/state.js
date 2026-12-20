export const pending = (job) => ['waiting', 'running', 'saving'].includes(job.state);
const recent = (job) => ['completed', 'cancelled'].includes(job.state);
export const label = {
    waiting: 'Queued',
    running: 'Generating',
    saving: 'Saving',
    completed: 'Saved to chat',
    cancelled: 'Cancelled',
    interrupted: 'Interrupted',
    failed: 'Failed',
    review: 'Needs review',
};

export function sameChat(a, b) {
    return Boolean(a && b && a.groupId === b.groupId && a.avatar === b.avatar && a.chat === b.chat);
}

function loadedGroupIds(unread, messages) {
    // The selected swipe and the message both carry the same speaker index.
    const missing = new Map(unread.map((job) => [job.id, new Set(Array(job.generated).keys())]));
    function mark(info) {
        const marker = info?.extra?.chat_queue;
        if (marker) missing.get(marker.id)?.delete(marker.index);
    }
    for (const message of messages) {
        if (message.is_user) continue;
        mark(message);
        if (Array.isArray(message.swipe_info)) message.swipe_info.forEach(mark);
    }
    return unread.filter((job) => !missing.get(job.id).size).map((job) => job.id);
}

// An old tab may show the right chat but still lack the saved reply.
export function loadedReplyIds(jobs, current, messages) {
    if (!current) return [];
    const unread = jobs.filter((job) => job.unread && sameChat(job, current));
    if (!unread.length) return [];
    if (current.groupId) return loadedGroupIds(unread, messages);
    const present = new Map();
    for (const message of messages) {
        if (message.is_user) continue;
        const id = message.extra?.chat_queue?.id;
        if (id) present.set(id, Math.max(1, present.get(id) ?? 0));
        if (Array.isArray(message.swipe_info)) {
            const counts = new Map();
            for (const info of message.swipe_info) {
                const key = info?.extra?.chat_queue?.id;
                if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
            }
            for (const [key, count] of counts) present.set(key, count);
        }
    }
    return unread.filter((job) => (present.get(job.id) ?? 0) >= (job.savedCount ?? 1)).map((job) => job.id);
}

const duration = (ms) => {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(seconds / 60) + 'm ' + String(seconds % 60).padStart(2, '0') + 's';
};
export function etaText({ etaMs, etaState }) {
    if (etaState === 'learning') return 'Learning model speed';
    if (etaState === 'overrun') return 'Taking longer than usual';
    if (!(etaMs > 0)) return '';
    const seconds = Math.ceil(etaMs / 1000);
    if (seconds < 60) return '~' + seconds + 's left';
    const minutes = Math.ceil(seconds / 60);
    if (minutes < 60) return '~' + minutes + 'm left';
    return '~' + Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm left';
}

export function clock(time, now = Date.now()) {
    const at = new Date(time);
    const today = at.toDateString() === new Date(now).toDateString();
    return at.toLocaleString(undefined, {
        ...(today ? {} : { month: 'short', day: 'numeric' }),
        hour: 'numeric',
        minute: '2-digit',
    });
}

export function recoveryNotice(job) {
    if (job.expiresAt === null) return job.error + ' No automatic expiry. Retry, dismiss or use Clear data now.';
    if (!job.expiresAt) return job.error;
    return job.error + ' Unsaved queue data expires ' + new Date(job.expiresAt).toLocaleString() + '.';
}

function groupProgress({ speakers, speakerCount = speakers?.length, generated = 0, state }) {
    const speaker = speakers?.[generated];
    if (speaker && !['saving', 'review', 'completed'].includes(state))
        return speaker.name + ' · ' + (generated + 1) + ' of ' + speakerCount;
    if (generated < speakerCount) return generated + ' of ' + speakerCount + ' replies';
    return generated === 1 ? '1 reply' : generated + ' replies';
}

export function preview(job) {
    if (job.state === 'cancelled') return '';
    if (job.kind === 'group') return [groupProgress(job), job.preview].filter(Boolean).join(' · ');
    if (job.replyCount) {
        const count = job.state === 'completed' ? job.generated : job.replyCount;
        const extra = count - 1;
        const summary = extra ? extra + ' extra swipe' + (extra === 1 ? '' : 's') : 'First response only';
        if (job.state === 'completed') return summary;
        const progress = job.generated ? 'Swipe ' + job.generated + ' of ' + extra : 'First response';
        return (job.state === 'running' ? progress : summary) + ' · ' + job.preview;
    }
    if (job.kind !== 'swipe') return job.state === 'completed' ? '' : job.preview;
    const count = job.state === 'completed' ? job.generated : job.swipeCount;
    const noun = count === 1 ? ' swipe' : ' swipes';
    if (job.state === 'completed') return count + noun + ' added';
    if (job.state === 'running') return 'Swipe ' + (job.generated + 1) + ' of ' + count;
    if (job.generated) return job.generated + ' of ' + count + ' swipes ready';
    return 'Add ' + count + noun;
}

export function status(job, now = Date.now()) {
    const eta = job.etaMs ? etaText(job) : '';
    if (job.state === 'running') {
        const amount = job.chars
            ? job.chars.toLocaleString() + ' characters'
            : job.bytes
              ? 'Receiving'
              : 'Waiting for model';
        return [duration(now - (job.stepStarted ?? job.started)), amount, eta].filter(Boolean).join(' · ');
    }
    if (job.state === 'completed') {
        const elapsed = job.elapsedMs ?? job.ended - job.started;
        const prefix = ['length', 'max_tokens'].includes(job.finish) ? 'Token limit · ' : '';
        return prefix + (elapsed >= 0 && elapsed < 1000 ? '<1s' : duration(elapsed));
    }
    if (job.state === 'waiting' && job.hold) return 'Connection on hold';
    if (job.state === 'waiting' && job.retryAt)
        return 'Retry ' + job.retries + '/' + (job.retryLimit ?? 2) + ' · ' + clock(job.retryAt, now);
    if (job.state === 'waiting') return ['Position ' + job.position, eta].filter(Boolean).join(' · ');
    return '';
}

export function composerStatus({ hasChat, offline, paused, mine }) {
    if (!hasChat || offline) return '';
    if (!mine) return paused ? 'Paused · Queue now and resume later' : '';
    if (paused && mine.state === 'waiting') {
        const item =
            mine.kind === 'swipe' ? 'Swipes queued' : mine.kind === 'reply' ? 'Reply queued' : 'Message queued';
        return 'Paused · ' + item + ' · Add in another chat';
    }
    if (mine.kind === 'group')
        return [label[mine.state], groupProgress(mine), status(mine)].filter(Boolean).join(' · ');
    return [label[mine.state], status(mine)].filter(Boolean).join(' · ') + '  —  ' + preview(mine);
}

// Derive display positions from server order without changing the snapshot.
export function describeQueue(snapshot, current, offline = false) {
    const { jobs, paused } = snapshot;
    let waiting = 0;
    const live = jobs
        .filter(pending)
        .map((job) => (job.state === 'waiting' ? { ...job, position: ++waiting } : job));
    const running = live.length - waiting;
    const batch = live.find((j) => j.state === 'running');
    if (
        batch &&
        !batch.incremental &&
        !batch.returnIndex &&
        (batch.speakerCount ?? batch.replyCount ?? batch.swipeCount ?? 1) > (batch.generated ?? 0) + 1
    ) {
        const next = live.find((j) => j.state === 'waiting');
        if (next) next.canPrioritize = true;
    }
    const needs = jobs.filter((job) => job.error);
    const history = jobs.filter(recent);
    const unread = history.filter((job) => job.unread).length;
    const saved = history.filter((job) => job.state === 'completed').length;
    const idle = !live.length && !needs.length && !paused;
    const complete = idle && saved > 0 && !offline;
    const summary = offline
        ? 'Server unavailable'
        : [
              paused ? 'Paused' : '',
              running ? running + ' active' : '',
              !paused && live.some((j) => j.hold) ? 'Connection on hold' : '',
              waiting ? waiting + ' waiting' : '',
              needs.length ? needs.length + ' to review' : '',
              complete ? 'Queue complete' : '',
              unread ? unread + ' unread' : '',
              idle && !saved ? 'No pending messages' : '',
              !live.length && saved && !unread ? saved + ' saved' : '',
          ]
              .filter(Boolean)
              .join(' · ');
    return {
        live,
        needs,
        history,
        waiting,
        running,
        paused,
        offline,
        unread,
        complete,
        summary,
        rounds: snapshot.rounds,
        autoRetry: snapshot.autoRetry,
        protect: snapshot.protect,
        autoResume: snapshot.autoResume,
        retryLimit: snapshot.retryLimit,
        stallWarnings: snapshot.stallWarnings,
        resumeAt: snapshot.resumeAt,
        eta: offline
            ? ''
            : [
                  snapshot.resumeAt ? 'Starts ' + clock(snapshot.resumeAt) : '',
                  !paused || snapshot.resumeAt ? etaText(snapshot) : '',
                  snapshot.etaMs && (!paused || snapshot.resumeAt)
                      ? 'Finish ≈ ' + clock(Date.now() + snapshot.etaMs)
                      : '',
              ]
                  .filter(Boolean)
                  .join(' · '),
        hasChat: Boolean(current),
        isGroup: Boolean(current?.groupId),
        mine: live.find((job) => sameChat(job, current)),
    };
}
