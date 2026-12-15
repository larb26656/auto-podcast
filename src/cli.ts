#!/usr/bin/env node
import { Command, CommanderError } from "commander";
import { submit, generate, status, list, cancel } from "./commands/jobs";
import { worker, workerOwnsRegistry } from "./commands/worker";
import { compileFile, renderFile } from "./commands/dialogue";
import { cache, clean } from "./commands/storage";
import { voices, checkReadiness, providers } from "./commands/environment";

import { registry, closeRegistry } from "./registry";
import { configureRegistry } from "./commands/context";

const program = new Command();
program
	.name("auto-podcast")
	.description("Compile dialogue and produce local audio")
	.option("--json", "output compact JSON");
program.exitOverride();
program.configureOutput({ writeErr: () => {} });

function command(name: string, description: string, argument?: string) {
	const sub = program
		.command(name)
		.description(description)
		.option("--json", "output compact JSON");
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
	.option("--overwrite", "replace an existing output")
	.action(renderFile);
command("status", "Show a job", "<jobId>").action(status);
command("cancel", "Request job cancellation", "<jobId>").action(cancel);
command("list", "List jobs").action(list);
command("cache", "Show cache usage").action(cache);
command("clean", "Clean cached clips or jobs")
	.option("--cache", "remove cached clips")
	.option("--jobs", "remove jobs")
	.action(clean);
command(
	"providers",
	"List providers or show provider details",
	"[provider]",
).action(providers);
command("voices", "List voices").action(voices);
command("readiness", "Check dependencies").action(checkReadiness);
command("worker", "Process queued jobs").action(worker);

async function main() {
	let workError: unknown;
	let providersRegistry: Awaited<ReturnType<typeof registry>> | undefined;
	try {
		providersRegistry = await registry();
		configureRegistry(providersRegistry);
		await program.parseAsync(process.argv);
	} catch (error) {
		if (!(error instanceof CommanderError && error.exitCode === 0))
			workError = error;
	}
	let cleanupError: unknown;
	try {
		if (providersRegistry && !workerOwnsRegistry)
			await closeRegistry(providersRegistry);
	} catch (error) {
		cleanupError = error;
	}
	if (workError || cleanupError) {
		const e = workError as
			| { diagnostics?: unknown[]; code?: string; message?: string }
			| undefined;
		const diagnostics = e
			? e.diagnostics || [
					{
						code: e.code || "ERROR",
						message: e.message?.replace(/^error: /, "") || String(workError),
					},
				]
			: [];
		if (cleanupError)
			diagnostics.push({ code: "CLEANUP", message: String(cleanupError) });

		console.log(
			process.argv.includes("--json")
				? JSON.stringify({ diagnostics })
				: JSON.stringify({ diagnostics }, null, 2),
		);
		process.exitCode = 2;
	}
}
void main();
