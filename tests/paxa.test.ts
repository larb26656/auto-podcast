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
