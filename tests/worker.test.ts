import { test } from "vitest";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { Store, compile } = require("../dist/core");
const testCatalogues = () => ({
	wayu: {
		voices: require("../dist/providers/wayu").VOICES.map((id) => ({
			id,
			name: id,
		})),
	},
	"deterministic-test": { voices: [{ id: "test", name: "Test voice" }] },
});
const cli = path.resolve(__dirname, "fixtures/cli.js");

function invoke(args, env) {
	return new Promise<{ code: number | null; stdout: string; stderr: string }>(
		(resolve, reject) => {
			const child = spawn(process.execPath, [cli, ...args, "--json"], { env });
			let stdout = "",
				stderr = "";

			child.stdout.on("data", (chunk) => (stdout += chunk));
			child.stderr.on("data", (chunk) => (stderr += chunk));
			child.on("error", reject);
			child.on("close", (code) => resolve({ code, stdout, stderr }));
		},
	);
}

async function until(read, predicate, timeout = 15000) {
	const end = Date.now() + timeout;

	while (Date.now() < end) {
		const value = read();

		if (predicate(value)) return value;

		await new Promise((resolve) => setTimeout(resolve, 30));
	}

	throw new Error("Timed out waiting for worker");
}

function snapshot(text = "hello") {
	return compile(
		`version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: first, speaker: a, text: ${text}}, {type: speech, id: second, speaker: a, text: second}]`,
		{ catalogues: testCatalogues() },
	);
}

test("killed worker recovers the interrupted job and retains completed cache", {
	timeout: 25000,
}, async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-kill-"));
	const log = path.join(dir, "provider.log");
	const env = {
		...process.env,
		AUTO_PODCAST_DATA_DIR: dir,
		WAYU_TEST_DELAY_MS: "800",
		WAYU_TEST_LOG: log,
	};
	const store = new Store(dir);
	const job = {
		id: "interrupted",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 2 },
		snapshot: snapshot(),
		created: Date.now(),
	};

	store.add(job);
	const worker = spawn(process.execPath, [cli, "worker"], {
		env,
		stdio: "ignore",
	});

	try {
		const partial = await until(
			() => store.get(job.id),
			(j) =>
				j.status === "running" &&
				j.progress.completed === 1 &&
				j.progress.current === "second",
		);
		const first = partial.assets.first;

		assert.ok(fs.existsSync(first));
		const firstBytes = fs.readFileSync(first);

		worker.kill("SIGKILL");
		await new Promise((resolve) => worker.once("close", resolve));
		const restart = await invoke(["worker"], env);

		assert.equal(restart.code, 0, restart.stderr);
		const recovered = store.get(job.id);

		assert.equal(recovered.status, "completed");
		assert.equal(recovered.progress.completed, 2);
		assert.deepEqual(fs.readFileSync(first), firstBytes);
		const events = fs
			.readFileSync(log, "utf8")
			.trim()
			.split("\n")
			.map(JSON.parse);

		assert.equal(
			events.filter((e) => e.event === "start" && e.id === "first").length,
			1,
		);
		assert.equal(
			events.filter((e) => e.event === "start" && e.id === "second").length,
			2,
		);
	} finally {
		worker.kill("SIGKILL");
	}
});

test("concurrent submissions preserve FIFO and one active synthesis", {
	timeout: 30000,
}, async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-contention-"));
	const log = path.join(dir, "provider.log");
	const env = {
		...process.env,
		AUTO_PODCAST_DATA_DIR: dir,
		WAYU_TEST_DELAY_MS: "120",
		WAYU_TEST_LOG: log,
	};
	const files = Array.from({ length: 12 }, (_, i) => {
		const file = path.join(dir, `${i}.yml`);

		fs.writeFileSync(
			file,
			`version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: clip, speaker: a, text: job${i}}]`,
		);
		return file;
	});
	const submissions = await Promise.all(
		files.map((file) => invoke(["submit", file], env)),
	);

	for (const result of submissions)
		assert.equal(result.code, 0, result.stderr || result.stdout);

	const store = new Store(dir);
	const jobs = await until(
		() => store.jobs,
		(list) =>
			list.length === files.length &&
			list.every((j) => j.status === "completed"),
		20000,
	);
	const events = fs
		.readFileSync(log, "utf8")
		.trim()
		.split("\n")
		.map(JSON.parse);
	let active = 0;

	for (const event of events) {
		active += event.event === "start" ? 1 : -1;
		assert.ok(active >= 0 && active <= 1, "synthesis must not overlap");
	}

	assert.equal(active, 0);
	assert.deepEqual(
		events.filter((e) => e.event === "start").map((e) => e.text),
		jobs.map((j) => j.snapshot.entries[0].text),
	);
});

test("provider process dies with its worker on Linux", {
	skip: process.platform !== "linux",
	timeout: 10000,
}, async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-guard-"));
	const marker = path.join(dir, "ready");
	const childScript = `import os,time; from wayu_provider import guard_parent; guard_parent(); open(${JSON.stringify(marker)},'w').write(str(os.getpid())); time.sleep(60)`;
	const parentScript = `import os,subprocess,sys,time; env=dict(os.environ,WAYU_PARENT_PID=str(os.getpid())); subprocess.Popen([sys.executable,'-c',${JSON.stringify(childScript)}],env=env); time.sleep(60)`;
	const parent = spawn("python3", ["-c", parentScript], {
		cwd: path.resolve(__dirname, ".."),
		stdio: "ignore",
	});

	try {
		const pid = await until(
			() =>
				fs.existsSync(marker) ? Number(fs.readFileSync(marker, "utf8")) : 0,
			Boolean,
		);

		parent.kill("SIGKILL");
		await new Promise((resolve) => parent.once("close", resolve));
		await until(
			() => {
				try {
					return fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(" ")[2];
				} catch {
					return "gone";
				}
			},
			(state) => state === "Z" || state === "gone",
			3000,
		);
	} finally {
		parent.kill("SIGKILL");
	}
});

test("failed worker initialization reports the saved job ID", {
	timeout: 10000,
}, async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-startup-"));
	const preload = path.join(dir, "fail-worker.cjs");

	fs.writeFileSync(
		preload,
		'if (process.argv[2] === "worker") process.exit(70);',
	);
	const source = path.join(dir, "script.yml");

	fs.writeFileSync(
		source,
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: clip, speaker: a, text: hello}]",
	);
	const env = {
		...process.env,
		AUTO_PODCAST_DATA_DIR: dir,
		NODE_OPTIONS: `--require=${preload}`,
	};
	const result = await invoke(["submit", source], env);

	assert.notEqual(result.code, 0);
	const response = JSON.parse(result.stdout);

	assert.ok(response.jobId);
	assert.match(response.error.message, /worker failed to start/);
	const job = new Store(dir).get(response.jobId);

	assert.equal(job.status, "queued");
	assert.equal(job.error.stage, "startup");
});

test("queued cancellation is persisted without starting synthesis", {
	timeout: 10000,
}, async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-queued-cancel-"));
	const log = path.join(dir, "provider.log");
	const env = {
		...process.env,
		AUTO_PODCAST_DATA_DIR: dir,
		WAYU_TEST_LOG: log,
	};
	const store = new Store(dir);
	const job = {
		id: "queued",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 2 },
		snapshot: snapshot(),
		created: Date.now(),
	};

	store.add(job);
	const cancelled = await invoke(["cancel", job.id], env);

	assert.equal(cancelled.code, 0);
	assert.equal((await invoke(["worker"], env)).code, 0);
	assert.equal(store.get(job.id).status, "cancelled");
	assert.equal(fs.existsSync(log), false);
});

test("CLI observes and cancels a Paxa retry wait across processes", {
	timeout: 10000,
}, async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paxa-wait-worker-"));
	const customCli = path.join(dir, "cli.cjs");
	const root = path.resolve(__dirname, "../dist");

	fs.writeFileSync(
		customCli,
		`const {main} = require(${JSON.stringify(path.join(root, "cli"))});
const {PaxaProvider} = require(${JSON.stringify(path.join(root, "providers/paxa"))});
const {FileJsonCache} = require(${JSON.stringify(path.join(root, "json-cache"))});
const {PaxaClient} = require(${JSON.stringify(path.join(root, "providers/paxa-client"))});
const axios = require(${JSON.stringify(require.resolve("axios"))});
const MockAdapter = require(${JSON.stringify(require.resolve("axios-mock-adapter"))});
const http = axios.create({baseURL: 'https://api.paxalabs.com'});
const mock = new MockAdapter(http, {onNoMatch: 'throwException'});
mock.onGet('/v1/me').reply(200, {});
mock.onPost('/v1/tts').reply(429, Buffer.from(JSON.stringify({title:'rate_limited'})), {'retry-after':'65'});
void main(async () => ({paxa: new PaxaProvider({getApiKey: () => 'private-key'}, new FileJsonCache(${JSON.stringify(path.join(dir, "json"))}), new PaxaClient(http))}));`,
	);
	const env = { ...process.env, AUTO_PODCAST_DATA_DIR: dir };
	const store = new Store(dir);
	const transcript = compile(
		`version: 1\nspeakers:\n a: {provider: paxa, voice: test, speed: 1}\nscript: [{type: speech, id: clip, speaker: a, text: hello}]`,
		{ catalogues: { paxa: { voices: [{ id: "test", name: "Test" }] } } },
	);

	store.add({
		id: "wait",
		status: "queued",
		stage: "queued",
		progress: { completed: 0, total: 1 },
		snapshot: transcript,
		created: Date.now(),
	});
	const worker = spawn(process.execPath, [customCli, "worker", "--json"], {
		env,
		stdio: "ignore",
	});
	const run = (args) =>
		new Promise<{ stdout: string; code: number | null }>((resolve) => {
			const child = spawn(process.execPath, [customCli, ...args, "--json"], {
				env,
			});
			let stdout = "";

			child.stdout.on("data", (chunk) => (stdout += chunk));
			child.on("close", (code) => resolve({ stdout, code }));
		});

	try {
		await until(
			() => store.get("wait"),
			(j) => j.progress.waiting,
		);
		const status = JSON.parse((await run(["status", "wait"])).stdout);

		assert.equal(status.progress.waiting.reason, "rate_limited");
		assert.equal(status.progress.completed, 0);
		assert.equal(status.status, "running");
		assert.ok(!JSON.stringify(status).includes("private-key"));
		assert.equal((await run(["cancel", "wait"])).code, 0);
		const cancelled = await until(
			() => store.get("wait"),
			(j) => j.status === "cancelled",
			3000,
		);

		assert.equal(cancelled.progress.waiting, undefined);
		assert.equal(cancelled.error, undefined);
	} finally {
		worker.kill("SIGKILL");
	}
});
