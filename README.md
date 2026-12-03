# midi-comp

## Setup

    uv --directory backend sync --dev
    npm --prefix frontend install

Copy .env.example to .env only when real secrets are needed. Never commit .env.

Dependencies are pinned to exact versions. To upgrade one, change its version
in backend/pyproject.toml (then run uv lock) or frontend/package.json (then run
npm install), and run the checks.

## Commands

Backend source lives in backend/src/midi_comp_backend/. Frontend source lives in frontend/src/.

    uv run scripts/dev.py          # Start backend + frontend (Ctrl+C stops both)
    uv run scripts/dev.py start    # Start both in background
    uv run scripts/dev.py stop     # Stop background servers
    uv run scripts/dev.py status   # Check background server status
    uv run scripts/check.py
    uv run scripts/fix.py
    uv --directory backend run uvicorn midi_comp_backend.main:app --reload
    npm --prefix frontend run dev
