# Repository Guidelines

Bar1 is a monorepo with a FastAPI Python backend in `backend/` and a React + TypeScript + Vite frontend in `frontend/`.

## Toolchain Versions

- **Backend**: Python `3.12` (pinned in `backend/.python-version`) managed with [`uv`](https://docs.astral.sh/uv/).
- **Frontend**: Node.js `24` in CI (`>=22.13.0` in `frontend/package.json`) with `npm`.

## CI Verification Commands

GitHub Actions (`.github/workflows/ci.yml`) runs `backend` and `frontend` checks in parallel. Run the same commands locally before pushing.

### Backend (`backend/`)

Run from the `backend/` directory so `uv` reads `backend/.python-version` and `backend/pyproject.toml`:

```bash
cd backend
uv python install
uv sync --locked --dev

# Formatting (Ruff)
uv run --locked ruff format --check .

# Linting (Ruff)
uv run --locked ruff check .

# Static typechecking (Pyright)
uv run --locked pyright

# Test suite and coverage (Pytest, fail_under = 80%)
uv run --locked pytest
```

### Frontend (`frontend/`)

Run from the `frontend/` directory using the scripts in `frontend/package.json`:

```bash
cd frontend
npm ci

# Unit tests with coverage (vitest run --coverage)
npm run test

# TypeScript typecheck (tsc --noEmit)
npm run typecheck

# Linting (eslint .)
npm run lint

# Production build (tsc -b && vite build)
npm run build
```

### Combined Local Helpers

From the repository root:

```bash
# Run all backend and frontend checks sequentially
uv run scripts/check.py

# Auto-format and apply lint fixes
uv run scripts/fix.py
```
