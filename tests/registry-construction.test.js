const test = require("node:test");
const assert = require("node:assert/strict");
const { closeRegistry } = require("../dist/registry");

test("registry closes a shared instance once and reports cleanup failures", async () => {
	let calls = 0;
	const shared = {
		close() {
			calls++;
			throw new Error("close failed");
		},
	};
	let otherClosed = false;
	await assert.rejects(
		closeRegistry({
			first: shared,
			alias: shared,
			other: {
				close() {
					otherClosed = true;
				},
			},
		}),
		/close failed/,
	);
	assert.equal(calls, 1);
	assert.equal(otherClosed, true);
});
