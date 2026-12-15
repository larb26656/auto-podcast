import { defineConfig } from "tsdown";

export default defineConfig({
	entry: ["src/cli.ts", "src/core.ts", "src/provider.ts", "src/registry.ts"],
	format: "cjs",
	unbundle: true,
	root: "src",
	fixedExtension: false,
});
