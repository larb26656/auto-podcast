const test = require("node:test");
const assert = require("node:assert/strict");
const { composeRegistry, closeRegistry, readiness } = require("../dist/core");

test("readiness reports the composed Wayu status and voice catalogue", async () => {
	const providers = await composeRegistry({
		wayu: {
			voices: () => [{ id: "custom-voice", name: "Custom voice" }],
			cacheIdentity: "custom",
			readiness: () => ({
				ready: false,
				message: "Custom provider is unavailable",
			}),
			create: () => ({ synthesize: async () => Buffer.alloc(0) }),
		},
	});
	try {
		const state = readiness(providers);
		assert.equal(state.python, false);
		assert.equal(state.pythonError, "Custom provider is unavailable");
		assert.deepEqual(state.voices, ["custom-voice"]);
	} finally {
		await closeRegistry(providers);
	}
});
