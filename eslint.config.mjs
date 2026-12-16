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
			local: { rules: { "exported-type-padding": exportedTypePadding } },
		},
		rules: {
			"@stylistic/padding-line-between-statements": [
				"error",
				{ blankLine: "always", prev: ["type", "interface", "if"], next: "*" },
				{ blankLine: "always", prev: ["const", "let", "var"], next: "*" },
				{
					blankLine: "any",
					prev: ["const", "let", "var"],
					next: ["const", "let", "var"],
				},
			],
			"@stylistic/lines-between-class-members": ["error", "always"],
			"local/exported-type-padding": "error",
		},
	},
];
