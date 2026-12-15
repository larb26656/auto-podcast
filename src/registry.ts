import { registry as providerRegistry } from "./providers/registry";
import type { Registry } from "./providers/types";

export type { Voice, ProviderDefinition, Registry } from "./providers/types";

export function registry(
	options: { includeTestProviders?: boolean } = {},
): Registry {
	return providerRegistry(options);
}
