import { Command } from "commander";
import { Store } from "../core";
import type { Registry } from "../registry";

let applicationRegistry: Registry;
export function configureRegistry(registry: Registry) {
	applicationRegistry = registry;
}

export type CliOptions = {
	json?: boolean;
	assets?: string;
	format?: string;
	output?: string;
	overwrite?: boolean;
	cache?: boolean;
	jobs?: boolean;
};

export type Context = {
	options: CliOptions;
	store: Store;
	registry: Registry;
	out: (value: unknown) => void;
};

export function context(command: Command): Context {
	const options: CliOptions = { ...command.parent?.opts(), ...command.opts() };
	return {
		options,
		store: new Store(),
		registry: applicationRegistry,
		out: (value) =>
			console.log(
				options.json ? JSON.stringify(value) : JSON.stringify(value, null, 2),
			),
	};
}

export async function execute(
	command: Command,
	action: (ctx: Context) => unknown,
) {
	await action(context(command));
}
