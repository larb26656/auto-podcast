import fs from "node:fs";
import path from "node:path";
import { Command } from "commander";
import { execute } from "./context";

export function cache(_options: unknown, command: Command) { return execute(command, ({ store, out }) => {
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
export function clean(_options: unknown, command: Command) { return execute(command, ({ store, options, out }) => {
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
