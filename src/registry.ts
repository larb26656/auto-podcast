import type { Registry } from "./providers/types";
export type { Voice, Provider, Registry } from "./providers/types";

export async function closeRegistry(providers: Registry): Promise<void> {
	const instances = new Set(Object.values(providers));
	const results = await Promise.allSettled(
		[...instances].map(async (instance) => instance.close()),
	);
	const failures = results.filter((result) => result.status === "rejected");

	if (failures.length)
		throw new AggregateError(
			failures.map((failure) => failure.reason),
			`Provider cleanup failed: ${failures.map((failure) => String(failure.reason)).join("; ")}`,
		);
}
