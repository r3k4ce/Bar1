"""Smoke tests for the offline/live composition evaluation CLI script."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from typing import Protocol

import pytest

ROOT = Path(__file__).resolve().parents[2]


class _EvalModule(Protocol):
    def main(self, argv: list[str] | None = None) -> int: ...


_CACHED_MODULE: _EvalModule | None = None


def _load_eval_module() -> _EvalModule:
    global _CACHED_MODULE
    if _CACHED_MODULE is not None:
        return _CACHED_MODULE
    script_path = ROOT / "scripts" / "eval_composition.py"
    spec = importlib.util.spec_from_file_location("eval_composition_script", script_path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    _CACHED_MODULE = module  # type: ignore[assignment]
    assert _CACHED_MODULE is not None
    return _CACHED_MODULE


def test_eval_composition_offline_passes_all_13_genres(capsys: pytest.CaptureFixture[str]) -> None:
    mod = _load_eval_module()
    code = mod.main([])
    captured = capsys.readouterr()
    assert code == 0, captured.out + captured.err
    assert "13/13 genres passed" in captured.out


def test_eval_composition_genre_subset_and_unknown_genre(
    capsys: pytest.CaptureFixture[str],
) -> None:
    mod = _load_eval_module()
    ok_code = mod.main(["--genres", "lofi_neosoul,deep_house"])
    ok_captured = capsys.readouterr()
    assert ok_code == 0, ok_captured.out + ok_captured.err
    assert "2/2 genres passed" in ok_captured.out

    bad_code = mod.main(["--genres", "nonexistent_genre"])
    bad_captured = capsys.readouterr()
    assert bad_code == 2
    assert "Unknown genre" in bad_captured.err
