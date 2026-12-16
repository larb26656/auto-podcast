const fs = require("node:fs");
const crypto = require("node:crypto");
const { wav } = require("../../dist/audio/wav");

class DeterministicProvider {
	cacheIdentity = "deterministic-provider-v1";

	async voices() {
		return [];
	}

	async readiness() {
		return { ready: true };
	}

	async close() {}

	async synthesize(c) {
		const log = process.env.WAYU_TEST_LOG;

		if (log)
			fs.appendFileSync(
				log,
				JSON.stringify({
					event: "start",
					id: c.id,
					text: c.text,
					pid: process.pid,
				}) + "\n",
			);

		if (process.env.WAYU_TEST_DELAY_MS)
			await new Promise((resolve) =>
				setTimeout(resolve, Number(process.env.WAYU_TEST_DELAY_MS)),
			);

		const ms = Math.max(100, Math.round((c.text.length * 35) / c.speed)),
			b = Buffer.alloc(Math.round((24000 * ms) / 1000) * 2),
			h = crypto
				.createHash("sha256")
				.update(`${c.text}|${c.voice}|${c.speed}|${c.seed}`)
				.digest();

		for (let i = 0; i < b.length / 2; i++)
			b.writeInt16LE(
				Math.round(Math.sin(i / 12 + (h[i % h.length] / 255) * 6) * 1800),
				i * 2,
			);

		if (log)
			fs.appendFileSync(
				log,
				JSON.stringify({
					event: "end",
					id: c.id,
					text: c.text,
					pid: process.pid,
				}) + "\n",
			);

		return wav(b);
	}
}

module.exports = { DeterministicProvider };
