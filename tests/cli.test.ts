import { test } from "vitest";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const cli = path.resolve(__dirname, "../dist/cli.js");

test("help documents commands and command options", () => {
	const root = spawnSync(process.execPath, [cli, "--help"], {
		encoding: "utf8",
	});

	assert.equal(root.status, 0);
	assert.match(root.stdout, /submit/);
	const sub = spawnSync(process.execPath, [cli, "render", "--help"], {
		encoding: "utf8",
	});

	assert.equal(sub.status, 0);
	assert.match(sub.stdout, /--assets <file>/);
});

test("argument and option errors retain JSON diagnostics and exit code 2", () => {
	for (const args of [
		["compile"],
		["submit", "file", "--format"],
		["voices", "--bogus"],
		["missing"],
	]) {
		const result = spawnSync(process.execPath, [cli, ...args, "--json"], {
			encoding: "utf8",
		});

		assert.equal(result.status, 2, result.stdout);
		assert.equal(
			typeof JSON.parse(result.stdout).diagnostics[0].message,
			"string",
		);
	}
});

test("compile and job management accept parsed options and retain JSON output", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-cli-"));
	const env = { ...process.env, AUTO_PODCAST_DATA_DIR: dir };
	const run = (...args) =>
		spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8" });
	const source = path.join(dir, "dialogue.yml");

	fs.writeFileSync(
		source,
		"version: 1\nspeakers:\n a: {provider: wayu, voice: f_young_clear, speed: 1}\nscript: [{type: speech, id: clip, speaker: a, text: hello}]",
	);
	const compiled = run("compile", source, "--json");

	assert.equal(compiled.status, 0, compiled.stdout);
	assert.equal(JSON.parse(compiled.stdout).entries[0].id, "clip");
	const voices = spawnSync(
		process.execPath,
		[path.resolve(__dirname, "fixtures/cli.js"), "--json", "voices"],
		{ env, encoding: "utf8" },
	);

	assert.equal(voices.status, 0);
	const catalogues = JSON.parse(voices.stdout).providers;

	assert.ok(
		catalogues
			.find((item) => item.provider === "wayu")
			.voices.some((voice) => voice.id === "f_young_clear"),
	);
	assert.equal(
		catalogues.find((item) => item.provider === "deterministic-test").voices[0]
			.id,
		"test",
	);
	assert.deepEqual(JSON.parse(run("list", "--json").stdout), []);
	assert.equal(JSON.parse(run("cache", "--json").stdout).files, 0);
	assert.equal(
		JSON.parse(run("clean", "--jobs", "--cache", "--json").stdout).cleaned,
		true,
	);
	const missing = run("status", "missing", "--json");

	assert.equal(missing.status, 2);
	assert.match(
		JSON.parse(missing.stdout).diagnostics[0].message,
		/job not found/,
	);
	fs.rmSync(dir, { recursive: true, force: true });
});

test("command handlers preserve diagnostic errors and clean options", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-handlers-"));

	try {
		const env = { ...process.env, AUTO_PODCAST_DATA_DIR: dir };
		const run = (...args) =>
			spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8" });

		for (const args of [["clean"], ["cancel", "missing"]]) {
			const result = run("--json", ...args);

			assert.equal(result.status, 2, result.stdout);
			assert.match(
				JSON.parse(result.stdout).diagnostics[0].message,
				args[0] === "clean" ? /Specify --cache or --jobs/ : /job not found/,
			);
		}

		const snapshot = path.join(dir, "snapshot.json");

		fs.writeFileSync(snapshot, JSON.stringify({ export: { format: "ogg" } }));
		const render = run("render", snapshot, "--json");

		assert.equal(render.status, 2, render.stdout);
		assert.match(
			JSON.parse(render.stdout).diagnostics[0].message,
			/format must be wav or mp3/,
		);
		assert.equal(run("clean", "--cache", "--json").status, 0);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("providers lists production providers in JSON", () => {
	const result = spawnSync(process.execPath, [cli, "providers", "--json"], {
		encoding: "utf8",
	});

	assert.equal(result.status, 0, result.stdout);
	assert.deepEqual(JSON.parse(result.stdout).providers, ["wayu", "paxa"]);
});

test("provider details include Wayu voice IDs and names", () => {
	const result = spawnSync(
		process.execPath,
		[cli, "providers", "wayu", "--json"],
		{
			encoding: "utf8",
		},
	);

	assert.equal(result.status, 0, result.stdout);
	const details = JSON.parse(result.stdout);

	assert.equal(details.provider, "wayu");
	assert.deepEqual(
		details.voices.find((voice) => voice.id === "f_young_clear"),
		{
			id: "f_young_clear",
			name: "f young clear",
		},
	);
});

test("unknown providers return clear JSON diagnostics", () => {
	for (const name of ["missing", "deterministic-test", "toString"]) {
		const result = spawnSync(
			process.execPath,
			[cli, "--json", "providers", name],
			{
				encoding: "utf8",
			},
		);

		assert.equal(result.status, 2, result.stdout);
		assert.match(
			JSON.parse(result.stdout).diagnostics[0].message,
			/unknown provider/i,
		);
	}
});

test("unavailable voice catalogues return clear JSON diagnostics", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-catalogue-"));

	try {
		const preload = path.join(dir, "preload.js");

		fs.writeFileSync(
			preload,
			`const registry = require(${JSON.stringify(path.resolve(__dirname, "../dist/application.js"))});
const original = registry.registry;
registry.registry = async (...args) => {
  const providers = await original(...args);
  providers.wayu.voices = () => { throw new Error("catalogue offline"); };
  return providers;
};`,
		);
		const result = spawnSync(
			process.execPath,
			["--require", preload, cli, "providers", "wayu", "--json"],
			{ encoding: "utf8" },
		);

		assert.equal(result.status, 2, result.stdout);
		assert.match(
			JSON.parse(result.stdout).diagnostics[0].message,
			/voice catalogue.*wayu.*catalogue offline/i,
		);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("readiness reflects explicitly configured deterministic provider", () => {
	const result = spawnSync(
		process.execPath,
		[path.resolve(__dirname, "fixtures/cli.js"), "readiness", "--json"],
		{
			env: {
				...process.env,
				WAYU_PYTHON: "/missing/python",
			},
			encoding: "utf8",
		},
	);

	assert.equal(JSON.parse(result.stdout).providers.wayu.ready, true);
});

test("CLI reports both command and provider cleanup failures", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayu-cleanup-"));

	try {
		const preload = path.join(dir, "preload.js");

		fs.writeFileSync(
			preload,
			`const registry = require(${JSON.stringify(path.resolve(__dirname, "../dist/application.js"))});
const original = registry.registry;
registry.registry = async (...args) => {
 const providers = await original(...args);
 providers.wayu.close = () => { throw new Error("cleanup broke"); };
 return providers;
};`,
		);
		const result = spawnSync(
			process.execPath,
			[
				"--require",
				preload,
				cli,
				"compile",
				path.join(dir, "missing.yml"),
				"--json",
			],
			{ encoding: "utf8" },
		);

		assert.equal(result.status, 2);
		assert.match(result.stdout, /ENOENT/);
		assert.match(result.stdout, /cleanup broke/);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("production composition ignores test flags and uses real Wayu readiness", () => {
	const result = spawnSync(process.execPath, [cli, "readiness", "--json"], {
		encoding: "utf8",
		env: {
			...process.env,
			WAYU_TEST_PROVIDER: "1",
			WAYU_PYTHON: "/missing/python",
		},
	});

	assert.equal(result.status, 1);
	const state = JSON.parse(result.stdout);

	assert.deepEqual(Object.keys(state.providers), ["wayu", "paxa"]);
	assert.equal(state.providers.wayu.ready, false);
});

test("discovery lists every provider in the supplied composition", () => {
	const fixture = path.resolve(__dirname, "fixtures/cli.js");
	const result = spawnSync(process.execPath, [fixture, "providers", "--json"], {
		encoding: "utf8",
	});

	assert.equal(result.status, 0, result.stdout);
	assert.deepEqual(JSON.parse(result.stdout).providers, [
		"wayu",
		"deterministic-test",
	]);
});
