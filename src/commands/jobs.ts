import type { Registry } from "../registry";
import fs from "node:fs";
import path from "node:path";
import { fork } from "node:child_process";
import { Command } from "commander";
import { compile, collectCatalogues } from "../core";
import { execute } from "./context";

function queue(
	file: string,
	command: Command,
	generateOnly: boolean,
	registry: Registry,
) {
	return execute(
		command,
		registry,
		async ({ store, options, out, registry }) => {
			const source = fs.readFileSync(file!, "utf8");
			const t = compile(source, {
					file,
					catalogues: await collectCatalogues(source, registry),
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
		},
	);
}

export function submit(
	file: string,
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return queue(file, command, false, registry);
}

export function generate(
	file: string,
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return queue(file, command, true, registry);
}

export function status(
	file: string,
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(command, registry, ({ store, out }) => {
		const job = store.get(file);

		if (!job) throw new Error("job not found");

		return out(job);
	});
}

export function list(_options: unknown, command: Command, registry: Registry) {
	return execute(command, registry, ({ store, out }) => out(store.jobs));
}

export function cancel(
	file: string,
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(command, registry, ({ store, out }) => {
		const j = store.get(file);

		if (!j) throw new Error("job not found");

		store.cancel(j.id);
		return out({ jobId: j.id, status: "cancellation-requested" });
	});
}
