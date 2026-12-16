import { test } from "vitest";
const assert = require("node:assert/strict");
const path = require("node:path");
const { WayuProvider } = require("../dist/provider");

process.env.WAYU_PYTHON = path.resolve(
	__dirname,
	"fixtures/wayu-subprocess.js",
);
const speech = (text) => ({ text, voice: "f_young_clear", speed: 1, seed: 1 });

test("concurrent requests receive their own audio", async () => {
	const provider = new WayuProvider();

	try {
		const results = await Promise.all([
			provider.synthesize(speech("first")),
			provider.synthesize(speech("second")),
		]);

		assert.deepEqual(
			results.map((audio) => audio.toString()),
			["first", "second"],
		);
	} finally {
		await provider.close();
	}
});

test("reports invalid protocol responses and does not reuse a corrupted subprocess", async () => {
	const provider = new WayuProvider();

	try {
		await assert.rejects(
			provider.synthesize(speech("malformed")),
			/Wayu provider.*protocol/i,
		);
		await assert.rejects(
			provider.synthesize(speech("later")),
			/Wayu provider/i,
		);
	} finally {
		await provider.close();
	}
});

test("reports a subprocess failure and preserves provider errors", async () => {
	const provider = new WayuProvider();

	try {
		await assert.rejects(
			provider.synthesize(speech("failure")),
			/controlled failure/,
		);
		assert.equal(
			(await provider.synthesize(speech("recovered"))).toString(),
			"recovered",
		);
		await assert.rejects(
			provider.synthesize(speech("exit")),
			/controlled exit/,
		);
	} finally {
		await provider.close();
	}
});

test("close drains accepted work and rejects later work", async () => {
	const provider = new WayuProvider();
	const work = provider.synthesize(speech("first"));
	const closing = provider.close();

	await assert.rejects(provider.synthesize(speech("later")), /closed/);
	assert.equal((await work).toString(), "first");
	await closing;
	await provider.close();
});

test("reports startup failure and closes safely", {
	timeout: 3000,
}, async () => {
	const old = process.env.WAYU_PYTHON;

	process.env.WAYU_PYTHON = path.join(__dirname, "missing-python");
	const provider = new WayuProvider();

	try {
		await assert.rejects(
			provider.synthesize(speech("first")),
			/Wayu provider exited/,
		);
		await provider.close();
	} finally {
		process.env.WAYU_PYTHON = old;
	}
});

test("readiness returns a promise and reports a missing Python executable", async () => {
	const previous = process.env.WAYU_PYTHON;

	process.env.WAYU_PYTHON = "/nonexistent/auto-podcast-python";

	try {
		const provider = new WayuProvider();
		const result = await provider.readiness();

		assert.equal(result.ready, false);
		assert.match(result.message, /ENOENT/);
		await provider.close();
	} finally {
		if (previous === undefined) delete process.env.WAYU_PYTHON;
		else process.env.WAYU_PYTHON = previous;
	}
});
