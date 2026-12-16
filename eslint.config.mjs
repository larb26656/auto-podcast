import stylistic from "@stylistic/eslint-plugin";
import tseslint from "typescript-eslint";

// The stylistic rule sees exported type declarations as "export", so it
// cannot distinguish them from exported values. Cover those declarations here.
const exportedTypePadding = {
	meta: {
		type: "layout",
		fixable: "whitespace",
		schema: [],
		messages: {
			blank: "Expected a blank line after this exported declaration.",
		},
	},
	create(context) {
		const source = context.sourceCode;

		return {
			ExportNamedDeclaration(node) {
				if (
					!["TSTypeAliasDeclaration", "TSInterfaceDeclaration"].includes(
						node.declaration?.type,
					)
				)
					return;

				const next = source.getTokenAfter(node, { includeComments: true });

				if (!next || next.value === "}") return;

				if (next.loc.start.line > node.loc.end.line + 1) return;

				context.report({
					node,
					messageId: "blank",
					fix: (fixer) =>
						fixer.insertTextAfter(
							node,
							next.loc.start.line === node.loc.end.line ? "\n\n" : "\n",
						),
				});
			},
		};
	},
};

// Export wrappers hide function declarations from the stylistic statement type.
const exportedFunctionPadding = {
	meta: {
		type: "layout",
		fixable: "whitespace",
		schema: [],
		messages: {
			blank: "Expected a blank line {{side}} this exported function.",
		},
	},
	create(context) {
		const source = context.sourceCode;

		function check(node) {
			if (node.declaration?.type !== "FunctionDeclaration") return;

			const siblings = node.parent.body;
			const index = siblings.indexOf(node);

			for (const [side, neighbor] of [
				["before", siblings[index - 1]],
				["after", siblings[index + 1]],
			]) {
				if (!neighbor) continue;

				const left = side === "before" ? neighbor : node;
				const right = side === "before" ? node : neighbor;
				const tokens = source.getTokensBetween(left, right, {
					includeComments: true,
				});
				const boundaries = [
					source.getLastToken(left),
					...tokens,
					source.getFirstToken(right),
				];

				if (
					boundaries.some(
						(token, i) =>
							i > 0 &&
							token.loc.start.line > boundaries[i - 1].loc.end.line + 1,
					)
				)
					continue;

				const last = boundaries[boundaries.length - 2];
				const next = boundaries[boundaries.length - 1];

				context.report({
					node,
					messageId: "blank",
					data: { side },
					fix: (fixer) =>
						fixer.insertTextAfter(
							last,
							next.loc.start.line === last.loc.end.line ? "\n\n" : "\n",
						),
				});
			}
		}

		return { ExportNamedDeclaration: check, ExportDefaultDeclaration: check };
	},
};

export default [
	{
		ignores: [
			"**/node_modules/**",
			"**/dist/**",
			"**/generated/**",
			"**/*.generated.*",
		],
	},
	{
		files: ["**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}"],
		languageOptions: { parser: tseslint.parser },
		plugins: {
			"@stylistic": stylistic,
			local: {
				rules: {
					"exported-type-padding": exportedTypePadding,
					"exported-function-padding": exportedFunctionPadding,
				},
			},
		},
		rules: {
			"@stylistic/padding-line-between-statements": [
				"error",
				{ blankLine: "always", prev: ["type", "interface", "if"], next: "*" },
				{
					blankLine: "always",
					prev: "*",
					next: ["function", "for", "while", "do", "try"],
				},
				{
					blankLine: "always",
					prev: ["function", "for", "while", "do", "try"],
					next: "*",
				},
				{ blankLine: "always", prev: ["const", "let", "var"], next: "*" },
				{
					blankLine: "any",
					prev: ["const", "let", "var"],
					next: ["const", "let", "var"],
				},
			],
			"@stylistic/lines-between-class-members": ["error", "always"],
			"local/exported-type-padding": "error",
			"local/exported-function-padding": "error",
		},
	},
];
