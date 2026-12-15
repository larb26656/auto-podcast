import crypto from "node:crypto";
import path from "node:path";
import { parseDocument, LineCounter } from "yaml";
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
const int = (v: unknown) => typeof v === "number" && Number.isInteger(v);
export function compile(
  source: string,
  settings?: Partial<Transcript["export"]> & { file?: string },
): Transcript {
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
  for (const [n, s] of Object.entries<any>(speakers || {})) {
    if (s?.provider !== "wayu") add("PROVIDER", `unknown provider for ${n}`);
    if (!VOICES.includes(s?.voice))
      add("VOICE", `unknown voice ${s?.voice}`, doc.get("speakers", true));
    if (
      typeof s?.speed !== "number" ||
      !Number.isFinite(s.speed) ||
      s.speed < 0.5 ||
      s.speed > 2
    )
      add("SPEED", `speed for ${n} must be 0.5–2`);
    out[n] = { provider: s?.provider, voice: s?.voice, speed: s?.speed };
  }
  const list = d?.script ?? d?.entries;
  if (!Array.isArray(list) || !list.length)
    add("SCRIPT", "script must be a non-empty list");
  const ids = new Set<string>(),
    entries: Entry[] = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || typeof c.id !== "string" || !c.id || ids.has(c.id))
      add("ID", `clip IDs must be unique and non-empty (${c?.id ?? ""})`);
    ids.add(c?.id);
    if (c?.type === "speech") {
      if (!out[c.speaker]) add("SPEAKER", `unknown speaker ${c.speaker}`);
      if (typeof c.text !== "string" || !c.text.trim())
        add("TEXT", `speech ${c.id} needs text`);
      if (c.seed !== undefined && !int(c.seed))
        add("SEED", `seed for ${c.id} must be an integer`);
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
        provider: "wayu",
      });
    } else if (c?.type === "silence") {
      if (!int(c.durationMs) || c.durationMs < 0 || c.durationMs > 600000)
        add("DURATION", `silence ${c.id} durationMs must be 0–600000`);
      entries.push({ type: "silence", id: c.id, durationMs: c.durationMs });
    } else add("TYPE", `unknown entry type at ${c?.id ?? ""}`);
  }
  const f = settings?.format ?? d?.export?.format ?? "wav";
  if (f !== "wav" && f !== "mp3") add("FORMAT", "format must be wav or mp3");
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
      destination:
        (settings?.destination ?? d?.export?.destination)
          ? path.resolve(settings?.destination ?? d.export.destination)
          : undefined,
      overwrite: settings?.overwrite ?? d?.export?.overwrite ?? false,
    },
  }) as Transcript;
}
