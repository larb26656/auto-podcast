import { registry as providerRegistry } from "./providers/registry";
import type { Registry } from "./providers/types";

export type { Voice, ProviderDefinition, Registry } from "./providers/types";

export async function registry(
	options: { includeTestProviders?: boolean } = {},
): Promise<Registry> {
	return composeRegistry(providerRegistry(options));
}

export async function composeRegistry(
	definitions: Registry,
): Promise<Registry> {
	const composed: Registry = Object.create(null);
	try {
		for (const [name, definition] of Object.entries(definitions)) {
			const instance = definition.create();
			composed[name] = { ...definition, create: () => instance };
		}
		return composed;
	} catch (error) {
		try {
			await closeRegistry(composed);
		} catch (cleanupError) {
			throw new AggregateError(
				[error, cleanupError],
				`Provider creation failed: ${String(error)}; ${String(cleanupError)}`,
			);
		}
		throw error;
	}
}

export async function closeRegistry(providers: Registry): Promise<void> {
	const instances = new Set(
		Object.values(providers).map((definition) => definition.create()),
	);
	const results = await Promise.allSettled(
		[...instances].map(async (instance) => instance.close?.()),
	);
	const failures = results.filter((result) => result.status === "rejected");
	if (failures.length)
		throw new AggregateError(
			failures.map((failure) => failure.reason),
			`Provider cleanup failed: ${failures.map((failure) => String(failure.reason)).join("; ")}`,
		);
}
