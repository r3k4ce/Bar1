# Bar1 — Project & App Rename Design

Date: 2026-12-03
Status: Approved

## Intent and why

Rebrand **BarOne** (`barone`) to **Bar1** (`bar1`) everywhere across the application UI, exported MIDI filenames, backend/frontend packages, documentation, media asset filenames, and GitHub repository (`r3k4ce/Bar1`), while keeping the local workspace folder `/home/adrian/Development/BarOne` unchanged.

## Goals

- Replace all user-facing `BarOne` / `barone` branding with **Bar1** (`BAR` + orange `1` in the studio header, `Bar1 — MIDI Idea Studio` in `<title>`, `bar1-*.mid` exports, OpenRouter `X-Title: Bar1`, FastAPI title `Bar1`, and `/api/health` project name `"bar1"`).
- Perform a full package/module rename (`bar1-backend` / `bar1_backend` and `bar1-frontend`), including `README.md`, `docs/assets/bar1-*` asset filenames, `scripts/dev.py`, tests, and lockfiles (`uv.lock`, `package-lock.json`).
- Preserve active browser session state by migrating `barone:loop:v1` (and legacy `midi-comp:loop:v1`) → `bar1:loop:v1` on first load.
- Rename the GitHub repository (`r3k4ce/BarOne` → `r3k4ce/Bar1`), update the `origin` remote, and push `main` while leaving `/home/adrian/Development/BarOne` untouched.

## Non-goals & anti-goals

- **Non-goals:** Changing audio/MIDI behavior, re-recording the demo media pixels (`bar1-demo.{gif,mp4}`, `bar1-studio.png`), renaming `/home/adrian/Development/BarOne`, rewriting historical `docs/superpowers/` specs/plans, or renaming internal CSS tokens (`--mc-*` / `.mc-*`) or `saved_arrangements/` user data.
- **Anti-goals:** Leaving half-renamed package imports, broken test monkeypatch paths, stale lockfiles, or silently wiping a user's `localStorage` loop state.

## Constraints

- Existing test suites, linters, typecheckers, and builds (`uv run scripts/check.py`) must pass after the codebase rename.
- GitHub rename (`gh repo rename`) and `git push` require running outside the workspace sandbox with GitHub CLI authentication.

## Approaches considered

1. **Full codebase + GitHub rename, keep local folder (Chosen):** Rename user-facing brand, docs, asset filenames, scripts, `bar1-frontend`, `bar1-backend`, `backend/src/bar1_backend/`, `localStorage` key (with migration), and GitHub repository (`r3k4ce/Bar1`). Leaves zero lingering `barone` package identifiers.
2. **Brand-only rename:** Rename UI, exports, API metadata, README, and GitHub while leaving `barone_backend` and `barone-frontend` intact. Rejected because partial renames leave inconsistent package names across the codebase.

## Calls made on your behalf

- **Header wordmark:** `BAR` + orange `1` (`BAR1`).
- **Browser `<title>`:** `Bar1 — MIDI Idea Studio`.
- **Identifiers:** `bar1` (`__init__.py`, `/api/health`), `Bar1` (`FastAPI(title="Bar1")`, OpenRouter `X-Title`), `bar1-<key>-<bpm>bpm.mid` (MIDI export), `bar1:loop:v1` (`STORAGE_KEY`, falling back to `barone:loop:v1` then `midi-comp:loop:v1`), `bar1-backend` / `bar1_backend`, `bar1-frontend`.
- **Media assets:** Rename `docs/assets/barone-*` → `docs/assets/bar1-*` without re-recording the media contents.
- **Left unchanged:** Local directory `/home/adrian/Development/BarOne`, internal CSS variable/class prefixes (`--mc-*`, `.mc-*`), `saved_arrangements/`, and archival `docs/superpowers/` specs/plans.
