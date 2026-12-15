import { Command } from "commander";
import { readiness, VOICES } from "../core";
import { registry } from "../registry";
import { execute } from "./context";

export function voices(_options: unknown, command: Command) {
	return execute(command, ({ out }) => out({ voices: VOICES }));
}
export function checkReadiness(_options: unknown, command: Command) {
	return execute(command, ({ out }) => {
		const state = readiness();
		if (!state.python || !state.ffmpeg) process.exitCode = 1;

		return out(state);
	});
}

export function providers(
	name: string | undefined,
	_options: unknown,
	command: Command,
) {
	return execute(command, ({ out }) => {
		const available = registry({ includeTestProviders: false });
		if (!name) return out({ providers: Object.keys(available) });

		if (!Object.hasOwn(available, name))
			throw new Error(`Unknown provider: ${name}`);

		try {
			return out({ provider: name, voices: available[name].voices() });
		} catch (error) {
			throw new Error(
				`Voice catalogue unavailable for ${name}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	});
}
