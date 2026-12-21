import type { Registry } from "../registry";
import { Command } from "commander";
import { readiness } from "../core";
import { execute } from "./context";

export function voices(
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(command, registry, async ({ out, registry }) => {
		const results = await Promise.all(
			Object.entries(registry).map(async ([provider, instance]) => {
				try {
					return { provider, voices: await instance.voices() };
				} catch (error) {
					return {
						provider,
						voices: [],
						error: error instanceof Error ? error.message : String(error),
					};
				}
			}),
		);

		if (results.some((result) => "error" in result)) process.exitCode = 1;

		return out({ providers: results });
	});
}

export function checkReadiness(
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(command, registry, async ({ out, registry }) => {
		const state = await readiness(registry);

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

export function usage(
	name: string,
	_options: unknown,
	command: Command,
	registry: Registry,
) {
	return execute(command, registry, async ({ out, registry }) => {
		if (!Object.hasOwn(registry, name))
			throw new Error(`Unknown provider: ${name}`);

		const provider = registry[name];

		if (!provider.getUsage)
			throw new Error(`Usage is unsupported for provider: ${name}`);

		out(await provider.getUsage());
	});
}
