import type { Registry } from "../registry";
import { Command } from "commander";
import { readinessAsync } from "../core";
import { execute } from "./context";

export function voices(
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(command, registry, async ({ out, registry }) =>
		out({ voices: (await registry.wayu.voices()).map((voice) => voice.id) }),
	);
}
export function checkReadiness(
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(command, registry, async ({ out, registry }) => {
		const state = await readinessAsync(registry);
		if (
			!Object.values(state.providers).every((provider) => provider.ready) ||
			!state.ffmpeg
		)
			process.exitCode = 1;

		return out(state);
	});
}

export function providers(
	name: string | undefined,
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(command, registry, async ({ out, registry }) => {
		const available = registry;
		if (!name) return out({ providers: Object.keys(available) });

		if (!Object.hasOwn(available, name))
			throw new Error(`Unknown provider: ${name}`);

		try {
			return out({ provider: name, voices: await available[name].voices() });
		} catch (error) {
			throw new Error(
				`Voice catalogue unavailable for ${name}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	});
}
