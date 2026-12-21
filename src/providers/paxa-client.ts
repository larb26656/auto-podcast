import axios, { type AxiosInstance, type AxiosRequestConfig } from "axios";

export class PaxaApiError extends Error {
	constructor(
		readonly kind: "http" | "network" | "closed" | "invalid_response",
		readonly status?: number,
		readonly code?: string,
		readonly retryAfterMs?: number,
	) {
		super(`Paxa API ${kind}${status ? ` (HTTP ${status})` : ""}`);
		this.name = "PaxaApiError";
	}
}

export type PaxaVoice = { id: string; name: string; model: string };

export type PaxaSynthesisRequest = {
	text: string;
	voice: string;
	model: string;
	format: "wav";
	sample_rate: number;
	stream: false;
	speed: number;
};

export interface PaxaApi {
	checkAccount(key: string): Promise<void>;
	getAccount(key: string): Promise<unknown>;
	listVoices(): Promise<PaxaVoice[]>;
	synthesize(
		key: string,
		request: PaxaSynthesisRequest,
		idempotencyKey: string,
	): Promise<Buffer>;
	close(): Promise<void>;
}

export class PaxaClient implements PaxaApi {
	private closed = false;

	private readonly controllers = new Set<AbortController>();

	constructor(private readonly http: AxiosInstance) {}

	private async call(
		endpoint: string,
		config: AxiosRequestConfig = {},
		timeout = 15000,
	): Promise<{ data: unknown }> {
		if (this.closed) throw new PaxaApiError("closed");

		const controller = new AbortController();

		this.controllers.add(controller);

		try {
			return await this.http.request({
				...config,
				url: endpoint,
				timeout,
				signal: controller.signal,
			});
		} catch (error) {
			if (this.closed) throw new PaxaApiError("closed");

			if (!axios.isAxiosError(error) || !error.response)
				throw new PaxaApiError("network");

			const response = error.response;
			let data: unknown = response.data;

			if (Buffer.isBuffer(data)) data = data.toString("utf8");
			else if (data instanceof ArrayBuffer)
				data = Buffer.from(data).toString("utf8");

			if (typeof data === "string") {
				try {
					data = JSON.parse(data);
				} catch {
					data = undefined;
				}
			}

			let code: string | undefined;

			if (
				data &&
				typeof data === "object" &&
				"title" in data &&
				typeof data.title === "string"
			) {
				code =
					data.title === "rate_limited" || data.title === "concurrency_limited"
						? data.title
						: "unknown";
			}

			const rawHeader = response.headers["retry-after"];
			const header =
				typeof rawHeader === "string" || typeof rawHeader === "number"
					? String(rawHeader)
					: undefined;
			const seconds =
				header && /^\d+(?:\.\d+)?$/.test(header.trim()) ? Number(header) : NaN;
			const date = header ? Date.parse(header) : NaN;
			const delay = Number.isFinite(seconds)
				? seconds * 1000
				: Number.isFinite(date)
					? Math.max(0, date - Date.now())
					: undefined;

			throw new PaxaApiError("http", response.status, code, delay);
		} finally {
			this.controllers.delete(controller);
		}
	}

	async checkAccount(key: string): Promise<void> {
		await this.call("/v1/me", { headers: { Authorization: `Bearer ${key}` } });
	}

	async getAccount(key: string): Promise<unknown> {
		const response = await this.call("/v1/me", {
			headers: { Authorization: `Bearer ${key}` },
		});

		return response.data;
	}

	async listVoices(): Promise<PaxaVoice[]> {
		const response = await this.call("/v1/voices");

		try {
			const data: unknown = response.data;

			if (
				!data ||
				typeof data !== "object" ||
				!("voices" in data) ||
				!Array.isArray(data.voices)
			)
				throw new PaxaApiError("invalid_response");

			return data.voices as PaxaVoice[];
		} catch {
			throw new PaxaApiError("invalid_response");
		}
	}

	async synthesize(
		key: string,
		request: PaxaSynthesisRequest,
		idempotencyKey: string,
	): Promise<Buffer> {
		const response = await this.call(
			"/v1/tts",
			{
				method: "POST",
				headers: {
					Authorization: `Bearer ${key}`,
					"Content-Type": "application/json",
					"Idempotency-Key": idempotencyKey,
				},
				data: request,
				responseType: "arraybuffer",
			},
			120000,
		);

		return Buffer.from(response.data as ArrayBuffer);
	}

	async close(): Promise<void> {
		this.closed = true;

		for (const controller of this.controllers) controller.abort();
	}
}
