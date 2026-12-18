import { Problem } from './chat.mjs';

const HOUR = 3600000;
// Zero is the original count-only policy. A separate value disables history entirely.
export const NO_HISTORY = -1;
const history = ['completed', 'cancelled'];
const recovery = ['failed', 'interrupted', 'review'];
export const isHistory = (job) => history.includes(job.state);
const group = (row) => (isHistory(row) ? 'history' : recovery.includes(row.state) ? 'recovery' : 'pending');

// Keep the recovery deadline with each job. History uses the current account
// setting instead, so switching cleanup off protects all remaining entries.
export class Retention {
    constructor(db) {
        db.exec(`
            CREATE TABLE IF NOT EXISTS recovery_settings (owner TEXT PRIMARY KEY, hours INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS history_settings (owner TEXT PRIMARY KEY, hours INTEGER NOT NULL);
        `);
        this.windows = new Map();
        for (const [name, fallback, options] of [
            ['history', 0, [NO_HISTORY, 0, 1, 24, 168, 720]],
            ['recovery', 24, [0, 1, 24, 168]],
        ]) {
            this.windows.set(name, {
                fallback,
                options,
                read: db.prepare(`SELECT hours FROM ${name}_settings WHERE owner=?`),
                write: db.prepare(`INSERT OR REPLACE INTO ${name}_settings (owner, hours) VALUES (?,?)`),
            });
        }
        this.removeExpired = db.prepare(`
            DELETE FROM jobs WHERE state IN ('failed','interrupted','review')
            AND json_extract(summary, '$.expiresAt') <= ?
        `);
        this.removeHistory = db.prepare(`
            DELETE FROM jobs WHERE state IN ('completed','cancelled')
            AND (? IS NULL OR owner = ?)
            AND coalesce(json_extract(summary, '$.historyAt'),json_extract(summary, '$.ended')) <=
                ? - (SELECT hours FROM history_settings WHERE owner = jobs.owner AND hours > 0) * ${HOUR}
        `);
        // Actual UTF-8 bytes in both job columns. SQLite pages, indexes, and
        // other accounts' records are deliberately outside this estimate.
        this.sizes = db.prepare(`
            SELECT state, count(*) AS count, sum(octet_length(summary) + octet_length(data)) AS bytes
            FROM jobs WHERE owner=? GROUP BY state
        `);
    }

    hours(owner, name) {
        const window = this.windows.get(name);
        return window.read.get(owner)?.hours ?? window.fallback;
    }

    set(owner, name, hours) {
        const window = this.windows.get(name);
        if (!window?.options.includes(hours)) throw new Problem('Invalid retention setting.', 400);
        window.write.run(owner, hours);
        if (name === 'history' && hours > 0) this.removeHistory.run(owner, owner, Date.now());
    }

    timestamps(job, now = Date.now()) {
        // A delayed retry save can finish days after generation ended.
        if (isHistory(job)) return { historyAt: job.historyAt ?? now, expiresAt: undefined };
        if (!recovery.includes(job.state)) return { expiresAt: undefined };
        if (job.expiresAt !== undefined) return { expiresAt: job.expiresAt };
        const hours = this.hours(job.owner, 'recovery');
        return { expiresAt: hours ? now + hours * HOUR : null };
    }

    expire(now = Date.now()) {
        this.removeExpired.run(now);
        this.removeHistory.run(null, null, now);
    }

    usage(owner) {
        const usage = {
            pending: { count: 0, bytes: 0 },
            recovery: { count: 0, bytes: 0 },
            history: { count: 0, bytes: 0 },
        };
        for (const row of this.sizes.all(owner)) {
            const entry = usage[group(row)];
            entry.count += row.count;
            entry.bytes += row.bytes;
        }
        return usage;
    }

    summary(owner) {
        return {
            usage: this.usage(owner),
            recovery: this.hours(owner, 'recovery'),
            history: this.hours(owner, 'history'),
        };
    }
}
