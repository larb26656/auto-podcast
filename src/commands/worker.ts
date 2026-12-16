import { Command } from "commander";
import { runJob } from "../core";
import { context } from "./context";
import type { Application } from "../application";

export async function worker(
	_options: unknown,
	command: Command,
	app: Application,
) {
	const { store, out } = context(command, app.providers);
	let stopping = false;
	const stop = () => {
		stopping = true;
	};

	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
	let fd: number | undefined;

	app.afterProvidersClose(() => {
		try {
			if (fd !== undefined) store.release(fd);
		} finally {
			process.removeListener("SIGINT", stop);
			process.removeListener("SIGTERM", stop);
		}
	});
	{
		fd = store.claim();
		if (process.send) {
			await new Promise<void>((resolve, reject) =>
				process.send!({ ready: true }, (error) =>
					error ? reject(error) : resolve(),
				),
			);
			process.disconnect?.();
		}

		for (let i = 0; fd === undefined && i < 20 && !stopping; i++) {
			await new Promise((resolve) => setTimeout(resolve, 100));
			fd = store.claim();
		}

		if (fd === undefined && !stopping) {
			out({ error: "worker already active", code: "WORKER_LOCKED" });
			process.exitCode = 1;
		}

		while (!stopping && fd !== undefined) {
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

			await runJob(store, j, app.providers);
		}
	}
}
