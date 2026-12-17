import { expect, test } from "vitest";
import axios from "axios";
import MockAdapter from "axios-mock-adapter";
import { PaxaApiError, PaxaClient } from "../src/providers/paxa-client";

const request = {
	text: "hello",
	voice: "v",
	model: "m",
	format: "wav" as const,
	sample_rate: 24000,
	stream: false as const,
	speed: 1,
};

test("client sends auth and idempotency, and maps binary error response", async () => {
	const http = axios.create({ baseURL: "https://api.paxalabs.com" });
	const mock = new MockAdapter(http, { onNoMatch: "throwException" });

	mock
		.onPost("/v1/tts")
		.reply(
			429,
			Buffer.from(JSON.stringify({ title: "rate_limited", secret: "private" })),
			{ "retry-after": "65" },
		);
	const client = new PaxaClient(http);

	try {
		await client.synthesize("secret-key", request, "request-1");
		throw new Error("expected failure");
	} catch (error) {
		expect(error).toBeInstanceOf(PaxaApiError);
		expect(error).toMatchObject({
			kind: "http",
			status: 429,
			code: "rate_limited",
			retryAfterMs: 65000,
		});
		expect(JSON.stringify(error)).not.toContain("private");
		expect(String(error)).not.toContain("secret-key");
	}

	expect(mock.history.post[0].headers?.["Idempotency-Key"]).toBe("request-1");
	expect(mock.history.post[0].headers?.Authorization).toBe("Bearer secret-key");
	expect(JSON.parse(mock.history.post[0].data)).toEqual(request);
	await expect(http.get("/not-mocked")).rejects.toThrow();
});

test("client receives audio and voices, and maps network failures", async () => {
	const http = axios.create({ baseURL: "https://api.paxalabs.com" });
	const mock = new MockAdapter(http, { onNoMatch: "throwException" });

	mock
		.onGet("/v1/voices")
		.reply(200, { voices: [{ id: "a", name: "A", model: "m" }] });
	mock.onPost("/v1/tts").reply(200, Buffer.from([1, 2, 3]));
	mock.onGet("/v1/me").networkError();
	const client = new PaxaClient(http);

	expect(await client.listVoices()).toEqual([
		{ id: "a", name: "A", model: "m" },
	]);
	expect(await client.synthesize("key", request, "id")).toEqual(
		Buffer.from([1, 2, 3]),
	);
	await expect(client.checkAccount("key")).rejects.toMatchObject({
		kind: "network",
	});
});

test("client aborts in-flight requests on close and refuses later calls", async () => {
	const http = axios.create();
	const mock = new MockAdapter(http, { onNoMatch: "throwException" });
	let started: () => void = () => {};
	const ready = new Promise<void>((resolve) => {
		started = resolve;
	});

	mock.onGet("/v1/me").reply(async (config) => {
		started();
		await new Promise<void>((resolve) => {
			config.signal?.addEventListener("abort", () => resolve());
		});
		return [200, {}];
	});
	const client = new PaxaClient(http);
	const pending = client.checkAccount("key");
	const rejection = expect(pending).rejects.toMatchObject({ kind: "closed" });

	await ready;
	await client.close();
	await rejection;
	await expect(client.listVoices()).rejects.toMatchObject({ kind: "closed" });
});
