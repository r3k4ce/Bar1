"""Shared pytest fixtures for the Bar1 backend test suite."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from bar1_backend.main import app
from bar1_backend.references import ReferenceLibrary


@pytest.fixture(scope="session")
def builtin_ref_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Build the 52 starter MIDI files once per test session."""
    root = tmp_path_factory.mktemp("builtin_refs")
    builtin_dir = root / "builtin"
    ReferenceLibrary(builtin_dir=builtin_dir, uploads_dir=root / "uploads")
    return builtin_dir


@pytest.fixture
def ref_library(builtin_ref_dir: Path, tmp_path: Path) -> ReferenceLibrary:
    """Return a ReferenceLibrary sharing read-only builtins with isolated per-test uploads."""
    return ReferenceLibrary(builtin_dir=builtin_ref_dir, uploads_dir=tmp_path / "uploads")


@pytest.fixture
def api_client() -> TestClient:
    """Return a FastAPI TestClient bound to the Bar1 app."""
    return TestClient(app, base_url="http://localhost:8000")
