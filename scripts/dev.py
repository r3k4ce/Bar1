#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Run and cleanly stop both MIDI_Comp dev servers (FastAPI backend + Vite frontend).

Usage:
    uv run scripts/dev.py          # Run both in foreground; press Ctrl+C to stop both
    uv run scripts/dev.py start    # Start both in background
    uv run scripts/dev.py stop     # Stop background servers
    uv run scripts/dev.py status   # Show whether background servers are running
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import IO

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
FRONTEND_DIR = ROOT / "frontend"

BACKEND_PORT = 8000
FRONTEND_PORT = 5173
BACKEND_URL = f"http://127.0.0.1:{BACKEND_PORT}"
FRONTEND_URL = f"http://localhost:{FRONTEND_PORT}"

_REPO_HASH = hashlib.sha256(str(ROOT).encode()).hexdigest()[:10]
STATE_FILE = Path("/tmp") / f"midi-comp-dev-{_REPO_HASH}.json"
BACKEND_LOG = Path("/tmp") / f"midi-comp-backend-{_REPO_HASH}.log"
FRONTEND_LOG = Path("/tmp") / f"midi-comp-frontend-{_REPO_HASH}.log"


def _require_bin(name: str) -> str:
    executable = shutil.which(name)
    if executable is None:
        sys.exit(f"error: '{name}' was not found on PATH")
    return executable


def _clean_env() -> dict[str, str]:
    return {key: value for key, value in os.environ.items() if key != "VIRTUAL_ENV"}


def _server_commands() -> list[tuple[str, list[str], Path]]:
    uv_bin = _require_bin("uv")
    npm_bin = _require_bin("npm")
    return [
        (
            "backend",
            [
                uv_bin,
                "run",
                "uvicorn",
                "midi_comp_backend.main:app",
                "--reload",
                "--host",
                "127.0.0.1",
                "--port",
                str(BACKEND_PORT),
            ],
            BACKEND_DIR,
        ),
        (
            "frontend",
            [
                npm_bin,
                "run",
                "dev",
                "--",
                "--port",
                str(FRONTEND_PORT),
            ],
            FRONTEND_DIR,
        ),
    ]


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    status_path = Path(f"/proc/{pid}/status")
    if status_path.is_file():
        try:
            for line in status_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("State:"):
                    return "\tZ" not in line and " Z " not in line
        except OSError:
            return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _terminate_pgroups(targets: list[tuple[str, int]], timeout: float = 5.0) -> None:
    pending: list[tuple[str, int, int]] = []
    for name, pid in targets:
        if not _pid_alive(pid):
            continue
        try:
            pgid = os.getpgid(pid)
            os.killpg(pgid, signal.SIGTERM)
            pending.append((name, pid, pgid))
        except ProcessLookupError:
            continue

    deadline = time.monotonic() + timeout
    while pending and time.monotonic() < deadline:
        pending = [(name, pid, pgid) for name, pid, pgid in pending if _pid_alive(pid)]
        if pending:
            time.sleep(0.05)

    for name, pid, pgid in pending:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(pgid, signal.SIGKILL)
            print(f"[{name}] force-killed (pid {pid})", flush=True)


def _stream_output(name: str, stream: IO[str] | None) -> None:
    if stream is None:
        return
    try:
        for line in stream:
            print(f"[{name}] {line}", end="", flush=True)
    except ValueError:
        pass


def _run_foreground() -> int:
    env = _clean_env()
    procs: list[tuple[str, subprocess.Popen[str]]] = []
    threads: list[threading.Thread] = []
    stopping = threading.Event()

    def shutdown(reason: str | None = None) -> None:
        if stopping.is_set():
            return
        stopping.set()
        if reason:
            print(f"\n{reason}", flush=True)
        print("Stopping backend and frontend servers...", flush=True)
        live = [(name, proc.pid) for name, proc in reversed(procs) if proc.poll() is None]
        _terminate_pgroups(live)
        for _name, proc in reversed(procs):
            if proc.poll() is None:
                with contextlib.suppress(subprocess.TimeoutExpired):
                    proc.wait(timeout=2.0)
        print("Both servers stopped.", flush=True)

    def handle_signal(_signum: int, _frame: object) -> None:
        shutdown("Interrupt received.")

    signal.signal(signal.SIGINT, handle_signal)
    signal.signal(signal.SIGTERM, handle_signal)

    try:
        for name, cmd, cwd in _server_commands():
            proc = subprocess.Popen(
                cmd,
                cwd=cwd,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
                start_new_session=True,
            )
            procs.append((name, proc))
            thread = threading.Thread(
                target=_stream_output,
                args=(name, proc.stdout),
                daemon=True,
            )
            thread.start()
            threads.append(thread)

        print("MIDI_Comp dev servers running:", flush=True)
        print(f"  Frontend: {FRONTEND_URL}", flush=True)
        print(f"  Backend:  {BACKEND_URL}", flush=True)
        print("Press Ctrl+C to stop both servers.\n", flush=True)

        exit_code = 0
        while not stopping.is_set():
            for name, proc in procs:
                code = proc.poll()
                if code is not None:
                    exit_code = code
                    shutdown(f"[{name}] exited unexpectedly with code {code}.")
                    break
            time.sleep(0.2)
        return exit_code
    finally:
        shutdown()
        for thread in threads:
            thread.join(timeout=1.0)


def _load_state() -> dict[str, int]:
    if not STATE_FILE.is_file():
        return {}
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return {k: int(v) for k, v in data.items() if isinstance(k, str)}
    except (OSError, ValueError, TypeError):
        pass
    return {}


def _start_background() -> int:
    existing = _load_state()
    running = {name: pid for name, pid in existing.items() if _pid_alive(pid)}
    if running:
        print("MIDI_Comp servers already running:")
        for name, pid in running.items():
            print(f"  {name}: pid {pid}")
        print(f"  Frontend: {FRONTEND_URL}")
        print(f"  Backend:  {BACKEND_URL}")
        print("Run 'uv run scripts/dev.py stop' to stop them.")
        return 0

    env = _clean_env()
    log_paths = {"backend": BACKEND_LOG, "frontend": FRONTEND_LOG}
    pids: dict[str, int] = {}

    for name, cmd, cwd in _server_commands():
        log_path = log_paths[name]
        with log_path.open("wb") as log_file:
            proc = subprocess.Popen(
                cmd,
                cwd=cwd,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=log_file,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        pids[name] = proc.pid

    STATE_FILE.write_text(json.dumps(pids, indent=2), encoding="utf-8")
    print("MIDI_Comp dev servers started in background:")
    print(f"  Frontend: {FRONTEND_URL}  (pid {pids['frontend']}, log {FRONTEND_LOG})")
    print(f"  Backend:  {BACKEND_URL}   (pid {pids['backend']}, log {BACKEND_LOG})")
    print("Run 'uv run scripts/dev.py stop' to close both servers.")
    return 0


def _stop_background() -> int:
    state = _load_state()
    if not state:
        print("No background MIDI_Comp servers are recorded as running.")
        return 0

    targets = list(reversed(list(state.items())))
    live = [(name, pid) for name, pid in targets if _pid_alive(pid)]
    already_stopped = [(name, pid) for name, pid in targets if not _pid_alive(pid)]

    for name, pid in already_stopped:
        print(f"{name} (pid {pid}) was already stopped.")

    if live:
        _terminate_pgroups(live)
        for name, pid in live:
            print(f"Stopped {name} (pid {pid}).")

    STATE_FILE.unlink(missing_ok=True)
    if live:
        print("Both servers closed.")
    return 0


def _show_status() -> int:
    state = _load_state()
    if not state:
        print("MIDI_Comp background servers: stopped.")
        return 0
    any_alive = False
    for name, pid in state.items():
        alive = _pid_alive(pid)
        any_alive = any_alive or alive
        status = "running" if alive else "stopped"
        print(f"  {name}: {status} (pid {pid})")
    if any_alive:
        print(f"  Frontend: {FRONTEND_URL}")
        print(f"  Backend:  {BACKEND_URL}")
    else:
        STATE_FILE.unlink(missing_ok=True)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Start and stop both MIDI_Comp dev servers (backend + frontend)."
    )
    parser.add_argument(
        "action",
        nargs="?",
        default="run",
        choices=("run", "start", "stop", "status"),
        help="run (foreground, default), start (background), stop, or status",
    )
    args = parser.parse_args()

    if args.action == "start":
        return _start_background()
    if args.action == "stop":
        return _stop_background()
    if args.action == "status":
        return _show_status()
    return _run_foreground()


if __name__ == "__main__":
    raise SystemExit(main())
