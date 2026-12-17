import { expect, test } from "vitest";
import { calculateBackoff, executeWithRetry } from "../src/retry";
import {
	AuthenticationError,
	ConcurrencyLimitError,
	InvalidRequestError,
	ProviderError,
	ProviderUnavailableError,
	RateLimitError,
} from "../src/providers/types";

test("backoff respects retry-after and caps the exponential fallback", () => {
	expect(calculateBackoff(new RateLimitError("limit", 65000), 0)).toBe(65000);
	expect(calculateBackoff(new RateLimitError("limit", 0), 2)).toBe(0);
	expect(calculateBackoff(new RateLimitError("limit"), 0)).toBe(60000);
	expect(calculateBackoff(new RateLimitError("limit", NaN), 4)).toBe(120000);
	expect(calculateBackoff(new ConcurrencyLimitError("limit", -1), 0)).toBe(
		1000,
	);
	expect(calculateBackoff(new ConcurrencyLimitError("limit"), 1)).toBe(2000);
	expect(calculateBackoff(new ConcurrencyLimitError("limit"), 6)).toBe(30000);
});

test("retries limits, reports waits, and stops after its retry budget", async () => {
	let now = 0;
	let calls = 0;
	const waits: unknown[] = [];
	const clock = {
		now: () => now,
		sleep: async (ms: number) => {
			now += ms;
		},
	};
	const options = {
		clock,
		isCancelled: () => false,
		onWait: (wait: unknown) => waits.push(wait),
	};

	expect(
		await executeWithRetry(async () => {
			if (++calls === 1) throw new RateLimitError("limit", 65000);

			return "done";
		}, options),
	).toBe("done");
	expect(calls).toBe(2);
	expect(waits).toEqual([
		{ reason: "rate_limited", retryAt: 65000, attempt: 1 },
		undefined,
	]);
	calls = 0;
	await expect(
		executeWithRetry(async () => {
			calls++;
			throw new ConcurrencyLimitError("limited");
		}, options),
	).rejects.toThrow("retries exhausted");
	expect(calls).toBe(8);
});

test("cancellation interrupts waiting and clears progress", async () => {
	let now = 0;
	let calls = 0;
	const waits: unknown[] = [];
	const clock = {
		now: () => now,
		sleep: async (ms: number) => {
			now += ms;
		},
	};

	await expect(
		executeWithRetry(
			async () => {
				calls++;
				throw new ConcurrencyLimitError("limited");
			},
			{
				clock,
				isCancelled: () => now >= 250,
				onWait: (wait) => waits.push(wait),
			},
		),
	).rejects.toThrow("cancelled");
	expect(calls).toBe(1);
	expect(waits).toEqual([
		{ reason: "concurrency_limited", retryAt: 1000, attempt: 1 },
		undefined,
	]);
});

test("retries unavailable errors only when safe and fails other errors immediately", async () => {
	const options = { isCancelled: () => false, onWait: () => {} };

	for (const [error, expectedCalls] of [
		[new ProviderUnavailableError("unsafe"), 1],
		[new ProviderUnavailableError("safe", true), 2],
		[new AuthenticationError("auth"), 1],
		[new InvalidRequestError("invalid"), 1],
		[new ProviderError("unknown"), 1],
	] as const) {
		let calls = 0;

		await expect(
			executeWithRetry(async () => {
				calls++;
				throw error;
			}, options),
		).rejects.toBe(error);
		expect(calls).toBe(expectedCalls);
	}
});
