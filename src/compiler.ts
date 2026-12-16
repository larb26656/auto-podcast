import type { Registry, Voice } from "./registry";
import crypto from "node:crypto";
import path from "node:path";
import { parseDocument, LineCounter } from "yaml";
export type Format = "wav" | "mp3";

export type Speech = {
	type: "speech";
	id: string;
	speaker: string;
	text: string;
	voice: string;
	speed: number;
	seed: number;
	provider: string;
};

export type Silence = { type: "silence"; id: string; durationMs: number };

export type Entry = Speech | Silence;

export type Transcript = {
	schemaVersion: 1;
	seed: number;
	speakers: Record<string, { provider: string; voice: string; speed: number }>;
	entries: Entry[];
	export: { format: Format; destination?: string; overwrite?: boolean };
};

export type Diagnostic = {
	code: string;
	message: string;
	file?: string;
	line?: number;
	column?: number;
};

const int = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v);
export type Catalogues = Record<
	string,
	{ voices: Voice[] } | { error: string }
>;

/** Collect only catalogues referenced by speakers. */
export function collectCatalogues(
	source: string,
	providers: Registry,
): Catalogues {
	const result: Catalogues = Object.create(null);
	const parsed: any = parseDocument(source).toJS();
	for (const speaker of Object.values<any>(parsed?.speakers || {})) {
		const name = speaker?.provider;
		if (
			typeof name !== "string" ||
			Object.hasOwn(result, name) ||
			!Object.hasOwn(providers, name)
		)
			continue;

		try {
			const voices = providers[name].voices();
			if (voices instanceof Promise) {
				void voices.catch(() => {});
				throw new Error(
					"Asynchronous provider requires collectCataloguesAsync",
				);
			}

			result[name] = { voices };
		} catch (error) {
			result[name] = {
				error: error instanceof Error ? error.message : String(error),
			};
		}
	}
	return result;
}

export async function collectCataloguesAsync(
	source: string,
	providers: Registry,
): Promise<Catalogues> {
	const result: Catalogues = Object.create(null);
	const parsed: any = parseDocument(source).toJS();
	for (const speaker of Object.values<any>(parsed?.speakers || {})) {
		const name = speaker?.provider;
		if (
			typeof name !== "string" ||
			Object.hasOwn(result, name) ||
			!Object.hasOwn(providers, name)
		)
			continue;

		try {
			result[name] = { voices: await providers[name].voices() };
		} catch (error) {
			result[name] = {
				error: error instanceof Error ? error.message : String(error),
			};
		}
	}
	return result;
}

export function compile(
	source: string,
	settings: Partial<Transcript["export"]> & {
		file?: string;
		registry?: Registry;
		catalogues?: Catalogues;
	},
): Transcript {
	if (!settings?.registry && !settings?.catalogues)
		throw new TypeError("Provider catalogues or a registry are required");

	const catalogues =
		settings.catalogues ?? collectCatalogues(source, settings.registry!);

	const lc = new LineCounter();
	const doc = parseDocument(source, { lineCounter: lc }),
		ds: Diagnostic[] = [];
	const at = (n: any) => {
		const p = n?.range?.[0];
		if (typeof p !== "number" || !lc) return {};

		const x = lc.linePos(p);
		return { line: x.line, column: x.col };
	};
	for (const e of doc.errors) {
		const p = (e as any).pos?.[0],
			x = typeof p === "number" && lc ? lc.linePos(p) : undefined;
		ds.push({
			code: "YAML_SYNTAX",
			message: e.message,
			...(x ? { line: x.line, column: x.col } : {}),
			...(settings?.file ? { file: settings.file } : {}),
		});
	}
	const d: any = doc.toJS(),
		add = (code: string, message: string, n?: any) =>
			ds.push({
				code,
				message,
				...at(n),
				...(settings?.file ? { file: settings.file } : {}),
			});
	if (d?.version !== 1)
		add("SCHEMA_VERSION", "version must be 1", doc.get("version", true));

	const seed = d?.seed ?? 0;
	if (!int(seed)) add("SEED", "seed must be an integer", doc.get("seed", true));

	const speakers = d?.speakers;
	if (
		!speakers ||
		typeof speakers !== "object" ||
		Array.isArray(speakers) ||
		!Object.keys(speakers).length
	)
		add("SPEAKERS", "speakers must be non-empty", doc.get("speakers", true));

	const out: any = Object.create(null);
	const providers = catalogues;
	for (const [n, s] of Object.entries<any>(speakers || {})) {
		const speakerNode = doc.getIn(["speakers", n], true);
		const provider = Object.hasOwn(providers, s?.provider)
			? providers[s.provider]
			: undefined;
		if (!provider) add("PROVIDER", `unknown provider for ${n}`, speakerNode);
		else if ("error" in provider)
			add(
				"VOICE_LIST",
				`voice list unavailable for ${s.provider}: ${provider.error}`,
				speakerNode,
			);
		else if (!provider.voices.some((v) => v.id === s?.voice))
			add("VOICE", `unknown voice ${s?.voice}`, speakerNode);

		if (
			typeof s?.speed !== "number" ||
			!Number.isFinite(s.speed) ||
			s.speed < 0.5 ||
			s.speed > 2
		)
			add("SPEED", `speed for ${n} must be 0.5–2`, speakerNode);

		out[n] = { provider: s?.provider, voice: s?.voice, speed: s?.speed };
	}
	const list = d?.script ?? d?.entries;
	if (!Array.isArray(list) || !list.length)
		add("SCRIPT", "script must be a non-empty list");

	const ids = new Set<string>(),
		entries: Entry[] = [];
	for (const [index, c] of (Array.isArray(list) ? list : []).entries()) {
		const entryNode = doc.getIn(
			[d?.script ? "script" : "entries", index],
			true,
		);
		if (!c || typeof c.id !== "string" || !c.id || ids.has(c.id))
			add(
				"ID",
				`clip IDs must be unique and non-empty (${c?.id ?? ""})`,
				entryNode,
			);

		ids.add(c?.id);
		if (c?.type === "speech") {
			if (!out[c.speaker])
				add("SPEAKER", `unknown speaker ${c.speaker}`, entryNode);

			if (typeof c.text !== "string" || !c.text.trim())
				add("TEXT", `speech ${c.id} needs text`, entryNode);

			if (c.seed !== undefined && !int(c.seed))
				add("SEED", `seed for ${c.id} must be an integer`, entryNode);

			const s = int(c.seed)
				? c.seed
				: crypto
						.createHash("sha256")
						.update(`${seed}:${c.id}`)
						.digest()
						.readUInt32BE(0);
			entries.push({
				type: "speech",
				id: c.id,
				speaker: c.speaker,
				text: c.text,
				voice: out[c.speaker]?.voice,
				speed: out[c.speaker]?.speed,
				seed: s,
				provider: out[c.speaker]?.provider,
			});
		} else if (c?.type === "silence") {
			if (!int(c.durationMs) || c.durationMs < 0 || c.durationMs > 600000)
				add(
					"DURATION",
					`silence ${c.id} durationMs must be 0–600000`,
					entryNode,
				);

			entries.push({ type: "silence", id: c.id, durationMs: c.durationMs });
		} else add("TYPE", `unknown entry type at ${c?.id ?? ""}`, entryNode);
	}
	const f = settings?.format ?? d?.export?.format ?? "wav";
	if (f !== "wav" && f !== "mp3") add("FORMAT", "format must be wav or mp3");

	const destination = settings?.destination ?? d?.export?.destination;
	const overwrite = settings?.overwrite ?? d?.export?.overwrite ?? false;
	if (
		destination !== undefined &&
		(typeof destination !== "string" || !destination.trim())
	)
		add(
			"DESTINATION",
			"destination must be a non-empty path",
			doc.get("export", true),
		);

	if (typeof overwrite !== "boolean")
		add("OVERWRITE", "overwrite must be a boolean", doc.get("export", true));

	if (ds.length)
		throw Object.assign(new Error(ds.map((x) => x.message).join("; ")), {
			diagnostics: ds,
		});

	return Object.freeze({
		schemaVersion: 1,
		seed,
		speakers: out,
		entries,
		export: {
			format: f,
			destination: destination ? path.resolve(destination) : undefined,
			overwrite,
		},
	}) as Transcript;
}
