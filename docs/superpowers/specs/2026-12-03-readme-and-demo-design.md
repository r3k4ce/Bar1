# BarOne — README & Audio Demo Design

Date: 2026-12-03
Status: Proposed (Option 1 — Autoplaying Demo GIF + MP4 with Audio + Producer-First README)

## Intent and Why

BarOne currently has a 25-line developer command stub in `README.md` with no visuals or explanation of what the app does. Since the README is aimed at music producers, beat makers, and anyone discovering the project on GitHub, the first screen needs to immediately show BarOne in action, convey its DAW-inspired workflow, and make setup effortless.

## Goals

- Record a real, end-to-end 4-bar demo session in BarOne at **97 BPM** in **E minor**, building three musical layers:
  1. Spooky trap keys
  2. Atmospheric pad
  3. Smooth bassline
- Capture **real browser WebAudio playback** from BarOne's `smplr` SoundFont engine (without modifying application source code) and mux it cleanly into an `.mp4` video.
- Generate an optimized autoplaying `.gif` for inline GitHub `README.md` rendering, plus a high-DPI `.png` studio screenshot.
- Rewrite `README.md` with clean formatting, accurate stack badges, the inline demo preview + audio-enabled MP4 link, producer-friendly feature & workflow sections, and clear setup/dev instructions.

## Non-Goals & Anti-Goals

- **Non-goals:** No changes to BarOne frontend/backend application behavior or runtime dependencies; no fabricated badges (such as a license badge while no `LICENSE` file exists).
- **Anti-goals:** No silent/broken `<video>` tags that GitHub strips; no bloated multi-minute video or huge unoptimized GIF; no stale CLI commands that disagree with `scripts/dev.py` or `scripts/check.py`.

## Constraints

- **GitHub README rendering:** GitHub strips relative `<video>` tags in `README.md`. Committing `docs/assets/barone-demo.gif` guarantees inline autoplay for every visitor, while `docs/assets/barone-demo.mp4` preserves full audio and can be linked directly (or dragged into GitHub's web editor if an inline `user-attachments` player is desired later).
- **Audio capture in headless Linux:** No system PulseAudio/PipeWire daemon is active in this environment, so a Playwright `addInitScript` WebAudio tap will capture raw PCM audio directly from `AudioContext` during playback and mux it via `ffmpeg`.
- **Network requirement for recording:** Generating tracks via OpenRouter and loading `smplr` MusyngKite SoundFonts require network access when running the recording script.

## Approaches Considered

1. **Option 1 — Autoplaying Repo GIF + Audio MP4 + Studio PNG *(Chosen)***:
   - Embeds `docs/assets/barone-demo.gif` inline in `README.md` so GitHub autoplays immediately, alongside a link to `docs/assets/barone-demo.mp4` with full WebAudio sound and a crisp `docs/assets/barone-studio.png` fallback/reference.
   - *Trade-off:* Adds binary media assets under `docs/assets/` (~2–6 MB total), in exchange for immediate visual impact plus real audio playback.
2. **Option 2 — MP4 + Static Hero Screenshot (Manual GitHub Upload)**:
   - Smaller git history, but `README.md` stays static until the MP4 is manually uploaded through GitHub's web UI.
3. **Option 3 — Static Hero Screenshot Only**:
   - Lightest repo footprint, but misses showing prompt-to-MIDI generation and the live sweeping playhead.

## Design Details

### Media Assets (`docs/assets/`)

- `docs/assets/barone-demo.mp4`: 1280×800 H.264 + AAC video showing BarOne creating the 4-bar **97 BPM / E minor** loop (setting BPM & key, generating spooky trap keys, atmospheric pad, and smooth bassline, and playing back the 4-bar loop with live WebAudio sound). Long LLM waiting intervals are cleanly compressed/trimmed while keeping playback real-time (1x) so the music grooves accurately at 97 BPM.
- `docs/assets/barone-demo.gif`: Palette-optimized autoplaying GIF derived from the recording for inline `README.md` display.
- `docs/assets/barone-studio.png`: High-resolution screenshot of the completed 3-track studio arrangement.

### `README.md` Structure

1. **Header & Badges:** Centered title, concise producer-oriented tagline, and verified `shields.io` badges for Python 3.12+, FastAPI, React 19, TypeScript, Vite, Tailwind CSS, WebAudio (`smplr`), OpenRouter, and `uv`.
2. **Live Demo Preview:** Inline `docs/assets/barone-demo.gif` with a callout link to `docs/assets/barone-demo.mp4` (with audio) underneath.
3. **What BarOne Does:** Scannable feature breakdown tailored to beat makers and producers (AI track generation & refinement, chord chart + preview, FL-style channel rack, genre/swing/humanize controls, MIDI reference matching, saved arrangements, `.mid` export).
4. **How to Use It (5-Step Workflow):** Quick visual/mental model from choosing key/BPM/genre to exporting `.mid` stems into any DAW.
5. **Setup & Running Locally:** Exact commands from `backend/pyproject.toml`, `frontend/package.json`, `.env.example`, `scripts/dev.py`, and `scripts/check.py`.
6. **Project Layout & Verification:** Brief repo map and `uv run scripts/check.py` quality check summary.

### Calls Made on User's Behalf

- Placing media assets in `docs/assets/` to keep the repo root clean.
- Capturing browser WebAudio via an external Playwright init-script tap during recording so `frontend/` source code stays untouched.
- Compressing/trimming only the LLM generation wait frames in the video while keeping the 4-bar playback section strictly at 1× real-time speed so audio and playhead stay locked to 97 BPM.
