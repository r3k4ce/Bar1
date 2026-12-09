# Bar1 Narrated Trap Beat Tutorial Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record a ~65–75s narrated, auto-ducked Bar1 studio-tour tutorial video building a 140 BPM C Minor Trap / Dark R&B beat (dark menacing trap keys, warm pad bed, 808 Synth Bass, and TR-808 drums), update `docs/assets/bar1-demo.mp4` (`< 10 MB`) and `docs/assets/bar1-studio.png`, and present an interactive video preview artifact in chat.

**Architecture:** A 4-stage media pipeline kept completely in the conversation scratch directory (leaving Bar1 runtime code untouched): (1) generate loudness-normalized Ryan (`en-GB-RyanNeural`) narration clips via `edge-tts` and record exact durations; (2) drive the live Bar1 app in headless Chromium via `playwright-core` (pointing to cached `/home/adrian/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`) with an injected WebAudio stereo PCM tap + top-right step-pill/cursor-ring tutorial overlay, capturing separate clean WAV files for each 1× real-time music playback pass and exact segment timestamps; (3) assemble, compress LLM waits, mix auto-ducked narration + beat audio, and encode `docs/assets/bar1-demo.mp4` (`< 10 MB`) with `ffmpeg`; (4) verify streams, audio energy, visual keyframes, repo cleanliness, and render a standalone `generative_ui` video preview artifact.

**Tech Stack:** `edge-tts` (`uvx --from edge-tts`), `playwright-core` (installed in scratch only), cached Chromium, WebAudio `AudioNode.prototype.connect` PCM tap, Python 3, `ffmpeg`/`ffprobe`, `generative_ui` HTML artifact.

**Spec:** [2026-12-08-narrated-trap-tutorial-demo-design.md](file:///home/adrian/Development/BarOne/docs/superpowers/specs/2026-12-08-narrated-trap-tutorial-demo-design.md)

## Global Constraints

- Do not modify Bar1 `frontend/` or `backend/` runtime source code, `package.json`, `pyproject.toml`, `README.md`, or `docs/assets/bar1-demo.gif`.
- Do not leave stray files in `saved_arrangements/`.
- Beat configuration: `Trap / Dark R&B` (`trap_dark_rnb`), `140 BPM`, `C Minor` (`C` + `minor`), `4 Bars`; layers: `acoustic_grand_piano` (dark menacing trap keys), `pad_2_warm` (warm pad bed), `synth_bass_1` (808 bassline), plus toolbar `Drums` (`TR-808 Bass Kit`).
- Voiceover: Ryan (`en-GB-RyanNeural`) via `edge-tts` (`$0.00`), normalized to `-16 LUFS`, dropped completely during full beat playback passes.
- Output `docs/assets/bar1-demo.mp4`: `1280×800`, H.264 (`yuv420p`), AAC stereo `48 kHz`, `+faststart`, strictly `< 10,000,000` bytes (target `5–8 MB`), ~`65–75s` duration.

## Review Focus

- **Silent `DrumEngine` (`TR-808`) or `smplr` SoundFonts in headless Chromium:** Preload SoundFonts and drum buffers cleanly before each recorded playback pass, and verify every captured pass WAV with `ffmpeg -af volumedetect` (`max_volume > -22 dB`).
- **Narration overlapping beat drops or audio/playhead desync after compressing LLM waits:** Compute all segment cuts and narration timestamps deterministically from `timeline.json` in `build_video.py`, assert zero overlap between narration clips and full-beat playback passes, and keep every music playback pass strictly `1×` real-time.
- **Output MP4 exceeding GitHub's `10 MB` free-tier upload ceiling:** Run an adaptive CRF encoding loop in `build_video.py` and verify `size < 10,000,000` bytes before finalizing.
- **Sparse/empty LLM track or UI error toast during capture:** Assert non-empty MIDI strips and zero error toasts in `record_tutorial.mjs` (regenerating once if a generated layer is sparse), and visually inspect extracted chapter keyframes plus `docs/assets/bar1-studio.png` via `read_file`.
- **Stray saved arrangements or accidental repo regressions:** Verify `uv run scripts/check.py` passes and `git status --short` shows only expected `docs/` updates before completion.

---

### Task 1: Generate & Normalize Ryan (`en-GB-RyanNeural`) Narration Clips

**Files:**
- Create (scratch): `/home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/generate_narration.py`
- Create (scratch): `/home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/narration/clips.json`
- Create (scratch): `/home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/narration/clip_01_intro.wav` .. `clip_07_export.wav`

**Interfaces:**
- Consumes: `uvx --from edge-tts edge-tts` (`en-GB-RyanNeural`), `ffmpeg`, `ffprobe`.
- Produces: `clips.json` mapping each clip `id` (`clip_01_intro`, `clip_02_keys`, `clip_03_pad_bass`, `clip_04_drop_cue`, `clip_05_pianoroll`, `clip_06_barlock`, `clip_07_export`) to `wav_path`, `text`, and `duration_sec` (48 kHz stereo PCM WAV normalized to `-16 LUFS`).

- [ ] **Step 1: Write `generate_narration.py` in the scratch directory**

Script behavior:
- Synthesize these 7 crisp British narration lines (`en-GB-RyanNeural`, `"Bar One"` pronunciation):
  1. `clip_01_intro`: `"Welcome to Bar One. Pick Trap and Dark R&B to lock in 140 BPM, set C minor, and generate a chord chart."`
  2. `clip_02_keys`: `"First, let's build the hook. Choose Acoustic Piano, describe dark menacing trap keys, and generate the part."`
  3. `clip_03_pad_bass`: `"Next, stack a warm synth pad underneath, followed by a heavy Synth Bass eight-oh-eight line locked to the roots."`
  4. `clip_04_drop_cue`: `"Now switch on the built-in 808 drums and hit Play."`
  5. `clip_05_pianoroll`: `"Double-click any track to tweak notes directly in the Piano Roll."`
  6. `clip_06_barlock`: `"Want fresh variations? Lock bars one and two, then hit Regen Unlocked to rewrite just the back half."`
  7. `clip_07_export`: `"When the groove hits right, click Export Full MIDI to drop every stem straight into your DAW."`
- Convert each MP3 from `edge-tts` via `ffmpeg` to stereo 48 kHz WAV (`-ac 2 -ar 48000 -af loudnorm=I=-16:TP=-1.5:LRA=11`), measure exact duration with `ffprobe`, and write `clips.json`.

- [ ] **Step 2: Run `generate_narration.py` (using `BypassSandbox: true` if Edge TTS network is blocked in sandbox)**

Run: `python3 /home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/generate_narration.py`
Expected: All 7 `.wav` clips and `clips.json` created (~34–42s combined speech duration).

- [ ] **Step 3: Verify clip codecs and loudness levels**

Run `ffprobe` and `ffmpeg -af volumedetect` across all 7 `.wav` files.
Expected: Every clip reports `pcm_s16le`, `48000` Hz, `2` channels, `duration > 2.0`s, and `max_volume` between `-8 dB` and `-1 dB`.

---

### Task 2: Record Live Bar1 Studio Tour with WebAudio PCM Tap & Tutorial Overlays

**Files:**
- Install (scratch only): `/home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/pw` (`playwright-core`)
- Create (scratch): `/home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/record_tutorial.mjs`
- Create (scratch): `raw.webm`, `audio_keys.wav`, `audio_drop.wav`, `audio_refreshed.wav`, `timeline.json`
- Update: `docs/assets/bar1-studio.png`

**Interfaces:**
- Consumes: Running Bar1 dev servers (`uv run scripts/dev.py start` -> backend `http://127.0.0.1:8000`, frontend `http://localhost:5173`), `clips.json` (for chapter pacing padding so narration fits cleanly without rushing), cached Chromium `/home/adrian/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`.
- Produces:
  - `timeline.json` containing `segments` (each with `id`, `kind` in `"ui" | "wait" | "music"`, `start_ms`, `end_ms`, optional `audio_wav` and `narration_clip_id`) and `track_notes_counts`.
  - `audio_keys.wav`, `audio_drop.wav`, `audio_refreshed.wav` (48 kHz stereo PCM WAVs captured via injected WebAudio tap).
  - `docs/assets/bar1-studio.png` (clean 1280×800 studio screenshot with tutorial overlays hidden).

- [ ] **Step 1: Install `playwright-core` in scratch only**

Run: `npm --prefix /home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/pw install --no-save playwright-core`
Expected: `playwright-core` installed under scratch without touching `/home/adrian/Development/BarOne/package.json` or `frontend/package.json`.

- [ ] **Step 2: Write `record_tutorial.mjs` with WebAudio PCM tap, tutorial overlays, and verified UI selectors**

Script behavior:
1. Inject `page.addInitScript` that:
   - Wraps `window.AudioContext` and `AudioNode.prototype.connect` to tap every connection targeting `context.destination` into a stereo `ScriptProcessorNode` (with `window.__resetAudioCapture()`, `window.__getCapturedWav()` returning stereo 48 kHz base64 WAV).
   - Injects a non-intrusive top-right tutorial step pill (`Step X/6 — Title`) and animated orange cursor + click ring (`window.__tutorialSetStep(num, label)`, `window.__tutorialMoveTo(x, y)`, `window.__tutorialClick(x, y)`, `window.__tutorialHideOverlay(hidden)`).
2. Open `http://localhost:5173` at `1280×800` with `recordVideo` (`1280×800`).
3. Execute the 6 chapters while logging exact `performance.now()` segment boundaries relative to video start:
   - **Step 1/6 (Genre & Chords):** Select `#genre-select` = `"trap_dark_rnb"` (140 BPM), `#key-root` = `"C"`, `#key-mode` = `"minor"`, click `button:has-text("Suggest Chords")`.
   - **Step 2/6 (Dark Menacing Trap Keys):** Select `#dock-instrument` = `"acoustic_grand_piano"`, fill `#dock-part-prompt` with `"Dark menacing trap keys melody with eerie minor tension and sparse high accents"`, submit (`button[type="submit"]`), compress-mark the LLM wait, verify track rendered (re-roll once if `< 4` notes), preload audio, then record **2 bars (~3.5s) 1× audition** into `audio_keys.wav`.
   - **Step 3/6 (Warm Pad Bed & 808 Bass):** Select `#dock-instrument` = `"pad_2_warm"`, fill `"Warm dark atmospheric pad bed sustaining minor tension"`, generate & wait; then select `#dock-instrument` = `"synth_bass_1"`, fill `"Heavy deep 808 sub bassline locking to chord roots with menacing octave drops"`, generate & wait.
   - **Step 4/6 (Drop the Full Beat):** Click `button:has-text("Drums")` to enable `TR-808` drums, preload SoundFonts + drum kit, reset capture, click `button:has-text("Play")`, record **full 4 bars + tail (~8.0s) 1× beat drop** into `audio_drop.wav`, click `Stop`.
   - **Step 5/6 (Piano Roll & Bar Locking):** Click `button[title="Open Piano Roll"]` on the keys track, hold ~3.2s so viewers see the Piano Roll grid, click `button[aria-label="Close piano roll"]`; lock Bars 1 and 2 via `button[aria-label="Lock Bar 1 on all layers"]` and `button[aria-label="Lock Bar 2 on all layers"]`, click `button[aria-label="Regenerate unlocked bars"]`, compress-mark the LLM wait, then record **4 bars (~7.5s) 1× refreshed audition** into `audio_refreshed.wav`, click `Stop`.
   - **Step 6/6 (Export to DAW):** Move cursor to `button:has-text("Export Full MIDI")` and hold cleanly (~4.5s). Hide overlay briefly to capture clean `docs/assets/bar1-studio.png`.
4. Assert zero page errors and zero visible error toasts. Write `timeline.json` and close page/context so `raw.webm` flushes cleanly.

- [ ] **Step 3: Start dev servers, run `record_tutorial.mjs`, and stop dev servers**

Run `uv run scripts/dev.py start`, run `node /home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/record_tutorial.mjs` (with `BypassSandbox: true` for OpenRouter + SoundFont CDN), then run `uv run scripts/dev.py stop`.
Expected: `raw.webm`, `audio_keys.wav`, `audio_drop.wav`, `audio_refreshed.wav`, `timeline.json`, and `docs/assets/bar1-studio.png` created cleanly.

- [ ] **Step 4: Verify captured WAV passes are audible and non-silent**

Run `ffmpeg -i <wav> -af volumedetect -f null -` on `audio_keys.wav`, `audio_drop.wav`, and `audio_refreshed.wav`.
Expected: Every WAV reports `max_volume > -22 dB`.

---

### Task 3: Assemble Edited Timeline, Mix Auto-Ducked Audio & Encode `docs/assets/bar1-demo.mp4`

**Files:**
- Create (scratch): `/home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/build_video.py`
- Update: `/home/adrian/Development/BarOne/docs/assets/bar1-demo.mp4`

**Interfaces:**
- Consumes: `raw.webm`, `audio_keys.wav`, `audio_drop.wav`, `audio_refreshed.wav`, `timeline.json`, `clips.json`.
- Produces: `/home/adrian/Development/BarOne/docs/assets/bar1-demo.mp4` (`1280×800`, H.264 `yuv420p`, AAC stereo 48 kHz, `+faststart`, `< 10,000,000` bytes).

- [ ] **Step 1: Write `build_video.py` with deterministic timeline assembly and auto-ducking**

Script behavior:
1. Read `timeline.json` and `clips.json`. Trim any initial blank/loading lead-in before Bar1 mounts, keep all `ui` segments at `1×`, compress `wait` ("Composing…") segments at `6×–8×` (keeping enough frames so the user sees the spinner/progress smoothly), and keep all `music` segments strictly at `1×`.
2. Pad/hold the final frame of any UI chapter if needed so its narration clip finishes cleanly before any `music` beat-drop starts (assert zero narration overlap with `audio_drop` and `audio_refreshed` beat-drop windows).
3. Build the stereo 48 kHz master audio timeline in Python/NumPy or `ffmpeg` `amix`/`adelay`:
   - Place each narration clip at its exact chapter start offset (`0 dB` speech reference).
   - Place `audio_keys.wav`, `audio_drop.wav`, and `audio_refreshed.wav` at their exact post-edit video offsets, with smooth 30ms fade-in/fade-out and gentle ducking only if an intro/outro tail touches `audio_keys` (`0 dB` full punch on `audio_drop` and `audio_refreshed`).
   - Apply `alimiter` to prevent clipping.
4. Encode `docs/assets/bar1-demo.mp4` (`libx264`, `-pix_fmt yuv420p`, `-r 30`, `-c:a aac -b:a 192k`, `-movflags +faststart`) starting at `-crf 21`, automatically bumping CRF (`23`, `25`, `27`) if `size >= 9,500,000` bytes so it stays comfortably under GitHub's `10 MB` limit.

- [ ] **Step 2: Run `build_video.py`**

Run: `python3 /home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/scratch/build_video.py`
Expected: `docs/assets/bar1-demo.mp4` written with size between `3 MB` and `9.5 MB` and duration ~`65–75s`.

---

### Task 4: Verify Quality, Inspect Keyframes & Render Playable In-Chat Video Preview

**Files:**
- Verify: `docs/assets/bar1-demo.mp4`, `docs/assets/bar1-studio.png`
- Create (artifact): `/home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/demo_preview.html`

**Interfaces:**
- Consumes: `docs/assets/bar1-demo.mp4`, `docs/assets/bar1-studio.png`.
- Produces: Standalone `generative_ui` HTML video preview artifact so the user can watch & hear the finished video right in Antigravity.

- [ ] **Step 1: Verify MP4 streams, duration, byte size, and audio levels**

Run:
```bash
ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_type,codec_name,width,height,sample_rate,channels -of default=noprint_wrappers=1 docs/assets/bar1-demo.mp4
ffmpeg -i docs/assets/bar1-demo.mp4 -af volumedetect -f null -
ls -lh docs/assets/
```
Expected: `h264` (`1280×800`), `aac` (`48000` Hz, `2` channels), `size < 10,000,000` bytes, `max_volume > -12 dB`.

- [ ] **Step 2: Extract 6 chapter keyframes and visually inspect them + `bar1-studio.png`**

Extract 6 PNG frames across the tutorial chapters into `<scratch>/frames/` via `ffmpeg -ss <t> -i docs/assets/bar1-demo.mp4 -frames:v 1`, then inspect them and `docs/assets/bar1-studio.png` with `read_file` to verify clean layout, readable step pills, `140 BPM`, `C Minor`, `Trap / Dark R&B`, 3 distinct tracks, Piano Roll view, locked bars, and zero error toasts.

- [ ] **Step 3: Run full repo check suite & confirm clean git state**

Run:
```bash
uv run scripts/check.py
git status --short
```
Expected: `check.py` passes cleanly; `git status --short` shows no modified app code and no stray files in `saved_arrangements/` or repo root.

- [ ] **Step 4: Build standalone `generative_ui` video preview artifact (`demo_preview.html`)**

Following `/home/adrian/.gemini/antigravity/builtin/skills/generative_ui/SKILL.md`:
- Copy `docs/assets/bar1-demo.mp4` into `<artifact_dir>/bar1-demo.mp4` (or embed/serve cleanly so the standalone side-pane artifact plays reliably in the viewer).
- Create `/home/adrian/.gemini/antigravity/brain/d7f5ea27-b0b3-4e03-979a-7b4a505120e6/demo_preview.html` with `UserFacing: true`, `RequestFeedback: false`, HTML5 `<video controls playsinline>` player, chapter quick-jump buttons (1–6), and metadata badges (duration, file size vs. 10 MB GitHub limit, codecs).
- Share the artifact link + concise verification summary and remind the user they can now drag `docs/assets/bar1-demo.mp4` into GitHub's `README.md` editor (and share back the `user-attachments` URL if they'd like `README.md` updated).
