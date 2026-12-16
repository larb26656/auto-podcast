export function wav(p: Buffer) {
	const h = Buffer.alloc(44);

	h.write("RIFF");
	h.writeUInt32LE(36 + p.length, 4);
	h.write("WAVE", 8);
	h.write("fmt ", 12);
	h.writeUInt32LE(16, 16);
	h.writeUInt16LE(1, 20);
	h.writeUInt16LE(1, 22);
	h.writeUInt32LE(24000, 24);
	h.writeUInt32LE(48000, 28);
	h.writeUInt16LE(2, 32);
	h.writeUInt16LE(16, 34);
	h.write("data", 36);
	h.writeUInt32LE(p.length, 40);
	return Buffer.concat([h, p]);
}

export function pcmData(audio: Buffer): Buffer {
	if (
		audio.length < 12 ||
		audio.toString("ascii", 0, 4) !== "RIFF" ||
		audio.toString("ascii", 8, 12) !== "WAVE" ||
		audio.readUInt32LE(4) + 8 !== audio.length
	)
		throw new Error("Invalid WAV asset");

	let format = false;
	let data: Buffer | undefined;

	for (let offset = 12; offset + 8 <= audio.length; ) {
		const id = audio.toString("ascii", offset, offset + 4);
		const size = audio.readUInt32LE(offset + 4);
		const start = offset + 8;

		if (start + size > audio.length) throw new Error("Truncated WAV asset");

		if (id === "fmt ") {
			if (
				size < 16 ||
				audio.readUInt16LE(start) !== 1 ||
				audio.readUInt16LE(start + 2) !== 1 ||
				audio.readUInt32LE(start + 4) !== 24000 ||
				audio.readUInt16LE(start + 14) !== 16
			)
				throw new Error("WAV asset must be mono 24 kHz PCM 16-bit");

			format = true;
		} else if (id === "data") data = audio.subarray(start, start + size);

		offset = start + size + (size % 2);
	}

	if (!format || !data || data.length % 2) throw new Error("Invalid WAV asset");

	return data;
}
