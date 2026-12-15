import { spawnSync } from "node:child_process";
import path from "node:path";
import { VOICES, MODEL_REVISION, PROVIDER_REVISION } from "./compiler";
import { DeterministicProvider, Provider, WayuProvider } from "./provider";

export type Voice = { id: string; name: string };

export type ProviderDefinition = {
	voices(): Voice[];
	cacheIdentity: string;
	create(): Provider;
	readiness(): { ready: boolean; message?: string };
};

export type Registry = Record<string, ProviderDefinition>;

export function registry(
	options: { includeTestProviders?: boolean } = {},
): Registry {
	const test = process.env.WAYU_TEST_PROVIDER === "1";
	const providers: Registry = {
		wayu: {
			voices: () => VOICES.map((id) => ({ id, name: id.replaceAll("_", " ") })),
			cacheIdentity: test
				? "deterministic-wayu-v1"
				: `wayu:${MODEL_REVISION}:${PROVIDER_REVISION}`,
			create: () => (test ? new DeterministicProvider() : new WayuProvider()),
			readiness: () => {
				const python =
					process.env.WAYU_PYTHON ||
					path.resolve(__dirname, "../.venv/bin/python");
				const result = spawnSync(
					python,
					["-c", "import soundfile, huggingface_hub, wayu_tts"],
					{ encoding: "utf8" },
				);
				return {
					ready: test || result.status === 0,
					message:
						result.status === 0
							? undefined
							: result.stderr || result.error?.message,
				};
			},
		},
	};
	if (test && options.includeTestProviders !== false)
		providers["deterministic-test"] = {
			voices: () => [{ id: "test", name: "Test voice" }],
			cacheIdentity: "deterministic-test-v1",
			create: () => new DeterministicProvider(),
			readiness: () => ({ ready: true }),
		};

	return providers;
}
