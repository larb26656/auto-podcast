import crypto from "node:crypto";
import type { CredentialStore } from "../credentials";
import type { JsonCache } from "../json-cache";
import type { Speech } from "../compiler";
import { pcmData } from "../audio/wav";
import { PaxaApiError, PaxaClient, type PaxaApi } from "./paxa-client";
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
		request: typeof fetch = fetch,
		private readonly warn: (message: string) => void = console.warn,
		client?: PaxaApi,
	) {
		this.client = client ?? new PaxaClient(request);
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
