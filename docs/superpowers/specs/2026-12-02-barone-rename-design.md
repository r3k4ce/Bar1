# BarOne — Project & App Rename Design

Date: 2026-12-02
Status: Approved

## Intent and why

Rebrand `MIDI_Comp` (`midi-comp`) to **BarOne** everywhere—inside the UI, exported MIDI filenames, backend/frontend packages, documentation, GitHub repository, and local project directory—to position the app as a fast, beat-block-busting MIDI idea sketchpad for DAW producers.

## Goals

- Replace all user-facing `MIDI_Comp` / `midi-comp` branding with **BarOne** (`BARONE` in the studio header, `BarOne — MIDI Idea Studio` in `<title>`, `barone-*.mid` exports, OpenRouter `X-Title: BarOne`, FastAPI title and `/api/health` project name).
- Perform a full package/module rename (`barone-backend` / `barone_backend` and `barone-frontend`), including `README.md`, `scripts/dev.py`, tests, and lockfiles (`uv.lock`, `package-lock.json`).
- Preserve any active browser session state by migrating `midi-comp:loop:v1` → `barone:loop:v1` on first load.
- Rename the GitHub repository (`r3k4ce/MIDI_Comp` → `r3k4ce/BarOne`), update the `origin` remote, push `main`, and move `/home/adrian/Development/MIDI_Comp` → `/home/adrian/Development/BarOne` as the final step.

## Non-goals & anti-goals

- **Non-goals:** Changing audio/MIDI behavior, redesigning UI layout beyond the header wordmark, rewriting historical `docs/superpowers/` specs/plans, or renaming internal CSS tokens (`--mc-*` / `.mc-*`) or `saved_arrangements/` user data.
- **Anti-goals:** Leaving half-renamed package imports, broken test monkeypatch paths, stale lockfiles, or silently wiping a user's `localStorage` loop state.

## Constraints

- Existing test suites, linters, typecheckers, and builds (`uv run scripts/check.py`) must pass after the codebase rename.
- GitHub rename (`gh repo rename`) and renaming the parent folder `/home/adrian/Development/MIDI_Comp` require running outside the workspace sandbox; moving the active workspace directory must happen last after commits and checks succeed.

## Approaches considered

1. **Full rename (Chosen):** Rename user-facing brand, docs, scripts, `barone-frontend`, `barone-backend`, and `backend/src/barone_backend/` (plus `localStorage` migration). Cleanest long-term result with zero lingering `midi_comp` package names.
2. **Product & metadata rename only:** Rename UI, exports, API metadata, README, and `scripts/dev.py`, leaving `midi_comp_backend` untouched. Rejected because the goal is a complete rename anywhere the project name appears.

## Calls made on your behalf

- **Header wordmark:** `BAR` + orange `ONE` (preserving the glowing orange studio dot and accent split from `MIDI_COMP`).
- **Browser `<title>`:** `BarOne — MIDI Idea Studio`.
- **Identifiers:** `barone` (`__init__.py`, `/api/health`), `BarOne` (`FastAPI(title="BarOne")`, OpenRouter `X-Title`), `barone-<key>-<bpm>bpm.mid` (MIDI export), `barone:loop:v1` (`STORAGE_KEY`, reading `midi-comp:loop:v1` as fallback), `barone-backend` / `barone_backend`, `barone-frontend`.
- **Left unchanged:** Internal CSS variable/class prefixes (`--mc-*`, `.mc-*`) and archival `docs/superpowers/` specs/plans.

## What's left to the builder

- Apply the code, package, script, and doc renames with TDD for the `localStorage` migration and updated health/export tests.
- Run `uv run scripts/fix.py` / `uv run scripts/check.py` and rebuild `frontend/dist` if tracked/checked.
- Commit, rename the GitHub repo (`r3k4ce/BarOne`), update `origin` and push, then move `/home/adrian/Development/MIDI_Comp` → `/home/adrian/Development/BarOne` as the final step.
