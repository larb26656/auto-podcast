import { test, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FileCredentialStore } from "../src/credentials";
import { FileJsonCache } from "../src/json-cache";
import { PaxaProvider, paxaSpeed } from "../src/providers/paxa";
import { wav } from "../src/audio/wav";
import { collectCatalogues, compile } from "../src/compiler";
import { WayuProvider } from "../src/providers/wayu";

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
	const provider = new PaxaProvider(credentials, cache, fetcher, (msg) =>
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
	const empty = new PaxaProvider(
		credentials,
		new FileJsonCache(temp()),
		fetcher,
	);

	await expect(empty.voices()).rejects.toThrow("catalogue unavailable");
	cache.set("paxa:voices:paxa-tts-flash-v2", [null], 1);
	await expect(provider.voices()).rejects.toThrow("catalogue unavailable");
});

test("readiness distinguishes missing, invalid and network failure", async () => {
	const cache = new FileJsonCache(temp());

	expect(
		(await new PaxaProvider({ getApiKey: () => undefined }, cache).readiness())
			.message,
	).toMatch(/missing/);
	expect(
		(
			await new PaxaProvider(
				credentials,
				cache,
				async () => new Response(null, { status: 401 }),
			).readiness()
		).message,
	).toMatch(/invalid/);
	expect(
		(
			await new PaxaProvider(credentials, cache, async () => {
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
	const provider = new PaxaProvider(
		credentials,
		new FileJsonCache(temp()),
		fetcher,
	);
	const result = await provider.synthesize({
		type: "speech",
		id: "a",
		speaker: "s",
		provider: "paxa",
		voice: "khanomkrok",
		text: "hello",
		speed: 2,
		seed: 2,
	});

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
	const provider = new PaxaProvider(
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

test("Paxa waits for long rate limits per clip with a stable idempotency key", async () => {
	let now = 0;
	const calls: RequestInit[] = [];
	const waits: any[] = [];
	const provider = new PaxaProvider(
		credentials,
		new FileJsonCache(temp()),
		async (_url, init) => {
			calls.push(init!);
			return calls.length === 1
				? Response.json(
						{ title: "rate_limited" },
						{ status: 429, headers: { "retry-after": "65" } },
					)
				: new Response(wav(Buffer.alloc(4)));
		},
		() => {},
		{
			now: () => now,
			sleep: async (ms) => {
				now += ms;
			},
		},
	);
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

	await provider.synthesize(speech, {
		isCancelled: () => false,
		onWait: (wait) => waits.push(wait),
	});
	expect(now).toBe(65000);
	expect(waits).toEqual([
		{ reason: "rate_limited", retryAt: 65000, attempt: 1 },
		undefined,
	]);
	expect((calls[0].headers as any)["Idempotency-Key"]).toBe(
		(calls[1].headers as any)["Idempotency-Key"],
	);
});

test("Paxa bounds concurrency retries and clears wait on cancellation", async () => {
	let now = 0;
	let calls = 0;
	const waits: any[] = [];
	const provider = new PaxaProvider(
		credentials,
		new FileJsonCache(temp()),
		async () => {
			calls++;
			return Response.json({ title: "concurrency_limited" }, { status: 429 });
		},
		() => {},
		{
			now: () => now,
			sleep: async (ms) => {
				now += ms;
			},
		},
	);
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

	await expect(
		provider.synthesize(speech, {
			isCancelled: () => now >= 250,
			onWait: (wait) => waits.push(wait),
		}),
	).rejects.toThrow("cancelled");
	expect(calls).toBe(1);
	expect(waits).toEqual([
		{ reason: "concurrency_limited", retryAt: 1000, attempt: 1 },
		undefined,
	]);
	now = 0;
	await expect(provider.synthesize(speech)).rejects.toThrow(
		"retries exhausted",
	);
	expect(calls).toBe(9);
});

test("retry budget resets for each of 38 clips and nonretryable responses fail immediately", async () => {
	let now = 0;
	let calls = 0;
	const provider = new PaxaProvider(
		credentials,
		new FileJsonCache(temp()),
		async () => {
			calls++;
			return calls % 2
				? Response.json({ title: "rate_limited" }, { status: 429 })
				: new Response(wav(Buffer.alloc(4)));
		},
		() => {},
		{
			now: () => now,
			sleep: async (ms) => {
				now += ms;
			},
		},
	);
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

	for (let i = 0; i < 38; i++)
		await provider.synthesize({ ...speech, id: String(i) });

	expect(calls).toBe(76);
	expect(now).toBe(38 * 60000);
	let failures = 0;
	const denied = new PaxaProvider(
		credentials,
		new FileJsonCache(temp()),
		async () => {
			failures++;
			return new Response(null, { status: 402 });
		},
	);

	await expect(denied.synthesize(speech)).rejects.toThrow("HTTP 402");
	expect(failures).toBe(1);
});
