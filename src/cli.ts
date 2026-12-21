#!/usr/bin/env node
import { Command, CommanderError } from "commander";
import { submit, generate, status, list, cancel } from "./commands/jobs";
import { worker } from "./commands/worker";
import { compileFile, renderFile } from "./commands/dialogue";
import { cache, clean } from "./commands/storage";
import {
	voices,
	checkReadiness,
	providers,
	usage,
} from "./commands/environment";

import { Application, registry } from "./application";

function createProgram(app: Application) {
	const providersRegistry = app.providers;
	const program = new Command();

	program
		.name("auto-podcast")
		.description("Compile dialogue and produce local audio")
		.option("--json", "output compact JSON");
	program.exitOverride();
	program.configureOutput({ writeErr: () => {} });

	function bind(handler: (...args: any[]) => unknown) {
		return async (...args: any[]) => {
			await handler(...args, providersRegistry);
		};
	}

	function command(name: string, description: string, argument?: string) {
		const sub = program
			.command(name)
			.description(description)
			.option("--json", "output compact JSON");

		if (argument) sub.argument(argument);

		return sub;
	}

	command("compile", "Compile a YAML dialogue", "<file>").action(
		bind(compileFile),
	);

	for (const [name, description, handler] of [
		["submit", "Queue a dialogue for rendering", submit],
		["generate", "Queue speech generation", generate],
	] as const) {
		command(name, description, "<file>")
			.option("--format <format>", "output format (wav or mp3)")
			.option("--output <path>", "output destination")
			.option("--overwrite", "replace an existing output")
			.action(bind(handler));
	}

	command("render", "Render a compiled snapshot", "<file>")
		.option("--assets <file>", "JSON map of speech assets")
		.option("--format <format>", "output format (wav or mp3)")
		.option("--output <path>", "output destination")
		.option("--overwrite", "replace an existing output")
		.action(bind(renderFile));
	command("status", "Show a job", "<jobId>").action(bind(status));
	command("cancel", "Request job cancellation", "<jobId>").action(bind(cancel));
	command("list", "List jobs").action(bind(list));
	command("cache", "Show cache usage").action(bind(cache));
	command("clean", "Clean cached clips or jobs")
		.option("--cache", "remove cached clips")
		.option("--jobs", "remove jobs")
		.action(bind(clean));
	command(
		"providers",
		"List providers or show provider details",
		"[provider]",
	).action(bind(providers));
	command("usage", "Show provider usage", "<provider>").action(bind(usage));
	command("voices", "List voices").action(bind(voices));
	command("readiness", "Check dependencies").action(bind(checkReadiness));
	command("worker", "Process queued jobs").action((options, command) =>
		worker(options, command, app),
	);
	return program;
}

export async function main(createRegistry = registry) {
	let workError: unknown;
	let app: Application | undefined;

	try {
		app = new Application(await createRegistry());
		const program = createProgram(app);

		await program.parseAsync(process.argv);
	} catch (error) {
		if (!(error instanceof CommanderError && error.exitCode === 0))
			workError = error;
	}

	let cleanupError: unknown;

	try {
		if (app) await app.close();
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

if (require.main === module) void main();
