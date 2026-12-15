import { closeRegistry } from "./registry";
import { WayuProvider } from "./providers/wayu";
import type { Registry } from "./registry";

/** Owns providers and resources that must outlive their shutdown. */
export class Application {
	private finalizers: (() => void | Promise<void>)[] = [];
	constructor(public readonly providers: Registry) {}
	afterProvidersClose(finalizer: () => void | Promise<void>) {
		this.finalizers.push(finalizer);
	}
	async close() {
		const errors: unknown[] = [];
		try {
			await closeRegistry(this.providers);
		} catch (error) {
			errors.push(error);
		}
		for (const finalizer of this.finalizers.reverse()) {
			try {
				await finalizer();
			} catch (error) {
				errors.push(error);
			}
		}
		this.finalizers = [];
		if (errors.length)
			throw new AggregateError(
				errors,
				`Application cleanup failed: ${errors.map(String).join("; ")}`,
			);
	}
}

/** The application root selects and owns its available providers. */
export async function registry(): Promise<Registry> {
	const providers: Registry = Object.create(null);
	try {
		providers.wayu = new WayuProvider();
		return providers;
	} catch (error) {
		try {
			await closeRegistry(providers);
		} catch (cleanupError) {
			throw new AggregateError(
				[error, cleanupError],
				`Provider creation failed: ${String(error)}; ${String(cleanupError)}`,
			);
		}
		throw error;
	}
}
