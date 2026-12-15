import { registry as providerRegistry } from "./providers/registry";
import type { Registry } from "./providers/types";

export type { Voice, ProviderDefinition, Registry } from "./providers/types";

export function registry(
	options: { includeTestProviders?: boolean } = {},
): Registry {
	return composeRegistry(providerRegistry(options));
}

export function composeRegistry(definitions: Registry): Registry {
	return Object.fromEntries(
		Object.entries(definitions).map(([name, definition]) => {
			const instance = definition.create();
			return [name, { ...definition, create: () => instance }];
		}),
	);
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
