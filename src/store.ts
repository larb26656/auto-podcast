import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Speech, Transcript } from "./compiler";
import { key } from "./audio/cache";
import { pcmData } from "./audio/wav";

function root() {
	return (
		process.env.AUTO_PODCAST_DATA_DIR ||
		path.join(os.homedir(), ".auto-podcast")
	);
}

export type Job = {
	id: string;
	status: string;
	stage: string;
	progress: {
		completed: number;
		total: number;
		current?: string;
		waiting?: { reason: string; retryAt: number; attempt: number };
	};
	snapshot: Transcript;
	output?: string;
	error?: { stage: string; clip?: string; message: string };
	cancel?: boolean;
	created: number;
	assets?: Record<string, string>;
	plan?: any;
};

export class Store {
	dir: string;

	private db: DatabaseSync;

	private lockDb?: DatabaseSync;

	constructor(dir = root()) {
		this.dir = dir;
		fs.mkdirSync(path.join(dir, "jobs"), { recursive: true });
		fs.mkdirSync(path.join(dir, "cache"), { recursive: true });
		this.db = new DatabaseSync(path.join(dir, "jobs.sqlite"));
		this.db.exec(
			"PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS jobs (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, data TEXT NOT NULL)",
		);
	}

	get jobs(): Job[] {
		return (
			this.db.prepare("SELECT data FROM jobs ORDER BY seq").all() as {
				data: string;
			}[]
		).map((row) => JSON.parse(row.data));
	}

	add(j: Job) {
		this.db
			.prepare("INSERT INTO jobs (id, data) VALUES (?, ?)")
			.run(j.id, JSON.stringify(j));
	}

	get(id: string): Job | undefined {
		const row = this.db.prepare("SELECT data FROM jobs WHERE id = ?").get(id) as
			| { data: string }
			| undefined;

		return row ? JSON.parse(row.data) : undefined;
	}

	update(j: Job) {
		// Preserve a cancellation requested by another process while this job was running.
		this.db
			.prepare(
				"UPDATE jobs SET data = json_set(?, '$.cancel', COALESCE(json_extract(data, '$.cancel'), json_extract(?, '$.cancel'), 0)) WHERE id = ?",
			)
			.run(JSON.stringify(j), JSON.stringify(j), j.id);
	}

	clearJobs() {
		this.db.exec("DELETE FROM jobs; VACUUM; PRAGMA wal_checkpoint(TRUNCATE)");
	}

	cancel(id: string) {
		this.db
			.prepare(
				"UPDATE jobs SET data = json_set(data, '$.cancel', json('true')) WHERE id = ?",
			)
			.run(id);
	}

	cachePath(c: Speech, identity: string) {
		return path.join(this.dir, "cache", key(c, identity) + ".wav");
	}

	cache(c: Speech, identity: string) {
		const f = this.cachePath(c, identity);

		if (!fs.existsSync(f)) return undefined;

		const audio = fs.readFileSync(f);

		try {
			pcmData(audio);
			return audio;
		} catch {
			return undefined;
		}
	}

	put(c: Speech, b: Buffer, identity: string) {
		pcmData(b);
		const f = this.cachePath(c, identity);
		const tmp = f + "." + crypto.randomUUID() + ".tmp";

		try {
			fs.writeFileSync(tmp, b, { flag: "wx" });
			fs.renameSync(tmp, f);
		} finally {
			fs.rmSync(tmp, { force: true });
		}
	}

	claim(): number | undefined {
		if (this.lockDb) return undefined;

		const db = new DatabaseSync(path.join(this.dir, "worker-lock.sqlite"));

		try {
			db.exec("PRAGMA busy_timeout=0; BEGIN IMMEDIATE");
			this.lockDb = db;
			return 1;
		} catch (error: any) {
			db.close();
			if ((error.errcode & 255) === 5 || (error.errcode & 255) === 6)
				return undefined;

			throw error;
		}
	}

	release(_token: number) {
		const db = this.lockDb;

		this.lockDb = undefined;

		try {
			db?.exec("ROLLBACK");
		} finally {
			db?.close();
		}
	}
}
