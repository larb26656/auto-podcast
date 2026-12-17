import { expect, test } from "vitest";
import { PaxaApiError, PaxaClient } from "../src/providers/paxa-client";

test("client sends authentication and idempotency without exposing provider errors", async () => {
	let captured: RequestInit | undefined;
	const client = new PaxaClient(async (_url, init) => {
		captured = init;
		return Response.json(
			{ title: "rate_limited", secret: "private" },
			{ status: 429, headers: { "retry-after": "65" } },
		);
	});

	try {
		await client.synthesize(
			"secret-key",
			{
				text: "hello",
				voice: "v",
				model: "m",
				format: "wav",
				sample_rate: 24000,
				stream: false,
				speed: 1,
			},
			"request-1",
		);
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

	expect(new Headers(captured?.headers).get("Idempotency-Key")).toBe(
		"request-1",
	);
	expect(new Headers(captured?.headers).get("Authorization")).toBe(
		"Bearer secret-key",
	);
});

test("client closes in-flight requests and refuses later calls", async () => {
	let started: () => void = () => {};
	const ready = new Promise<void>((resolve) => {
		started = resolve;
	});
	const client = new PaxaClient(async (_url, init) => {
		started();
		return await new Promise<Response>((_resolve, reject) => {
			init?.signal?.addEventListener("abort", () =>
				reject(new Error("aborted")),
			);
		});
	});
	const pending = client.checkAccount("key");
	const rejection = expect(pending).rejects.toMatchObject({ kind: "closed" });

	await ready;
	await client.close();
	await rejection;
	await expect(client.listVoices()).rejects.toMatchObject({ kind: "closed" });
});
