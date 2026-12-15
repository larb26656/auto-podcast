import type { Registry } from "./registry";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { MODEL_REVISION } from "./providers/wayu";
import type { Provider } from "./providers/types";
import { wav, pcmData } from "./audio/wav";
import { plan } from "./audio/plan";
import { Store, Job } from "./store";
function requireRegistry(providers: Registry): void {
	if (
		!providers ||
		("synthesize" in providers && typeof providers.synthesize === "function")
	)
		throw new TypeError("A provider registry is required");
}
export async function generate(s: Store, j: Job, providers: Registry) {
	requireRegistry(providers);
	const instances = new Map<string, Provider>();
	{
		j.stage = "generate";
		j.progress.completed = 0;
		delete j.progress.current;
		{
			const names = new Set(
				j.snapshot.entries
					.filter((entry) => entry.type === "speech")
					.map((entry) => entry.provider ?? "wayu"),
			);
			const failures: string[] = [];
			for (const name of names) {
				const definition = Object.hasOwn(providers, name)
					? providers[name]
					: undefined;
				if (!definition) {
					failures.push(`${name}: unknown provider`);
					continue;
				}

				try {
					const state = definition.readiness();
					if (!state.ready)
						failures.push(
							`${name}: ${state.message || "Provider is not ready; check its dependencies and configuration"}`,
						);
				} catch (error) {
					failures.push(
						`${name}: readiness check failed: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
			}
			if (failures.length)
				throw new Error(`Provider readiness failed: ${failures.join("; ")}`);
		}

		for (const e of j.snapshot.entries) {
			if (e.type !== "speech") continue;

			if (s.get(j.id)?.cancel) {
				j.status = "cancelled";
				s.update(j);
				return j;
			}

			j.progress.current = e.id;
			s.update(j);
			const name = e.provider ?? "wayu";
			const definition = Object.hasOwn(providers, name)
				? providers[name]
				: undefined;
			if (!definition) throw new Error(`unknown provider ${name}`);

			const identity = definition.cacheIdentity;
			let b: Buffer | undefined = s.cache(e, identity);
			if (!b) {
				let provider = instances.get(name);
				if (!provider) {
					provider = definition.instance ?? definition.create();
					instances.set(name, provider);
				}

				b = await provider.synthesize(e);
				s.put(e, b, identity);
			}

			j.assets ??= {};
			j.assets[e.id] = s.cachePath(e, identity);
			j.progress.completed++;
			s.update(j);
		}
		delete j.progress.current;
		if (s.get(j.id)?.cancel) j.status = "cancelled";

		j.stage = "generated";
		s.update(j);
		return j;
	}
}

export async function render(s: Store, j: Job, providers: Registry) {
	requireRegistry(providers);
	const a: Record<string, Buffer> = {};
	for (const entry of j.snapshot.entries) {
		if (entry.type !== "speech") continue;

		const asset = j.assets?.[entry.id];
		if (!asset) continue;

		if (path.isAbsolute(asset)) {
			const def = providers[entry.provider ?? "wayu"];
			if (
				!def ||
				path.basename(asset) !==
					path.basename(s.cachePath(entry, def.cacheIdentity))
			)
				throw new Error(`Asset for ${entry.id} does not match the snapshot`);

			a[entry.id] = fs.readFileSync(asset);
		} else {
			// Read assets from jobs created by older versions.
			a[entry.id] = Buffer.from(asset, "base64");
		}
	}
	j.stage = "render";
	s.update(j);
	j.plan = plan(j.snapshot, a);
	const all = wav(
		Buffer.concat(
			j.snapshot.entries.map((e) =>
				e.type === "silence"
					? Buffer.alloc(e.durationMs * 48)
					: pcmData(a[e.id]),
			),
		),
	);
	const out = path.join(s.dir, "jobs", j.id + "." + j.snapshot.export.format);
	if (j.snapshot.export.format === "mp3") {
		const result = spawnSync(
			"ffmpeg",
			[
				"-v",
				"error",
				"-y",
				"-f",
				"wav",
				"-i",
				"pipe:0",
				"-ac",
				"1",
				"-codec:a",
				"libmp3lame",
				"-b:a",
				"128k",
				out,
			],
			{ input: all },
		);
		if (result.status !== 0)
			throw new Error(
				`FFmpeg failed: ${result.stderr?.toString() || result.error?.message}`,
			);
	} else fs.writeFileSync(out, all);

	j.output = out;
	if (j.snapshot.export.destination) {
		if (
			!j.snapshot.export.overwrite &&
			fs.existsSync(j.snapshot.export.destination)
		)
			throw new Error(
				`Destination already exists: ${j.snapshot.export.destination}`,
			);

		j.stage = "publish";
		s.update(j);
		const destination = j.snapshot.export.destination;
		const temp = path.join(
			path.dirname(destination),
			`.${path.basename(destination)}.${process.pid}.${Date.now()}.tmp`,
		);
		try {
			fs.copyFileSync(out, temp, fs.constants.COPYFILE_EXCL);
			if (j.snapshot.export.overwrite) fs.renameSync(temp, destination);
			else {
				fs.linkSync(temp, destination);
				fs.unlinkSync(temp);
			}
		} finally {
			fs.rmSync(temp, { force: true });
		}
	}

	j.stage = "done";
	j.status = "completed";
	s.update(j);
	return j;
}
function filesEqual(first: string, second: string): boolean {
	try {
		return fs.readFileSync(first).equals(fs.readFileSync(second));
	} catch {
		return false;
	}
}
export async function runJob(s: Store, j: Job, providers: Registry) {
	requireRegistry(providers);
	if (
		j.status === "running" &&
		j.stage === "publish" &&
		j.output &&
		j.snapshot.export.destination
	) {
		const destination = j.snapshot.export.destination;
		if (filesEqual(destination, j.output)) {
			j.status = "completed";
			j.stage = "done";
			delete j.error;
			s.update(j);
			return;
		}
	}

	j.status = "running";
	delete j.error;
	s.update(j);
	try {
		await generate(s, j, providers);
		if (j.status !== "cancelled") {
			if (j.stage === "generated" && (j as any).generateOnly) {
				j.status = "completed";
				s.update(j);
			} else await render(s, j, providers);
		}
	} catch (e: any) {
		j.status = "failed";
		j.error = { stage: j.stage, clip: j.progress.current, message: e.message };
		s.update(j);
	}
}
export function readiness(providers: Registry) {
	const pythonCommand =
		process.env.WAYU_PYTHON || path.resolve(__dirname, "../.venv/bin/python");
	const python = spawnSync(
		pythonCommand,
		["-c", "import soundfile, huggingface_hub, wayu_tts"],
		{ encoding: "utf8" },
	);
	const ffmpeg = spawnSync("ffmpeg", ["-version"]);
	const cached =
		python.status === 0
			? spawnSync(
					pythonCommand,
					[
						"-c",
						`from huggingface_hub import snapshot_download; snapshot_download(repo_id='wayu-ai/wayu-paxa-tts-edge', revision='${MODEL_REVISION}', local_files_only=True)`,
					],
					{ encoding: "utf8" },
				).status === 0
			: null;
	const providerState = providers.wayu.readiness();
	return {
		node: process.versions.node,
		python: providerState.ready,
		pythonCommand,
		pythonError: providerState.ready
			? undefined
			: providerState.message ||
				python.stderr ||
				python.error?.message ||
				"Python dependencies unavailable",
		ffmpeg: ffmpeg.status === 0,
		voices: providers.wayu.voices().map((voice) => voice.id),
		modelCached: cached,
		modelAction:
			cached === false
				? "Model weights download on first synthesis; network access is required"
				: undefined,
	};
}
