const test = require("node:test");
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
	const env = { ...process.env, WAYU_DATA_DIR: dir };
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
	const voices = run("--json", "voices");
	assert.equal(voices.status, 0);
	assert.ok(JSON.parse(voices.stdout).voices.includes("f_young_clear"));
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
		const env = { ...process.env, WAYU_DATA_DIR: dir };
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
