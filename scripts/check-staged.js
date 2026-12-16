const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Check snapshots from the index in a temporary tree, leaving both index and
// working tree untouched, including when a file is only partially staged.
const names = execFileSync("git", [
	"diff",
	"--cached",
	"--name-only",
	"--diff-filter=ACMR",
	"-z",
	"--",
])
	.toString()
	.split("\0")
	.filter(Boolean);
const excluded =
	/(^|\/)(dist|node_modules|generated)(\/|$)|\.generated\.[^/]+$|(^|\/)(package-lock\.json|npm-shrinkwrap\.json)$/;
const files = names.filter(
	(name) => /\.(?:[cm]?[jt]sx?|json|jsonc)$/.test(name) && !excluded.test(name),
);

if (files.length) {
	const temp = fs.mkdtempSync(path.join(os.tmpdir(), "biome-staged-"));

	try {
		const config = JSON.parse(fs.readFileSync("biome.json", "utf8"));

		config.vcs = { enabled: false };
		const configDir = path.join(temp, "config");

		fs.mkdirSync(configDir);
		fs.writeFileSync(
			path.join(configDir, "biome.json"),
			JSON.stringify(config),
		);
		const root = path.join(temp, "files");

		for (const name of files) {
			const target = path.join(root, name);

			fs.mkdirSync(path.dirname(target), { recursive: true });
			fs.writeFileSync(target, execFileSync("git", ["show", `:${name}`]));
		}

		const result = spawnSync(
			process.execPath,
			[
				require.resolve("@biomejs/biome/bin/biome"),
				"check",
				"--config-path",
				configDir,
				...files.map((name) => path.join(root, name)),
			],
			{ stdio: "inherit" },
		);

		if (result.error) throw result.error;

		if (result.status !== 0) process.exitCode = 1;

		for (const name of files.filter((file) => /\.[cm]?[jt]sx?$/.test(file))) {
			const eslint = spawnSync(
				process.execPath,
				[
					require
						.resolve("eslint/package.json")
						.replace(/package\.json$/, "bin/eslint.js"),
					"--stdin",
					"--stdin-filename",
					name,
				],
				{
					input: execFileSync("git", ["show", `:${name}`]),
					stdio: ["pipe", "inherit", "inherit"],
				},
			);

			if (eslint.error) throw eslint.error;

			if (eslint.status !== 0) process.exitCode = 1;
		}
	} finally {
		fs.rmSync(temp, { recursive: true, force: true });
	}
}
