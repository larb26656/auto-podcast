const { spawnSync } = require("node:child_process");

import { ESLint } from "eslint";
import { test } from "vitest";
const assert = require("node:assert/strict");

function lint(source) {
	return spawnSync(
		process.execPath,
		[
			require
				.resolve("eslint/package.json")
				.replace(/package\.json$/, "bin/eslint.js"),
			"--stdin",
			"--stdin-filename",
			"example.ts",
		],
		{ input: source, encoding: "utf8" },
	);
}

test("requires padding after types, interfaces, exported declarations, and if/else", {
	timeout: 30000,
}, () => {
	for (const source of [
		"type T = string;\nconst a = 1;\n",
		"interface I {}\nconst a = 1;\n",
		"export type T = string;\nconst a = 1;\n",
		"export interface I {}\nconst a = 1;\n",
		"if (a) { b(); } else { c(); }\nd();\n",
	])
		assert.equal(lint(source).status, 1, source);

	for (const source of [
		"type T = string;\n\nconst a = 1;\n",
		"interface I {}\n\nconst a = 1;\n",
		"export type T = string;\n\nconst a = 1;\n",
		"export interface I {}\n\nconst a = 1;\n",
		"if (a) { b(); } else { c(); }\n\nd();\n",
		"export const a = 1;\nconst b = 2;\n",
		"export type T = string;\n",
	])
		assert.equal(lint(source).status, 0, source);
});

test("requires spacing between class methods and after declaration groups", {
	timeout: 30000,
}, () => {
	for (const source of [
		"class Cache {\n constructor() {}\n get() {}\n}\n",
		"class Cache {\n get() {}\n set() {}\n}\n",
		"const entry = 1;\nif (entry) {}\n",
		"let a = 1;\nvar b = 2;\nuse(a, b);\n",
	])
		assert.equal(lint(source).status, 1, source);

	for (const source of [
		"class Cache {\n constructor() {}\n\n get() {}\n\n set() {}\n}\n",
		"const entry = 1;\n\nif (entry) {}\n",
		"const a = 1;\nlet b = 2;\nvar c = 3;\n\nuse(a, b, c);\n",
	])
		assert.equal(lint(source).status, 0, source);
});

test("spacing errors can be fixed automatically", { timeout: 30000 }, () => {
	const result = spawnSync(
		process.execPath,
		[
			require
				.resolve("eslint/package.json")
				.replace(/package\.json$/, "bin/eslint.js"),
			"--fix-dry-run",
			"--format",
			"json",
			"--stdin",
			"--stdin-filename",
			"example.ts",
		],
		{
			input:
				"class Cache {\n constructor() {}\n get() {}\n}\nconst entry = 1;\nuse(entry);\n",
			encoding: "utf8",
		},
	);

	assert.equal(result.status, 0, result.stderr);
	const output = JSON.parse(result.stdout)[0].output;

	assert.match(output, /constructor\(\) \{\}\n\n get/);
	assert.match(output, /const entry = 1;\n\nuse/);
	assert.equal(lint(output).status, 0);
});

test("pads functions, loops, and complete try statements on both sides", async () => {
	const checker = new ESLint();
	const fixer = new ESLint({ fix: true });
	const check = async (source: string) =>
		(await checker.lintText(source, { filePath: "example.ts" }))[0];

	for (const statement of [
		"function f() {}",
		"async function f() {}",
		"export function f() {}",
		"export default async function f() {}",
		"for (;;) {}",
		"for (const x of xs) {}",
		"for (const x in xs) {}",
		"while (ok) {}",
		"do {} while (ok);",
		"try {} catch (e) {} finally {}",
		"try {} finally {}",
	]) {
		const bad = `before();\n${statement}\nafter();\n`;
		const good = `before();\n\n${statement}\n\nafter();\n`;

		assert.ok((await check(bad)).errorCount, bad);
		assert.equal((await check(good)).errorCount, 0, good);
		const fixed = (await fixer.lintText(bad, { filePath: "example.ts" }))[0];

		assert.equal(fixed.errorCount, 0);
		assert.equal(fixed.output, good);
	}

	for (const source of [
		"function f() {}\n",
		"export async function f() {}\n",
		"function outer() {\nfor (;;) {}\n}\n",
		"function outer() {\ntry {} catch (e) {} finally {}\n}\n",
		"first();\nsecond();\n",
		"export const a = 1;\nexport const b = 2;\n",
	])
		assert.equal((await check(source)).errorCount, 0, source);
});

test("staged check rejects invalid index content and accepts corrected content", {
	timeout: 30000,
}, () => {
	const fs = require("node:fs");
	const os = require("node:os");
	const path = require("node:path");
	const root = process.cwd();
	const temp = fs.mkdtempSync(path.join(os.tmpdir(), "padding-hook-test-"));
	const run = (command, args) =>
		spawnSync(command, args, { cwd: temp, encoding: "utf8" });

	try {
		assert.equal(run("git", ["init", "-q"]).status, 0);

		for (const file of ["biome.json", "eslint.config.mjs"])
			fs.copyFileSync(path.join(root, file), path.join(temp, file));

		fs.symlinkSync(
			path.join(root, "node_modules"),
			path.join(temp, "node_modules"),
		);
		const file = path.join(temp, "example.ts");
		const bad = "run();\nwhile (ready) {}\n";
		const good = "run();\n\nwhile (ready) {}\n";

		fs.writeFileSync(file, bad);
		assert.equal(run("git", ["add", "example.ts"]).status, 0);
		fs.writeFileSync(file, good);
		assert.equal(
			run(process.execPath, [path.join(root, "scripts/check-staged.js")])
				.status,
			1,
		);
		assert.equal(run("git", ["add", "example.ts"]).status, 0);
		assert.equal(
			run(process.execPath, [path.join(root, "scripts/check-staged.js")])
				.status,
			0,
		);
	} finally {
		fs.rmSync(temp, { recursive: true, force: true });
	}
});
