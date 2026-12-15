const { spawnSync } = require("node:child_process");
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
