"""Pydantic schemas for loop settings, tracks, AI generation, genres, references, and export."""

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from bar1_backend.catalog import (
    DEFAULT_LOOP_BARS,
    GENRE_IDS,
    KEY_ROOTS,
    InstrumentSpec,
    KeyMode,
    LoopBars,
    ModeFamily,
    ModelPreset,
    MusicalRole,
    QuickIdea,
    SwingGrid,
    SymbolicRole,
)


class NoteEvent(BaseModel):
    """Single MIDI note positioned inside an 8-bar 4/4 loop (beats 0.0 to <32.0)."""

    midi: int = Field(ge=0, le=127)
    pitch: str
    start_beat: float = Field(ge=0.0, lt=32.0)
    duration_beats: float = Field(gt=0.0, le=32.0)
    velocity: int = Field(ge=1, le=127)


class TrackData(BaseModel):
    """One instrumental layer in the 4-bar or 8-bar loop."""

    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    instrument_id: str
    prompt: str = Field(default="", max_length=1000)
    musical_summary: str = Field(default="", max_length=500)
    notes: list[NoteEvent]
    bars: LoopBars = DEFAULT_LOOP_BARS
    muted: bool = False
    solo: bool = False
    volume: float = Field(default=0.8, ge=0.0, le=1.0)

    @model_validator(mode="before")
    @classmethod
    def infer_bars_when_omitted(cls, value: Any) -> Any:
        if not isinstance(value, dict) or value.get("bars") is not None:
            return value
        raw_notes = value.get("notes")
        inferred: LoopBars = 4
        if isinstance(raw_notes, list):
            for item in raw_notes:
                start = (
                    item.start_beat
                    if isinstance(item, NoteEvent)
                    else (item.get("start_beat") if isinstance(item, dict) else None)
                )
                if isinstance(start, (int, float)) and float(start) >= 16.0:
                    inferred = 8
                    break
        return {**value, "bars": inferred}


class LoopSettings(BaseModel):
    """Global musical parameters for the 4-bar or 8-bar 4/4 loop."""

    key_root: str = "A"
    key_mode: KeyMode = "minor"
    bpm: int = Field(default=110, ge=60, le=200)
    bars: LoopBars = DEFAULT_LOOP_BARS
    genre: str = "auto"
    swing: float = Field(default=0.0, ge=0.0, le=1.0)
    swing_grid: SwingGrid = "16th"
    humanize: float = Field(default=0.0, ge=0.0, le=0.04)
    chords: list[str] = Field(default_factory=list, max_length=8)

    @field_validator("key_root")
    @classmethod
    def validate_key_root(cls, value: str) -> str:
        if value not in KEY_ROOTS:
            raise ValueError(f"Unsupported key_root {value!r}; expected one of {KEY_ROOTS}")
        return value

    @field_validator("genre")
    @classmethod
    def validate_genre(cls, value: str) -> str:
        clean = value.strip() or "auto"
        if clean != "auto" and clean not in GENRE_IDS:
            raise ValueError(f"Unsupported genre {value!r}")
        return clean


class GenerateTrackRequest(BaseModel):
    """Request to compose a new 8-bar track via Jev + OpenRouter LLM."""

    settings: LoopSettings
    prompt: str = Field(min_length=1, max_length=1000)
    instrument_id: str | None = None
    existing_tracks: list[TrackData] = Field(default_factory=list)
    model: str | None = None
    reference_id: str | None = None


class RefineTrackRequest(BaseModel):
    """Request to refine an existing track in context of the rest of the loop."""

    settings: LoopSettings
    target_track: TrackData
    refinement_prompt: str = Field(min_length=1, max_length=1000)
    other_tracks: list[TrackData] = Field(default_factory=list)
    instrument_id: str | None = None
    model: str | None = None
    reference_id: str | None = None


class ExtendTrackRequest(BaseModel):
    """Request to extend a 4-bar track to 8 bars with a musical variation in bars 5-8."""

    settings: LoopSettings
    target_track: TrackData
    other_tracks: list[TrackData] = Field(default_factory=list)
    model: str | None = None
    reference_id: str | None = None


class UsageStats(BaseModel):
    """Token, cost, and routing telemetry returned with each track generation/refinement."""

    model: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    cost_usd: float | None = None
    routed_via: Literal["llm", "jev_assisted_llm", "jev_deterministic", "symbolic_engine"] = "llm"
    jev_action: str | None = None
    symbolic_engine: SymbolicRole | None = None
    critic_repaired: bool = False
    critic_clamped: int = 0
    best_of_n: int = Field(default=1, ge=1)
    reasoning_effort: str | None = None
    blueprint_mode: Literal["symbolic", "melody_blueprint", "raw_bars"] | None = None


class TrackGenerationResponse(BaseModel):
    """Generated or refined track paired with usage telemetry."""

    track: TrackData
    usage: UsageStats


class ComposeTrackRequest(BaseModel):
    """Request to deterministically compose a symbolic track without calling an LLM."""

    settings: LoopSettings
    role: SymbolicRole
    instrument_id: str | None = None
    existing_tracks: list[TrackData] = Field(default_factory=list)
    variation: int = Field(default=0, ge=0)


class ComposeTrackResponse(TrackGenerationResponse):
    """Instant-composed track paired with usage telemetry and resolved chord chart."""

    chords_used: list[str]
    chords_auto_generated: bool = False


class ExportMidiRequest(BaseModel):
    """Request to compile a multi-track Standard MIDI File."""

    settings: LoopSettings
    tracks: list[TrackData] = Field(min_length=1)
    include_muted: bool = False


class ExportTrackMidiRequest(BaseModel):
    """Request to compile a single-track Standard MIDI File."""

    settings: LoopSettings
    track: TrackData


class GenreSummary(BaseModel):
    """UI-facing summary for one curated genre pack."""

    id: str
    label: str
    description: str
    bpm_range: tuple[int, int]
    recommended_modes: list[KeyMode]
    default_swing: float
    default_swing_grid: SwingGrid
    default_humanize: float


class SuggestChordsRequest(BaseModel):
    """Request a 4-bar or 8-bar chord progression tailored to genre and key."""

    genre: str = "lofi_neosoul"
    key_root: str = "A"
    key_mode: KeyMode = "minor"
    bars: LoopBars = DEFAULT_LOOP_BARS
    variation: int = Field(default=0, ge=0)

    @field_validator("key_root")
    @classmethod
    def validate_key_root(cls, value: str) -> str:
        if value not in KEY_ROOTS:
            raise ValueError(f"Unsupported key_root {value!r}")
        return value


class SuggestChordsResponse(BaseModel):
    """Suggested 8-bar chord chart and pychord tone expansions."""

    chords: list[str]
    chord_tones: list[str]
    genre_used: str


class SuggestIdeasRequest(BaseModel):
    """Request dynamic next-layer prompt suggestions for the current loop."""

    settings: LoopSettings
    existing_tracks: list[TrackData] = Field(default_factory=list)
    exclude_labels: list[str] = Field(default_factory=list)


class SuggestIdeasResponse(BaseModel):
    """Suggested next-layer prompt chips and fallback metadata."""

    ideas: list[QuickIdea]
    model_used: str | None = None
    fallback_used: bool = False


class ReferenceClipMeta(BaseModel):
    """Metadata for a reference MIDI clip usable as a RAG stylistic anchor."""

    id: str
    name: str
    genre_id: str | None = None
    key_root: str = "C"
    note_count: int
    source: str
    role: MusicalRole | None = None
    mode_family: ModeFamily | None = None


def _validate_clean_name(value: str) -> str:
    clean = value.strip()
    if not clean:
        raise ValueError("Arrangement name cannot be blank.")
    if len(clean) > 120:
        raise ValueError("Arrangement name must be 120 characters or fewer.")
    return clean


class SavedArrangementSummary(BaseModel):
    """Library listing summary for a saved arrangement."""

    id: str
    name: str
    created_at: str
    updated_at: str
    key_root: str
    key_mode: KeyMode
    bpm: int
    bars: LoopBars
    genre: str
    track_count: int


class SavedArrangement(BaseModel):
    """Full persisted arrangement payload stored on disk and returned on load."""

    id: str
    name: str
    created_at: str
    updated_at: str
    settings: LoopSettings
    tracks: list[TrackData]
    metronome_enabled: bool = False
    drums_enabled: bool = False
    drum_variation: Literal["A", "B"] = "A"
    drum_volume: float = Field(default=0.75, ge=0.0, le=1.0)


class SaveArrangementRequest(BaseModel):
    """Request to create or overwrite a saved arrangement."""

    name: str = Field(min_length=1, max_length=120)
    settings: LoopSettings
    tracks: list[TrackData]
    metronome_enabled: bool = False
    drums_enabled: bool = False
    drum_variation: Literal["A", "B"] = "A"
    drum_volume: float = Field(default=0.75, ge=0.0, le=1.0)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _validate_clean_name(value)


class RenameArrangementRequest(BaseModel):
    """Request to rename an existing saved arrangement."""

    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _validate_clean_name(value)


class AppConfigResponse(BaseModel):
    """Startup configuration exposed to the studio UI."""

    instruments: list[InstrumentSpec]
    models: list[ModelPreset]
    default_model: str
    jev_enabled: bool
    jev_model: str
    key_roots: list[str]
    key_modes: list[KeyMode]
    mode_labels: dict[KeyMode, str]
    genres: list[GenreSummary]
    references: list[ReferenceClipMeta]
    api_key_configured: bool
