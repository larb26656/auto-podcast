import {
	RateLimitError,
	ConcurrencyLimitError,
	ProviderUnavailableError,
} from "./providers/types";

export type RetryWait = { reason: string; retryAt: number; attempt: number };

export function calculateBackoff(
	error: RateLimitError | ConcurrencyLimitError,
	retries: number,
): number {
	if (
		error.retryAfterMs !== undefined &&
		Number.isFinite(error.retryAfterMs) &&
		error.retryAfterMs >= 0
	)
		return error.retryAfterMs;

	return error instanceof ConcurrencyLimitError
		? Math.min(1000 * 2 ** retries, 30000)
		: Math.min(60000 * 2 ** retries, 120000);
}

export async function executeWithRetry<T>(
	operation: () => Promise<T>,
	options: {
		isCancelled(): boolean;
		onWait(wait?: RetryWait): void;
		clock?: { now(): number; sleep(ms: number): Promise<void> };
	},
): Promise<T> {
	const clock = options.clock ?? {
		now: Date.now,
		sleep: (ms: number) =>
			new Promise<void>((resolve) => setTimeout(resolve, ms)),
	};
	let retries = 0;
	let transientRetries = 0;

	while (true) {
		if (options.isCancelled()) throw new Error("Synthesis cancelled");

		try {
			return await operation();
		} catch (error) {
			if (error instanceof ProviderUnavailableError) {
				if (!error.retrySafe || transientRetries++ >= 1) throw error;

				continue;
			}

			if (
				!(
					error instanceof RateLimitError ||
					error instanceof ConcurrencyLimitError
				)
			)
				throw error;

			if (retries >= 7) throw new Error(`${error.message}: retries exhausted`);

			const retryAt = clock.now() + calculateBackoff(error, retries);

			retries++;
			options.onWait({
				reason:
					error instanceof ConcurrencyLimitError
						? "concurrency_limited"
						: "rate_limited",
				retryAt,
				attempt: retries,
			});

			try {
				while (clock.now() < retryAt) {
					if (options.isCancelled()) throw new Error("Synthesis cancelled");

					await clock.sleep(Math.min(250, retryAt - clock.now()));
				}
			} finally {
				options.onWait();
			}
		}
	}
}
