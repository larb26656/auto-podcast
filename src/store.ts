import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Speech, Transcript } from "./compiler";
import { key, pcmData } from "./provider";
function root() {
  return process.env.WAYU_DATA_DIR || path.join(os.homedir(), ".wayu-dialogue");
}
export type Job = {
  id: string;
  status: string;
  stage: string;
  progress: { completed: number; total: number; current?: string };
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
    this.db.exec("CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY)");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (
        !this.db
          .prepare("SELECT 1 FROM metadata WHERE key = 'legacy-imported'")
          .get()
      ) {
        const legacy = path.join(dir, "jobs.json");
        if (fs.existsSync(legacy)) {
          const jobs = JSON.parse(fs.readFileSync(legacy, "utf8")) as Job[];
          const insert = this.db.prepare(
            "INSERT OR IGNORE INTO jobs (id, data) VALUES (?, ?)",
          );
          for (const job of jobs) insert.run(job.id, JSON.stringify(job));
        }
        this.db
          .prepare("INSERT INTO metadata (key) VALUES ('legacy-imported')")
          .run();
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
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
    const row = this.db
      .prepare("SELECT data FROM jobs WHERE id = ?")
      .get(id) as { data: string } | undefined;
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
    fs.rmSync(path.join(this.dir, "jobs.json"), { force: true });
  }
  cancel(id: string) {
    this.db
      .prepare(
        "UPDATE jobs SET data = json_set(data, '$.cancel', json('true')) WHERE id = ?",
      )
      .run(id);
  }
  cachePath(c: Speech) {
    return path.join(this.dir, "cache", key(c) + ".wav");
  }
  cache(c: Speech) {
    const f = this.cachePath(c);
    if (!fs.existsSync(f)) return undefined;
    const audio = fs.readFileSync(f);
    try {
      pcmData(audio);
      return audio;
    } catch {
      return undefined;
    }
  }
  put(c: Speech, b: Buffer) {
    pcmData(b);
    const f = this.cachePath(c);
    const tmp = f + "." + crypto.randomUUID() + ".tmp";
    fs.writeFileSync(tmp, b);
    fs.renameSync(tmp, f);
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
    this.lockDb?.exec("ROLLBACK");
    this.lockDb?.close();
    this.lockDb = undefined;
  }
}
