<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bar1-logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/bar1-logo-light.svg" />
  <img src="docs/assets/bar1-logo-dark.svg" alt="Bar1" width="180" />
</picture>

**MIDI loop & arrangement workstation for the browser.**

Compose multi-track ideas from plain-English prompts or deterministic symbolic generators, lock keys and chord progressions, edit notes in an interactive piano roll, audition full arrangements with SoundFonts and multi-kit ADSR drums, and export standard `.mid` files for any DAW.

<p>
  <a href="https://github.com/r3k4ce/Bar1/actions/workflows/ci.yml">
    <img src="https://github.com/r3k4ce/Bar1/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <img src="https://img.shields.io/badge/Python-3.12%2B-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.12+" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=161618" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-ff9e2c?style=flat-square" alt="MIT License" />
  </a>
</p>

</div>

https://github.com/user-attachments/assets/af890d65-fcc2-482c-8d75-11cfaddd85ec

<div align="center">
  <sub>Narrated walkthrough (unmute for audio) &nbsp;·&nbsp; <a href="docs/assets/bar1-studio.png">Full-resolution studio screenshot (PNG)</a></sub>
</div>

---

## Features

- **Prompt-to-MIDI Layering & Conversational Refine** — Generate individual instrument layers (*"Spooky dark trap keys"*, *"Pocket fingerstyle bassline"*) locked to your session key, mode, chord chart, and existing tracks. Select any channel to switch the dock into **Refine** mode, or start from context-aware **Quick Idea** suggestions.
- **Instant Symbolic Compose & Genre Song Starter** — Generate **Chords**, **Pad**, **Bass**, or **Arp** layers instantaneously via pure-Python voice-leading engines—even offline without an API key. Switching genres can optionally auto-populate a multi-track starter groove with randomized key selection (or keep your key fixed with **Key Lock**).
- **Chord Studio Drawer & Harmonic Re-sync** — Open the **Chords** drawer to browse curated genre progressions, fetch per-bar chord alternatives, re-spice harmonies, ask AI to shape progressions, detect chords from existing tracks, preview individual chords or progressions on Rhodes, and run adaptive **Re-sync** across backing/melody layers when harmonies change.
- **Interactive Piano Roll & Channel Rack** — Double-click to draw notes, drag to move (snap or `Alt` free-move), resize note edges, marquee-select, quantize (`Q`), edit selection velocity, inspect scale shading and sibling ghost notes, and control **Mute / Solo**, **Volume** knobs, **`-` / `+` octave** shifts, independent **`4 → 8` bar** extension, **Regenerate**, **Duplicate**, **Rename**, and 20-step per-track **Undo**.
- **Per-Bar Locking** — Lock specific bars on individual layers—or toggle aligned bar columns across all layers—before regenerating so strong phrases stay intact while unlocked bars vary.
- **13 Genre Packs & Multi-Kit ADSR Drums** — Built-in harmonic/rhythmic blueprints for *Lo-Fi / Neo-Soul*, *Deep House*, *Synthwave / Retrowave*, *Jazz / Swing*, *Funk*, *Bossa Nova*, *Trap / Dark R&B*, *UK Garage / 2-Step*, *Reggae / Dub*, *Afrobeat / Amapiano*, *Cinematic / Ambient*, *Techno / Acid*, and *Classic Trance (Dutch)*, paired with `8th`/`16th` swing, per-genre humanization, `14` SoundFont instruments (`smplr`), and a sampled multi-kit ADSR drum engine with A/B patterns and mix profiles.
- **55 Reference Grooves & Custom `.mid` Upload** — Match rhythmic density and phrasing against 55 built-in multi-role reference clips or upload your own `.mid` / `.midi` files.
- **Saved Arrangements & DAW Export** — Save, reload, rename, or update studio projects locally (`saved_arrangements/`) and export single-track stems or full multi-track `.mid` files.

<details>
<summary>Studio screenshot: 4-bar F minor loop view</summary>
<br />
<img src="docs/assets/bar1-studio.png" alt="Bar1 studio with 4-bar F minor chord chart, 140 BPM, 20% swing, MIDI tracks, and drums" width="100%" />
</details>

---

## Architecture Highlights

- **60 FPS Browser Audio & UI Engine** — An indexed lookahead audio scheduler (`scheduler.ts`) compiles beat-bucketed track and drum events for WebAudio (`smplr` MusyngKite SoundFonts + custom WebAudio `DrumEngine`), while an external `playheadStore` animates GPU-composited `translateX` playheads directly without triggering React tree re-renders.
- **Deterministic Symbolic + Hybrid AI Pipeline** — Python composition modules combine deterministic harmonic/voicing engines (`symbolic.py`, `chord_engine.py`), a rule-based MIDI critic + Best-of-N melody compiler (`critic.py`, `melody_compiler.py`), blueprint prompting (`genre_blueprints.py`, `prompts.py`), and optional Jev routing (`jev.py`) so simple edits like octave shifts run without an LLM round-trip.
- **Modular Frontend State** — Persistent studio/undo state lives in `useLoopStore` paired with six focused domain hooks (`useAudioTransport`, `useChordStudio`, `useTrackOperations`, `useArrangementsLibrary`, `useGlobalShortcuts`, `useToast`), memoized `ChannelRow` lanes, and shared native `<dialog>` primitives.
- **Verified CI Pipeline** — GitHub Actions runs formatting, lint, static typechecking (`pyright` strict standard mode + `tsc --noEmit` + `tsc -b`), `235` backend pytest tests, and `263` frontend Vitest tests (~94% coverage).

---

## Workflow at a Glance

1. **Set the session** — Choose **Bars** (`4` or `8`), **BPM** (drag, wheel, arrows, or double-click to type), **Key & Scale Mode** (12 roots × 8 modes), and **Genre**.
2. **Build chords (optional)** — Type chord symbols per bar, click **Suggest**, or open the **Chords** drawer to audition and apply progressions.
3. **Stack layers** — Pick an instrument (or **Auto**), optionally select a **Reference .mid**, click an instant **Chords / Pad / Bass / Arp** chip or enter a prompt, and click **Generate Part**.
4. **Edit & arrange** — Press **`Space`** to audition, open any track in the **Piano Roll** to edit notes, lock strong bars, and select any track in the rack to **Refine** or **Regenerate**.
5. **Save or export** — Press **`Ctrl/Cmd+S`** (or click **Save**) to store the arrangement, or click **Export Full MIDI** / per-track download for `.mid` stems.

<details>
<summary>Keyboard shortcuts</summary>

| Scope | Shortcut | Action |
| :--- | :--- | :--- |
| **Studio** | `Space` | Play / Stop |
| **Studio** | `Ctrl/Cmd + S` | Save arrangement |
| **Studio** | `Ctrl/Cmd + Z` | Undo selected track |
| **Studio** | `D` / `M` / `S` | Toggle drums / Mute / Solo selected track |
| **Studio** | `?` | Open shortcuts dialog |
| **Piano Roll** | `Double-click` / `Del` | Add note / Delete selected |
| **Piano Roll** | `Q` / `Ctrl+A` / `Ctrl+D` | Quantize / Select all / Duplicate |
| **Piano Roll** | `Arrow keys` (`Alt`/`Shift`) | Nudge / Transpose / Shift octave |

</details>

---

## Setup & Running Locally

### Prerequisites

- **Python 3.12+** and [`uv`](https://docs.astral.sh/uv/)
- **Node.js ≥ 22.13** and `npm`
- *(Optional)* An [OpenRouter](https://openrouter.ai/) API key for AI track generation, refinement, chord assist, and quick-idea suggestions. Playback, symbolic compose, chord progressions/alternatives, piano-roll editing, saved arrangements, and MIDI export work without a key.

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
OPENROUTER_API_KEY=
OPENROUTER_DEFAULT_MODEL=minimax/minimax-m3.1-flash
OPENROUTER_SUGGESTIONS_MODEL=openrouter/free
OPENROUTER_SUGGESTIONS_FALLBACK_MODEL=deepseek/deepseek-v4.1-flash
OPENROUTER_JEV_MODEL=typesafe/jev-latest
OPENROUTER_JEV_ENABLED=true
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_DECISIONS_URL=https://openrouter.ai/api/alpha/decisions
OPENROUTER_TIMEOUT_SECONDS=45
OPENROUTER_MELODY_BEST_OF_N=2
OPENROUTER_MELODY_REASONING_EFFORT=low
```

### 3. Run the App

Start both the FastAPI backend (`http://127.0.0.1:8000`) and Vite dev server (`http://localhost:5173`):

```bash
uv run scripts/dev.py
```

Open **http://localhost:5173** in your browser.

<details>
<summary>Server, verification, and dev tooling commands</summary>

```bash
# Background server management
uv run scripts/dev.py start    # Start backend + frontend in background
uv run scripts/dev.py status   # Show running PIDs and URLs
uv run scripts/dev.py stop     # Stop both background servers

# Full verification suite (Ruff format/lint, Pyright, Pytest, Vitest, TypeScript, ESLint, Vite build)
uv run scripts/check.py

# Auto-format & lint fixes
uv run scripts/fix.py

# Install pre-push git hook (runs scripts/check.py before push)
uv --directory backend run --locked pre-commit install
```

</details>

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 5.9, Vite 8, Tailwind CSS v4, `lucide-react` |
| **Audio Engine** | Web Audio API, [`smplr`](https://github.com/danigb/smplr) (MusyngKite SoundFonts), custom beat-indexed scheduler & sampled ADSR drum engine |
| **Backend** | Python 3.12+, FastAPI, Uvicorn, Pydantic, `httpx`, `python-dotenv` |
| **Music & MIDI** | `mido` (MIDI compilation & parsing), `pychord` (harmonic parsing & voicings) |
| **AI Composition** | OpenRouter Chat Completions, Best-of-N melody compiler, music critic, Jev routing (`typesafe/jev-latest`) |
| **Tooling & QA** | `uv`, `ruff`, `pyright`, `pytest` / `pytest-cov`, `vitest`, `eslint` |

---

## Project Structure

```text
Bar1/
├── backend/
│   ├── pyproject.toml                  # Dependencies, Ruff, Pyright, and Pytest config
│   ├── src/bar1_backend/
│   │   ├── main.py                     # FastAPI routes (/api/config, /api/chords/*, /api/tracks/*, /api/starter-groove, /api/arrangements/*, /api/export/*)
│   │   ├── catalog.py                  # 14 curated GM instruments, model presets, key modes, quick ideas
│   │   ├── genres.py / genre_blueprints.py  # 13 genre packs, progression templates, few-shot blueprints
│   │   ├── chord_engine.py             # Progression library, bar alternatives, re-spice, AI assist & chord detection
│   │   ├── symbolic.py                 # Voice-led symbolic generators (chords, pad, bass, arp)
│   │   ├── critic.py / melody_compiler.py  # Music critic scoring & Best-of-N melody compiler
│   │   ├── arrangement.py / groove.py / theory.py  # Shared harmonic context, swing, humanization & pitch transforms
│   │   ├── midi_compiler.py / references.py  # MIDI compilation & 55 built-in / uploaded reference analyzers
│   │   ├── starter.py / reference_starters.py  # Genre starter groove & reference-guided arrangement builders
│   │   ├── openrouter.py / jev.py      # OpenRouter & Jev routing clients
│   │   └── arrangements.py / schemas.py  # Saved arrangement JSON persistence & Pydantic schemas
│   └── tests/                          # Pytest backend test suite
├── frontend/
│   ├── package.json                    # React, Vite, Tailwind, smplr, Vitest, ESLint config
│   ├── public/drums/                   # Sampled drum kits (one-shot WAV assets)
│   └── src/
│       ├── App.tsx                     # Top-level studio shell & layout composition
│       ├── api/client.ts               # Typed REST & MIDI blob client
│       ├── audio/                      # SoundFont engine, indexed scheduler, 60 FPS playheadStore, ADSR DrumEngine
│       ├── components/                 # Toolbar, ChannelRack, ChannelRow, NoteStrip, PianoRoll, ChordDrawer, ComposerDock, dialogs & knobs
│       ├── music/                      # Chord parsing, scales, quantize, barLocks, trackRoles, pitch & piano-roll ops
│       ├── state/                      # useLoopStore + domain hooks (transport, chord studio, track ops, arrangements, shortcuts, toast)
│       └── utils/                      # DOM and error helpers
├── scripts/
│   ├── dev.py                          # Unified dev server launcher
│   ├── check.py                        # Full backend + frontend QA runner
│   ├── fix.py                          # Auto-formatter & lint fixer
│   ├── build_drum_kits.py              # Sampled drum kit asset builder
│   └── eval_composition.py             # Composition quality evaluation harness
└── docs/assets/                        # Adaptive SVG logos & studio screenshot
```
