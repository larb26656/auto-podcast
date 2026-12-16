import type { Transcript } from "../compiler";
import { pcmData } from "./wav";

export function plan(t: Transcript, a: Record<string, Buffer>) {
	let at = 0;
	const entries: any[] = [];

	for (const e of t.entries) {
		if (e.type === "silence") {
			entries.push({
				type: "silence",
				id: e.id,
				startMs: at,
				durationMs: e.durationMs,
			});
			at += e.durationMs;
		} else {
			if (!a[e.id])
				throw Error(`missing asset ${e.id}; generate it before rendering`);

			const ms = Math.round((pcmData(a[e.id]).length / 48000) * 1000);

			entries.push({
				type: "speech",
				id: e.id,
				startMs: at,
				durationMs: ms,
				asset: e.id,
			});
			at += ms;
		}
	}

	return { entries, durationMs: at };
}
