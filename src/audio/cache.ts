import crypto from "node:crypto";
import type { Speech } from "../compiler";

/** Hash every synthesis input except clip and speaker labels, which do not affect audio. */
export function key(c: Speech, identity: string) {
	if (!c.provider || !identity)
		throw new Error("Provider and cache identity are required");

	const { id: _id, speaker: _speaker, ...inputs } = c;

	return crypto
		.createHash("sha256")
		.update(JSON.stringify([identity, inputs]))
		.digest("hex");
}
