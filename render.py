#!/usr/bin/env python3
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import wave

MODEL = 'wayu-ai/wayu-paxa-tts-edge'
REVISION = '8196688df56a8d08ccfa186505343adff412ab6b'
ENGINE = '07ab898d516649313926f0b843b809a962f993ad'
RATE = 24000


def validate(doc):
    if not isinstance(doc, dict) or type(doc.get('schemaVersion')) is not int or doc['schemaVersion'] != 1 or type(doc.get('seed')) is not int:
        raise ValueError('schemaVersion must be 1 and seed must be an integer')
    speakers, clips = doc.get('speakers'), doc.get('clips')
    if not isinstance(speakers, dict) or not speakers or not isinstance(clips, list) or not clips:
        raise ValueError('speakers and clips must be nonempty')
    for name, sp in speakers.items():
        if not isinstance(name, str) or not name or not isinstance(sp, dict) or not isinstance(sp.get('voice'), str) or not sp['voice']:
            raise ValueError('speaker needs a name and voice')
        speed = sp.get('speed')
        if type(speed) not in (int, float) or not math.isfinite(speed) or not 0.5 <= speed <= 2:
            raise ValueError(f'invalid speed for {name} (0.5–2)')
    if 'backgroundMusic' in doc:
        raise ValueError('backgroundMusic is no longer supported; remove it from the transcript')
    ids = set()
    for clip in clips:
        if not isinstance(clip, dict) or not isinstance(clip.get('id'), str) or not clip['id'] or clip['id'] in ids:
            raise ValueError('each clip needs a unique nonempty id')
        ids.add(clip['id'])
        if clip.get('type') == 'speech':
            if clip.get('speaker') not in speakers or not isinstance(clip.get('text'), str) or not clip['text'].strip():
                raise ValueError(f'invalid speech clip {clip["id"]}')
        elif clip.get('type') == 'silence':
            if type(clip.get('durationMs')) is not int or not 0 <= clip['durationMs'] <= 600000:
                raise ValueError(f'invalid silence clip {clip["id"]}')
        else:
            raise ValueError(f'invalid clip type: {clip.get("type")}')


def digest(obj):
    return hashlib.sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def main():
    p = argparse.ArgumentParser(description='Render a version 1 transcript')
    p.add_argument('transcript', type=Path)
    p.add_argument('-o', '--output', type=Path, default=Path('dialogue.mp3'))
    p.add_argument('--force', action='store_true')
    p.add_argument('--no-cache', action='store_true')
    p.add_argument('--validate-only', action='store_true')
    args = p.parse_args()
    doc = json.loads(args.transcript.read_text(encoding='utf-8'))
    validate(doc)
    if args.validate_only:
        print('Transcript valid')
        return
    if args.output.suffix.lower() not in ('.mp3', '.wav'):
        raise ValueError('output must have .mp3 or .wav extension')
    if args.output.exists() and not args.force:
        raise FileExistsError(f'{args.output} exists; use --force')
    if not shutil.which('ffmpeg'):
        raise RuntimeError('ffmpeg not found on PATH')
    import numpy as np
    import soundfile as sf
    from huggingface_hub import snapshot_download
    from wayu_tts import ThaiTTS

    model = None
    cache = args.transcript.resolve().parent / '.cache' / 'clips'
    with tempfile.TemporaryDirectory() as tmp:
        parts = []
        for i, clip in enumerate(doc['clips']):
            part = Path(tmp) / f'{i:06}.wav'
            if clip['type'] == 'silence':
                sf.write(part, np.zeros(round(RATE * clip['durationMs'] / 1000), dtype=np.float32), RATE, subtype='PCM_16')
            else:
                speaker = doc['speakers'][clip['speaker']]
                seed = int(digest({'seed': doc['seed'], 'id': clip['id']})[:8], 16)
                key = digest({'clip': clip, 'speaker': speaker, 'seed': seed, 'model': REVISION, 'engine': ENGINE, 'format': 1})
                cached = cache / f'{key}.wav'
                if not args.no_cache and cached.is_file():
                    shutil.copyfile(cached, part)
                    print(f'{clip["id"]}: cache hit')
                else:
                    if model is None:
                        model_path = snapshot_download(repo_id=MODEL, revision=REVISION)
                        model = ThaiTTS.from_pretrained(model_path, device='cpu')
                        unknown = {s['voice'] for s in doc['speakers'].values()} - set(model.voices)
                        if unknown:
                            raise ValueError(f'unknown voices: {sorted(unknown)}')
                    audio = model(clip['text'], voice=speaker['voice'], speed=speaker['speed'], seed=seed)
                    sf.write(part, audio, RATE, subtype='PCM_16')
                    if not args.no_cache:
                        cache.mkdir(parents=True, exist_ok=True)
                        shutil.copyfile(part, cached)
                    print(f'{clip["id"]}: synthesized (seed {seed})')
            parts.append(part)
        combined = Path(tmp) / 'combined.wav'
        with wave.open(str(combined), 'wb') as out:
            out.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
            for part in parts:
                with wave.open(str(part), 'rb') as source:
                    if (source.getnchannels(), source.getsampwidth(), source.getframerate()) != (1, 2, RATE):
                        raise ValueError(f'invalid clip format: {part}')
                    out.writeframes(source.readframes(source.getnframes()))
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=args.output.parent, suffix=args.output.suffix, delete=False) as f:
            temp_output = Path(f.name)
        try:
            command = ['ffmpeg', '-v', 'error', '-y', '-i', str(combined)]
            command += ['-ac', '1']
            command += ['-codec:a', 'libmp3lame', '-b:a', '128k'] if args.output.suffix.lower() == '.mp3' else ['-codec:a', 'pcm_s16le']
            subprocess.run(command + [str(temp_output)], check=True)
            if args.force:
                os.replace(temp_output, args.output)
            else:
                os.link(temp_output, args.output)
        finally:
            temp_output.unlink(missing_ok=True)
    print(f'Wrote {args.output}')


if __name__ == '__main__':
    main()
