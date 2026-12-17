import type { Speech } from "../compiler";

export type Voice = { id: string; name: string };

export type SynthesisContext = {
	idempotencyKey: string;
};

export class ProviderError extends Error {
	constructor(
		message: string,
		readonly status?: number,
	) {
		super(message);
		this.name = new.target.name;
	}
}

export class RateLimitError extends ProviderError {
	constructor(
		message: string,
		readonly retryAfterMs?: number,
		status?: number,
	) {
		super(message, status);
	}
}

export class ConcurrencyLimitError extends ProviderError {
	constructor(
		message: string,
		readonly retryAfterMs?: number,
		status?: number,
	) {
		super(message, status);
	}
}

export class ProviderUnavailableError extends ProviderError {
	constructor(
		message: string,
		readonly retrySafe = false,
		status?: number,
	) {
		super(message, status);
	}
}

export class AuthenticationError extends ProviderError {}
export class InvalidRequestError extends ProviderError {}

export interface Provider {
	voices(): Promise<Voice[]>;
	cacheIdentity: string;
	readiness(): Promise<{ ready: boolean; message?: string }>;
	synthesize(c: Speech, context?: SynthesisContext): Promise<Buffer>;
	close(): Promise<void>;
}

export type Registry = Record<string, Provider>;
