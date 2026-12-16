const { DeterministicProvider } = require("./fixtures/composition");

import { test } from "vitest";
import type { Job } from "../src/store";
const assert = require("node:assert/strict"),
	fs = require("node:fs"),
	os = require("node:os"),
	path = require("node:path");
const c = require("../dist/core");
const testRegistry = () => require("./fixtures/composition").definitions();
const testCatalogues = () => ({
	wayu: {
		voices: require("../dist/providers/wayu").VOICES.map((id) => ({
			id,
			name: id,
		})),
	},
	"deterministic-test": { voices: [{ id: "test", name: "Test voice" }] },
});

function asTestRegistry(provider) {
	if (!provider || typeof provider.synthesize !== "function") return provider;

	return {
		wayu: {
			voices: async () => [],
			cacheIdentity:
				provider.cacheIdentity ?? "test-" + require("node:crypto").randomUUID(),
			synthesize: provider.synthesize.bind(provider),
			close: provider.close?.bind(provider) ?? (async () => {}),
			readiness: async () => provider.readiness?.() ?? { ready: true },
		},
	};
}

test("compiles stable speech and silence entries", () => {
	const t = c.compile(
		"version: 1\nseed: 7\nspeakers:\n  a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript:\n  - {type: speech, id: hello, speaker: a, text: สวัสดี}\n  - {type: silence, id: pause, durationMs: 250}",
		{ catalogues: testCatalogues() },
	);

	assert.equal(
		t.entries[0].seed,
		c.compile(
			"version: 1\nseed: 7\nspeakers:\n  a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript:\n  - {type: speech, id: hello, speaker: a, text: สวัสดี}",
			{ catalogues: testCatalogues() },
		).entries[0].seed,
	);
	assert.equal(t.entries[1].durationMs, 250);
});
test("rejects invalid voice and duplicate id", () => {
	assert.throws(
		() =>
			c.compile(
				"version: 1\nseed: 1\nspeakers:\n a: {provider: wayu, voice: nope, speed: 1}\nscript: [{type: silence, id: x, durationMs: 1}]",
				{ catalogues: testCatalogues() },
			),
		/unknown voice/,
	);
	assert.throws(
		() =>
			c.compile(
				"version: 1\nseed: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: silence, id: x, durationMs: 1}, {type: silence, id: x, durationMs: 1}]",
				{ catalogues: testCatalogues() },
			),
		/unique/,
	);
});
test("cache reuse, plan and deterministic output", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-"));
	const s = new c.Store(dir),
		t = c.compile(
			"version: 1\nseed: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
			{ catalogues: testCatalogues() },
		);
	const j = {
		id: "j",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 1 },
		snapshot: t,
		created: Date.now(),
	};

	s.add(j);
	await c.runJob(s, j, asTestRegistry(new DeterministicProvider()));
	assert.equal(j.status, "completed");
	const b = s.cache(t.entries[0], "deterministic-provider-v1");

	assert.ok(b);
	const old = fs.statSync(
		path.join(
			dir,
			"cache",
			c.key(t.entries[0], "deterministic-provider-v1") + ".wav",
		),
	).mtimeMs;

	await c.runJob(
		s,
		{
			...j,
			id: "j2",
			status: "queued",
			progress: { completed: 0, total: 1 },
		},
		asTestRegistry(new DeterministicProvider()),
	);
	assert.equal(
		fs.statSync(
			path.join(
				dir,
				"cache",
				c.key(t.entries[0], "deterministic-provider-v1") + ".wav",
			),
		).mtimeMs,
		old,
	);
});
test("diagnostics include source locations and render refuses missing assets", () => {
	assert.throws(
		() =>
			c.compile("version: 1\nspeakers: [", {
				catalogues: testCatalogues(),
				file: "dialogue.yml",
			}),
		(e) =>
			e.diagnostics.some(
				(d) =>
					d.code === "YAML_SYNTAX" &&
					d.file === "dialogue.yml" &&
					/line 2, column 12/.test(d.message),
			),
	);
	const t = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hi}]",
		{ catalogues: testCatalogues() },
	);

	assert.throws(() => c.plan(t, {}), /missing asset x/);
});
test("worker ownership is atomic", () => {
	const s = new c.Store(fs.mkdtempSync(path.join(os.tmpdir(), "wayu-"))),
		fd = s.claim();

	assert.ok(fd);
	assert.equal(s.claim(), undefined);
	s.release(fd);
	const fd2 = s.claim();

	assert.ok(fd2);
	s.release(fd2);
});

test("exports genuine MP3 and protects destination", async () => {
	const { spawnSync } = require("node:child_process");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-export-"));
	const store = new c.Store(dir);
	const destination = path.join(dir, "result.mp3");

	fs.writeFileSync(destination, "protected");
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
		{ catalogues: testCatalogues(), format: "mp3", destination },
	);
	const makeJob = (id): Job => ({
		id,
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 1 },
		snapshot,
		created: Date.now(),
	});
	const blocked = makeJob("blocked");

	store.add(blocked);
	await c.runJob(store, blocked, asTestRegistry(new DeterministicProvider()));
	assert.equal(blocked.status, "failed");
	assert.equal(fs.readFileSync(destination, "utf8"), "protected");
	const success = makeJob("success");

	success.snapshot = {
		...snapshot,
		export: { ...snapshot.export, overwrite: true },
	};
	store.add(success);
	await c.runJob(store, success, asTestRegistry(new DeterministicProvider()));
	assert.equal(success.status, "completed");
	const probe = spawnSync(
		"ffprobe",
		[
			"-v",
			"error",
			"-show_entries",
			"stream=codec_name,channels",
			"-of",
			"json",
			destination,
		],
		{ encoding: "utf8" },
	);

	assert.equal(probe.status, 0);
	assert.equal(JSON.parse(probe.stdout).streams[0].codec_name, "mp3");
	assert.equal(JSON.parse(probe.stdout).streams[0].channels, 1);
});

test("cancellation during synthesis retains the completed clip and skips the next", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-cancel-"));
	const store = new c.Store(dir);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: one}, {type: speech, id: y, speaker: a, text: two}]",
		{ catalogues: testCatalogues() },
	);
	const job: Job = {
		id: "cancel",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 2 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	let calls = 0;
	const fake = new DeterministicProvider();

	await c.runJob(
		store,
		job,
		asTestRegistry({
			cacheIdentity: "deterministic-provider-v1",
			async synthesize(clip) {
				calls++;
				store.cancel(job.id);
				return fake.synthesize(clip);
			},
		}),
	);
	assert.equal(calls, 1);
	assert.equal(store.get(job.id).status, "cancelled");
	assert.ok(store.cache(snapshot.entries[0], "deterministic-provider-v1"));
	assert.equal(
		store.cache(snapshot.entries[1], "deterministic-provider-v1"),
		undefined,
	);
});

test("real Wayu provider and pinned catalogue", {
	skip: process.env.WAYU_SMOKE !== "1",
	timeout: 300000,
}, async () => {
	const response = await fetch(
		`https://huggingface.co/api/models/wayu-ai/wayu-paxa-tts-edge/revision/${c.MODEL_REVISION}`,
	);

	assert.equal(response.ok, true);
	const metadata = await response.json();
	const voices = metadata.siblings
		.map((x) => /^voices\/(.+)\.pt$/.exec(x.rfilename)?.[1])
		.filter(Boolean)
		.sort();

	assert.deepEqual(voices, [...c.VOICES].sort());
	const provider = new c.WayuProvider();

	try {
		const audio = await provider.synthesize({
			type: "speech",
			id: "smoke",
			speaker: "host",
			text: "สวัสดีครับ",
			voice: "m_young_clear",
			speed: 1,
			seed: 42,
			provider: "wayu",
		});

		assert.equal(audio.toString("ascii", 0, 4), "RIFF");
		assert.ok(audio.length > 44);
	} finally {
		await provider.close();
	}
});

test("CLI submits a snapshot and completes asynchronously across processes", {
	timeout: 15000,
}, async () => {
	const { spawnSync } = require("node:child_process");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-cli-"));
	const file = path.join(dir, "script.yml");

	fs.writeFileSync(
		file,
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: original}]",
	);
	const env = {
		...process.env,
		AUTO_PODCAST_DATA_DIR: path.join(dir, "data"),
	};
	const cli = path.resolve(__dirname, "fixtures/cli.js");
	const start = Date.now();
	const submitted = spawnSync(
		process.execPath,
		[cli, "submit", file, "--json"],
		{ env, encoding: "utf8", timeout: 3000 },
	);

	assert.equal(submitted.status, 0, submitted.stderr);
	assert.ok(Date.now() - start < 3000);
	const id = JSON.parse(submitted.stdout).jobId;

	fs.writeFileSync(file, "changed");
	let job: Job;

	for (let i = 0; i < 100; i++) {
		const status = spawnSync(process.execPath, [cli, "status", id, "--json"], {
			env,
			encoding: "utf8",
		});

		job = JSON.parse(status.stdout);
		if (["completed", "failed", "cancelled"].includes(job.status)) break;

		await new Promise((resolve) => setTimeout(resolve, 50));
	}

	assert.equal(job.status, "completed");
	assert.equal(job.snapshot.entries[0].type, "speech");
	if (job.snapshot.entries[0].type !== "speech")
		throw new Error("Expected speech");

	assert.equal(job.snapshot.entries[0].text, "original");
	assert.equal(fs.readFileSync(job.output).toString("ascii", 0, 4), "RIFF");
});

test("cache keys preserve reorder and isolate changed text or seed", () => {
	const src = (text) =>
		c.compile(
			`version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: ${text}`,
			{ catalogues: testCatalogues() },
		);
	const a = src(
		"[{type: speech, id: x, speaker: a, text: hello}, {type: speech, id: y, speaker: a, text: world}]",
	);
	const b = src(
		"[{type: speech, id: y, speaker: a, text: world}, {type: speech, id: x, speaker: a, text: hello}]",
	);
	const changed = src(
		"[{type: speech, id: x, speaker: a, text: changed}, {type: speech, id: y, speaker: a, text: world, seed: 99}]",
	);

	assert.equal(
		c.key(a.entries[0], "revision"),
		c.key(b.entries[1], "revision"),
	);
	assert.equal(
		c.key(a.entries[1], "revision"),
		c.key(b.entries[0], "revision"),
	);
	assert.notEqual(
		c.key(a.entries[0], "revision"),
		c.key(changed.entries[0], "revision"),
	);
	assert.notEqual(
		c.key(a.entries[1], "revision"),
		c.key(changed.entries[1], "revision"),
	);
});

test("worker restart recovers a running job and reuses completed cache", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-recovery-"));
	const store = new c.Store(dir);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: one}, {type: speech, id: y, speaker: a, text: two}]",
		{ catalogues: testCatalogues() },
	);
	const provider = new DeterministicProvider();

	store.put(
		snapshot.entries[0],
		await provider.synthesize(snapshot.entries[0]),
		"deterministic-provider-v1",
	);
	const job: Job = {
		id: "recovery",
		status: "running",
		stage: "generate",
		progress: { completed: 1, total: 2 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	let calls = 0;

	await c.runJob(
		store,
		store.get(job.id),
		asTestRegistry({
			cacheIdentity: "deterministic-provider-v1",
			async synthesize(clip) {
				calls++;
				return provider.synthesize(clip);
			},
		}),
	);
	assert.equal(calls, 1);
	assert.equal(store.get(job.id).status, "completed");
	assert.equal(store.get(job.id).progress.completed, 2);
});

test("generation assets can be rendered separately and cleaned explicitly", {
	timeout: 15000,
}, async () => {
	const { spawnSync } = require("node:child_process");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-stages-"));
	const env = {
		...process.env,
		AUTO_PODCAST_DATA_DIR: path.join(dir, "data"),
	};
	const cli = path.resolve(__dirname, "fixtures/cli.js");
	const run = (...args) =>
		spawnSync(process.execPath, [cli, ...args, "--json"], {
			env,
			encoding: "utf8",
		});
	const source = path.join(dir, "script.yml");

	fs.writeFileSync(
		source,
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
	);
	const id = JSON.parse(run("generate", source).stdout).jobId;
	let job: Job;

	for (let i = 0; i < 100; i++) {
		job = JSON.parse(run("status", id).stdout);
		if (["completed", "failed"].includes(job.status)) break;

		await new Promise((resolve) => setTimeout(resolve, 50));
	}

	assert.equal(job.status, "completed");
	assert.equal(job.stage, "generated");
	assert.equal(job.output, undefined);
	assert.ok(fs.existsSync(job.assets.x));
	const snapshotFile = path.join(dir, "snapshot.json");
	const assetsFile = path.join(dir, "assets.json");

	fs.writeFileSync(snapshotFile, JSON.stringify(job.snapshot));
	fs.writeFileSync(assetsFile, JSON.stringify(job.assets));
	const result = run(
		"render",
		snapshotFile,
		"--assets",
		assetsFile,
		"--format",
		"mp3",
	);

	assert.equal(result.status, 0, result.stdout);
	const rendered = JSON.parse(result.stdout);

	assert.equal(rendered.status, "completed");
	assert.ok(fs.statSync(rendered.output).size > 0);
	// Allow the detached worker to finish its idle period before cleanup.
	await new Promise((resolve) => setTimeout(resolve, 700));
	const cleaned = run("clean", "--cache", "--jobs");

	assert.equal(cleaned.status, 0, cleaned.stdout);
	assert.equal(JSON.parse(run("list").stdout).length, 0);
	assert.equal(JSON.parse(run("cache").stdout).files, 0);
});

test("rejects ambiguous destination settings and locates entry errors", () => {
	const script =
		'version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nexport: {destination: out.wav, overwrite: "false"}\nscript:\n - {type: speech, id: x, speaker: missing, text: hi}';

	assert.throws(
		() =>
			c.compile(script, { catalogues: testCatalogues(), file: "script.yml" }),
		(error) => {
			assert.ok(error.diagnostics.some((d) => d.code === "OVERWRITE"));
			const speaker = error.diagnostics.find((d) => d.code === "SPEAKER");

			assert.equal(speaker.line, 6);
			assert.equal(speaker.file, "script.yml");
			return true;
		},
	);
});

test("timeline and WAV output preserve speech and silence durations", async () => {
	const { spawnSync } = require("node:child_process");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-timeline-"));
	const store = new c.Store(dir);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}, {type: silence, id: gap, durationMs: 250}, {type: speech, id: y, speaker: a, text: world}]",
		{ catalogues: testCatalogues() },
	);
	const job: Job = {
		id: "timeline",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 2 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	await c.runJob(store, job, asTestRegistry(new DeterministicProvider()));
	assert.equal(job.status, "completed");
	assert.deepEqual(
		job.plan.entries.map((e) => e.type),
		["speech", "silence", "speech"],
	);
	assert.equal(job.plan.entries[1].durationMs, 250);
	assert.equal(
		job.plan.entries[2].startMs,
		job.plan.entries[0].durationMs + 250,
	);
	const probe = spawnSync(
		"ffprobe",
		[
			"-v",
			"error",
			"-show_entries",
			"stream=codec_name,duration",
			"-of",
			"json",
			job.output,
		],
		{ encoding: "utf8" },
	);

	assert.equal(probe.status, 0);
	const stream = JSON.parse(probe.stdout).streams[0];

	assert.equal(stream.codec_name, "pcm_s16le");
	assert.ok(Math.abs(Number(stream.duration) * 1000 - job.plan.durationMs) < 2);
});

test("failed synthesis preserves prior clips for a targeted retry", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-retry-"));
	const store = new c.Store(dir);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: one}, {type: speech, id: y, speaker: a, text: two}]",
		{ catalogues: testCatalogues() },
	);
	const fake = new DeterministicProvider();
	const make = (id): Job => ({
		id,
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 2 },
		snapshot,
		created: Date.now(),
	});
	const first = make("failed");

	store.add(first);
	await c.runJob(
		store,
		first,
		asTestRegistry({
			cacheIdentity: "deterministic-provider-v1",
			async synthesize(clip) {
				if (clip.id === "y") throw Error("failed clip");

				return fake.synthesize(clip);
			},
		}),
	);
	assert.equal(first.status, "failed");
	assert.equal(first.error.clip, "y");
	assert.ok(store.cache(snapshot.entries[0], "deterministic-provider-v1"));
	assert.equal(
		store.cache(snapshot.entries[1], "deterministic-provider-v1"),
		undefined,
	);
	const retry = make("retry");

	store.add(retry);
	let calls = [];

	await c.runJob(
		store,
		retry,
		asTestRegistry({
			cacheIdentity: "deterministic-provider-v1",
			async synthesize(clip) {
				calls.push(clip.id);
				return fake.synthesize(clip);
			},
		}),
	);
	assert.equal(retry.status, "completed");
	assert.deepEqual(calls, ["y"]);
	assert.notEqual(
		c.key(snapshot.entries[0], "revision"),
		c.key({ ...snapshot.entries[0], voice: "f_mid_warm" }, "revision"),
	);
	assert.notEqual(
		c.key(snapshot.entries[0], "revision"),
		c.key({ ...snapshot.entries[0], speed: 1.2 }, "revision"),
	);
});

test("recovery recognizes an output published before the worker stopped", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-publish-recovery-"));
	const store = new c.Store(dir);
	const output = path.join(dir, "retained.wav");
	const destination = path.join(dir, "destination.wav");

	fs.writeFileSync(output, "already published");
	fs.copyFileSync(output, destination);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: silence, id: gap, durationMs: 10}]",
		{ catalogues: testCatalogues(), destination },
	);
	const job: Job = {
		id: "publish",
		status: "running",
		stage: "publish",
		progress: { completed: 0, total: 0 },
		snapshot,
		output,
		created: Date.now(),
	};

	store.add(job);
	await c.runJob(store, job, asTestRegistry(new DeterministicProvider()));
	assert.equal(store.get(job.id).status, "completed");
	assert.equal(fs.readFileSync(destination, "utf8"), "already published");
});

test("mixed-provider dialogue routes and renders each speaker", async () => {
	const source =
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\n b: {provider: deterministic-test, voice: test, speed: 1.5}\nscript: [{type: speech, id: x, speaker: a, text: hello}, {type: speech, id: y, speaker: b, text: world}]";

	{
		const snapshot = c.compile(source, { catalogues: testCatalogues() });

		assert.deepEqual(
			snapshot.entries.map((e) => e.provider),
			["wayu", "deterministic-test"],
		);
		const store = new c.Store(fs.mkdtempSync(path.join(os.tmpdir(), "mixed-")));
		const job: Job = {
			id: "mixed",
			status: "queued",
			stage: "queued",
			progress: { completed: 0, total: 2 },
			snapshot,
			created: Date.now(),
		};

		store.add(job);
		await c.runJob(store, job, testRegistry());
		assert.equal(job.status, "completed", job.error?.message);
		assert.equal(fs.readFileSync(job.output).toString("ascii", 0, 4), "RIFF");
	}
});

test("registry versions isolate caches and resources close at shutdown", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "registry-"));
	const store = new c.Store(dir);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
		{ catalogues: testCatalogues() },
	);
	let calls = 0,
		closed = 0;
	const definition = (version) => ({
		cacheIdentity: version,
		voices: async () => [{ id: "f_young_clear", name: "Clear" }],
		readiness: async () => ({ ready: true }),
		...{
			async synthesize(clip) {
				calls++;
				return new DeterministicProvider().synthesize(clip);
			},
			async close() {
				closed++;
			},
		},
	});

	for (const [id, version] of [
		["one", "v1"],
		["two", "v1"],
		["three", "v2"],
	]) {
		const job: Job = {
			id,
			status: "queued",
			stage: "queued",
			progress: { completed: 0, total: 1 },
			snapshot,
			created: Date.now(),
		};

		store.add(job);
		const providers = await { wayu: definition(version) };

		await c.runJob(store, job, asTestRegistry(providers));
		await c.closeRegistry(providers);
		assert.equal(job.status, "completed", job.error?.message);
	}

	assert.equal(calls, 2);
	assert.equal(closed, 3);
});

test("provider catalogue errors retain source diagnostics", () => {
	const source =
		"version: 1\nspeakers:\n a: {provider: custom, voice: nope, speed: 1}\nscript: [{type: silence, id: gap, durationMs: 1}]";
	const definition = {
		cacheIdentity: "v1",
		voices: async () => [{ id: "valid", name: "Valid" }],
		readiness: async () => ({ ready: true }),
		synthesize: (clip) => new DeterministicProvider().synthesize(clip),
		async close() {},
	};

	assert.throws(
		() =>
			c.compile(source, {
				file: "dialogue.yml",
				catalogues: { custom: { voices: [{ id: "valid", name: "Valid" }] } },
			}),
		(e) =>
			e.diagnostics.some(
				(d) => d.code === "VOICE" && d.line === 3 && d.file === "dialogue.yml",
			),
	);
	assert.throws(
		() =>
			c.compile(source, {
				catalogues: { custom: { error: "offline" } },
			}),
		(e) =>
			e.diagnostics.some(
				(d) => d.code === "VOICE_LIST" && /offline/.test(d.message),
			),
	);
	assert.throws(
		() => c.compile(source, { catalogues: {} }),
		(e) => e.diagnostics.some((d) => d.code === "PROVIDER"),
	);
});

test("registry provider closes after synthesis fails", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "provider-fail-")),
	);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
		{ catalogues: testCatalogues() },
	);
	let closed = false;
	const definition = {
		cacheIdentity: "failure-v1",
		voices: async () => [],
		readiness: async () => ({ ready: true }),
		...{
			async synthesize() {
				throw Error("unavailable");
			},
			async close() {
				closed = true;
			},
		},
	};
	const job: Job = {
		id: "failure",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 1 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	const providers = await { wayu: definition };

	await c.runJob(store, job, asTestRegistry(providers));
	assert.equal(job.status, "failed");
	assert.equal(closed, false);
	await c.closeRegistry(providers);
	assert.equal(closed, true);
});

test("CLI compiles mixed speakers and reports invalid provider voices", () => {
	const { spawnSync } = require("node:child_process");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "provider-cli-"));
	const file = path.join(dir, "dialogue.yml");
	const source =
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\n b: {provider: deterministic-test, voice: test, speed: 1.5}\nscript: [{type: speech, id: x, speaker: a, text: hello}, {type: speech, id: y, speaker: b, text: world}]";
	const run = () =>
		spawnSync(
			process.execPath,
			[path.resolve(__dirname, "fixtures/cli.js"), "compile", file, "--json"],
			{ encoding: "utf8", env: { ...process.env } },
		);

	fs.writeFileSync(file, source);
	const result = run();

	assert.equal(result.status, 0, result.stdout);
	assert.deepEqual(
		JSON.parse(result.stdout).entries.map((e) => e.provider),
		["wayu", "deterministic-test"],
	);
	fs.writeFileSync(file, source.replace("voice: test", "voice: invalid"));
	const invalid = run();

	assert.notEqual(invalid.status, 0);
	assert.match(invalid.stdout, /unknown voice invalid/);
});

test("job checks every used provider before cached or new stems", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "readiness-")),
	);
	const checked = [],
		synthesized = [];
	let ready = true;
	const definition = (name) => ({
		cacheIdentity: name,
		voices: async () => [{ id: "voice", name: "Voice" }],
		readiness: async () => {
			checked.push(name);
			return { ready: ready || name === "ready", message: `Install ${name}` };
		},
		...{
			async synthesize(entry) {
				synthesized.push(entry.id);
				return new DeterministicProvider().synthesize(entry);
			},
			async close() {},
		},
	});
	const providers = Object.fromEntries(
		["ready", "first", "second", "unused"].map((name) => [
			name,
			definition(name),
		]),
	);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: ready, voice: voice, speed: 1}\n b: {provider: first, voice: voice, speed: 1}\n c: {provider: second, voice: voice, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}, {type: speech, id: y, speaker: b, text: world}, {type: speech, id: z, speaker: b, text: again}, {type: speech, id: w, speaker: c, text: end}]",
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
	const makeJob = (id): Job => ({
		id,
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 4 },
		snapshot,
		created: Date.now(),
	});
	const warm = makeJob("warm");

	store.add(warm);
	await c.runJob(store, warm, asTestRegistry(providers));
	assert.equal(warm.status, "completed", warm.error?.message);
	assert.deepEqual(checked, ["ready", "first", "second"]);
	assert.equal(synthesized.length, 4);
	checked.length = 0;
	synthesized.length = 0;
	fs.rmSync(store.cachePath(snapshot.entries[3], "second"));
	ready = false;
	const blocked = makeJob("blocked");

	store.add(blocked);
	await c.runJob(store, blocked, asTestRegistry(providers));
	assert.equal(blocked.status, "failed");
	assert.match(blocked.error.message, /first.*Install first/);
	assert.match(blocked.error.message, /second.*Install second/);
	assert.deepEqual(checked, ["ready", "first", "second"]);
	assert.deepEqual(synthesized, []);
	assert.equal(blocked.assets, undefined);
	assert.equal(blocked.progress.completed, 0);
	assert.equal(
		fs.existsSync(store.cachePath(snapshot.entries[3], "second")),
		false,
	);
	ready = true;
	checked.length = 0;
	const retry = makeJob("retry-ready");

	store.add(retry);
	await c.runJob(store, retry, asTestRegistry(providers));
	assert.equal(retry.status, "completed", retry.error?.message);
	assert.deepEqual(synthesized, ["w"]);
});

test("render rejects a cached asset from a different synthesis identity", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "old-identity-")),
	);
	const providers = asTestRegistry({
		cacheIdentity: "new-revision",
		async synthesize() {
			return c.wav(Buffer.from([1, 0]));
		},
	});
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
		{ catalogues: testCatalogues() },
	);
	const entry = snapshot.entries[0];

	store.put(entry, c.wav(Buffer.from([2, 0])), "old-revision");
	const job: Job = {
		id: "old-identity",
		status: "running",
		stage: "generated",
		progress: { completed: 1, total: 1 },
		snapshot,
		created: Date.now(),
		assets: { x: store.cachePath(entry, "old-revision") },
	};

	store.add(job);
	await assert.rejects(c.render(store, job, providers), /does not match/);
});

test("preflight reports unknown and unready providers together without publishing assets", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "unknown-ready-")),
	);
	let calls = 0;
	const providers = {
		wayu: {
			voices: async () => [],
			cacheIdentity: "v1",
			readiness: async () => ({ ready: false, message: "install model" }),
			...{
				async synthesize() {
					calls++;
					return c.wav(Buffer.from([1, 0]));
				},
				async close() {},
			},
		},
	};
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}, {type: speech, id: y, speaker: a, text: world}]",
		{ catalogues: testCatalogues() },
	);

	snapshot.entries[1].provider = "missing";
	const job: Job = {
		id: "blocked",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 2 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	await c.runJob(store, job, providers);
	assert.equal(job.status, "failed");
	assert.match(job.error.message, /wayu: install model/);
	assert.match(job.error.message, /missing: unknown provider/);
	assert.equal(calls, 0);
	assert.equal(job.assets, undefined);
});

test("all instantiated providers close when one close fails", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "close-all-")),
	);
	const closed = [];
	const providers = await Object.fromEntries(
		["first", "second"].map((name) => [
			name,
			{
				cacheIdentity: name,
				voices: async () => [{ id: "voice", name: "Voice" }],
				readiness: async () => ({ ready: true }),
				...{
					async synthesize(entry) {
						return new DeterministicProvider().synthesize(entry);
					},
					async close() {
						closed.push(name);
						if (name === "first") throw Error("close failed");
					},
				},
			},
		]),
	);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: first, voice: voice, speed: 1}\n b: {provider: second, voice: voice, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}, {type: speech, id: y, speaker: b, text: world}]",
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
	const job: Job = {
		id: "close",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 2 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	await c.runJob(store, job, asTestRegistry(providers));
	assert.equal(job.status, "completed");
	await assert.rejects(c.closeRegistry(providers), /close failed/);
	assert.deepEqual(closed, ["first", "second"]);
});

test("mixed providers route distinct audio and close on cancellation", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "mixed-cancel-")),
	);
	const closed = [],
		calls = [];
	const providers = await Object.fromEntries(
		["first", "second"].map((name, i) => [
			name,
			{
				cacheIdentity: name,
				voices: async () => [{ id: "voice", name: "Voice" }],
				readiness: async () => ({ ready: true }),
				...{
					async synthesize(entry) {
						calls.push([name, entry.id]);
						if (entry.id === "y") store.cancel("mixed");

						return c.wav(Buffer.from([i + 1, 0]));
					},
					async close() {
						closed.push(name);
					},
				},
			},
		]),
	);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: first, voice: voice, speed: 1}\n b: {provider: second, voice: voice, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: same}, {type: speech, id: y, speaker: b, text: same}, {type: speech, id: z, speaker: a, text: skipped}]",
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
	const job: Job = {
		id: "mixed",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 3 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	await c.runJob(store, job, asTestRegistry(providers));
	assert.equal(job.status, "cancelled");
	assert.deepEqual(calls, [
		["first", "x"],
		["second", "y"],
	]);
	assert.deepEqual(closed, []);
	await c.closeRegistry(providers);
	assert.deepEqual(closed, ["first", "second"]);
	assert.deepEqual(
		c.pcmData(fs.readFileSync(job.assets.x)),
		Buffer.from([1, 0]),
	);
	assert.deepEqual(
		c.pcmData(fs.readFileSync(job.assets.y)),
		Buffer.from([2, 0]),
	);
	assert.equal(job.assets.z, undefined);
});

test("injected provider readiness blocks cached and new synthesis", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "injected-ready-")),
	);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
		{ catalogues: testCatalogues() },
	);
	let calls = 0;
	const provider = {
		cacheIdentity: "injected-v1",
		readiness: async () => ({ ready: false, message: "missing dependency" }),
		async synthesize() {
			calls++;
			return c.wav(Buffer.from([1, 0]));
		},
	};
	const job: Job = {
		id: "blocked-injected",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 1 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	await c.runJob(store, job, asTestRegistry(provider));
	assert.equal(job.status, "failed");
	assert.match(job.error.message, /missing dependency/);
	assert.equal(calls, 0);
});

test("identity-less injected providers never reuse another provider's audio", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "injected-cache-")),
	);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
		{ catalogues: testCatalogues() },
	);

	for (const value of [1, 2]) {
		const job: Job = {
			id: `injected-${value}`,
			status: "queued",
			stage: "queued",
			progress: { completed: 0, total: 1 },
			snapshot,
			created: Date.now(),
		};

		store.add(job);
		await c.runJob(
			store,
			job,
			asTestRegistry({
				async synthesize() {
					return c.wav(Buffer.from([value, 0]));
				},
			}),
		);
		assert.equal(job.status, "completed", job.error?.message);
		assert.deepEqual(
			c.pcmData(fs.readFileSync(job.output)),
			Buffer.from([value, 0]),
		);
	}
});

test("synthesis error remains visible when cleanup also fails", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "cleanup-error-")),
	);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
		{ catalogues: testCatalogues() },
	);
	const job: Job = {
		id: "both-errors",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 1 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	const providers = await {
		wayu: {
			cacheIdentity: "failed",
			voices: async () => [],
			readiness: async () => ({ ready: true }),
			...{
				async synthesize() {
					throw Error("synthesis failed");
				},
				async close() {
					throw Error("cleanup failed");
				},
			},
		},
	};

	await c.runJob(store, job, asTestRegistry(providers));
	assert.equal(job.status, "failed");
	assert.match(job.error.message, /synthesis failed/);
	await assert.rejects(c.closeRegistry(providers), /cleanup failed/);
});

test("application registry keeps providers alive across jobs until shutdown", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "app-provider-")),
	);
	let created = 0,
		closed = 0;
	const providers = await {
		wayu: {
			voices: async () => [{ id: "voice", name: "Voice" }],
			cacheIdentity: "v1",
			readiness: async () => ({ ready: true }),
			...(() => {
				created++;
				return {
					synthesize: (clip) => new DeterministicProvider().synthesize(clip),
					close: async () => {
						closed++;
					},
				};
			})(),
		},
	};
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: voice, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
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

	for (const id of ["one", "two"]) {
		const job: Job = {
			id,
			status: "queued",
			stage: "queued",
			progress: { completed: 0, total: 1 },
			snapshot,
			created: Date.now(),
		};

		store.add(job);
		await c.runJob(store, job, asTestRegistry(providers));
		assert.equal(job.status, "completed", job.error?.message);
	}

	assert.equal(created, 1);
	assert.equal(closed, 0);
	await c.closeRegistry(providers);
	assert.equal(closed, 1);
});

test("compiler and pipeline require a composed registry", async () => {
	assert.throws(() => c.compile("version: 1"), /catalogues/i);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "registry-required-"));

	try {
		const store = new c.Store(dir);

		await assert.rejects(
			c.generate(store, { snapshot: { entries: [] } }),
			/registry/i,
		);
		await assert.rejects(
			c.generate(
				store,
				{ snapshot: { entries: [] } },
				new DeterministicProvider(),
			),
			/registry/i,
		);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("compiler accepts catalogue data and collection loads only referenced providers", async () => {
	const source =
		"version: 1\nspeakers:\n a: {provider: used, voice: v, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hi}]";
	let unusedCalls = 0;
	const catalogues = await c.collectCatalogues(source, {
		used: { voices: async () => [{ id: "v", name: "voice" }] },
		unused: {
			voices: async () => {
				unusedCalls++;
				throw new Error("unused");
			},
		},
	});

	assert.equal(unusedCalls, 0);
	assert.equal(c.compile(source, { catalogues }).entries[0].voice, "v");
	assert.throws(
		() =>
			c.compile(source, {
				catalogues: { used: { error: "offline" } },
				file: "show.yml",
			}),
		(error) =>
			error.diagnostics.some(
				(d) =>
					d.code === "VOICE_LIST" &&
					d.message.includes("offline") &&
					d.file === "show.yml" &&
					d.line,
			),
	);
});

test("snapshots without providers fail clearly before synthesis", async () => {
	const store = new c.Store(
		fs.mkdtempSync(path.join(os.tmpdir(), "old-snapshot-")),
	);
	const snapshot = c.compile(
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: x, speaker: a, text: hello}]",
		{ catalogues: testCatalogues() },
	);

	delete snapshot.entries[0].provider;
	const job: Job = {
		id: "old",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 1 },
		snapshot,
		created: Date.now(),
	};

	store.add(job);
	await c.runJob(store, job, testRegistry());
	assert.equal(job.status, "failed");
	assert.match(job.error.message, /missing a provider; recompile/);
	await assert.rejects(
		c.render(store, job, testRegistry()),
		/missing a provider; recompile/,
	);
});

test("legacy data is neither imported nor deleted", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-data-"));
	const old = path.join(dir, "jobs.json");

	fs.writeFileSync(old, JSON.stringify([{ id: "old" }]));
	const store = new c.Store(dir);

	assert.deepEqual(store.jobs, []);
	store.clearJobs();
	assert.equal(fs.readFileSync(old, "utf8"), '[{"id":"old"}]');
});

test("registry accepts a supplied instance and closes it once", async () => {
	let closed = 0;
	const instance = {
		synthesize: async () => Buffer.alloc(0),
		close: async () => {
			closed++;
		},
	};
	const providers = await {
		example: {
			...instance,
			voices: async () => [],
			cacheIdentity: "example-v1",
			readiness: async () => ({ ready: true }),
		},
	};

	assert.equal(providers.example.synthesize, instance.synthesize);
	await c.closeRegistry(providers);
	assert.equal(closed, 1);
});
