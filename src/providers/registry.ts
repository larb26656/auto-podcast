import { DeterministicProvider } from "./deterministic";
import { wayuDefinition } from "./wayu";
import type { Registry } from "./types";

export function registry(
	options: { includeTestProviders?: boolean } = {},
): Registry {
	const test = process.env.WAYU_TEST_PROVIDER === "1";
	const providers: Registry = { wayu: wayuDefinition(test) };
	if (test && options.includeTestProviders !== false)
		providers["deterministic-test"] = {
			voices: () => [{ id: "test", name: "Test voice" }],
			cacheIdentity: "deterministic-test-v1",
			create: () => new DeterministicProvider(),
			readiness: () => ({ ready: true }),
		};

	return providers;
}
