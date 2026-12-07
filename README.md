<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bar1-logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/bar1-logo-light.svg" />
  <img src="docs/assets/bar1-logo-dark.svg" alt="Bar1" width="180" />
</picture>

**AI-assisted MIDI loop & arrangement studio for music producers and beat makers.**

Describe a vibe in plain English, lock in your key, scale, BPM, and chord progression, audition multi-track SoundFont arrangements right in the browser, and export DAW-ready `.mid` stems.

<p>
  <img src="https://img.shields.io/badge/Python-3.12%2B-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python 3.12+" />
  <img src="https://img.shields.io/badge/FastAPI-0.141-009688?style=for-the-badge&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=161618" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/WebAudio-smplr_SoundFonts-ff9e2c?style=for-the-badge" alt="WebAudio smplr" />
  <img src="https://img.shields.io/badge/OpenRouter-LLM_Routing-6467F2?style=for-the-badge" alt="OpenRouter" />
  <img src="https://img.shields.io/badge/uv-Package_Manager-DE5FE9?style=for-the-badge&logo=uv&logoColor=white" alt="uv" />
</p>

<br />

<img src="docs/assets/bar1-demo.gif" alt="Bar1 building a 4-bar 97 BPM E minor loop with spooky trap keys, an atmospheric pad, and a smooth bassline" width="100%" />

<p>
  <strong>▶ <a href="docs/assets/bar1-demo.mp4">Watch / download the demo with audio (MP4, 97 BPM · E Minor)</a></strong>
  &nbsp;·&nbsp;
  <a href="docs/assets/bar1-studio.png">Full-resolution studio screenshot (PNG)</a>
</p>

<sub>GitHub does not render inline <code>&lt;video&gt;</code> tags from repo files — open <a href="docs/assets/bar1-demo.mp4"><code>docs/assets/bar1-demo.mp4</code></a> to hear the WebAudio SoundFont playback of the 4-bar E minor loop above.</sub>

</div>

---

## Quick Setup with an AI Agent

Want an AI coding agent (Claude Code, Codex, Cursor, Antigravity, etc.) to set everything up for you? Copy and paste this prompt:

```text
Set up and run Bar1 for me. If we aren't already inside the repo, clone https://github.com/r3k4ce/Bar1.git and cd into it. Follow the README to check prerequisites (Python 3.12+, uv, Node.js >= 22.13), install backend and frontend dependencies, and copy .env.example to .env (if .env doesn't exist yet). Do NOT ask me to paste an API key in chat — instead, tell me to open .env and add my OPENROUTER_API_KEY (or tell you to skip it for offline playback/export), wait for my go-ahead, then start the app and give me the local URL.
```

---

## What Bar1 Does

Bar1 gives you an FL-inspired **Channel Rack**, **Chord Chart**, and **AI Composer Dock** in a single dark-studio workspace so you can sketch musical ideas fast without leaving the groove:

- **Prompt-to-MIDI Layering & Refinement** — Generate individual instrument tracks (*"Spooky dark trap keys with eerie minor voicings"*, *"Smooth deep bassline"*) that lock to your active key, mode, chords, and existing tracks. Click any track to switch the dock into **Refine** mode and iterate on it conversationally.
- **Dynamic Quick Ideas** — One-click prompt chips tailored to what is already in your rack, with a refresh button to brainstorm the next complementary layer.
- **4-Bar & 8-Bar Chord Chart + Preview** — Edit chord symbols per bar (`Em`, `Fmaj7`, `Dm9`, `G7alt`), generate progressions with **Suggest / Shuffle Chords**, and audition the chords on Rhodes with the built-in **Chord Preview** button.
- **Channel Rack Mixing & MIDI Transforms** — Each track renders a color-coded piano-roll strip with a live sweeping playhead, **Mute / Solo**, **Volume** knob, **`-` / `+` octave** shifting, independent **4 → 8 bar extension**, **Regenerate**, **Undo**, and **Delete**.
- **12 Genre Packs + Groove Controls** — Built-in harmonic/rhythmic blueprints for *Lo-Fi / Neo-Soul*, *Deep House*, *Synthwave / Retrowave*, *Jazz / Swing*, *Funk*, *Bossa Nova*, *Trap / Dark R&B*, *UK Garage / 2-Step*, *Reggae / Dub*, *Afrobeat / Amapiano*, *Cinematic / Ambient*, and *Techno / Acid*, paired with **Swing** (`8th` / `16th` grid) and automatic per-genre humanization.
- **Reference MIDI Style Matching** — Pick from 6 built-in `.mid` grooves or upload your own `.mid` / `.midi` file so generated parts follow its rhythmic feel and density.
- **14 Curated Instruments & Live WebAudio Playback** — Instant SoundFont playback (`smplr` MusyngKite kit) across Keys, Guitars, Basses, Orchestral, and Synths, plus a built-in **Metronome**.
- **Saved Arrangements & DAW Export** — Save, reload, rename, or update arrangements in your local library (`saved_arrangements/`), and export either a single track or the entire multi-track arrangement as a standard `.mid` file ready for Ableton Live, FL Studio, Logic Pro, or any DAW.

<details>
<summary>Preview: completed 4-bar E minor studio view</summary>
<br />
<img src="docs/assets/bar1-studio.png" alt="Bar1 studio with 4-bar E minor chord chart and 3 MIDI tracks" width="100%" />
</details>

---

## How to Use It

1. **Dial in your session** — Set **Bars** (`4` or `8`), **BPM** (drag, scroll, arrow keys, or double-click to type), **Key & Scale Mode** (12 roots × 8 modes), and **Genre** in the top console.
2. **Lay down a chord chart (optional)** — Click **Suggest Chords** or type your own chord symbols bar by bar, then hit the chord **Play** button to preview the progression.
3. **Generate & stack layers** — Choose an instrument (or leave on **Auto**), optionally pick a **Reference .mid**, describe the part in **Part Prompt** (or click a Quick Idea chip), and click **Generate Part**.
4. **Shape the groove** — Hit **`Space`** (or **Play**) to audition the loop. Adjust track **Volume**, **Mute/Solo**, **`-` / `+` octave**, **Swing**, **4→8 bar** extension, or select a track to **Refine** / **Regenerate** it.
5. **Save or export to your DAW** — Click **Save** to store the project in your **Library**, or click **Export Full MIDI** (or the per-track download icon) to drop the `.mid` clips straight into your DAW.

---

## Setup & Running Locally

### Prerequisites

- **Python 3.12+** and [`uv`](https://docs.astral.sh/uv/)
- **Node.js ≥ 22.13** and `npm`
- An [OpenRouter](https://openrouter.ai/) API key for AI track generation & prompt suggestions *(you can still open, play, edit chords, transpose, and export existing/saved arrangements without one)*

### 1. Install Dependencies

```bash
uv --directory backend sync --dev
npm --prefix frontend install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and add your OpenRouter API key (never commit `.env`):

```bash
cp .env.example .env
```

```dotenv
OPENROUTER_API_KEY=sk-or-v1-...
OPENROUTER_DEFAULT_MODEL=minimax/minimax-m3.1-flash
OPENROUTER_SUGGESTIONS_MODEL=openrouter/free
OPENROUTER_SUGGESTIONS_FALLBACK_MODEL=deepseek/deepseek-v4.1-flash
OPENROUTER_JEV_MODEL=typesafe/jev-latest
OPENROUTER_JEV_ENABLED=true
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_DECISIONS_URL=https://openrouter.ai/api/alpha/decisions
OPENROUTER_TIMEOUT_SECONDS=45
```

> **Tip:** Model routing is configured on the backend via `.env` (`minimax/minimax-m3.1-flash` for composition, `openrouter/free` with `deepseek/deepseek-v4.1-flash` fallback for quick-idea suggestions, and `typesafe/jev-latest` for intent routing). When `OPENROUTER_JEV_ENABLED=true`, simple deterministic edits (like octave shifts) run instantaneously without an extra LLM call.

### 3. Run the App

Start both the FastAPI backend (`http://127.0.0.1:8000`) and Vite frontend (`http://localhost:5173`) with one command:

```bash
uv run scripts/dev.py
```

Open **http://localhost:5173** in your browser.

<details>
<summary>Additional dev, background server, and quality-check commands</summary>

```bash
# Background server management
uv run scripts/dev.py start    # Start backend + frontend in background
uv run scripts/dev.py status   # Check running status & URLs
uv run scripts/dev.py stop     # Stop both background servers

# Run individually
uv --directory backend run uvicorn bar1_backend.main:app --reload
npm --prefix frontend run dev

# Verification & auto-formatting
uv run scripts/check.py        # Ruff, Pyright, Pytest, Vitest, TypeScript, ESLint, Vite build
uv run scripts/fix.py          # Auto-format/fix backend & frontend
```

</details>

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 5.9, Vite 8, Tailwind CSS v4, `lucide-react` |
| **Audio Engine** | Web Audio API, [`smplr`](https://github.com/danigb/smplr) (MusyngKite SoundFonts), custom beat-locked lookahead scheduler |
| **Backend** | Python 3.12+, FastAPI, Uvicorn, Pydantic, `httpx`, `python-dotenv` |
| **Music & MIDI** | `mido` (MIDI compilation/parsing), `pychord` (harmonic parsing & voicings) |
| **AI Generation** | OpenRouter Chat Completions + optional Jev routing (`typesafe/jev-latest`) |
| **Tooling & QA** | `uv`, `ruff`, `pyright`, `pytest` / `pytest-cov`, `vitest`, `eslint` |

---

## Project Structure

```text
Bar1/
├── backend/
│   ├── pyproject.toml                  # Python dependencies, Ruff, Pyright, Pytest config
│   └── src/bar1_backend/
│       ├── main.py                     # FastAPI endpoints (/api/config, /api/tracks/*, /api/midi/*, /api/arrangements/*)
│       ├── catalog.py                  # Curated GM instruments, model presets, key modes, quick ideas
│       ├── genres.py                   # 12 genre packs, chord progression templates, few-shot anchors
│       ├── groove.py                   # Swing & humanization transforms
│       ├── theory.py                   # Key/scale helpers & deterministic transforms
│       ├── midi_compiler.py            # Standard MIDI (.mid) compilation
│       ├── openrouter.py / jev.py      # LLM composition & Jev routing clients
│       ├── references.py               # Built-in & uploaded reference .mid analyzer
│       └── arrangements.py             # Saved arrangement JSON persistence
├── frontend/
│   ├── package.json                    # React, Vite, Tailwind, smplr, Vitest, ESLint config
│   └── src/
│       ├── App.tsx                     # Studio shell & transport/generation orchestration
│       ├── audio/                      # WebAudio SoundFont engine & lookahead scheduler
│       ├── components/                 # Toolbar, ChannelRack, ChannelRow, NoteStrip, ComposerDock, ArrangementsDialog
│       ├── music/                      # Chord parsing & pitch/octave helpers
│       └── state/useLoopStore.ts       # Local loop & undo state persistence
├── saved_arrangements/                 # Persisted studio arrangements (.json)
├── scripts/
│   ├── dev.py                          # Unified dev server launcher (foreground & background)
│   ├── check.py                        # Full backend + frontend test/lint/typecheck/build suite
│   └── fix.py                          # Auto-fix formatting and lint issues
└── docs/assets/                        # Demo video (MP4 with audio), autoplaying GIF, and studio screenshot
```
