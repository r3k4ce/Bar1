# BarOne Rename Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebrand the entire project from `MIDI_Comp` (`midi-comp` / `midi_comp_backend`) to **BarOne** (`barone` / `barone_backend`), including UI branding, API metadata, package names, docs, GitHub repository, and local workspace directory.

**Architecture:** Execute the codebase rename in three verifiable layers—backend package & API (`barone_backend`), frontend UI & `localStorage` migration (`barone-frontend`), and repo tooling/docs (`scripts/dev.py`, `README.md`)—before running the full repository check suite (`scripts/check.py`), renaming the GitHub repo via `gh`, pushing `main`, and moving the local folder last.

**Tech Stack:** Python 3.12 (`uv`, FastAPI, Ruff, Pyright, Pytest), TypeScript / React 19 / Vite (`npm`, Vitest, ESLint), GitHub CLI (`gh`).

**Spec:** [2026-12-02-barone-rename-design.md](file:///home/adrian/Development/MIDI_Comp/docs/superpowers/specs/2026-12-02-barone-rename-design.md)

## Global Constraints

- Header wordmark: `BAR` + orange `ONE` in `Toolbar.tsx`.
- Browser `<title>`: `BarOne — MIDI Idea Studio`.
- API & export identifiers: `barone` (`__init__.py`, `/api/health`), `BarOne` (`FastAPI(title="BarOne")`, OpenRouter `X-Title`), `barone-<key>-<bpm>bpm.mid` (MIDI export), `barone:loop:v1` (`STORAGE_KEY` with fallback read from `midi-comp:loop:v1`).
- Package & module names: `barone-backend` / `barone_backend`, `barone-frontend`.
- Do not modify `--mc-*` / `.mc-*` CSS tokens, `saved_arrangements/`, or historical `docs/superpowers/` specs/plans.
- `uv run scripts/check.py` must pass before pushing or moving the local folder.

## Review Focus

- Existing browser `localStorage` stored under `"midi-comp:loop:v1"` must migrate seamlessly to `"barone:loop:v1"` without losing tracks or settings, and corrupt legacy JSON must fall back to defaults without throwing (Task 2).
- If both `"barone:loop:v1"` and `"midi-comp:loop:v1"` exist, `"barone:loop:v1"` must take precedence (Task 2).
- When `Content-Disposition` is absent on full-loop MIDI download, `downloadLoopMidi` must fall back to `barone-${settings.bpm}bpm.mid` (Task 2).
- `backend/tests/test_api.py` monkeypatch target strings (`"barone_backend.main._get_reference_library"`, `"barone_backend.main._get_arrangement_library"`) must match the renamed package (Task 1).
- `scripts/dev.py` must point uvicorn at `barone_backend.main:app` and use `/tmp/barone-*` state/log paths so dev server management keeps working (Task 3).

---

### Task 1: Rename Backend Package, API Branding, and Tests (`barone_backend`)

**Files:**
- Modify: `backend/pyproject.toml`, `backend/uv.lock`
- Move: `backend/src/midi_comp_backend/` → `backend/src/barone_backend/`
- Modify: `backend/src/barone_backend/__init__.py`, `main.py`, `jev.py`, `openrouter.py`, `arrangements.py`, `catalog.py`, `genres.py`, `groove.py`, `midi_compiler.py`, `prompts.py`, `references.py`, `schemas.py`, `theory.py`
- Modify: `backend/tests/test_health.py`, `test_api.py`, `test_arrangements.py`, `test_genres_and_groove.py`, `test_jev.py`, `test_midi_compiler.py`, `test_openrouter.py`, `test_references.py`, `test_theory.py`

**Interfaces:**
- Produces: Python package `barone_backend` (`barone_backend.main:app`, `barone_backend.project_name() -> "barone"`), `/api/health` returning `{"status": "ok", "project": "barone"}`, `/api/export/midi` returning `barone-{key_slug}-{bpm}bpm.mid`, and OpenRouter `X-Title: "BarOne"`.

- [ ] **Step 1: Write failing tests for the renamed backend health, title, export filename, and `X-Title` contract**

Update `backend/tests/test_health.py` and `backend/tests/test_api.py` to assert:
- `barone_backend.main.health() == {"status": "ok", "project": "barone"}` and `app.title == "BarOne"`
- `assert "barone-a-minor-118bpm.mid" in res_full.headers["content-disposition"]`

- [ ] **Step 2: Run targeted pytest to verify it fails**

Run: `uv --directory backend run pytest tests/test_health.py tests/test_api.py -k "health or midi" -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'barone_backend'` or assertion mismatch).

- [ ] **Step 3: Move `backend/src/midi_comp_backend` → `backend/src/barone_backend`, update `pyproject.toml`, imports, identifiers, and lockfile**

- `git mv backend/src/midi_comp_backend backend/src/barone_backend`
- Update `backend/pyproject.toml`: `name = "barone-backend"`, script `barone-backend = "barone_backend:main"`
- Update all `midi_comp_backend` imports and string monkeypatch targets (`_get_reference_library`, `_get_arrangement_library`) in `backend/src/barone_backend/*.py` and `backend/tests/*.py`
- Update `__init__.py` (`"barone"`), `main.py` (docstring, `FastAPI(title="BarOne")`, `/api/health` `"barone"`, `filename = f"barone-{key_slug}-{request.settings.bpm}bpm.mid"`), `jev.py` (`"X-Title": "BarOne"`), `openrouter.py` (`"X-Title": "BarOne"`)
- Run `uv --directory backend sync --dev` to update `backend/uv.lock` and editable package metadata.

- [ ] **Step 4: Run full backend checks to verify pass**

Run: `uv --directory backend run ruff format --check . && uv --directory backend run ruff check . && uv --directory backend run pyright && uv --directory backend run pytest`
Expected: PASS across formatting, lint, types, and all backend tests.

- [ ] **Step 5: Commit**

```bash
git add backend/
git commit -m "refactor(backend): rename package and API metadata to barone"
```

---

### Task 2: Rename Frontend Branding, MIDI Fallback Filename, and `localStorage` Migration

**Files:**
- Modify: `frontend/index.html`, `frontend/package.json`, `frontend/package-lock.json`
- Modify: `frontend/src/components/Toolbar.tsx`, `frontend/src/components/Toolbar.test.tsx`
- Modify: `frontend/src/api/client.ts`, `frontend/src/api/client.test.ts`
- Modify: `frontend/src/state/useLoopStore.ts`, `frontend/src/state/useLoopStore.test.ts`

**Interfaces:**
- Consumes: `barone-{key}-{bpm}bpm.mid` from Task 1 `/api/export/midi`.
- Produces: `STORAGE_KEY = "barone:loop:v1"` (migrating from `"midi-comp:loop:v1"` when `"barone:loop:v1"` is absent), `<h1 ...>BAR<span ...>ONE</span></h1>`, `<title>BarOne — MIDI Idea Studio</title>`, and `barone-${settings.bpm}bpm.mid` fallback filename.

- [ ] **Step 1: Write failing tests for header wordmark, MIDI fallback filename, and `localStorage` migration**

- In `frontend/src/components/Toolbar.test.tsx`: assert `screen.getByRole("heading", { level: 1 })` has text content `"BARONE"`.
- In `frontend/src/api/client.test.ts`: add test verifying `downloadLoopMidi` uses `barone-120bpm.mid` when `Content-Disposition` is missing.
- In `frontend/src/state/useLoopStore.test.ts`: assert `STORAGE_KEY === "barone:loop:v1"`, verify legacy `"midi-comp:loop:v1"` state loads when `"barone:loop:v1"` is unset (and `"barone:loop:v1"` wins when both are set), and verify invalid legacy JSON falls back safely to defaults.

- [ ] **Step 2: Run targeted Vitest suites to verify they fail**

Run: `npm --prefix frontend run test -- src/components/Toolbar.test.tsx src/api/client.test.ts src/state/useLoopStore.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement frontend branding, `localStorage` migration, package name, and lockfile**

- Update `frontend/index.html` `<title>` to `BarOne — MIDI Idea Studio`
- Update `frontend/src/components/Toolbar.tsx` wordmark to `BAR<span className="text-[var(--mc-orange)]">ONE</span>`
- Update `frontend/src/api/client.ts` fallback filename to `` `barone-${settings.bpm}bpm.mid` ``
- Update `frontend/src/state/useLoopStore.ts` to `STORAGE_KEY = "barone:loop:v1"`, `LEGACY_STORAGE_KEY = "midi-comp:loop:v1"`, and read `LEGACY_STORAGE_KEY` if `STORAGE_KEY` is missing
- Update `frontend/package.json` `"name": "barone-frontend"` and run `npm --prefix frontend install --package-lock-only`

- [ ] **Step 4: Run full frontend checks and build**

Run: `npm --prefix frontend run test && npm --prefix frontend run typecheck && npm --prefix frontend run lint && npm --prefix frontend run build`
Expected: PASS across tests, TypeScript, ESLint, and Vite build.

- [ ] **Step 5: Commit**

```bash
git add frontend/index.html frontend/package.json frontend/package-lock.json frontend/src/
git commit -m "feat(frontend): rebrand UI, export fallback, and storage key to BarOne"
```

---

### Task 3: Update Dev Scripts, Documentation, and Run Full Project Check

**Files:**
- Modify: `scripts/dev.py`
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-12-02-barone-rename-design.md` (mark `Status: Approved` if still pending)

**Interfaces:**
- Consumes: `barone_backend.main:app` from Task 1.
- Produces: `scripts/dev.py` launching `barone_backend.main:app` with `/tmp/barone-*` state/log paths and `BarOne` CLI output, plus updated `README.md`.

- [ ] **Step 1: Update `scripts/dev.py` and `README.md`**

- In `scripts/dev.py`: update docstring, CLI description, status messages (`BarOne`), uvicorn target (`barone_backend.main:app`), and `/tmp/barone-{dev|backend|frontend}-{_REPO_HASH}.{json|log}`.
- In `README.md`: update `# BarOne`, `backend/src/barone_backend/`, and `uv --directory backend run uvicorn barone_backend.main:app --reload`.

- [ ] **Step 2: Verify `scripts/dev.py`, grep for any stray references, and run full `scripts/check.py`**

Run:
- `uv run scripts/dev.py --help`
- `uv run scripts/dev.py status`
- `grep -rnEi "midi[_ -]?comp" . --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.venv --exclude-dir=__pycache__ --exclude-dir=.superpowers --exclude-dir=dist --exclude-dir=.ruff_cache --exclude-dir=.pytest_cache --exclude-dir=.mypy_cache --exclude-dir=docs --exclude-dir=coverage --exclude=coverage.xml --exclude=uv.lock --exclude=package-lock.json`
  Expected: Only `LEGACY_STORAGE_KEY = "midi-comp:loop:v1"` (and its test) in `frontend/src/state/useLoopStore*`.
- `uv run scripts/check.py`
  Expected: All 8 backend + frontend checks pass.

- [ ] **Step 3: Commit**

```bash
git add scripts/dev.py README.md docs/superpowers/
git commit -m "chore: update dev script, docs, and specs/plans for BarOne"
```

---

### Task 4: Rename GitHub Repository, Push, and Move Local Directory

**Files:**
- Git remote `origin`: `https://github.com/r3k4ce/MIDI_Comp.git` → `https://github.com/r3k4ce/BarOne.git`
- Local folder: `/home/adrian/Development/MIDI_Comp` → `/home/adrian/Development/BarOne`

- [ ] **Step 1: Rename GitHub repository and update `origin` remote**

Run (outside sandbox, with network):
```bash
gh repo rename BarOne --yes
git remote set-url origin https://github.com/r3k4ce/BarOne.git
git push -u origin main
```
Expected: Remote `origin` points to `https://github.com/r3k4ce/BarOne.git` and `main` is up to date on GitHub.

- [ ] **Step 2: Move local project folder**

Run (outside sandbox as the final command):
```bash
mv /home/adrian/Development/MIDI_Comp /home/adrian/Development/BarOne
```
Expected: `/home/adrian/Development/BarOne` exists with clean `git status`. Remind the user to reopen `/home/adrian/Development/BarOne` in their editor.
