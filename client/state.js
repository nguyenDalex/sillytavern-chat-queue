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
    return Boolean(a && b && a.avatar === b.avatar && a.chat === b.chat);
}

// An old tab may show the right chat but still lack the saved reply.
export function loadedReplyIds(jobs, current, messages) {
    if (!current) return [];
    const unread = jobs.filter((job) => job.unread && sameChat(job, current));
    if (!unread.length) return [];
    const present = new Set(
        messages.filter((message) => !message.is_user).map((message) => message.extra?.chat_queue?.id)
    );
    return unread.filter((job) => present.has(job.id)).map((job) => job.id);
}

const duration = (ms) => {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(seconds / 60) + 'm ' + String(seconds % 60).padStart(2, '0') + 's';
};
export function status(job, now = Date.now()) {
    if (job.state === 'running') {
        const amount = job.chars
            ? job.chars.toLocaleString() + ' characters'
            : job.bytes
              ? 'Receiving'
              : 'Waiting for model';
        return [duration(now - job.started), amount].join(' · ');
    }
    if (job.state === 'completed')
        return (
            (['length', 'max_tokens'].includes(job.finish) ? 'Token limit · ' : '') +
            duration(job.ended - job.started)
        );
    if (job.state === 'waiting') return 'Position ' + job.position;
    return '';
}

// Derive display positions from server order without changing the snapshot.
export function describeQueue({ jobs, paused }, current, offline = false) {
    let waiting = 0;
    const live = jobs
        .filter(pending)
        .map((job) => (job.state === 'waiting' ? { ...job, position: ++waiting } : job));
    const running = live.length - waiting;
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
        hasChat: Boolean(current),
        mine: live.find((job) => sameChat(job, current)),
    };
}
