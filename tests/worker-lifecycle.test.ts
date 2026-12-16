import { test } from "vitest";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Command } = require("commander");
const { Store, compile } = require("../dist/core");
const { Application } = require("../dist/application");
const { worker } = require("../dist/commands/worker");
const { wav } = require("../dist/audio/wav");

test("shutdown drains active work, leaves queued work, and closes the shared provider before releasing the lock", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "worker-lifecycle-"));
	const previous = process.env.AUTO_PODCAST_DATA_DIR;

	process.env.AUTO_PODCAST_DATA_DIR = dir;
	const store = new Store(dir);
	const events = [];
	let started: () => void;
	const active = new Promise<void>((resolve) => (started = resolve));
	let finish: () => void;
	const gate = new Promise<void>((resolve) => (finish = resolve));
	const providers = await {
		fake: {
			voices: async () => [{ id: "v", name: "v" }],
			cacheIdentity: "v1",
			readiness: async () => ({ ready: true }),
			...{
				synthesize: async () => {
					events.push("start");
					started();
					await gate;
					events.push("finish");
					return wav(Buffer.alloc(48));
				},
				close: async () => {
					events.push("close");
					assert.equal(new Store(dir).claim(), undefined);
				},
			},
		},
	};
	const app = new Application(providers);
	const snapshot = compile(
		"version: 1\nspeakers:\n a: {provider: fake, voice: v, speed: 1}\nscript: [{type: speech, id: clip, speaker: a, text: hello}]",
		{
			catalogues: Object.fromEntries(
				await Promise.all(
					Object.entries(providers).map(
						async ([name, provider]: [string, any]) => [
							name,
							{ voices: await provider.voices() },
						],
					),
				),
			),
		},
	);

	for (const id of ["one", "two"])
		store.add({
			id,
			status: "queued",
			stage: "queued",
			progress: { completed: 0, total: 1 },
			snapshot,
			created: Date.now(),
		});

	const running = worker({}, new Command(), app).finally(() => app.close());

	try {
		await active;
		(process.listeners("SIGTERM").at(-1) as () => void)();
		assert.deepEqual(events, ["start"]);
		finish();
		await running;
		assert.deepEqual(events, ["start", "finish", "close"]);
		assert.equal(store.get("one").status, "completed");
		assert.equal(store.get("two").status, "queued");
		const next = new Store(dir);
		const token = next.claim();

		assert.notEqual(token, undefined);
		next.release(token);
	} finally {
		finish();
		process.env.AUTO_PODCAST_DATA_DIR = previous;
	}
});

test("worker reuses one provider across jobs and closes it after both complete", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "worker-reuse-"));
	const previous = process.env.AUTO_PODCAST_DATA_DIR;

	process.env.AUTO_PODCAST_DATA_DIR = dir;
	const store = new Store(dir);
	const events = [];
	let created = 0;
	const providers = await {
		fake: {
			voices: async () => [{ id: "v", name: "v" }],
			cacheIdentity: "v1",
			readiness: async () => ({ ready: true }),
			...(() => {
				created++;
				return {
					synthesize: async (entry) => {
						events.push(entry.text);
						return wav(Buffer.alloc(48));
					},
					close: async () => events.push("close"),
				};
			})(),
		},
	};
	const app = new Application(providers);

	for (const text of ["first", "second"]) {
		const snapshot = compile(
			`version: 1\nspeakers:\n a: {provider: fake, voice: v, speed: 1}\nscript: [{type: speech, id: clip, speaker: a, text: ${text}}]`,
			{
				catalogues: Object.fromEntries(
					await Promise.all(
						Object.entries(providers).map(
							async ([name, provider]: [string, any]) => [
								name,
								{ voices: await provider.voices() },
							],
						),
					),
				),
			},
		);

		store.add({
			id: text,
			status: "queued",
			stage: "queued",
			progress: { completed: 0, total: 1 },
			snapshot,
			created: Date.now(),
		});
	}

	try {
		await worker({}, new Command(), app);
		await app.close();
		assert.equal(created, 1);
		assert.deepEqual(events, ["first", "second", "close"]);
		assert.equal(store.get("second").status, "completed");
	} finally {
		process.env.AUTO_PODCAST_DATA_DIR = previous;
	}
});

test("worker reports work and all cleanup failures while releasing its lock", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "worker-errors-"));
	const previous = process.env.AUTO_PODCAST_DATA_DIR;

	process.env.AUTO_PODCAST_DATA_DIR = dir;
	const events = [];
	const definition = (name) => ({
		voices: async () => [],
		cacheIdentity: name,
		readiness: async () => ({ ready: true }),
		...{
			synthesize: async () => Buffer.alloc(0),
			close: async () => {
				events.push(name);
				throw new Error(name + " close failed");
			},
		},
	});
	const app = new Application(
		await { one: definition("one"), two: definition("two") },
	);
	const descriptor = Object.getOwnPropertyDescriptor(Store.prototype, "jobs");

	Object.defineProperty(Store.prototype, "jobs", {
		configurable: true,
		get() {
			throw new Error("work failed");
		},
	});

	try {
		await assert.rejects(
			(async () => {
				let workError: unknown;

				try {
					await worker({}, new Command(), app);
				} catch (error) {
					workError = error;
				}

				try {
					await app.close();
				} catch (error) {
					throw new AggregateError(
						[workError, error],
						`${workError}; ${error}`,
					);
				}

				if (workError) throw workError;
			})(),
			(error) => {
				assert.match(String(error), /work failed/);
				assert.match(String(error), /one close failed/);
				assert.match(String(error), /two close failed/);
				return true;
			},
		);
		assert.deepEqual(events, ["one", "two"]);
		const next = new Store(dir);
		const token = next.claim();

		assert.notEqual(token, undefined);
		next.release(token);
	} finally {
		Object.defineProperty(Store.prototype, "jobs", descriptor);
		process.env.AUTO_PODCAST_DATA_DIR = previous;
	}
});

test("worker keeps its lock and handles repeated signals while providers close", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "worker-close-signal-"));
	const previous = process.env.AUTO_PODCAST_DATA_DIR;

	process.env.AUTO_PODCAST_DATA_DIR = dir;
	let finish: () => void, started: () => void;
	const closing = new Promise<void>((resolve) => {
		started = resolve;
	});
	const gate = new Promise<void>((resolve) => {
		finish = resolve;
	});
	const providers = await {
		fake: {
			voices: async () => [],
			cacheIdentity: "v1",
			readiness: async () => ({ ready: true }),
			...{
				synthesize: async () => Buffer.alloc(0),
				close: async () => {
					started();
					await gate;
					throw new Error("close failed");
				},
			},
		},
	};
	const app = new Application(providers);

	try {
		await worker({}, new Command(), app);
		const shutdown = app.close();

		await closing;
		(process.listeners("SIGTERM").at(-1) as () => void)();
		assert.equal(new Store(dir).claim(), undefined);
		finish();
		await assert.rejects(shutdown, /close failed/);
		const next = new Store(dir);
		const token = next.claim();

		assert.notEqual(token, undefined);
		next.release(token);
	} finally {
		finish();
		process.env.AUTO_PODCAST_DATA_DIR = previous;
	}
});
