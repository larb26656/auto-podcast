import crypto from "node:crypto";
import type { CredentialStore } from "../credentials";
import type { JsonCache } from "../json-cache";
import type { Speech } from "../compiler";
import { pcmData } from "../audio/wav";
import type { Provider, Voice, SynthesisContext } from "./types";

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

export class PaxaProvider implements Provider {
	readonly cacheIdentity = `paxa:${MODEL}:wav:24000:mono:pcm16:speed-v1`;

	private closed = false;

	private readonly controllers = new Set<AbortController>();

	constructor(
		private readonly credentials: CredentialStore,
		private readonly cache: JsonCache,
		private readonly request: typeof fetch = fetch,
		private readonly warn: (message: string) => void = console.warn,
		private readonly clock: {
			now(): number;
			sleep(ms: number): Promise<void>;
		} = {
			now: Date.now,
			sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		},
	) {}

	private async call(
		endpoint: string,
		init: RequestInit = {},
		timeout = 15000,
	): Promise<Response> {
		if (this.closed) throw new Error("Paxa provider is closed");

		const controller = new AbortController();

		this.controllers.add(controller);
		const timer = setTimeout(() => controller.abort(), timeout);

		try {
			const response = await this.request(
				`https://api.paxalabs.com${endpoint}`,
				{ ...init, signal: controller.signal },
			);
			const bytes = await response.arrayBuffer();

			return new Response(bytes, {
				status: response.status,
				statusText: response.statusText,
				headers: response.headers,
			});
		} finally {
			clearTimeout(timer);
			this.controllers.delete(controller);
		}
	}

	async voices(): Promise<Voice[]> {
		const fresh = this.cache.get(CACHE_KEY);

		if (fresh && validVoices(fresh.value)) return fresh.value;

		const stale = this.cache.get(CACHE_KEY, { allowExpired: true });

		try {
			const response = await this.call("/v1/voices");

			if (!response.ok) throw new Error("unavailable");

			const data: any = await response.json();

			if (!Array.isArray(data?.voices)) throw new Error("invalid response");

			const list = data.voices
				.filter((v: any) => v?.model === MODEL)
				.map((v: any) => ({ id: v.id, name: v.name }));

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
			const response = await this.call("/v1/me", {
				headers: { Authorization: `Bearer ${key}` },
			});

			if (response.status === 401)
				return { ready: false, message: "Paxa API key is invalid" };

			if (!response.ok)
				return {
					ready: false,
					message: `Paxa service unavailable (HTTP ${response.status})`,
				};

			return { ready: true };
		} catch {
			return {
				ready: false,
				message: "Paxa service unavailable (network or timeout)",
			};
		}
	}

	async synthesize(c: Speech, context?: SynthesisContext): Promise<Buffer> {
		const key = this.credentials.getApiKey("paxa");

		if (!key) throw new Error("Paxa credentials missing");

		const body = JSON.stringify({
			text: c.text,
			voice: c.voice,
			model: MODEL,
			format: "wav",
			sample_rate: 24000,
			stream: false,
			speed: paxaSpeed(c.speed),
		});
		const id = crypto.randomUUID();

		for (let attempt = 0; attempt < 8; attempt++) {
			if (this.closed || context?.isCancelled())
				throw new Error("Paxa synthesis cancelled");

			let response: Response;

			try {
				response = await this.call(
					"/v1/tts",
					{
						method: "POST",
						headers: {
							Authorization: `Bearer ${key}`,
							"Content-Type": "application/json",
							"Idempotency-Key": id,
						},
						body,
					},
					120000,
				);
			} catch {
				if (attempt === 0 && !this.closed && !context?.isCancelled()) continue;

				throw new Error("Paxa synthesis unavailable (network or timeout)");
			}

			if (!response.ok) {
				if (response.status === 429) {
					let reason = "rate_limited";

					try {
						const problem = (await response.json()) as { title?: string };

						if (problem.title === "concurrency_limited") reason = problem.title;
						else if (problem.title && problem.title !== "rate_limited")
							throw new Error("unknown problem");
					} catch (error) {
						if ((error as Error).message === "unknown problem")
							throw new Error("Paxa synthesis failed (HTTP 429)");
					}

					if (attempt === 7)
						throw new Error(`Paxa synthesis ${reason}: retries exhausted`);

					const header = response.headers.get("retry-after");
					const seconds =
						header && /^\d+(?:\.\d+)?$/.test(header.trim())
							? Number(header)
							: NaN;
					const date = header ? Date.parse(header) : NaN;
					const delay = Number.isFinite(seconds)
						? seconds * 1000
						: Number.isFinite(date)
							? Math.max(0, date - this.clock.now())
							: reason === "concurrency_limited"
								? Math.min(1000 * 2 ** attempt, 30000)
								: Math.min(60000 * 2 ** attempt, 120000);
					const retryAt = this.clock.now() + delay;

					context?.onWait({ reason, retryAt, attempt: attempt + 1 });

					try {
						while (this.clock.now() < retryAt) {
							if (this.closed || context?.isCancelled())
								throw new Error("Paxa synthesis cancelled");

							await this.clock.sleep(Math.min(250, retryAt - this.clock.now()));
						}
					} finally {
						context?.onWait();
					}

					continue;
				}

				if (attempt === 0 && [500, 503].includes(response.status)) continue;

				throw new Error(`Paxa synthesis failed (HTTP ${response.status})`);
			}

			const audio = Buffer.from(await response.arrayBuffer());

			pcmData(audio);
			return audio;
		}

		throw new Error("Paxa synthesis unavailable");
	}

	async close() {
		this.closed = true;

		for (const controller of this.controllers) controller.abort();
	}
}
