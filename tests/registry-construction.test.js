const test = require("node:test");
const assert = require("node:assert/strict");
const { composeRegistry } = require("../dist/registry");

test("construction failure waits for previously created providers to close", async () => {
	let closed = false;
	const definition = (create) => ({
		voices: () => [],
		cacheIdentity: "test",
		readiness: () => ({ ready: true }),
		create,
	});
	const failure = new Error("creation failed");
	await assert.rejects(
		async () =>
			composeRegistry({
				first: definition(() => ({
					synthesize: async () => Buffer.alloc(0),
					close: async () => {
						await new Promise((resolve) => setImmediate(resolve));
						closed = true;
					},
				})),
				second: definition(() => {
					throw failure;
				}),
			}),
		(error) => error === failure,
	);
	assert.equal(closed, true);
});

test("construction reports cleanup errors along with the creation error and closes every instance", async () => {
	const closed = [];
	const definition = (create) => ({
		voices: () => [],
		cacheIdentity: "test",
		readiness: () => ({ ready: true }),
		create,
	});
	const provider = (name, fail) => ({
		synthesize: async () => Buffer.alloc(0),
		close: async () => {
			closed.push(name);
			if (fail) throw new Error("close failed");
		},
	});
	await assert.rejects(
		() =>
			composeRegistry({
				first: definition(() => provider("first", true)),
				second: definition(() => provider("second", false)),
				broken: definition(() => {
					throw new Error("creation failed");
				}),
			}),
		(error) =>
			/creation failed/.test(String(error)) &&
			/close failed/.test(String(error)),
	);
	assert.deepEqual(closed.sort(), ["first", "second"]);
});
