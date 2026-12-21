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

export type UsageResource = {
	id: string;
	scope: "account" | "api_key" | "plan";
	unit: string;
	used?: number;
	limit?: number | null;
	remaining?: number;
	period?: {
		startsAt?: string;
		endsAt?: string;
		interval?: "minute" | "day" | "month";
	};
	breakdown?: { id: string; remaining: number }[];
};

export type UsageSnapshot = {
	provider: string;
	fetchedAt: string;
	resources: UsageResource[];
	details?: Record<string, unknown>;
};

export interface Provider {
	getUsage?(): Promise<UsageSnapshot>;
	voices(): Promise<Voice[]>;
	cacheIdentity: string;
	readiness(): Promise<{ ready: boolean; message?: string }>;
	synthesize(c: Speech, context?: SynthesisContext): Promise<Buffer>;
	close(): Promise<void>;
}

export type Registry = Record<string, Provider>;
