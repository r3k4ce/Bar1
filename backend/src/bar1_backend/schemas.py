"""Pydantic schemas for loop settings, tracks, AI generation, genres, references, and export."""

from __future__ import annotations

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

ChordSpice = Literal["classic", "lush", "adventurous"]
ModeMatch = Literal["exact", "family", "other"]
ChordTransform = Literal[
    "simplify_triads",
    "add_extensions",
    "make_spicier",
    "add_turnaround",
    "darker_color",
    "brighter_color",
]
ChordAlternativeCategory = Literal["color", "substitute", "borrowed", "leading"]
ResyncMode = Literal["backing_only", "all"]


def _validate_supported_key_root(value: str) -> str:
    if value not in KEY_ROOTS:
        raise ValueError(f"Unsupported key_root {value!r}; expected one of {KEY_ROOTS}")
    return value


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
    role: MusicalRole | None = None
    notes: list[NoteEvent]
    bars: LoopBars = DEFAULT_LOOP_BARS
    muted: bool = False
    solo: bool = False
    volume: float = Field(default=0.8, ge=0.0, le=1.0)
    locked_bars: list[int] = Field(default_factory=list)
    is_starter: bool = False

    @field_validator("locked_bars", mode="before")
    @classmethod
    def coerce_locked_bars(cls, value: Any) -> Any:
        return [] if value is None else value

    @model_validator(mode="after")
    def normalize_locked_bars(self) -> TrackData:
        self.locked_bars = sorted({b for b in self.locked_bars if 0 <= b < self.bars})
        return self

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
        return _validate_supported_key_root(value)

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


class StarterGrooveRequest(BaseModel):
    """Request to deterministically compose a genre song-starter groove."""

    settings: LoopSettings
    variation: int = Field(default=0, ge=0)
    keep_existing_chords: bool = False


class StarterGrooveResponse(BaseModel):
    """Auto-populated chord chart, starter tracks, and drum variation for a genre."""

    genre_id: str
    chords: list[str]
    chord_title: str | None = None
    chord_feeling: str | None = None
    progression_id: str | None = None
    roman_numerals: list[str] = Field(default_factory=list)
    tracks: list[TrackData]
    drum_variation: Literal["A", "B"]
    starter_label: str
    usage: UsageStats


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
    default_bpm: int
    recommended_modes: list[KeyMode]
    default_swing: float
    default_swing_grid: SwingGrid
    default_humanize: float


class SuggestChordsRequest(BaseModel):
    """Request a 4-bar or 8-bar chord progression tailored to genre, key, mode, and locks."""

    genre: str = "lofi_neosoul"
    key_root: str = "A"
    key_mode: KeyMode = "minor"
    bars: LoopBars = DEFAULT_LOOP_BARS
    bpm: int = Field(default=110, ge=60, le=200)
    variation: int = Field(default=0, ge=0)
    spice: ChordSpice | None = None
    current_chords: list[str] | None = None
    locked_bars: list[int] = Field(default_factory=list)

    @field_validator("key_root")
    @classmethod
    def validate_key_root(cls, value: str) -> str:
        return _validate_supported_key_root(value)

    @field_validator("locked_bars", mode="before")
    @classmethod
    def coerce_locked_bars(cls, value: Any) -> Any:
        return [] if value is None else value


class SuggestChordsResponse(BaseModel):
    """Suggested 4-bar or 8-bar chord chart, pychord tone expansions, and metadata."""

    chords: list[str]
    chord_tones: list[str]
    genre_used: str
    progression_id: str | None = None
    title: str | None = None
    feeling: str | None = None
    roman_numerals: list[str] = Field(default_factory=list)
    spice: ChordSpice = "lush"


class ChordProgressionItem(BaseModel):
    """Key-transposed, mode-ranked curated progression item returned by the library API."""

    id: str
    genre_id: str
    title: str
    feeling: str
    mode: KeyMode
    spice: ChordSpice
    mode_match: ModeMatch
    chords: list[str]
    roman_numerals: list[str]


class ChordLibraryResponse(BaseModel):
    """Curated mode-ranked progression library for the requested genre, key, and bar count."""

    genre_used: str
    genre_inferred: bool
    progressions: list[ChordProgressionItem]


class TransformChordsRequest(BaseModel):
    """Request a deterministic $0 spice restyling or transform across unlocked bars."""

    genre: str = "auto"
    key_root: str = "A"
    key_mode: KeyMode = "minor"
    bars: LoopBars = DEFAULT_LOOP_BARS
    bpm: int = Field(default=110, ge=60, le=200)
    chords: list[str]
    locked_bars: list[int] = Field(default_factory=list)
    spice: ChordSpice | None = None
    transform: ChordTransform | None = None

    @field_validator("key_root")
    @classmethod
    def validate_key_root(cls, value: str) -> str:
        return _validate_supported_key_root(value)

    @field_validator("locked_bars", mode="before")
    @classmethod
    def coerce_locked_bars(cls, value: Any) -> Any:
        return [] if value is None else value

    @model_validator(mode="after")
    def validate_transform_or_spice(self) -> TransformChordsRequest:
        if self.spice is None and self.transform is None:
            raise ValueError("Provide either 'spice' or 'transform'.")
        return self


class TransformChordsResponse(BaseModel):
    """Deterministically transformed chord progression and pychord tone descriptions."""

    chords: list[str]
    chord_tones: list[str]
    genre_used: str
    transform_applied: str


class ChordAlternativesRequest(BaseModel):
    """Request context-aware per-bar harmonic substitution options."""

    genre: str = "auto"
    key_root: str = "A"
    key_mode: KeyMode = "minor"
    bars: LoopBars = DEFAULT_LOOP_BARS
    bpm: int = Field(default=110, ge=60, le=200)
    spice: ChordSpice = "lush"
    chords: list[str]
    bar_index: int = Field(ge=0, lt=8)

    @field_validator("key_root")
    @classmethod
    def validate_key_root(cls, value: str) -> str:
        return _validate_supported_key_root(value)

    @model_validator(mode="after")
    def validate_bar_index_within_bars(self) -> ChordAlternativesRequest:
        if self.bar_index >= self.bars:
            raise ValueError(f"bar_index ({self.bar_index}) must be less than bars ({self.bars}).")
        return self


class ChordAlternativeItem(BaseModel):
    """Single per-bar chord substitution option."""

    symbol: str
    category: ChordAlternativeCategory
    label: str


class ChordAlternativesResponse(BaseModel):
    """Ranked harmonic alternatives for one bar of the progression."""

    bar_index: int
    current_symbol: str
    alternatives: list[ChordAlternativeItem]


class ChordAssistRequest(BaseModel):
    """Request Jev-routed or LLM-composed chord progression assistance."""

    settings: LoopSettings
    prompt: str = Field(min_length=1, max_length=1000)
    spice: ChordSpice = "lush"
    locked_bars: list[int] = Field(default_factory=list)
    existing_tracks: list[TrackData] = Field(default_factory=list)
    model: str | None = None
    force_llm: bool = False

    @field_validator("locked_bars", mode="before")
    @classmethod
    def coerce_locked_bars(cls, value: Any) -> Any:
        return [] if value is None else value


class ChordAssistResponse(BaseModel):
    """Assisted chord progression paired with mood metadata and routing telemetry."""

    chords: list[str]
    chord_tones: list[str]
    genre_used: str
    title: str
    feeling: str
    roman_numerals: list[str] = Field(default_factory=list)
    progression_id: str | None = None
    usage: UsageStats


class DetectChordsRequest(BaseModel):
    """Request chord detection from existing arrangement tracks."""

    settings: LoopSettings
    existing_tracks: list[TrackData] = Field(default_factory=list)


class DetectChordsResponse(BaseModel):
    """Detected per-bar chord symbols, tone descriptions, and non-empty bar count."""

    chords: list[str]
    chord_tones: list[str]
    detected_count: int


class ResyncTracksRequest(BaseModel):
    """Request safe opt-in harmonic re-synchronization across existing tracks."""

    settings: LoopSettings
    tracks: list[TrackData] = Field(default_factory=list)
    mode: ResyncMode = "backing_only"
    model: str | None = None
    reference_id: str | None = None


class ResyncTracksResponse(BaseModel):
    """Re-synced tracks paired with per-track outcome IDs, warnings, and usage telemetry."""

    tracks: list[TrackData]
    synced_track_ids: list[str] = Field(default_factory=list)
    skipped_track_ids: list[str] = Field(default_factory=list)
    failed_track_ids: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    usage: UsageStats


class RegenerateUnlockedRequest(BaseModel):
    """Request to regenerate unlocked bars across target tracks while keeping locked bars."""

    settings: LoopSettings
    tracks: list[TrackData] = Field(default_factory=list)
    target_track_ids: list[str] | None = None
    variation: int = Field(default=1, ge=0)
    model: str | None = None
    reference_id: str | None = None


class RegenerateUnlockedResponse(BaseModel):
    """Regenerated tracks paired with per-track outcome IDs, warnings, and usage telemetry."""

    tracks: list[TrackData]
    regenerated_track_ids: list[str] = Field(default_factory=list)
    skipped_track_ids: list[str] = Field(default_factory=list)
    failed_track_ids: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    usage: UsageStats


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
