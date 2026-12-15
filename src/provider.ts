import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import readline from "node:readline";
import {
  Speech,
  Transcript,
  MODEL_REVISION,
  PROVIDER_REVISION,
} from "./compiler";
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
export interface Provider {
  synthesize(c: Speech): Promise<Buffer>;
}
export class DeterministicProvider implements Provider {
  async synthesize(c: Speech) {
    const testMode = process.env.WAYU_TEST_PROVIDER === "1";
    const log = testMode && process.env.WAYU_TEST_LOG;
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
    if (testMode && process.env.WAYU_TEST_DELAY_MS)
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
export class WayuProvider implements Provider {
  private child?: ChildProcessWithoutNullStreams;
  private lines?: AsyncIterator<string>;
  private errors = "";

  async synthesize(c: Speech): Promise<Buffer> {
    if (!this.child) {
      const script = path.resolve(__dirname, "../wayu_provider.py");
      const python =
        process.env.WAYU_PYTHON ||
        path.resolve(__dirname, "../.venv/bin/python");
      this.child = spawn(python, [script], {
        env: { ...process.env, WAYU_PARENT_PID: String(process.pid) },
      });
      this.child.stdin.on("error", (error) => {
        this.errors = error.message;
      });
      this.child.stderr.on("data", (chunk) => {
        this.errors = (this.errors + chunk.toString()).slice(-4000);
      });
      this.child.on("error", (error) => {
        this.errors = error.message;
      });
      this.lines = readline
        .createInterface({ input: this.child.stdout })
        [Symbol.asyncIterator]();
    }
    this.child.stdin.write(JSON.stringify(c) + "\n");
    const response = await this.lines!.next();
    if (response.done) throw new Error(`Wayu provider exited: ${this.errors}`);
    const result = JSON.parse(response.value);
    if (result.error) throw new Error(`Wayu provider failed: ${result.error}`);
    return Buffer.from(result.audio, "base64");
  }
  close() {
    this.child?.stdin.end();
  }
}
export function key(c: Speech) {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        c.text,
        c.voice,
        c.speed,
        c.seed,
        c.provider,
        MODEL_REVISION,
        PROVIDER_REVISION,
        process.env.WAYU_TEST_PROVIDER === "1" ? "deterministic-test" : "wayu",
      ]),
    )
    .digest("hex");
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
  for (let offset = 12; offset + 8 <= audio.length;) {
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
