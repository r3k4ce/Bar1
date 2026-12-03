# BarOne README & Audio Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record a real 4-bar E-minor 97 BPM audio+video demo of BarOne (spooky trap keys, atmospheric pad, smooth bassline) into `docs/assets/` and replace `README.md` with a polished, producer-friendly README.

**Architecture:** Use a temporary Playwright recording script (stored in the conversation scratch directory, leaving `frontend/` and `backend/` code untouched) with an injected WebAudio `AudioContext` PCM tap to record both Chromium video and real `smplr` SoundFont audio while driving the live BarOne UI. Post-process with `ffmpeg` to compress slow LLM wait gaps while keeping the 4-bar playback pass strictly 1× real-time synced with its AAC audio track, producing `barone-demo.mp4`, `barone-demo.gif`, and `barone-studio.png` in `docs/assets/`, then write `README.md`.

**Tech Stack:** Playwright (Node + cached Chromium), WebAudio PCM tap, `ffmpeg`/`ffprobe`, Markdown + `shields.io` badges, `uv` + `scripts/check.py`.

**Spec:** [2026-12-03-readme-and-demo-design.md](file:///home/adrian/Development/BarOne/docs/superpowers/specs/2026-12-03-readme-and-demo-design.md)

## Global Constraints

- Do not modify BarOne `frontend/` or `backend/` runtime source code or add runtime dependencies.
- Demo loop must be **4 bars**, **97 BPM**, **E minor** (`E` + `minor`), with three layers: **spooky trap keys**, **atmospheric pad**, and **smooth bassline**.
- Keep the 4-bar playback segment strictly at 1× real-time speed so WebAudio playback and the visual playhead remain synchronized (~9.9s per 4-bar cycle at 97 BPM).
- `README.md` must not use relative `<video>` tags (stripped by GitHub); embed `docs/assets/barone-demo.gif` inline and link `docs/assets/barone-demo.mp4` for audio playback.
- Only include verified badges matching actual repo tooling (no fabricated license or fake status badges).

## Review Focus

- **Silent audio trap:** If `smplr` SoundFonts are still loading when recording playback or the WebAudio tap misses `AudioContext` instances created before/after navigation, the `.mp4` audio stream could be silent. Verify non-zero audio energy with `ffmpeg -af volumedetect` (`max_volume` > `-30 dB`).
- **Audio/video desync after trimming:** Compressing LLM wait segments without shifting the playback audio offset would misalign sound and playhead. Compute exact segment timestamps from `performance.now()` relative to Playwright's `page` creation and apply explicit `adelay` / segment concat in `ffmpeg`.
- **UI errors or ugly layout in capture:** An OpenRouter transient failure, missing key banner, or cropped window would ruin the first impression. Inspect captured frames and `barone-studio.png` visually via `read_file`.
- **Stale `saved_arrangements` side effects:** Recording in the live workspace should not leave stray test arrangements in `saved_arrangements/` (either avoid saving or clean up temporary files before finishing).
- **Broken relative links or stale commands in `README.md`:** Verify every `docs/assets/*` path exists and every setup/dev/check command matches `scripts/dev.py`, `scripts/check.py`, `backend/pyproject.toml`, and `frontend/package.json`.

---

### Task 1: Record the Live 4-Bar 97 BPM E-Minor Demo with WebAudio

**Files:**
- Scratch script (outside repo): `<scratch>/record_demo.mjs`
- Create: `docs/assets/barone-demo.mp4`
- Create: `docs/assets/barone-demo.gif`
- Create: `docs/assets/barone-studio.png`

**Interfaces:**
- Consumes: Running BarOne backend (`http://127.0.0.1:8000`) and frontend (`http://localhost:5173`) via `uv run scripts/dev.py start` (with network access for OpenRouter + `smplr` MusyngKite SoundFonts).
- Produces: `docs/assets/barone-demo.mp4`, `docs/assets/barone-demo.gif`, `docs/assets/barone-studio.png`.

- [ ] **Step 1: Verify Playwright package availability or install in scratch only**

Ensure Node can import `playwright` (pointing to cached `~/.cache/ms-playwright/chromium-1243` without modifying `frontend/package.json`).

- [ ] **Step 2: Write `<scratch>/record_demo.mjs` with WebAudio PCM tap and UI choreography**

Script behavior:
1. Inject `page.addInitScript` wrapping `window.AudioContext` / `AudioNode.prototype.connect` so every connection to `context.destination` also feeds a `ScriptProcessorNode` (stereo 48kHz Float32 PCM accumulated in `window.__capturedAudio`, with `window.__audioContextStartMs` recorded on first active sample/context creation and `window.__getCapturedWav()` returning a base64 WAV).
2. Navigate to `http://localhost:5173` at `1280×800` viewport with Playwright `recordVideo` enabled.
3. Configure toolbar for **4 Bars**, **97 BPM** (double-click `#bpm-control` -> type `97` -> `Enter`), **E** + **minor** (`#key-root` = `"E"`, `#key-mode` = `"minor"`), and optionally click `Suggest Chords` (or `Trap / Dark R&B` genre + `Suggest Chords`).
4. Generate 3 layers sequentially via Composer Dock (`#dock-instrument`, `#dock-part-prompt`, submit `Generate Part`), recording timestamps around each LLM wait so wait frames can be trimmed/sped up cleanly:
   - Layer 1: `electric_piano_1` — `"Spooky dark trap keys melody with eerie minor chords and subtle upper bell accents"`
   - Layer 2: `pad_2_warm` — `"Atmospheric dark warm pad bed sustaining E minor tension"`
   - Layer 3: `synth_bass_1` (or `electric_bass_finger`) — `"Smooth deep bassline locking to chord roots with subtle octave slides"`
5. Click `Play` once so `smplr` preloads all 3 SoundFonts (`Loading audio...` clears), click `Stop`, wait 300ms, then start clean PCM capture mark (`playStartMs`), click `Play`, and let a full **4-bar loop** (~10.5s at 97 BPM) play at 1× speed while the playhead sweeps bars 1–4.
6. Click `Stop`, capture `docs/assets/barone-studio.png` (clean full-page/viewport PNG of the finished 3-track studio), export the recorded WAV + Playwright `.webm` + segment timestamps JSON to `<scratch>/`.

- [ ] **Step 3: Run dev servers and execute `<scratch>/record_demo.mjs`, then stop dev servers**

Run `uv run scripts/dev.py start`, run `node <scratch>/record_demo.mjs` (outside sandbox so OpenRouter + SoundFont CDN succeed), then run `uv run scripts/dev.py stop`.
Expected: Raw `.webm`, `.wav`, `segments.json`, and `docs/assets/barone-studio.png` created with 3 generated tracks and zero page errors.

- [ ] **Step 4: Post-process with `ffmpeg` into `barone-demo.mp4` and `barone-demo.gif`**

Build an `ffmpeg` filtergraph using `segments.json`:
- Keep UI setup & typing crisp at 1×–1.5×, compress long LLM "Composing…" waiting intervals (e.g., 6×–8×) so total video stays ~18–24 seconds, and keep the entire 4-bar playback pass strictly 1× real-time.
- Offset and mux the captured `.wav` audio (`adelay` matching the exact playback segment start timestamp in the edited timeline) into `docs/assets/barone-demo.mp4` (`libx264`, `yuv420p`, `aac 192k`, `+faststart`).
- Generate `docs/assets/barone-demo.gif` from the edited video using `palettegen`/`paletteuse` (`fps=12`, `scale=960:-1:flags=lanczos`) so file size stays compact for GitHub (~2–5 MB).

---

### Task 2: Verify Media Streams, Audio Levels, and Visual Framing

**Files:**
- Verify: `docs/assets/barone-demo.mp4`, `docs/assets/barone-demo.gif`, `docs/assets/barone-studio.png`

**Interfaces:**
- Consumes: Assets created in Task 1.

- [ ] **Step 1: Verify `ffprobe` streams and audio volume**

Run:
```bash
ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_type,codec_name,width,height,sample_rate docs/assets/barone-demo.mp4
ffmpeg -i docs/assets/barone-demo.mp4 -af volumedetect -f null -
ls -lh docs/assets/
```
Expected: Both `video` (`h264`, `1280x800`) and `audio` (`aac`) streams present; `max_volume` clearly audible (`> -30 dB`, not silent); GIF size reasonable.

- [ ] **Step 2: Visually inspect `barone-studio.png` and extracted playback frames**

Extract 2–3 key frames from `docs/assets/barone-demo.mp4` into `<scratch>/` and inspect them plus `docs/assets/barone-studio.png` via `read_file` to confirm:
- 97 BPM, E Minor, 4 Bars, 3 distinct tracks with readable piano-roll strips, and clean dark DAW UI with no error toast.

---

### Task 3: Write the Producer-Focused `README.md` and Run Repo Checks

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: `docs/assets/barone-demo.gif`, `docs/assets/barone-demo.mp4`, `docs/assets/barone-studio.png`, plus verified facts from `backend/pyproject.toml`, `frontend/package.json`, `.env.example`, `scripts/dev.py`, `scripts/check.py`, `backend/src/barone_backend/catalog.py`.

- [ ] **Step 1: Write `README.md`**

Include:
1. **Header & Badges:** Centered title/tagline aimed at music producers & beat makers, plus verified `shields.io` badges (Python 3.12+, FastAPI, React 19, TypeScript, Vite, Tailwind CSS, WebAudio / smplr, OpenRouter, uv).
2. **Hero Demo:** Inline `![BarOne 4-bar E minor 97 BPM demo](docs/assets/barone-demo.gif)` plus a direct link `[▶ Watch / download the demo with audio (MP4)](docs/assets/barone-demo.mp4)` (and optional collapsible screenshot / preview note).
3. **What BarOne Does:** Clear producer-oriented feature breakdown (AI track generation & refinement, Quick Ideas, editable 4/8-bar chord chart + preview, FL-style Channel Rack with Mute/Solo/Volume/`±8va`/`4→8` extension/Undo, 12 genre packs + Swing/Humanize, Reference `.mid` upload, Saved Arrangements, `.mid` export).
4. **How to Use It:** Clean 5-step producer walkthrough.
5. **Setup & Running Locally:** Exact commands for `uv --directory backend sync --dev`, `npm --prefix frontend install`, `.env` setup (`OPENROUTER_API_KEY` + optional JEV), `uv run scripts/dev.py` (`start`/`stop`/`status`), and `uv run scripts/check.py` / `scripts/fix.py`.
6. **Tech Stack & Project Structure:** Concise summary table + directory overview.

- [ ] **Step 2: Verify markdown links, git status, and run `uv run scripts/check.py`**

Run:
```bash
uv run scripts/check.py
git status --short
```
Expected: All backend & frontend checks pass, no stray files left in `saved_arrangements/` or repo root, and only expected files (`README.md`, `docs/assets/*`, `docs/superpowers/*`) are created/modified.
