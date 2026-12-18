import { DatabaseSync } from 'node:sqlite';
import { Problem } from './chat.mjs';
import { NO_HISTORY, Retention, isHistory } from './retention.mjs';
import { SAMPLE_LIMIT } from './estimates.mjs';

export const HISTORY_LIMIT = 20;

// Only these fields cross the list API. The model prompt and unsaved answer
// belong to the full record, which is fetched separately for a single job.
function summarize(job) {
    const fields = [
        'id',
        'avatar',
        'chat',
        'label',
        'created',
        'started',
        'ended',
        'model',
        'state',
        'error',
        'expiresAt',
        'historyAt',
        'finish',
        'integrity',
        'savedIntegrity',
        'chars',
        'unread',
        'kind',
        'swipeCount',
        'replyCount',
        'generated',
        'stepStarted',
        'elapsedMs',
        'retryAt',
        'retries',
        'incremental',
        'savedCount',
        'steps',
    ];
    const summary = Object.fromEntries(fields.map((key) => [key, job[key]]));
    // History doubles as the stored record. Only explicitly listed metadata survives.
    if (isHistory(job)) {
        delete summary.error;
        return summary;
    }
    return {
        ...summary,
        preview: job.message.slice(0, 120),
        hasReply: job.replyCount
            ? job.state === 'review'
            : Boolean(job.reply || (job.state === 'review' && job.alternatives?.length)),
    };
}

export class JobStore {
    constructor(file) {
        const db = new DatabaseSync(file);
        this.db = db;
        db.exec(`
            PRAGMA secure_delete=ON;
            PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS jobs (
              id TEXT PRIMARY KEY, owner TEXT, position INTEGER, state TEXT, summary TEXT, data TEXT
            );
            CREATE TABLE IF NOT EXISTS preferences (owner TEXT PRIMARY KEY, paused INTEGER);
            CREATE TABLE IF NOT EXISTS schedules (
                owner TEXT PRIMARY KEY, rounds INTEGER DEFAULT 0, retries INTEGER DEFAULT 0, resumeAt INTEGER
            );
            CREATE TABLE IF NOT EXISTS timings (
                owner TEXT, model TEXT, samples TEXT, PRIMARY KEY(owner, model)
            );
        `);

        // Position belongs to the scheduler. Updates to the job body must
        // preserve the ordering established by a drag or the arrow buttons.
        this.sql = {
            schedule: db.prepare('SELECT * FROM schedules WHERE owner=?'),
            options: db.prepare(`INSERT INTO schedules (owner, rounds, retries) VALUES (?,?,?)
                ON CONFLICT(owner) DO UPDATE SET rounds=excluded.rounds, retries=excluded.retries`),
            resume: db.prepare(`INSERT INTO schedules (owner, resumeAt) VALUES (?,?)
                ON CONFLICT(owner) DO UPDATE SET resumeAt=excluded.resumeAt`),
            due: db.prepare('SELECT owner FROM schedules WHERE resumeAt<=?'),
            wake: db.prepare(`SELECT min(at) AS at FROM (
                SELECT resumeAt AS at FROM schedules WHERE resumeAt IS NOT NULL
                UNION ALL SELECT json_extract(summary,'$.retryAt') FROM jobs
                WHERE state='waiting' AND json_extract(summary,'$.retryAt')>?
            )`),
            timings: db.prepare('SELECT model, samples FROM timings WHERE owner=?'),
            samples: db.prepare('SELECT samples FROM timings WHERE owner=? AND model=?'),
            remember: db.prepare('INSERT OR REPLACE INTO timings (owner, model, samples) VALUES (?,?,?)'),
            record: db.prepare(`
                INSERT INTO jobs (id, owner, position, state, summary, data) VALUES (?,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET
                    state=excluded.state, summary=excluded.summary, data=excluded.data
                WHERE jobs.owner=excluded.owner`),
            exists: db.prepare('SELECT 1 FROM jobs WHERE id=?'),
            find: db.prepare('SELECT data FROM jobs WHERE owner=? AND id=?'),
            list: db.prepare(`
                SELECT summary FROM jobs WHERE owner=? ORDER BY
                    CASE WHEN state IN ('running','saving') THEN 0 WHEN state='waiting' THEN 1
                         WHEN state IN ('completed','cancelled') THEN 3 ELSE 2 END,
                    CASE WHEN state='waiting' THEN position END,
                    CASE WHEN state='waiting' THEN rowid END,
                    CASE WHEN state IN ('completed','cancelled') THEN coalesce(json_extract(summary,'$.historyAt'), json_extract(summary,'$.ended')) END DESC,
                    rowid DESC`),
            paused: db.prepare('SELECT paused FROM preferences WHERE owner=?'),
            pause: db.prepare('INSERT OR REPLACE INTO preferences (owner, paused) VALUES (?,?)'),
            running: db.prepare("SELECT data FROM jobs WHERE state='running'"),
            ready: db.prepare(`
                SELECT j.id, j.owner, j.state, json_extract(j.summary,'$.retryAt') AS retryAt FROM jobs j
                LEFT JOIN preferences p ON j.owner=p.owner
                WHERE j.state='saving' OR (j.state='waiting' AND coalesce(p.paused,0)=0)
                ORDER BY CASE WHEN j.state='saving' THEN 0 ELSE 1 END, j.position, j.rowid`),
            waiting: db.prepare("SELECT id FROM jobs WHERE owner=? AND state='waiting' ORDER BY position,rowid"),
            active: db.prepare(
                "SELECT id FROM jobs WHERE owner=? AND state IN ('waiting','running') ORDER BY position,rowid"
            ),
            move: db.prepare(
                "UPDATE jobs SET position=? WHERE id=? AND owner=? AND state IN ('waiting','running')"
            ),
            read: db.prepare(`
                UPDATE jobs SET summary=json_remove(summary,'$.unread'), data=json_remove(data,'$.unread')
                WHERE owner=? AND id=? AND state='completed'`),
            clearTimings: db.prepare('DELETE FROM timings WHERE owner=?'),
            dismiss: db.prepare('DELETE FROM jobs WHERE owner=? AND id=?'),
            trim: db.prepare(`
                DELETE FROM jobs WHERE id IN (
                    SELECT id FROM jobs WHERE owner=? AND state IN ('completed','cancelled')
                    ORDER BY coalesce(json_extract(summary,'$.historyAt'), json_extract(summary,'$.ended')) DESC, rowid DESC LIMIT -1 OFFSET ?
                )`),
        };

        this.retention = new Retention(db);
        // Older workers stored previews and cancelled messages in both JSON columns.
        const legacy = db
            .prepare(
                `
            SELECT data FROM jobs WHERE (state IN ('completed','cancelled')
                AND (json_type(data, '$.message') IS NOT NULL OR json_type(summary, '$.preview') IS NOT NULL))
            OR (state IN ('failed','interrupted','review') AND json_type(data, '$.expiresAt') IS NULL)
        `
            )
            .all();
        if (legacy.length)
            this.transaction(() => {
                for (const row of legacy) {
                    const job = JSON.parse(row.data);
                    if (isHistory(job)) job.historyAt ??= job.ended;
                    this.record(job);
                }
            });
    }

    updateRetention(owner, name, hours) {
        this.transaction(() => {
            this.retention.set(owner, name, hours);
            if (name === 'history' && hours === NO_HISTORY) this.trimHistory(owner, 0);
        });
        return this.retention.summary(owner);
    }

    record(job) {
        // Never write even a temporary history row. Keep the saving checkpoint
        // until the native chat write has been verified.
        if (isHistory(job) && this.retention.hours(job.owner, 'history') === NO_HISTORY) {
            this.dismiss(job.owner, job.id);
            return;
        }
        job = { ...job, ...this.retention.timestamps(job) };
        const summary = summarize(job);
        const { changes } = this.sql.record.run(
            job.id,
            job.owner,
            job.created,
            job.state,
            JSON.stringify(summary),
            JSON.stringify(isHistory(job) ? { ...summary, owner: job.owner } : job)
        );
        if (!changes) throw new Problem('Request ID already used.');
    }

    exists(id) {
        return Boolean(this.sql.exists.get(id));
    }

    get(owner, id) {
        const row = this.sql.find.get(owner, id);
        if (!row) throw new Problem('This queue item is unavailable.', 404);
        return JSON.parse(row.data);
    }

    list(owner) {
        return {
            jobs: this.sql.list.all(owner).map((row) => JSON.parse(row.summary)),
            paused: this.isPaused(owner),
            ...this.options(owner),
        };
    }

    timings(owner) {
        return new Map(this.sql.timings.all(owner).map((row) => [row.model, JSON.parse(row.samples)]));
    }

    observe(owner, model, duration) {
        if (!model) return;
        const row = this.sql.samples.get(owner, model);
        const samples = row ? JSON.parse(row.samples) : [];
        samples.push(duration);
        this.sql.remember.run(owner, model, JSON.stringify(samples.slice(-SAMPLE_LIMIT)));
    }

    isPaused(owner) {
        return Boolean(this.sql.paused.get(owner)?.paused);
    }

    options(owner) {
        const row = this.sql.schedule.get(owner);
        return { rounds: Boolean(row?.rounds), autoRetry: Boolean(row?.retries), resumeAt: row?.resumeAt ?? null };
    }

    setOptions(owner, rounds, autoRetry) {
        this.sql.options.run(owner, Number(rounds), Number(autoRetry));
    }

    setPaused(owner, paused, resumeAt = null) {
        this.transaction(() => {
            this.sql.pause.run(owner, Number(paused));
            this.sql.resume.run(owner, resumeAt);
        });
    }

    resumeDue(now) {
        for (const { owner } of this.sql.due.all(now)) this.setPaused(owner, false);
    }

    nextWake(now) {
        return this.sql.wake.get(now).at;
    }

    activeIds(owner) {
        return this.sql.active.all(owner).map((row) => row.id);
    }

    // Persist the verified save and move the unfinished batch in a single commit.
    yieldBatch(job) {
        this.transaction(() => {
            this.record(job);
            const ids = this.activeIds(job.owner).filter((id) => id !== job.id);
            ids.push(job.id);
            ids.forEach((id, position) => this.sql.move.run(position, id, job.owner));
        });
    }

    running() {
        return this.sql.running.all().map((row) => JSON.parse(row.data));
    }

    ready() {
        return this.sql.ready.all();
    }

    hasWaiting(owner) {
        return Boolean(this.sql.waiting.get(owner));
    }

    waitingIds(owner) {
        return this.sql.waiting.all(owner).map((row) => row.id);
    }

    transaction(write) {
        this.db.exec('BEGIN');
        try {
            write();
            this.db.exec('COMMIT');
        } catch (error) {
            this.db.exec('ROLLBACK');
            throw error;
        }
    }

    setOrder(owner, ids, includeRunning = false) {
        // Ordinary drag/arrow moves change waiting slots only. Preserve the
        // place of an in-flight batch even when its row has an older position.
        if (!includeRunning) {
            const waiting = new Set(ids);
            const order = ids.values();
            ids = this.activeIds(owner).map((id) => (waiting.has(id) ? order.next().value : id));
        }
        this.transaction(() => ids.forEach((id, position) => this.sql.move.run(position, id, owner)));
    }

    clearData(owner, ids) {
        this.transaction(() => {
            for (const id of ids) this.dismiss(owner, id);
            this.sql.clearTimings.run(owner);
        });
    }

    markRead(owner, ids) {
        for (const id of new Set(ids)) this.sql.read.run(owner, id);
    }

    dismiss(owner, id) {
        this.sql.dismiss.run(owner, id);
    }

    trimHistory(owner, keep = HISTORY_LIMIT) {
        this.sql.trim.run(owner, keep);
    }

    close() {
        this.db.close();
    }
}
