import { test, expect } from "vitest";
import axios from "axios";
import MockAdapter from "axios-mock-adapter";
import { PaxaClient } from "../src/providers/paxa-client";
import type { CredentialStore } from "../src/credentials";
import type { JsonCache } from "../src/json-cache";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FileCredentialStore } from "../src/credentials";
import { FileJsonCache } from "../src/json-cache";
import { PaxaProvider, paxaSpeed } from "../src/providers/paxa";
import { wav } from "../src/audio/wav";
import { executeWithRetry } from "../src/retry";
import {
	ProviderError,
	RateLimitError,
	ConcurrencyLimitError,
	ProviderUnavailableError,
	AuthenticationError,
	InvalidRequestError,
} from "../src/providers/types";
import { collectCatalogues, compile } from "../src/compiler";
import { WayuProvider } from "../src/providers/wayu";
import { PaxaApiError, type PaxaApi } from "../src/providers/paxa-client";

function testProvider(
	credentials: CredentialStore,
	cache: JsonCache,
	fetcher?: typeof fetch,
	warn?: (message: string) => void,
	client?: PaxaApi,
): PaxaProvider {
	const http = axios.create({ baseURL: "https://api.paxalabs.com" });
	const mock = new MockAdapter(http, { onNoMatch: "throwException" });

	if (fetcher && fetcher !== fetch)
		mock.onAny().reply(async (config) => {
			try {
				const response = await fetcher(config.url ?? "", {
					method: config.method,
					headers: Object.fromEntries(
						Object.entries(config.headers).map(([key, value]) => [
							key,
							String(value),
						]),
					),
					body: config.data,
				});
				const data =
					config.responseType === "arraybuffer"
						? Buffer.from(await response.arrayBuffer())
						: await response.text();

				return [
					response.status,
					data,
					Object.fromEntries(response.headers.entries()),
				];
			} catch {
				throw new axios.AxiosError("network", "ERR_NETWORK");
			}
		});

	return new PaxaProvider(
		credentials,
		cache,
		client ?? new PaxaClient(http),
		warn,
	);
}

function temp() {
	return fs.mkdtempSync(path.join(os.tmpdir(), "paxa-test-"));
}

const voiceData = {
	voices: [
		{ id: "khanomkrok", name: "Khanom Krok", model: "paxa-tts-flash-v2" },
		{ id: "old", name: "Old", model: "paxa-tts-flash-v1" },
	],
};
const credentials = { getApiKey: () => "secret" };

test("provider uses an injected client for catalogue and error mapping", async () => {
	let calls = 0;
	const client: PaxaApi = {
		checkAccount: async () => {},
		getAccount: async () => ({}),
		listVoices: async () => {
			calls++;
			return voiceData.voices;
		},
		synthesize: async () => {
			throw new PaxaApiError("http", 429, "concurrency_limited");
		},
		close: async () => {},
	};
	const provider = testProvider(
		credentials,
		new FileJsonCache(temp()),
		fetch,
		() => {},
		client,
	);

	expect(await provider.voices()).toHaveLength(1);
	await provider.voices();
	expect(calls).toBe(1);
	await expect(
		provider.synthesize({
			type: "speech",
			id: "a",
			speaker: "s",
			provider: "paxa",
			voice: "v",
			text: "hello",
			speed: 1,
			seed: 0,
		}),
	).rejects.toBeInstanceOf(ConcurrencyLimitError);
});

test("credentials distinguish missing and malformed without exposing contents", () => {
	const file = path.join(temp(), "credentials.json"),
		store = new FileCredentialStore(file);

	expect(store.getApiKey("paxa")).toBeUndefined();
	fs.writeFileSync(file, '{"paxa":{"apiKey":"secret"}}');
	expect(store.getApiKey("paxa")).toBe("secret");
	fs.writeFileSync(file, "secret malformed");
	expect(() => store.getApiKey("paxa")).toThrow("Malformed credentials file");
});

test("file cache hashes keys and exposes expired entries only on request", () => {
	let now = 100;
	const dir = temp(),
		cache = new FileJsonCache(dir, () => now);

	cache.set("../secret", { a: 1 }, 10);
	expect(fs.readdirSync(dir)).toEqual([
		expect.stringMatching(/^[a-f0-9]{64}\.json$/),
	]);
	expect(cache.get("../secret")?.value).toEqual({ a: 1 });
	now = 110;
	expect(cache.get("../secret")).toBeUndefined();
	expect(cache.get("../secret", { allowExpired: true })?.value).toEqual({
		a: 1,
	});
});

test("catalogue caches Flash v2 and falls back to validated stale data", async () => {
	let now = 0,
		calls = 0,
		offline = false;
	const warnings: string[] = [];
	const cache = new FileJsonCache(temp(), () => now);
	const fetcher: typeof fetch = async () => {
		calls++;
		if (offline) throw Error("offline");

		return Response.json(voiceData);
	};
	const provider = testProvider(credentials, cache, fetcher, (msg) =>
		warnings.push(msg),
	);

	expect(await provider.voices()).toEqual([
		{ id: "khanomkrok", name: "Khanom Krok" },
	]);
	await provider.voices();
	expect(calls).toBe(1);
	now = 86400000;
	offline = true;
	expect(await provider.voices()).toHaveLength(1);
	expect(warnings).toHaveLength(1);
	const empty = testProvider(credentials, new FileJsonCache(temp()), fetcher);

	await expect(empty.voices()).rejects.toThrow("catalogue unavailable");
	cache.set("paxa:voices:paxa-tts-flash-v2", [null], 1);
	await expect(provider.voices()).rejects.toThrow("catalogue unavailable");
});

test("readiness distinguishes missing, invalid and network failure", async () => {
	const cache = new FileJsonCache(temp());

	expect(
		(await testProvider({ getApiKey: () => undefined }, cache).readiness())
			.message,
	).toMatch(/missing/);
	expect(
		(
			await testProvider(
				credentials,
				cache,
				async () => new Response(null, { status: 401 }),
			).readiness()
		).message,
	).toMatch(/invalid/);
	expect(
		(
			await testProvider(credentials, cache, async () => {
				throw Error("secret");
			}).readiness()
		).message,
	).toMatch(/network/);
});

test("synthesis uses WAV, normalized speed and one idempotency key on retry", async () => {
	const calls: RequestInit[] = [];
	const fetcher: typeof fetch = async (_url, init) => {
		calls.push(init!);
		if (calls.length === 1) throw Error("connection");

		return new Response(wav(Buffer.alloc(4)));
	};
	const provider = testProvider(
		credentials,
		new FileJsonCache(temp()),
		fetcher,
	);
	const speech = {
		type: "speech",
		id: "a",
		speaker: "s",
		provider: "paxa",
		voice: "khanomkrok",
		text: "hello",
		speed: 2,
		seed: 2,
	} as const;
	const result = await executeWithRetry(
		() => provider.synthesize(speech, { idempotencyKey: "request-1" }),
		{ isCancelled: () => false, onWait: () => {} },
	);

	expect(result).toEqual(wav(Buffer.alloc(4)));
	expect(JSON.parse(calls[0].body as string)).toMatchObject({
		model: "paxa-tts-flash-v2",
		format: "wav",
		sample_rate: 24000,
		speed: 1.5,
	});
	expect((calls[0].headers as Record<string, string>)["Idempotency-Key"]).toBe(
		(calls[1].headers as Record<string, string>)["Idempotency-Key"],
	);
	expect([0.5, 1, 1.5, 2].map(paxaSpeed)).toEqual([0.5, 1, 1.25, 1.5]);
	await provider.close();
	await expect(
		provider.synthesize({
			type: "speech",
			id: "a",
			speaker: "s",
			provider: "paxa",
			voice: "x",
			text: "x",
			speed: 1,
			seed: 0,
		}),
	).rejects.toThrow();
});

test("mixed provider catalogues compile together", async () => {
	const provider = testProvider(
		credentials,
		new FileJsonCache(temp()),
		async () => Response.json(voiceData),
	);
	const source = `version: 1\nspeakers:\n  a: { provider: wayu, voice: f_mid_clear, speed: 1 }\n  b: { provider: paxa, voice: khanomkrok, speed: 1 }\nscript:\n  - { type: speech, id: a, speaker: a, text: hello }\n  - { type: speech, id: b, speaker: b, text: hello }\n`;
	const catalogues = await collectCatalogues(source, {
		wayu: new WayuProvider(),
		paxa: provider,
	});

	expect(
		compile(source, { catalogues }).entries.map(
			(e) => e.type === "speech" && e.provider,
		),
	).toEqual(["wayu", "paxa"]);
});

test("Paxa maps 429 responses to shared retry errors", async () => {
	const speech = {
		type: "speech" as const,
		id: "a",
		speaker: "s",
		provider: "paxa",
		voice: "x",
		text: "hello",
		speed: 1,
		seed: 0,
	};

	for (const [title, header, reason, delay] of [
		["rate_limited", "65", "rate_limited", 65000],
		["concurrency_limited", undefined, "concurrency_limited", undefined],
	] as const) {
		const provider = testProvider(
			credentials,
			new FileJsonCache(temp()),
			async () =>
				Response.json(
					{ title },
					{ status: 429, headers: header ? { "retry-after": header } : {} },
				),
		);

		try {
			await provider.synthesize(speech);
			throw new Error("expected failure");
		} catch (error) {
			expect(error).toBeInstanceOf(
				reason === "rate_limited" ? RateLimitError : ConcurrencyLimitError,
			);
			expect(error).toMatchObject({ retryAfterMs: delay, status: 429 });
		}
	}
});

test("Paxa preserves idempotency keys across retries for each clip", async () => {
	let now = 0;
	let calls = 0;
	const keys: string[] = [];
	const waits: unknown[] = [];
	const clock = {
		now: () => now,
		sleep: async (ms: number) => {
			now += ms;
		},
	};
	const speech = {
		type: "speech" as const,
		id: "a",
		speaker: "s",
		provider: "paxa",
		voice: "x",
		text: "hello",
		speed: 1,
		seed: 0,
	};
	const provider = testProvider(
		credentials,
		new FileJsonCache(temp()),
		async (_url, init) => {
			keys.push((init!.headers as Record<string, string>)["Idempotency-Key"]);
			calls++;
			return calls % 2
				? Response.json(
						{ title: "rate_limited" },
						{ status: 429, headers: { "retry-after": "65" } },
					)
				: new Response(wav(Buffer.alloc(4)));
		},
	);

	for (let i = 0; i < 38; i++) {
		const context = { idempotencyKey: `clip-${i}` };

		await executeWithRetry(() => provider.synthesize(speech, context), {
			isCancelled: () => false,
			onWait: (wait) => waits.push(wait),
			clock,
		});
		expect(keys[i * 2]).toBe(keys[i * 2 + 1]);
	}

	expect(new Set(keys).size).toBe(38);
	expect(now).toBe(38 * 65000);
	expect(waits[0]).toEqual({
		reason: "rate_limited",
		retryAt: 65000,
		attempt: 1,
	});
	expect(waits[1]).toBeUndefined();
});

test("Paxa maps failures to provider errors without leaking response contents", async () => {
	const speech = {
		type: "speech" as const,
		id: "a",
		speaker: "s",
		provider: "paxa",
		voice: "x",
		text: "hello",
		speed: 1,
		seed: 0,
	};

	for (const [status, expected] of [
		[401, AuthenticationError],
		[403, AuthenticationError],
		[400, InvalidRequestError],
		[422, InvalidRequestError],
		[503, ProviderUnavailableError],
		[402, ProviderError],
	] as const) {
		const provider = testProvider(
			credentials,
			new FileJsonCache(temp()),
			async () => new Response("secret body", { status }),
		);

		await expect(provider.synthesize(speech)).rejects.toBeInstanceOf(expected);
		await expect(provider.synthesize(speech)).rejects.not.toThrow(
			"secret body",
		);
	}

	const missing = testProvider(
		{ getApiKey: () => undefined },
		new FileJsonCache(temp()),
	);

	await expect(missing.synthesize(speech)).rejects.toBeInstanceOf(
		AuthenticationError,
	);
});
