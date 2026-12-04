# Bar1 Rename Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebrand the entire project from **BarOne** (`barone` / `barone_backend`) to **Bar1** (`bar1` / `bar1_backend`), including UI branding, API metadata, package names, docs, media asset filenames, and GitHub repository (`r3k4ce/Bar1`), while leaving the local directory `/home/adrian/Development/BarOne` unchanged.

**Architecture:** Execute the rename in four verifiable layers: backend package & API (`bar1_backend`), frontend UI & `localStorage` migration (`bar1-frontend`), repo tooling/docs/media asset filenames (`scripts/dev.py`, `README.md`, `docs/assets/bar1-*`) verified by `uv run scripts/check.py`, and finally renaming the GitHub repo via `gh`, updating `origin`, and pushing `main`.

**Tech Stack:** Python 3.12 (`uv`, FastAPI, Ruff, Pyright, Pytest), TypeScript / React 19 / Vite (`npm`, Vitest, ESLint), GitHub CLI (`gh`).

**Spec:** [2026-12-03-bar1-rename-design.md](file:///home/adrian/Development/BarOne/docs/superpowers/specs/2026-12-03-bar1-rename-design.md)

## Global Constraints

- Header wordmark: `BAR` + orange `1` (`BAR1`) in `frontend/src/components/Toolbar.tsx`.
- Browser `<title>`: `Bar1 — MIDI Idea Studio` in `frontend/index.html`.
- API & export identifiers: `bar1` (`__init__.py`, `/api/health`), `Bar1` (`FastAPI(title="Bar1")`, OpenRouter `X-Title`), `bar1-<key>-<bpm>bpm.mid` (MIDI export), `bar1:loop:v1` (`STORAGE_KEY` with ordered fallback from `barone:loop:v1` then `midi-comp:loop:v1`), `bar1-${settings.bpm}bpm.mid` (frontend export fallback).
- Package & module names: `bar1-backend` / `bar1_backend`, `bar1-frontend`.
- Media asset filenames: `docs/assets/bar1-demo.gif`, `docs/assets/bar1-demo.mp4`, `docs/assets/bar1-studio.png` (keep existing recorded media contents without re-recording).
- Do NOT rename `/home/adrian/Development/BarOne`, `--mc-*` / `.mc-*` CSS tokens, `saved_arrangements/`, or historical `docs/superpowers/` specs/plans.
- `uv run scripts/check.py` must pass before renaming the GitHub repository or pushing `main`.

## Review Focus

- Existing browser `localStorage` stored under `"barone:loop:v1"` or `"midi-comp:loop:v1"` must migrate seamlessly to `"bar1:loop:v1"` with precedence `"bar1:loop:v1"` > `"barone:loop:v1"` > `"midi-comp:loop:v1"`, and corrupt legacy JSON must fall back to defaults without throwing (Task 2).
- When `Content-Disposition` is absent on full-loop MIDI download, `downloadLoopMidi` must fall back to `bar1-${settings.bpm}bpm.mid` (Task 2).
- `backend/tests/test_api.py` monkeypatch target strings (`"bar1_backend.main._get_reference_library"`, `"bar1_backend.main._get_arrangement_library"`) must match the renamed package (Task 1).
- `scripts/dev.py` must point uvicorn at `bar1_backend.main:app` and use `/tmp/bar1-*` state/log paths so dev server management keeps working (Task 3).
- `README.md` links to `docs/assets/bar1-demo.gif`, `docs/assets/bar1-demo.mp4`, and `docs/assets/bar1-studio.png` must match the renamed asset paths on disk, and `README.md` project structure must keep `BarOne/` or generic root note accurate without moving `/home/adrian/Development/BarOne` (Task 3).

---

### Task 1: Rename Backend Package, API Branding, and Tests (`bar1_backend`)

**Files:**
- Modify: `backend/pyproject.toml`, `backend/uv.lock`
- Move: `backend/src/barone_backend/` → `backend/src/bar1_backend/`
- Modify: `backend/src/bar1_backend/__init__.py`, `main.py`, `jev.py`, `openrouter.py`, `arrangements.py`, `genres.py`, `groove.py`, `midi_compiler.py`, `prompts.py`, `references.py`, `schemas.py`, `theory.py`
- Modify: `backend/tests/test_health.py`, `test_api.py`, `test_arrangements.py`, `test_genres_and_groove.py`, `test_jev.py`, `test_midi_compiler.py`, `test_openrouter.py`, `test_references.py`, `test_theory.py`

**Interfaces:**
- Produces: Python package `bar1_backend` (`bar1_backend.main:app`, `bar1_backend.project_name() -> "bar1"`), `/api/health` returning `{"status": "ok", "project": "bar1"}`, `/api/export/midi` returning `bar1-{key_slug}-{bpm}bpm.mid`, and OpenRouter `X-Title: "Bar1"`.

- [ ] **Step 1: Write failing tests for the renamed backend health, title, and export filename contract**

Update `backend/tests/test_health.py` and `backend/tests/test_api.py`:
- In `test_health.py`: import from `bar1_backend`, assert `project_name() == "bar1"`, `app.title == "Bar1"`, and `health() == {"status": "ok", "project": "bar1"}`.
- In `test_api.py`: assert `"bar1-a-minor-118bpm.mid" in res_full.headers["content-disposition"]`.

- [ ] **Step 2: Run targeted pytest to verify it fails**

Run: `uv --directory backend run pytest tests/test_health.py tests/test_api.py -k "health or midi" -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'bar1_backend'` or assertion mismatch).

- [ ] **Step 3: Move `backend/src/barone_backend` → `backend/src/bar1_backend`, update `pyproject.toml`, imports, identifiers, and lockfile**

- `git mv backend/src/barone_backend backend/src/bar1_backend`
- Update `backend/pyproject.toml`: `name = "bar1-backend"`, script `bar1-backend = "bar1_backend:main"`
- Update all `barone_backend` imports and monkeypatch strings (`"bar1_backend.main._get_reference_library"`, `"bar1_backend.main._get_arrangement_library"`) across `backend/src/bar1_backend/*.py` and `backend/tests/*.py`
- Update `__init__.py` (`return "bar1"`), `main.py` (module docstring `"""FastAPI entrypoint for Bar1 backend."""`, `app = FastAPI(title="Bar1")`, `health()` `"bar1"`, `filename = f"bar1-{key_slug}-{request.settings.bpm}bpm.mid"`), `jev.py` (`"X-Title": "Bar1"`), `openrouter.py` (`"X-Title": "Bar1"`)
- Run `uv --directory backend sync --dev` to regenerate `backend/uv.lock` and editable metadata.

- [ ] **Step 4: Run full backend checks to verify pass**

Run: `uv --directory backend run ruff format --check . && uv --directory backend run ruff check . && uv --directory backend run pyright && uv --directory backend run pytest`
Expected: PASS across formatting, lint, types, and all backend tests.

- [ ] **Step 5: Commit**

```bash
git add backend/
git commit -m "refactor(backend): rename package and API metadata to bar1"
```

---

### Task 2: Rename Frontend Branding, MIDI Fallback Filename, and `localStorage` Migration

**Files:**
- Modify: `frontend/index.html`, `frontend/package.json`, `frontend/package-lock.json`
- Modify: `frontend/src/components/Toolbar.tsx`, `frontend/src/components/Toolbar.test.tsx`
- Modify: `frontend/src/api/client.ts`, `frontend/src/api/client.test.ts`
- Modify: `frontend/src/state/useLoopStore.ts`, `frontend/src/state/useLoopStore.test.ts`

**Interfaces:**
- Consumes: `bar1-{key}-{bpm}bpm.mid` from Task 1 `/api/export/midi`.
- Produces: `STORAGE_KEY = "bar1:loop:v1"` (reading fallback `"barone:loop:v1"` then `"midi-comp:loop:v1"` when `"bar1:loop:v1"` is absent), `<h1 ...>BAR<span ...>1</span></h1>`, `<title>Bar1 — MIDI Idea Studio</title>`, and `bar1-${settings.bpm}bpm.mid` fallback filename.

- [ ] **Step 1: Write failing tests for header wordmark, MIDI fallback filename, and `localStorage` migration**

- In `frontend/src/components/Toolbar.test.tsx`: assert `screen.getByRole("heading", { level: 1 })` has text content `"BAR1"`.
- In `frontend/src/api/client.test.ts`: assert `downloadLoopMidi` uses `bar1-120bpm.mid` when `Content-Disposition` is missing.
- In `frontend/src/state/useLoopStore.test.ts`:
  - Assert `STORAGE_KEY === "bar1:loop:v1"`.
  - Verify `"barone:loop:v1"` migrates to `"bar1:loop:v1"` when `"bar1:loop:v1"` is absent, and `"midi-comp:loop:v1"` still migrates when both `"bar1:loop:v1"` and `"barone:loop:v1"` are absent.
  - Verify precedence `"bar1:loop:v1"` > `"barone:loop:v1"` > `"midi-comp:loop:v1"`, and corrupt legacy JSON falls back safely to defaults.

- [ ] **Step 2: Run targeted Vitest suites to verify they fail**

Run: `npm --prefix frontend run test -- src/components/Toolbar.test.tsx src/api/client.test.ts src/state/useLoopStore.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement frontend branding, `localStorage` migration, package name, and lockfile**

- Update `frontend/index.html` `<title>` to `Bar1 — MIDI Idea Studio`
- Update `frontend/src/components/Toolbar.tsx` wordmark to `BAR<span className="text-[var(--mc-orange)]">1</span>`
- Update `frontend/src/api/client.ts` fallback filename to `` `bar1-${settings.bpm}bpm.mid` ``
- Update `frontend/src/state/useLoopStore.ts` to `STORAGE_KEY = "bar1:loop:v1"`, `LEGACY_STORAGE_KEYS = ["barone:loop:v1", "midi-comp:loop:v1"] as const`, checking `STORAGE_KEY` first and then `LEGACY_STORAGE_KEYS` in order
- Update `frontend/package.json` `"name": "bar1-frontend"` and run `npm --prefix frontend install --package-lock-only`

- [ ] **Step 4: Run full frontend checks and build**

Run: `npm --prefix frontend run test && npm --prefix frontend run typecheck && npm --prefix frontend run lint && npm --prefix frontend run build`
Expected: PASS across tests, TypeScript, ESLint, and Vite build.

- [ ] **Step 5: Commit**

```bash
git add frontend/index.html frontend/package.json frontend/package-lock.json frontend/src/
git commit -m "feat(frontend): rebrand UI, export fallback, and storage key to Bar1"
```

---

### Task 3: Update Dev Scripts, Documentation, Media Asset Filenames, and Run Full Project Check

**Files:**
- Modify: `scripts/dev.py`
- Modify: `README.md`
- Move: `docs/assets/barone-demo.gif` → `docs/assets/bar1-demo.gif`, `docs/assets/barone-demo.mp4` → `docs/assets/bar1-demo.mp4`, `docs/assets/barone-studio.png` → `docs/assets/bar1-studio.png`

**Interfaces:**
- Consumes: `bar1_backend.main:app` from Task 1.
- Produces: `scripts/dev.py` launching `bar1_backend.main:app` with `/tmp/bar1-*` state/log paths and `Bar1` CLI output, plus updated `README.md` and `docs/assets/bar1-*` files.

- [ ] **Step 1: Rename `docs/assets/barone-*` and update `scripts/dev.py` and `README.md`**

- `git mv docs/assets/barone-demo.gif docs/assets/bar1-demo.gif`
- `git mv docs/assets/barone-demo.mp4 docs/assets/bar1-demo.mp4`
- `git mv docs/assets/barone-studio.png docs/assets/bar1-studio.png`
- In `scripts/dev.py`: update docstring, CLI description, status messages (`Bar1`), uvicorn target (`bar1_backend.main:app`), and `/tmp/bar1-{dev|backend|frontend}-{_REPO_HASH}.{json|log}`.
- In `README.md`: update `# BAR<span style="color:#ff9e2c">1</span>`, `What Bar1 Does` / `Bar1`, `docs/assets/bar1-*` links/alt text, `uv --directory backend run uvicorn bar1_backend.main:app --reload`, and `backend/src/bar1_backend/` + `Bar1/` in project structure.

- [ ] **Step 2: Verify `scripts/dev.py`, grep for stray references, and run full `scripts/check.py`**

Run:
- `uv run scripts/dev.py --help`
- `uv run scripts/dev.py status`
- `git grep -ni "barone" -- ':!docs/superpowers'`
  Expected: Only `barone:loop:v1` legacy migration key (and its test) in `frontend/src/state/useLoopStore*`.
- `uv run scripts/check.py`
  Expected: All 8 backend + frontend checks pass.

- [ ] **Step 3: Commit**

```bash
git add scripts/dev.py README.md docs/assets/ docs/superpowers/
git commit -m "chore: update dev script, docs, and media filenames for Bar1"
```

---

### Task 4: Rename GitHub Repository, Update `origin`, and Push `main`

**Files:**
- Git remote `origin`: `https://github.com/r3k4ce/BarOne.git` → `https://github.com/r3k4ce/Bar1.git`
- Local folder `/home/adrian/Development/BarOne`: **unchanged**

- [ ] **Step 1: Rename GitHub repository, update `origin` remote, and push `main`**

Run (outside sandbox, with GitHub CLI auth and network):
```bash
gh repo rename Bar1 --yes
git remote set-url origin https://github.com/r3k4ce/Bar1.git
git push -u origin main
```
Expected: Remote `origin` points to `https://github.com/r3k4ce/Bar1.git`, `main` is up to date on GitHub, and `/home/adrian/Development/BarOne` remains at its original path with a clean working tree.
