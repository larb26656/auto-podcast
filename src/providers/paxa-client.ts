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

	constructor(private readonly request: typeof fetch = fetch) {}

	private async call(
		endpoint: string,
		init: RequestInit = {},
		timeout = 15000,
	): Promise<Response> {
		if (this.closed) throw new PaxaApiError("closed");

		const controller = new AbortController();

		this.controllers.add(controller);
		const timer = setTimeout(() => controller.abort(), timeout);

		try {
			let response: Response;

			try {
				const result = await this.request(
					`https://api.paxalabs.com${endpoint}`,
					{ ...init, signal: controller.signal },
				);
				const bytes = await result.arrayBuffer();

				response = new Response(bytes, {
					status: result.status,
					statusText: result.statusText,
					headers: result.headers,
				});
			} catch {
				throw new PaxaApiError(this.closed ? "closed" : "network");
			}

			if (!response.ok) {
				let code: string | undefined;

				try {
					const data: unknown = await response.json();

					if (
						data &&
						typeof data === "object" &&
						"title" in data &&
						typeof data.title === "string"
					) {
						// Only retain known codes; arbitrary response content may contain secrets.
						if (
							data.title === "rate_limited" ||
							data.title === "concurrency_limited"
						)
							code = data.title;
						else code = "unknown";
					}
				} catch {}

				const header = response.headers.get("retry-after");
				const seconds =
					header && /^\d+(?:\.\d+)?$/.test(header.trim())
						? Number(header)
						: NaN;
				const date = header ? Date.parse(header) : NaN;
				const delay = Number.isFinite(seconds)
					? seconds * 1000
					: Number.isFinite(date)
						? Math.max(0, date - Date.now())
						: undefined;

				throw new PaxaApiError("http", response.status, code, delay);
			}

			return response;
		} finally {
			clearTimeout(timer);
			this.controllers.delete(controller);
		}
	}

	async checkAccount(key: string): Promise<void> {
		await this.call("/v1/me", { headers: { Authorization: `Bearer ${key}` } });
	}

	async listVoices(): Promise<PaxaVoice[]> {
		const response = await this.call("/v1/voices");

		try {
			const data: unknown = await response.json();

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
				body: JSON.stringify(request),
			},
			120000,
		);

		return Buffer.from(await response.arrayBuffer());
	}

	async close(): Promise<void> {
		this.closed = true;

		for (const controller of this.controllers) controller.abort();
	}
}
