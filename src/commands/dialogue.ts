import type { Registry } from "../registry";
import fs from "node:fs";
import path from "node:path";
import { Command } from "commander";
import { compile, collectCatalogues, render } from "../core";
import { execute } from "./context";

export function compileFile(
	file: string,
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(command, registry, ({ out, registry }) =>
		(() => {
			const source = fs.readFileSync(file, "utf8");
			return out(
				compile(source, {
					file,
					catalogues: collectCatalogues(source, registry),
				}),
			);
		})(),
	);
}
export function renderFile(
	file: string,
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(
		command,
		registry,
		async ({ store, options, out, registry }) => {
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
			if (!["wav", "mp3"].includes(options.format ?? j.snapshot.export?.format))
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

			try {
				await render(store, j, registry);
			} catch (error: any) {
				j.status = "failed";
				j.error = { stage: j.stage, message: error.message };
				store.add(j);
				throw error;
			}
			store.add(j);
			return out({ jobId: j.id, status: j.status, output: j.output });
		},
	);
}
