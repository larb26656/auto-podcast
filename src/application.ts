import { closeRegistry } from "./registry";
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
