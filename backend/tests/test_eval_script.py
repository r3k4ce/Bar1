"""Smoke tests for the offline/live composition evaluation CLI script."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_eval_composition_offline_passes_all_13_genres() -> None:
    proc = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "eval_composition.py")],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "13/13 genres passed" in proc.stdout


def test_eval_composition_genre_subset_and_unknown_genre() -> None:
    ok_proc = subprocess.run(
        [
            sys.executable,
            str(ROOT / "scripts" / "eval_composition.py"),
            "--genres",
            "lofi_neosoul,deep_house",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert ok_proc.returncode == 0, ok_proc.stdout + ok_proc.stderr
    assert "2/2 genres passed" in ok_proc.stdout

    bad_proc = subprocess.run(
        [
            sys.executable,
            str(ROOT / "scripts" / "eval_composition.py"),
            "--genres",
            "nonexistent_genre",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert bad_proc.returncode == 2
    assert "Unknown genre" in bad_proc.stderr
