"""Disk-backed JSON library for saving, loading, renaming, and deleting arrangements."""

from __future__ import annotations

import logging
import os
import re
import tempfile
import uuid
from datetime import UTC, datetime
from pathlib import Path

from typing import Literal

from pydantic import ValidationError

from bar1_backend.catalog import LoopBars
from bar1_backend.schemas import (
    LoopSettings,
    SavedArrangement,
    SavedArrangementSummary,
    TrackData,
)

logger = logging.getLogger(__name__)

_PACKAGE_DIR = Path(__file__).resolve().parent
_DEFAULT_STORAGE_DIR = _PACKAGE_DIR.parents[2] / "saved_arrangements"
_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def _utc_now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _master_bars(settings: LoopSettings, tracks: list[TrackData]) -> LoopBars:
    if settings.bars == 8 or any(track.bars == 8 for track in tracks):
        return 8
    return 4


def _to_summary(arrangement: SavedArrangement) -> SavedArrangementSummary:
    return SavedArrangementSummary(
        id=arrangement.id,
        name=arrangement.name,
        created_at=arrangement.created_at,
        updated_at=arrangement.updated_at,
        key_root=arrangement.settings.key_root,
        key_mode=arrangement.settings.key_mode,
        bpm=arrangement.settings.bpm,
        bars=_master_bars(arrangement.settings, arrangement.tracks),
        genre=arrangement.settings.genre,
        track_count=len(arrangement.tracks),
    )


class ArrangementLibrary:
    """File-backed store persisting one validated JSON file per saved arrangement."""

    def __init__(self, storage_dir: Path | None = None) -> None:
        self._storage_dir = (storage_dir or _DEFAULT_STORAGE_DIR).resolve()

    def _path_for_id(self, arrangement_id: str) -> Path:
        if not _ID_RE.match(arrangement_id):
            raise ValueError(f"Invalid arrangement id: {arrangement_id!r}")
        candidate = (self._storage_dir / f"{arrangement_id}.json").resolve()
        if candidate.parent != self._storage_dir:
            raise ValueError(f"Invalid arrangement id: {arrangement_id!r}")
        return candidate

    def _read_file(self, path: Path) -> SavedArrangement | None:
        if not path.is_file():
            return None
        try:
            raw = path.read_text(encoding="utf-8")
            return SavedArrangement.model_validate_json(raw)
        except (OSError, ValidationError, ValueError) as exc:
            logger.warning("Skipping unreadable arrangement file %s: %s", path.name, exc)
            return None

    def _write_atomic(self, arrangement: SavedArrangement) -> None:
        self._storage_dir.mkdir(parents=True, exist_ok=True)
        target_path = self._path_for_id(arrangement.id)
        payload = arrangement.model_dump_json(indent=2)
        tmp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=self._storage_dir,
                prefix=f".{arrangement.id}-",
                suffix=".tmp",
                delete=False,
            ) as tmp_file:
                tmp_file.write(payload)
                tmp_path = Path(tmp_file.name)
            os.replace(tmp_path, target_path)
        except Exception:
            if tmp_path is not None and tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            raise

    def list_arrangements(self) -> list[SavedArrangementSummary]:
        """Return summaries for all readable arrangements sorted newest-updated first."""
        if not self._storage_dir.exists():
            return []
        summaries: list[SavedArrangementSummary] = []
        for path in self._storage_dir.glob("*.json"):
            arrangement = self._read_file(path)
            if arrangement is not None:
                summaries.append(_to_summary(arrangement))
        summaries.sort(key=lambda item: item.updated_at, reverse=True)
        return summaries

    def get_arrangement(self, arrangement_id: str) -> SavedArrangement | None:
        """Load one saved arrangement by ID, returning None if absent."""
        path = self._path_for_id(arrangement_id)
        return self._read_file(path)

    def create_arrangement(
        self,
        name: str,
        settings: LoopSettings,
        tracks: list[TrackData],
        metronome_enabled: bool = False,
        drums_enabled: bool = False,
        drum_variation: Literal["A", "B"] = "A",
        drum_volume: float = 0.75,
    ) -> SavedArrangement:
        """Persist a brand-new saved arrangement and return it."""
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("Arrangement name cannot be blank.")
        now = _utc_now_iso()
        arrangement = SavedArrangement(
            id=f"arr-{uuid.uuid4().hex[:12]}",
            name=clean_name[:120],
            created_at=now,
            updated_at=now,
            settings=settings,
            tracks=tracks,
            metronome_enabled=metronome_enabled,
            drums_enabled=drums_enabled,
            drum_variation=drum_variation,
            drum_volume=drum_volume,
        )
        self._write_atomic(arrangement)
        return arrangement

    def update_arrangement(
        self,
        arrangement_id: str,
        name: str,
        settings: LoopSettings,
        tracks: list[TrackData],
        metronome_enabled: bool = False,
        drums_enabled: bool = False,
        drum_variation: Literal["A", "B"] = "A",
        drum_volume: float = 0.75,
    ) -> SavedArrangement | None:
        """Overwrite an existing arrangement while preserving its created_at timestamp."""
        existing = self.get_arrangement(arrangement_id)
        if existing is None:
            return None
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("Arrangement name cannot be blank.")
        updated = existing.model_copy(
            update={
                "name": clean_name[:120],
                "updated_at": _utc_now_iso(),
                "settings": settings,
                "tracks": tracks,
                "metronome_enabled": metronome_enabled,
                "drums_enabled": drums_enabled,
                "drum_variation": drum_variation,
                "drum_volume": drum_volume,
            }
        )
        self._write_atomic(updated)
        return updated

    def rename_arrangement(
        self,
        arrangement_id: str,
        name: str,
    ) -> SavedArrangementSummary | None:
        """Rename an existing saved arrangement without modifying its musical contents."""
        existing = self.get_arrangement(arrangement_id)
        if existing is None:
            return None
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("Arrangement name cannot be blank.")
        renamed = existing.model_copy(
            update={
                "name": clean_name[:120],
                "updated_at": _utc_now_iso(),
            }
        )
        self._write_atomic(renamed)
        return _to_summary(renamed)

    def delete_arrangement(self, arrangement_id: str) -> bool:
        """Delete a saved arrangement by ID, returning True if a file was removed."""
        path = self._path_for_id(arrangement_id)
        if not path.is_file():
            return False
        path.unlink()
        return True
