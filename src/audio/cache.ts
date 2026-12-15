import crypto from "node:crypto";
import type { Speech } from "../compiler";
import { legacyCacheParts } from "../providers/wayu";

/** Pure calculation; legacy suffix preserves cache paths from previous versions. */
export function cacheKey(c: Speech, identity: string, suffix: string[]) {
	return crypto
		.createHash("sha256")
		.update(
			JSON.stringify([
				c.text,
				c.voice,
				c.speed,
				c.seed,
				c.provider ?? "wayu",
				identity,
				...suffix,
			]),
		)
		.digest("hex");
}

/** Backwards-compatible key entry point. */
export function key(c: Speech, identity?: string) {
	const legacy = legacyCacheParts(process.env.WAYU_TEST_PROVIDER === "1");
	return cacheKey(c, identity ?? legacy.fallback, legacy.suffix);
}
