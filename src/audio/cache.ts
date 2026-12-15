import crypto from "node:crypto";
import type { Speech } from "../compiler";
import { MODEL_REVISION, PROVIDER_REVISION } from "../providers/wayu";

export function key(c: Speech, identity?: string) {
	return crypto
		.createHash("sha256")
		.update(
			JSON.stringify([
				c.text,
				c.voice,
				c.speed,
				c.seed,
				c.provider ?? "wayu",
				identity ??
					(process.env.WAYU_TEST_PROVIDER === "1"
						? "deterministic-test-v1"
						: `${MODEL_REVISION}:${PROVIDER_REVISION}`),
				MODEL_REVISION,
				PROVIDER_REVISION,
				process.env.WAYU_TEST_PROVIDER === "1" ? "deterministic-test" : "wayu",
			]),
		)
		.digest("hex");
}
