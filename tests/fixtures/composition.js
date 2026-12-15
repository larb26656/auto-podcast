const { VOICES } = require("../../dist/providers/wayu");
const { composeRegistry } = require("../../dist/registry");
const { DeterministicProvider } = require("./deterministic");
function definitions() {
	return {
		wayu: {
			voices: () => VOICES.map((id) => ({ id, name: id.replaceAll("_", " ") })),
			cacheIdentity: "deterministic-wayu-v1",
			create: () => new DeterministicProvider(),
			readiness: () => ({ ready: true }),
		},
		"deterministic-test": {
			voices: () => [{ id: "test", name: "Test voice" }],
			cacheIdentity: "deterministic-test-v1",
			create: () => new DeterministicProvider(),
			readiness: () => ({ ready: true }),
		},
	};
}
module.exports = {
	definitions,
	registry: () => composeRegistry(definitions()),
	DeterministicProvider,
};
