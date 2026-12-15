import path from "node:path";
import {
	spawn,
	spawnSync,
	ChildProcessWithoutNullStreams,
} from "node:child_process";
import readline from "node:readline";
import type { Speech } from "../compiler";
import { DeterministicProvider } from "./deterministic";
import type { Provider, ProviderDefinition } from "./types";

export const VOICES = [
	"f_elderly_low",
	"f_elderly_soft",
	"f_mid_clear",
	"f_mid_warm",
	"f_teen_bright",
	"f_young_bright",
	"f_young_clear",
	"f_young_warm",
	"m_elderly_deep",
	"m_mid_warm",
	"m_teen_bright",
	"m_young_clear",
];
export const MODEL_REVISION = "8196688df56a8d08ccfa186505343adff412ab6b";
export const PROVIDER_REVISION = "07ab898d516649313926f0b843b809a962f993ad";

export class WayuProvider implements Provider {
	private child?: ChildProcessWithoutNullStreams;
	private lines?: AsyncIterator<string>;
	private errors = "";

	async synthesize(c: Speech): Promise<Buffer> {
		if (!this.child) {
			const script = path.resolve(__dirname, "../../wayu_provider.py");
			const python =
				process.env.WAYU_PYTHON ||
				path.resolve(__dirname, "../../.venv/bin/python");
			this.child = spawn(python, [script], {
				env: { ...process.env, WAYU_PARENT_PID: String(process.pid) },
			});
			this.child.stdin.on("error", (error) => {
				this.errors = error.message;
			});
			this.child.stderr.on("data", (chunk) => {
				this.errors = (this.errors + chunk.toString()).slice(-4000);
			});
			this.child.on("error", (error) => {
				this.errors = error.message;
			});
			this.lines = readline
				.createInterface({ input: this.child.stdout })
				[Symbol.asyncIterator]();
		}

		this.child.stdin.write(JSON.stringify(c) + "\n");
		const response = await this.lines!.next();
		if (response.done) throw new Error(`Wayu provider exited: ${this.errors}`);

		const result = JSON.parse(response.value);
		if (result.error) throw new Error(`Wayu provider failed: ${result.error}`);

		return Buffer.from(result.audio, "base64");
	}
	close() {
		this.child?.stdin.end();
	}
}

export function wayuDefinition(test: boolean): ProviderDefinition {
	return {
		voices: () => VOICES.map((id) => ({ id, name: id.replaceAll("_", " ") })),
		cacheIdentity: test
			? "deterministic-wayu-v1"
			: `wayu:${MODEL_REVISION}:${PROVIDER_REVISION}`,
		create: () => (test ? new DeterministicProvider() : new WayuProvider()),
		readiness: () => {
			const python =
				process.env.WAYU_PYTHON ||
				path.resolve(__dirname, "../../.venv/bin/python");
			const result = spawnSync(
				python,
				["-c", "import soundfile, huggingface_hub, wayu_tts"],
				{ encoding: "utf8" },
			);
			return {
				ready: test || result.status === 0,
				message:
					result.status === 0
						? undefined
						: result.stderr || result.error?.message,
			};
		},
	};
}
