import { test, expect } from "vitest";
import axios from "axios";
import MockAdapter from "axios-mock-adapter";
import { PaxaClient } from "../src/providers/paxa-client";
import { PaxaProvider } from "../src/providers/paxa";
import {
	AuthenticationError,
	ProviderError,
	ProviderUnavailableError,
} from "../src/providers/types";
import { spawnSync } from "node:child_process";
import path from "node:path";

function setup(key: string | undefined = "private-key") {
	const http = axios.create();
	const mock = new MockAdapter(http);
	const provider = new PaxaProvider(
		{ getApiKey: () => key },
		{ get: () => undefined, set: () => {} },
		new PaxaClient(http),
	);

	return { mock, provider };
}

test("maps account balances, key spending, and account request limit without secrets", async () => {
	const { mock, provider } = setup();

	mock.onGet("/v1/me").reply((config) => {
		expect(config.headers?.Authorization).toBe("Bearer private-key");
		return [
			200,
			{
				key: { credits_spent: 4, credit_limit: null, key_start: "private-key" },
				balance: { wallet: 0, plan: 5, total: 5 },
				plan: { key: "standard", rpm: 0, concurrency: 15, monthly_credits: 0 },
				secret: "private-key",
			},
		];
	});
	const result = await provider.getUsage();

	expect(result).toEqual({
		provider: "paxa",
		fetchedAt: expect.any(String),
		resources: [
			{
				id: "credits",
				scope: "account",
				unit: "credits",
				remaining: 5,
				breakdown: [
					{ id: "wallet", remaining: 0 },
					{ id: "plan", remaining: 5 },
				],
			},
			{
				id: "credits",
				scope: "api_key",
				unit: "credits",
				used: 4,
				limit: null,
			},
			{
				id: "requests",
				scope: "account",
				unit: "requests",
				limit: 0,
				period: { interval: "minute" },
			},
		],
		details: { plan: "standard", concurrency: 15, monthlyCredits: 0 },
	});
	expect(JSON.stringify(result)).not.toContain("private-key");
	await provider.close();
});

test("preserves missing versus zero and unlimited values", async () => {
	const { mock, provider } = setup();

	const response = {
		key: { credits_spent: 0 },
		balance: { wallet: 0 },
		plan: { rpm: null },
	};

	mock.onGet("/v1/me").reply(200, response);
	expect((await provider.getUsage()).resources).toEqual([
		{ id: "credits_wallet", scope: "account", unit: "credits", remaining: 0 },
		{ id: "credits", scope: "api_key", unit: "credits", used: 0 },
		{
			id: "requests",
			scope: "account",
			unit: "requests",
			limit: null,
			period: { interval: "minute" },
		},
	]);
	await provider.close();
});

test("reports authentication, network, and malformed responses without leaking bodies", async () => {
	const missing = setup("");

	await expect(missing.provider.getUsage()).rejects.toBeInstanceOf(
		AuthenticationError,
	);
	const { mock, provider } = setup();

	mock
		.onGet("/v1/me")
		.replyOnce(401, { secret: "private-key" })
		.onGet("/v1/me")
		.networkErrorOnce()
		.onGet("/v1/me")
		.replyOnce(200, { balance: { total: "private-key" }, key: {}, plan: {} });
	await expect(provider.getUsage()).rejects.toThrow(
		"Paxa authentication failed (HTTP 401)",
	);
	await expect(provider.getUsage()).rejects.toBeInstanceOf(
		ProviderUnavailableError,
	);
	await expect(provider.getUsage()).rejects.toThrow(
		"Paxa usage response is invalid",
	);
	mock.onGet("/v1/me").reply(200, null);
	await expect(provider.getUsage()).rejects.toBeInstanceOf(ProviderError);
	await provider.close();
});

test("CLI reports unknown and unsupported providers using diagnostics", () => {
	for (const [name, message] of [
		["wayu", /unsupported/],
		["unknown", /Unknown provider/],
		["__proto__", /Unknown provider/],
	] as const) {
		const result = spawnSync(
			process.execPath,
			[path.resolve(__dirname, "../dist/cli.js"), "usage", name, "--json"],
			{ encoding: "utf8" },
		);

		expect(result.status).toBe(2);
		expect(JSON.parse(result.stdout).diagnostics[0].message).toMatch(message);
	}
});
