import { test } from "vitest";
const assert = require("node:assert/strict");
const { closeRegistry, readiness } = require("../dist/core");

test("readiness reports the composed Wayu status and voice catalogue", async () => {
	const providers = await {
		wayu: {
			voices: async () => [{ id: "custom-voice", name: "Custom voice" }],
			cacheIdentity: "custom",
			readiness: async () => ({
				ready: false,
				message: "Custom provider is unavailable",
			}),
			...{ synthesize: async () => Buffer.alloc(0), async close() {} },
		},
	};

	try {
		const state = await readiness(providers);

		assert.equal(state.providers.wayu.ready, false);
		assert.equal(
			state.providers.wayu.message,
			"Custom provider is unavailable",
		);
	} finally {
		await closeRegistry(providers);
	}
});
