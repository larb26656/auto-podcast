import type { Speech } from "../compiler";

export type Voice = { id: string; name: string };

export type SynthesisContext = {
	idempotencyKey: string;
};

export class RetryableError extends Error {
	constructor(
		message: string,
		readonly reason: "rate_limited" | "concurrency_limited" | "transient",
		readonly retryAfterMs?: number,
	) {
		super(message);
		this.name = "RetryableError";
	}
}

export interface Provider {
	voices(): Promise<Voice[]>;
	cacheIdentity: string;
	readiness(): Promise<{ ready: boolean; message?: string }>;
	synthesize(c: Speech, context?: SynthesisContext): Promise<Buffer>;
	close(): Promise<void>;
}

export type Registry = Record<string, Provider>;
