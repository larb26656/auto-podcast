#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fork } from "node:child_process";
import { Command, CommanderError } from "commander";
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
type CliOptions = { json?: boolean; assets?: string; format?: string; output?: string; overwrite?: boolean; cache?: boolean; jobs?: boolean };

type Context = { options: CliOptions; store: Store; out: (value: any) => void };
function context(command: Command): Context {
  const options = { ...program.opts(), ...command.opts() };
  return { options, store: new Store(), out: (value) => console.log(options.json ? JSON.stringify(value) : JSON.stringify(value, null, 2)) };
}
async function execute(command: Command, action: (ctx: Context) => unknown) {
  try {
    await action(context(command));
  } catch (e: any) {
    const options = { ...program.opts(), ...command.opts() };
    const response = { diagnostics: e.diagnostics || [{ code: e.code || "ERROR", message: e.message }] };
    console.log(options.json ? JSON.stringify(response) : JSON.stringify(response, null, 2));
    process.exitCode = 2;
  }
}
async function worker(_options: unknown, command: Command) {
  const { store, out } = context(command);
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
}
function voices(_options: unknown, command: Command) { return execute(command, ({ out }) => out({ voices: VOICES })); }
function checkReadiness(_options: unknown, command: Command) { return execute(command, ({ out }) => {
  const state = readiness();
  if (!state.python || !state.ffmpeg) process.exitCode = 1;
  return out(state);
}); }
function compileFile(file: string, _options: unknown, command: Command) { return execute(command, ({ out }) => out(compile(fs.readFileSync(file, "utf8"), { file }))); }
function renderFile(file: string, _options: unknown, command: Command) { return execute(command, async ({ store, options, out }) => {
      const snapshot = JSON.parse(fs.readFileSync(file!, "utf8")),
        assets = options.assets,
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
        !["wav", "mp3"].includes(options.format ?? j.snapshot.export?.format)
      )
        throw new Error("format must be wav or mp3");
      if (
        typeof j.snapshot.export?.overwrite !== "boolean" &&
        j.snapshot.export?.overwrite !== undefined
      )
        throw new Error("overwrite must be a boolean");
      if (options.format) {
        const format = options.format;
        if (format !== "wav" && format !== "mp3")
          throw new Error("format must be wav or mp3");
        j.snapshot.export.format = format;
      }
      if (options.output)
        j.snapshot.export.destination = path.resolve(options.output!);
      if (options.overwrite) j.snapshot.export.overwrite = true;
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
}); }
function queue(file: string, command: Command, generateOnly: boolean) { return execute(command, async ({ store, options, out }) => {
      const t = compile(fs.readFileSync(file!, "utf8"), {
          file,
          format: (options.format || undefined) as any,
          destination: options.output
            ? path.resolve(options.output!)
            : undefined,
          overwrite: options.overwrite ? true : undefined,
        }),
        j: any = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          status: "queued",
          stage: generateOnly ? "generate" : "queued",
          progress: {
            completed: 0,
            total: t.entries.filter((e: any) => e.type === "speech").length,
          },
          snapshot: t,
          generateOnly: generateOnly,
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
}); }
function submit(file: string, _options: unknown, command: Command) { return queue(file, command, false); }
function generate(file: string, _options: unknown, command: Command) { return queue(file, command, true); }
function status(file: string, _options: unknown, command: Command) { return execute(command, ({ store, out }) => {
  const job = store.get(file);
  if (!job) throw new Error("job not found");
  return out(job);
}); }
function list(_options: unknown, command: Command) { return execute(command, ({ store, out }) => out(store.jobs)); }
function cache(_options: unknown, command: Command) { return execute(command, ({ store, out }) => {
      const dir = path.join(store.dir, "cache");
      const files = fs.readdirSync(dir);
      return out({
        files: files.length,
        bytes: files.reduce(
          (n, f) => n + fs.statSync(path.join(dir, f)).size,
          0,
        ),
      });
}); }
function clean(_options: unknown, command: Command) { return execute(command, ({ store, options, out }) => {
      const fd = store.claim();
      if (fd === undefined)
        throw new Error("Cannot clean while a worker is active");
      try {
        if (!options.cache && !options.jobs)
          throw new Error("Specify --cache or --jobs");
        if (options.cache)
          fs.rmSync(path.join(store.dir, "cache"), {
            recursive: true,
            force: true,
          });
        if (options.jobs) {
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
}); }
function cancel(file: string, _options: unknown, command: Command) { return execute(command, ({ store, out }) => {
  const j = store.get(file);
  if (!j) throw new Error("job not found");
  store.cancel(j.id);
  return out({ jobId: j.id, status: "cancellation-requested" });
}); }
const program = new Command();
program.name("auto-podcast").description("Compile dialogue and produce local audio").option("--json", "output compact JSON");
program.exitOverride();
program.configureOutput({ writeErr: () => {} });

function command(name: string, description: string, argument?: string) {
  const sub = program.command(name).description(description).option("--json", "output compact JSON");
  if (argument) sub.argument(argument);
  return sub;
}
command("compile", "Compile a YAML dialogue", "<file>").action(compileFile);
for (const [name, description, handler] of [
  ["submit", "Queue a dialogue for rendering", submit],
  ["generate", "Queue speech generation", generate],
] as const) {
  command(name, description, "<file>")
    .option("--format <format>", "output format (wav or mp3)")
    .option("--output <path>", "output destination")
    .option("--overwrite", "replace an existing output")
    .action(handler);
}
command("render", "Render a compiled snapshot", "<file>")
  .option("--assets <file>", "JSON map of speech assets")
  .option("--format <format>", "output format (wav or mp3)")
  .option("--output <path>", "output destination")
  .option("--overwrite", "replace an existing output").action(renderFile);
command("status", "Show a job", "<jobId>").action(status);
command("cancel", "Request job cancellation", "<jobId>").action(cancel);
command("list", "List jobs").action(list);
command("cache", "Show cache usage").action(cache);
command("clean", "Clean cached clips or jobs").option("--cache", "remove cached clips").option("--jobs", "remove jobs").action(clean);
command("voices", "List voices").action(voices);
command("readiness", "Check dependencies").action(checkReadiness);
command("worker", "Process queued jobs").action(worker);

program.parseAsync(process.argv).catch((error: unknown) => {
  if (error instanceof CommanderError && error.exitCode === 0) return;
  const message = error instanceof Error ? error.message.replace(/^error: /, "") : String(error);
  const response = { diagnostics: [{ code: "ERROR", message }] };
  console.log(process.argv.includes("--json") ? JSON.stringify(response) : JSON.stringify(response, null, 2));
  process.exitCode = 2;
});
