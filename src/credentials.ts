import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface CredentialStore {
	getApiKey(provider: string): string | undefined;
}

export class FileCredentialStore implements CredentialStore {
	constructor(
		private readonly file = path.join(
			os.homedir(),
			".config",
			"auto-podcast",
			"credentials.json",
		),
	) {}

	getApiKey(provider: string): string | undefined {
		let text: string;

		try {
			text = fs.readFileSync(this.file, "utf8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;

			throw new Error("Cannot read credentials file");
		}

		let data: any;

		try {
			data = JSON.parse(text);
		} catch {
			throw new Error("Malformed credentials file");
		}

		if (!data || typeof data !== "object" || Array.isArray(data))
			throw new Error("Malformed credentials file");

		const entry = data[provider];

		if (entry === undefined) return undefined;

		if (
			!entry ||
			typeof entry !== "object" ||
			Array.isArray(entry) ||
			typeof entry.apiKey !== "string" ||
			!entry.apiKey.trim()
		)
			throw new Error("Malformed credentials file");

		return entry.apiKey;
	}
}
