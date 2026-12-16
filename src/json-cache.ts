import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export type CacheEntry = { value: unknown; expiresAt: number };

export interface JsonCache {
	get(
		key: string,
		options?: { allowExpired?: boolean },
	): CacheEntry | undefined;
	set(key: string, value: unknown, ttlMs: number): void;
}

export class FileJsonCache implements JsonCache {
	constructor(
		private readonly dir: string,
		private readonly now: () => number = Date.now,
	) {}

	private file(key: string) {
		return path.join(
			this.dir,
			crypto.createHash("sha256").update(key).digest("hex") + ".json",
		);
	}

	get(
		key: string,
		options?: { allowExpired?: boolean },
	): CacheEntry | undefined {
		try {
			const entry = JSON.parse(fs.readFileSync(this.file(key), "utf8"));

			if (
				!entry ||
				typeof entry !== "object" ||
				!Number.isFinite(entry.expiresAt) ||
				!("value" in entry)
			)
				return undefined;

			return options?.allowExpired || entry.expiresAt > this.now()
				? entry
				: undefined;
		} catch (error) {
			if (
				error instanceof SyntaxError ||
				(error as NodeJS.ErrnoException).code === "ENOENT"
			)
				return undefined;

			throw error;
		}
	}

	set(key: string, value: unknown, ttlMs: number): void {
		if (!Number.isFinite(ttlMs) || ttlMs < 0)
			throw new Error("Invalid cache TTL");

		fs.mkdirSync(this.dir, { recursive: true });
		const file = this.file(key),
			temp = file + "." + crypto.randomUUID() + ".tmp";

		try {
			fs.writeFileSync(
				temp,
				JSON.stringify({ value, expiresAt: this.now() + ttlMs }),
				{ flag: "wx", mode: 0o600 },
			);
			fs.renameSync(temp, file);
		} finally {
			fs.rmSync(temp, { force: true });
		}
	}
}
