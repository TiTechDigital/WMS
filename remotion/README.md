# Stokka: 10-minute client walkthrough (Remotion)

One video, exactly **10:00**, showing every module of the product with real screen recordings.

## Folders
- `src/config.ts` — **the one file to edit**: chapters, lengths, captions, voiceover lines, zoom/highlight boxes.
- `src/Main.tsx` — layout (browser frame, zooms, caption bar, progress bar, feature checklist, cards).
- `capture/` — Playwright scripts that drive the real app and record each workflow (`c00…c11`), plus `changes.py` (finds when each screen really changes so captions line up).
- `public/clips/` — the recorded footage. `public/fonts/` — Geist (the app's own font).
- `script.md` — voiceover script with timestamps. `stokka-10min.srt` — subtitles. `CHECKLIST.md` — every feature → timestamp.

## Commands
```bash
npm install
npm run studio          # live preview
npm run render          # → out/stokka-10min.mp4
npm run export          # regenerate script.md, SRT and CHECKLIST.md after editing config.ts
```

## Re-recording footage
Start the app (`cd .. && npm run build && npx next start -p 3100`), then e.g. `SLOW=1.4 node capture/c01_dashboard.mjs`.
`SLOW` stretches the pauses so the clip is long enough for its chapter. After re-recording, copy `raw/*.mp4` to `public/clips/`, `raw/*.marks.json` to `src/marks/`, and run `npm run changes`.

## Audio
Put `voiceover.mp3` / `music.mp3` in `public/audio/` and set `VOICEOVER` / `MUSIC` at the top of `src/Main.tsx`.

## Honest notes
- Shipping rates in the app come from a built-in sample table, not live carrier quotes.
- The AI assistant needs the backend server, so it is shown as a feature card, not a live chat.
- The floor-plan layout editor also needs the backend; the video shows the live map, hover details, SKU locate and the list.
- Camera scanning is shown through the app's own camera dialog; voice picking is shown as the button, not a spoken demo.

## Sound design
```bash
npm run export                      # (script, SRT, checklist)
npx esbuild tools/sfx_events.ts --bundle --platform=node --format=cjs --outfile=out/sfx_events.cjs && node out/sfx_events.cjs
python3 sfx/mix.py                  # synthesizes all sounds → out/sfx_mix.wav (music level: `bed = ... * 0.0035`)
ffmpeg -i out/stokka-10min.mp4 -i out/sfx_mix.wav -map 0:v -map 1:a -c:v copy \
  -af "acompressor=threshold=0.1:ratio=3:attack=4:release=150,volume=3.6dB,alimiter=limit=0.85:level=false" \
  -ar 48000 -c:a aac -b:a 192k -shortest out/stokka-10min-sfx.mp4
```

## Voiceover (ElevenLabs)
1. `npm run export` writes `voice/lines.json` / `voice/lines.csv` (80 lines, each with its start time).
2. Generate one clip per line into `voice/audio/001.mp3 …` — either `python3 voice/generate.py` (needs `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`), or paste each line into elevenlabs.io and save it under its id.
3. `python3 voice/assemble.py --video <the sfx mp4>` places each clip at its time, speeds up lines that run late (max 1.15x), ducks the effects under the voice, and writes `<video>-final.mp4`.
