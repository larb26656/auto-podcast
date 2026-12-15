#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fork } from "node:child_process";
import {
  compile,
  Store,
  runJob,
  render,
  readiness,
  DeterministicProvider,
  WayuProvider,
  VOICES,
} from "./core";
const a = process.argv.slice(2),
  cmd = a[0],
  json = a.includes("--json"),
  out = (x: any) =>
    console.log(json ? JSON.stringify(x) : JSON.stringify(x, null, 2)),
  val = (x: string) => {
    const i = a.indexOf(x);
    return i < 0 ? undefined : a[i + 1];
  };
const store = new Store();
async function main() {
  if (cmd === "worker") {
    let fd = store.claim();
    if (process.send) {
      await new Promise<void>((resolve, reject) =>
        process.send!({ ready: true }, (error) =>
          error ? reject(error) : resolve(),
        ),
      );
      process.disconnect?.();
    }
    for (let i = 0; fd === undefined && i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      fd = store.claim();
    }
    if (fd === undefined) {
      out({ error: "worker already active", code: "WORKER_LOCKED" });
      process.exitCode = 1;
      return;
    }
    const provider =
      process.env.WAYU_TEST_PROVIDER === "1"
        ? new DeterministicProvider()
        : new WayuProvider();
    try {
      for (;;) {
        const j: any = store.jobs.find(
          (x) => x.status === "queued" || x.status === "running",
        );
        if (!j) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          if (
            !store.jobs.some(
              (x) => x.status === "queued" || x.status === "running",
            )
          )
            break;
          continue;
        }
        await runJob(store, j, provider);
      }
    } finally {
      if (provider instanceof WayuProvider) provider.close();
      store.release(fd);
    }
    return;
  }
  try {
    if (cmd === "voices") return out({ voices: VOICES });
    if (cmd === "readiness") {
      const state = readiness();
      if (!state.python || !state.ffmpeg) process.exitCode = 1;
      return out(state);
    }
    if (cmd === "compile") {
      const file = a[1];
      return out(compile(fs.readFileSync(file, "utf8"), { file }));
    }
    if (cmd === "render") {
      const file = a[1],
        snapshot = JSON.parse(fs.readFileSync(file, "utf8")),
        assets = val("--assets"),
        j: any = {
          id: "render-" + Date.now().toString(36),
          status: "running",
          stage: "render",
          progress: { completed: 0, total: 0 },
          snapshot,
          assets: assets ? JSON.parse(fs.readFileSync(assets, "utf8")) : {},
          created: Date.now(),
        };
      if (
        !["wav", "mp3"].includes(val("--format") ?? j.snapshot.export?.format)
      )
        throw new Error("format must be wav or mp3");
      if (
        typeof j.snapshot.export?.overwrite !== "boolean" &&
        j.snapshot.export?.overwrite !== undefined
      )
        throw new Error("overwrite must be a boolean");
      if (val("--format")) {
        const format = val("--format");
        if (format !== "wav" && format !== "mp3")
          throw new Error("format must be wav or mp3");
        j.snapshot.export.format = format;
      }
      if (val("--output"))
        j.snapshot.export.destination = path.resolve(val("--output")!);
      if (a.includes("--overwrite")) j.snapshot.export.overwrite = true;
      store.add(j);
      try {
        await render(store, j);
      } catch (error: any) {
        j.status = "failed";
        j.error = { stage: j.stage, message: error.message };
        store.update(j);
        throw error;
      }
      return out({ jobId: j.id, status: j.status, output: j.output });
    }
    if (cmd === "submit" || cmd === "generate") {
      const file = a[1],
        t = compile(fs.readFileSync(file, "utf8"), {
          file,
          format: (val("--format") || undefined) as any,
          destination: val("--output")
            ? path.resolve(val("--output")!)
            : undefined,
          overwrite: a.includes("--overwrite") ? true : undefined,
        }),
        j: any = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          status: "queued",
          stage: cmd === "generate" ? "generate" : "queued",
          progress: {
            completed: 0,
            total: t.entries.filter((e: any) => e.type === "speech").length,
          },
          snapshot: t,
          generateOnly: cmd === "generate",
          created: Date.now(),
        };
      store.add(j);
      try {
        const w = fork(process.argv[1], ["worker"], {
          detached: true,
          stdio: "ignore",
        });
        await new Promise<void>((resolve, reject) => {
          let acknowledged = false;
          w.once("message", () => {
            acknowledged = true;
            resolve();
          });
          w.once("error", reject);
          w.once("exit", (code) => {
            if (!acknowledged)
              reject(new Error(`worker exited during startup (code ${code})`));
          });
        });
        w.unref();
        return out({ jobId: j.id, status: "queued" });
      } catch (e: any) {
        j.error = {
          stage: "startup",
          message: `worker failed to start: ${e.message}; run the worker command manually`,
        };
        store.update(j);
        process.exitCode = 1;
        return out({ jobId: j.id, error: j.error });
      }
    }
    if (cmd === "status") {
      const job = store.get(a[1]);
      if (!job) throw new Error("job not found");
      return out(job);
    }
    if (cmd === "list") return out(store.jobs);
    if (cmd === "cache") {
      const dir = path.join(store.dir, "cache");
      const files = fs.readdirSync(dir);
      return out({
        files: files.length,
        bytes: files.reduce(
          (n, f) => n + fs.statSync(path.join(dir, f)).size,
          0,
        ),
      });
    }
    if (cmd === "clean") {
      const fd = store.claim();
      if (fd === undefined)
        throw new Error("Cannot clean while a worker is active");
      try {
        if (!a.includes("--cache") && !a.includes("--jobs"))
          throw new Error("Specify --cache or --jobs");
        if (a.includes("--cache"))
          fs.rmSync(path.join(store.dir, "cache"), {
            recursive: true,
            force: true,
          });
        if (a.includes("--jobs")) {
          store.clearJobs();
          fs.rmSync(path.join(store.dir, "jobs"), {
            recursive: true,
            force: true,
          });
        }
        fs.mkdirSync(path.join(store.dir, "cache"), { recursive: true });
        fs.mkdirSync(path.join(store.dir, "jobs"), { recursive: true });
        return out({ cleaned: true });
      } finally {
        store.release(fd);
      }
    }
    if (cmd === "cancel") {
      const j = store.get(a[1]);
      if (!j) throw new Error("job not found");
      store.cancel(j.id);
      return out({ jobId: j.id, status: "cancellation-requested" });
    }
    throw new Error(
      "commands: compile submit generate render status list cancel cache clean voices readiness",
    );
  } catch (e: any) {
    out({
      diagnostics: e.diagnostics || [
        { code: e.code || "ERROR", message: e.message },
      ],
    });
    process.exitCode = 2;
  }
}
main();
