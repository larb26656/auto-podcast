const { VOICES } = require("../../dist/providers/wayu");
const { DeterministicProvider } = require("./deterministic");

function definitions() {
	const wayu = new DeterministicProvider();

	wayu.voices = async () =>
		VOICES.map((id) => ({ id, name: id.replaceAll("_", " ") }));
	wayu.cacheIdentity = "deterministic-wayu-v1";
	const test = new DeterministicProvider();

	test.voices = async () => [{ id: "test", name: "Test voice" }];
	test.cacheIdentity = "deterministic-test-v1";
	return { wayu, "deterministic-test": test };
}

module.exports = {
	definitions,
	registry: async () => definitions(),
	DeterministicProvider,
};
