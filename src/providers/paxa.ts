import crypto from "node:crypto";
import type { CredentialStore } from "../credentials";
import type { JsonCache } from "../json-cache";
import type { Speech } from "../compiler";
import { pcmData } from "../audio/wav";
import { PaxaApiError, type PaxaApi } from "./paxa-client";
import {
	ProviderError,
	RateLimitError,
	ConcurrencyLimitError,
	ProviderUnavailableError,
	AuthenticationError,
	InvalidRequestError,
	type Provider,
	type Voice,
	type SynthesisContext,
	type UsageSnapshot,
	type UsageResource,
} from "./types";

const MODEL = "paxa-tts-flash-v2";
const CACHE_KEY = "paxa:voices:" + MODEL;
const TTL = 24 * 60 * 60 * 1000;

function validVoices(value: unknown): value is Voice[] {
	return (
		Array.isArray(value) &&
		value.length > 0 &&
		value.every(
			(v) =>
				v &&
				typeof v.id === "string" &&
				v.id.length > 0 &&
				typeof v.name === "string" &&
				v.name.length > 0,
		)
	);
}

export function paxaSpeed(speed: number): number {
	return speed <= 1 ? speed : 1 + (speed - 1) / 2;
}

function mapPaxaError(error: unknown): Error {
	if (!(error instanceof PaxaApiError))
		return new ProviderError("Paxa synthesis failed");

	if (error.kind === "closed")
		return new ProviderError("Paxa provider is closed");

	if (error.kind === "network")
		return new ProviderUnavailableError(
			"Paxa synthesis unavailable (network or timeout)",
			true,
		);

	const status = error.status;

	if (status === 429) {
		if (error.code === "concurrency_limited")
			return new ConcurrencyLimitError(
				"Paxa synthesis concurrency limited",
				error.retryAfterMs,
				status,
			);

		if (!error.code || error.code === "rate_limited")
			return new RateLimitError(
				"Paxa synthesis rate limited",
				error.retryAfterMs,
				status,
			);
	}

	if (status === 500 || status === 503)
		return new ProviderUnavailableError(
			`Paxa synthesis failed (HTTP ${status})`,
			true,
			status,
		);

	if (status === 401 || status === 403)
		return new AuthenticationError(
			`Paxa authentication failed (HTTP ${status})`,
			status,
		);

	if (status && [400, 404, 422].includes(status))
		return new InvalidRequestError(
			`Paxa invalid request (HTTP ${status})`,
			status,
		);

	return new ProviderError(
		status ? `Paxa synthesis failed (HTTP ${status})` : "Paxa synthesis failed",
		status,
	);
}

export class PaxaProvider implements Provider {
	readonly cacheIdentity = `paxa:${MODEL}:wav:24000:mono:pcm16:speed-v1`;

	private readonly client: PaxaApi;

	constructor(
		private readonly credentials: CredentialStore,
		private readonly cache: JsonCache,
		client: PaxaApi,
		private readonly warn: (message: string) => void = console.warn,
	) {
		this.client = client;
	}

	async voices(): Promise<Voice[]> {
		const fresh = this.cache.get(CACHE_KEY);

		if (fresh && validVoices(fresh.value)) return fresh.value;

		const stale = this.cache.get(CACHE_KEY, { allowExpired: true });

		try {
			const voices = await this.client.listVoices();
			const list = voices
				.filter((v) => v?.model === MODEL)
				.map((v) => ({ id: v.id, name: v.name }));

			if (!validVoices(list)) throw new Error("invalid response");

			this.cache.set(CACHE_KEY, list, TTL);
			return list;
		} catch {
			if (stale && validVoices(stale.value)) {
				this.warn("Paxa voice refresh failed; using stale voice catalogue");
				return stale.value;
			}

			throw new Error("Paxa voice catalogue unavailable");
		}
	}

	async readiness() {
		let key: string | undefined;

		try {
			key = this.credentials.getApiKey("paxa");
		} catch (error) {
			return { ready: false, message: (error as Error).message };
		}

		if (!key) return { ready: false, message: "Paxa credentials missing" };

		try {
			await this.client.checkAccount(key);
			return { ready: true };
		} catch (error) {
			if (error instanceof PaxaApiError && error.status === 401)
				return { ready: false, message: "Paxa API key is invalid" };

			if (error instanceof PaxaApiError && error.status)
				return {
					ready: false,
					message: `Paxa service unavailable (HTTP ${error.status})`,
				};

			return {
				ready: false,
				message: "Paxa service unavailable (network or timeout)",
			};
		}
	}

	async getUsage(): Promise<UsageSnapshot> {
		const key = this.credentials.getApiKey("paxa");

		if (!key) throw new AuthenticationError("Paxa credentials missing");

		let data: unknown;

		try {
			data = await this.client.getAccount(key);
		} catch (error) {
			if (
				error instanceof PaxaApiError &&
				(error.status === 401 || error.status === 403)
			)
				throw new AuthenticationError(
					`Paxa authentication failed (HTTP ${error.status})`,
					error.status,
				);

			if (error instanceof PaxaApiError && error.kind === "network")
				throw new ProviderUnavailableError(
					"Paxa usage unavailable (network or timeout)",
					true,
				);

			throw new ProviderError("Paxa usage unavailable");
		}

		const object = (value: unknown): value is Record<string, unknown> =>
			value !== null && typeof value === "object" && !Array.isArray(value);

		if (
			!object(data) ||
			!object(data.balance) ||
			!object(data.key) ||
			!object(data.plan)
		)
			throw new ProviderError("Paxa usage response is invalid");

		const number = (value: unknown) =>
			typeof value === "number" && Number.isFinite(value) && value >= 0;

		for (const [obj, fields] of [
			[data.balance, ["wallet", "plan", "total"]],
			[data.key, ["credits_spent", "credit_limit"]],
			[data.plan, ["rpm", "concurrency", "monthly_credits"]],
		] as const) {
			for (const field of fields) {
				const value = obj[field];

				if (
					value !== undefined &&
					!(value === null && (field === "credit_limit" || field === "rpm")) &&
					!number(value)
				)
					throw new ProviderError("Paxa usage response is invalid");
			}
		}

		const balance = data.balance;
		const resources: UsageResource[] = [];

		if (number(data.balance.total)) {
			const breakdown = (["wallet", "plan"] as const)
				.filter((id) => number(balance[id]))
				.map((id) => ({ id, remaining: balance[id] as number }));

			resources.push({
				id: "credits",
				scope: "account",
				unit: "credits",
				remaining: data.balance.total as number,
				...(breakdown.length ? { breakdown } : {}),
			});
		} else {
			for (const id of ["wallet", "plan"] as const)
				if (number(balance[id]))
					resources.push({
						id: `credits_${id}`,
						scope: "account",
						unit: "credits",
						remaining: balance[id] as number,
					});
		}

		if (
			number(data.key.credits_spent) ||
			data.key.credit_limit === null ||
			number(data.key.credit_limit)
		)
			resources.push({
				id: "credits",
				scope: "api_key",
				unit: "credits",
				...(number(data.key.credits_spent)
					? { used: data.key.credits_spent as number }
					: {}),
				...(data.key.credit_limit === null || number(data.key.credit_limit)
					? { limit: data.key.credit_limit as number | null }
					: {}),
			});

		if (data.plan.rpm === null || number(data.plan.rpm))
			resources.push({
				id: "requests",
				scope: "account",
				unit: "requests",
				limit: data.plan.rpm as number | null,
				period: { interval: "minute" },
			});

		const details: Record<string, unknown> = {};

		if (
			typeof data.plan.key === "string" &&
			["free", "starter", "standard", "pro"].includes(data.plan.key)
		)
			details.plan = data.plan.key;

		if (number(data.plan.concurrency))
			details.concurrency = data.plan.concurrency;

		if (number(data.plan.monthly_credits))
			details.monthlyCredits = data.plan.monthly_credits;

		return {
			provider: "paxa",
			fetchedAt: new Date().toISOString(),
			resources,
			...(Object.keys(details).length ? { details } : {}),
		};
	}

	async synthesize(c: Speech, context?: SynthesisContext): Promise<Buffer> {
		const key = this.credentials.getApiKey("paxa");

		if (!key) throw new AuthenticationError("Paxa credentials missing");

		let audio: Buffer;

		try {
			audio = await this.client.synthesize(
				key,
				{
					text: c.text,
					voice: c.voice,
					model: MODEL,
					format: "wav",
					sample_rate: 24000,
					stream: false,
					speed: paxaSpeed(c.speed),
				},
				context?.idempotencyKey ?? crypto.randomUUID(),
			);
		} catch (error) {
			throw mapPaxaError(error);
		}

		pcmData(audio);
		return audio;
	}

	async close() {
		await this.client.close();
	}
}
