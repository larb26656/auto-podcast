import { Command } from "commander";
import { runJob, DeterministicProvider, WayuProvider } from "../core";
import { context } from "./context";

export async function worker(_options: unknown, command: Command) {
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
