import type { Registry } from "./registry";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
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
	validateSnapshot(j.snapshot);
	{
		j.stage = "generate";
		j.progress.completed = 0;
		delete j.progress.current;
		{
			const names = new Set(
				j.snapshot.entries
					.filter((entry) => entry.type === "speech")
					.map((entry) => entry.provider),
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
					const state = await definition.readiness();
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
			const name = e.provider;
			const definition = Object.hasOwn(providers, name)
				? providers[name]
				: undefined;
			if (!definition) throw new Error(`unknown provider ${name}`);

			const identity = definition.cacheIdentity;
			let b: Buffer | undefined = s.cache(e, identity);
			if (!b) {
				b = await definition.synthesize(e);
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
	validateSnapshot(j.snapshot);
	const a: Record<string, Buffer> = {};
	for (const entry of j.snapshot.entries) {
		if (entry.type !== "speech") continue;

		const asset = j.assets?.[entry.id];
		if (!asset) continue;

		if (path.isAbsolute(asset)) {
			const def = providers[entry.provider];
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
		j.snapshot.entries.every(
			(entry) =>
				entry.type !== "speech" ||
				(typeof entry.provider === "string" && entry.provider.length > 0),
		) &&
		Object.values(j.snapshot.speakers || {}).every(
			(speaker) =>
				typeof speaker.provider === "string" && speaker.provider.length > 0,
		) &&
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
export function validateSnapshot(snapshot: Job["snapshot"]) {
	for (const entry of snapshot.entries) {
		if (
			entry.type === "speech" &&
			(typeof entry.provider !== "string" || !entry.provider)
		)
			throw new Error(
				`Snapshot speech ${entry.id} is missing a provider; recompile the dialogue`,
			);
	}
	for (const [name, speaker] of Object.entries(snapshot.speakers || {})) {
		if (typeof speaker.provider !== "string" || !speaker.provider)
			throw new Error(
				`Snapshot speaker ${name} is missing a provider; recompile the dialogue`,
			);
	}
}
export function readiness(providers: Registry) {
	const states = Object.fromEntries(
		Object.entries(providers).map(([name, provider]) => {
			try {
				const state = provider.readiness();
				if (state instanceof Promise) {
					void state.catch(() => {});
					throw new Error("Asynchronous provider requires readinessAsync");
				}

				return [name, state];
			} catch (error) {
				return [name, { ready: false, message: String(error) }];
			}
		}),
	);
	return {
		node: process.versions.node,
		ffmpeg: spawnSync("ffmpeg", ["-version"]).status === 0,
		providers: states,
	};
}

export async function readinessAsync(providers: Registry) {
	const states: Record<string, { ready: boolean; message?: string }> =
		Object.fromEntries(
			await Promise.all(
				Object.entries(providers).map(async ([name, provider]) => {
					try {
						return [name, await provider.readiness()];
					} catch (error) {
						return [name, { ready: false, message: String(error) }];
					}
				}),
			),
		);
	return {
		node: process.versions.node,
		ffmpeg: spawnSync("ffmpeg", ["-version"]).status === 0,
		providers: states,
	};
}
