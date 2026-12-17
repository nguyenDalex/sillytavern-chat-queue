import { DatabaseSync } from 'node:sqlite';
import { Problem } from './chat.mjs';
import { SAMPLE_LIMIT } from './estimates.mjs';

export const HISTORY_LIMIT = 20;
export const preview = (message) => message.slice(0, 120);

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
    ];
    const summary = Object.fromEntries(fields.map((key) => [key, job[key]]));
    return {
        ...summary,
        preview: preview(job.message),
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
            CREATE TABLE IF NOT EXISTS timings (
                owner TEXT, model TEXT, samples TEXT, PRIMARY KEY(owner, model)
            );
        `);

        // Position belongs to the scheduler. Updates to the job body must
        // preserve the ordering established by a drag or the arrow buttons.
        this.sql = {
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
                    CASE WHEN state IN ('completed','cancelled') THEN json_extract(summary,'$.ended') END DESC,
                    rowid DESC`),
            paused: db.prepare('SELECT paused FROM preferences WHERE owner=?'),
            pause: db.prepare('INSERT OR REPLACE INTO preferences (owner, paused) VALUES (?,?)'),
            running: db.prepare("SELECT data FROM jobs WHERE state='running'"),
            ready: db.prepare(`
                SELECT j.id, j.owner, j.state FROM jobs j
                LEFT JOIN preferences p ON j.owner=p.owner
                WHERE j.state='saving' OR (j.state='waiting' AND coalesce(p.paused,0)=0)
                ORDER BY CASE WHEN j.state='saving' THEN 0 ELSE 1 END, j.position, j.rowid`),
            waiting: db.prepare("SELECT id FROM jobs WHERE owner=? AND state='waiting' ORDER BY position,rowid"),
            move: db.prepare("UPDATE jobs SET position=? WHERE id=? AND owner=? AND state='waiting'"),
            read: db.prepare(`
                UPDATE jobs SET summary=json_remove(summary,'$.unread'), data=json_remove(data,'$.unread')
                WHERE owner=? AND id=? AND state='completed'`),
            dismiss: db.prepare('DELETE FROM jobs WHERE owner=? AND id=?'),
            trim: db.prepare(`
                DELETE FROM jobs WHERE id IN (
                    SELECT id FROM jobs WHERE owner=? AND state IN ('completed','cancelled')
                    ORDER BY json_extract(summary,'$.ended') DESC, rowid DESC LIMIT -1 OFFSET ?
                )`),
        };
    }

    record(job) {
        const { changes } = this.sql.record.run(
            job.id,
            job.owner,
            job.created,
            job.state,
            JSON.stringify(summarize(job)),
            JSON.stringify(job)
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

    setPaused(owner, paused) {
        this.sql.pause.run(owner, Number(paused));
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

    setOrder(owner, ids) {
        this.db.exec('BEGIN');
        try {
            ids.forEach((id, position) => this.sql.move.run(position, id, owner));
            this.db.exec('COMMIT');
        } catch (error) {
            this.db.exec('ROLLBACK');
            throw error;
        }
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
