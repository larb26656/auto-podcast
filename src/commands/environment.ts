import { Command } from "commander";
import { readiness, VOICES } from "../core";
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
