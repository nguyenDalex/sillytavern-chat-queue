import { Problem } from './chat.mjs';

// Only explicit pre-generation refusals qualify for unattended recovery.
// Never classify by searching arbitrary provider messages.
export class Failure extends Problem {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

export class Refused extends Failure {
    constructor(code = 'offline', retryAfter) {
        super(
            code,
            code === 'busy'
                ? 'The model is busy or rate limited. Retry later.'
                : 'The model connection was refused. Check the model and retry.'
        );
        this.until = retryDeadline(retryAfter);
    }
}

export function retryDeadline(value, now = Date.now()) {
    if (!value) return;
    const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
    if (Number.isSafeInteger(time) && time > now && time <= 8640000000000000) return time;
}

export function classify(error, phase) {
    if (error instanceof Failure) return error;
    if (phase === 'check')
        return new Failure(
            'chat',
            error instanceof Problem
                ? error.message
                : 'Could not verify the saved chat. Reopen it before retrying.'
        );
    if (phase === 'save')
        return new Failure(
            'save',
            error instanceof Problem
                ? error.message
                : 'Could not verify the chat save. Your reply is available here.'
        );
    if (error?.name === 'TimeoutError')
        return new Failure('timeout', 'Generation timed out. Check the model before trying again.');
    if (error instanceof Problem) return new Failure(error.code ?? 'response', error.message);
    return new Failure(
        'uncertain',
        'The connection ended without a verified reply. Check the model before trying again.'
    );
}

export function recoveryKind(job) {
    if (job.state === 'review') return 'save';
    if (job.state === 'interrupted') return 'confirm';
    if (job.state !== 'failed') return;
    if (['busy', 'offline', 'unresolved'].includes(job.failure)) return 'safe';
    if (['tools', 'chat', 'nonprivate', 'redirect', 'proxy', 'endpoint'].includes(job.failure)) return 'blocked';
    return 'confirm';
}
