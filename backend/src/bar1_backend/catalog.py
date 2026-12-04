"""Static catalogs for curated GM instruments, OpenRouter models, and musical keys."""

from typing import Literal

from pydantic import BaseModel, Field

KeyMode = Literal[
    "major",
    "minor",
    "dorian",
    "phrygian",
    "lydian",
    "mixolydian",
    "harmonic_minor",
    "pentatonic_minor",
]
MusicalRole = Literal["chords", "pad", "bass", "arp", "melody", "counter_melody"]
MUSICAL_ROLES: tuple[MusicalRole, ...] = (
    "chords",
    "pad",
    "bass",
    "arp",
    "melody",
    "counter_melody",
)
SymbolicRole = Literal["chords", "pad", "bass", "arp"]
SYMBOLIC_ROLES: tuple[SymbolicRole, ...] = ("chords", "pad", "bass", "arp")
ModeFamily = Literal["minor", "major"]
SwingGrid = Literal["8th", "16th"]
LoopBars = Literal[4, 8]
DEFAULT_LOOP_BARS: LoopBars = 4
MAX_LOOP_BARS = 8
_MINOR_FAMILY_MODES: frozenset[KeyMode] = frozenset(
    {"minor", "dorian", "phrygian", "harmonic_minor", "pentatonic_minor"}
)
_MAJOR_FAMILY_MODES: frozenset[KeyMode] = frozenset({"major", "lydian", "mixolydian"})


class InstrumentSpec(BaseModel):
    """Metadata for one curated pitched General MIDI instrument."""

    id: str
    label: str
    category: Literal["Keys", "Guitar", "Bass", "Orchestral", "Synth"]
    gm_program: int
    soundfont_name: str
    octave_range: str
    role_hint: str


class ModelPreset(BaseModel):
    """Preloaded OpenRouter model option shown in the studio UI."""

    id: str
    label: str
    provider: str
    pricing_hint: str
    notes: str


class QuickIdea(BaseModel):
    """Suggested next-layer composition prompt chip."""

    label: str = Field(min_length=1, max_length=60)
    instrument_id: str
    prompt: str = Field(min_length=1, max_length=500)


INSTRUMENTS: tuple[InstrumentSpec, ...] = (
    InstrumentSpec(
        id="acoustic_grand_piano",
        label="Acoustic Piano",
        category="Keys",
        gm_program=0,
        soundfont_name="acoustic_grand_piano",
        octave_range="C2-C6",
        role_hint="Expressive chords, arpeggios, or melodic piano parts",
    ),
    InstrumentSpec(
        id="electric_piano_1",
        label="Electric Piano (Rhodes)",
        category="Keys",
        gm_program=4,
        soundfont_name="electric_piano_1",
        octave_range="C2-C6",
        role_hint="Warm neo-soul, jazz, lo-fi, or pop chord voicings",
    ),
    InstrumentSpec(
        id="drawbar_organ",
        label="Electric Organ",
        category="Keys",
        gm_program=16,
        soundfont_name="drawbar_organ",
        octave_range="C2-C6",
        role_hint="Sustained gospel/funk/house organ chords and stabs",
    ),
    InstrumentSpec(
        id="vibraphone",
        label="Vibraphone",
        category="Keys",
        gm_program=11,
        soundfont_name="vibraphone",
        octave_range="C3-C6",
        role_hint="Bell-like mallet harmonies, shimmer chords, or jazz melodies",
    ),
    InstrumentSpec(
        id="marimba",
        label="Marimba",
        category="Keys",
        gm_program=12,
        soundfont_name="marimba",
        octave_range="C3-C6",
        role_hint="Woody rhythmic plucks, ostinatos, and syncopated motifs",
    ),
    InstrumentSpec(
        id="acoustic_guitar_nylon",
        label="Acoustic Guitar",
        category="Guitar",
        gm_program=24,
        soundfont_name="acoustic_guitar_nylon",
        octave_range="E2-E5",
        role_hint="Fingerpicked patterns, bossa voicings, or strummed rhythms",
    ),
    InstrumentSpec(
        id="electric_guitar_clean",
        label="Clean Electric Guitar",
        category="Guitar",
        gm_program=27,
        soundfont_name="electric_guitar_clean",
        octave_range="E2-E5",
        role_hint="Funk/pop skanks, R&B riffs, or arpeggiated voicings",
    ),
    InstrumentSpec(
        id="electric_bass_finger",
        label="Electric Bass",
        category="Bass",
        gm_program=33,
        soundfont_name="electric_bass_finger",
        octave_range="E1-G3",
        role_hint="Grooving fingerstyle basslines locking to chord roots and pocket",
    ),
    InstrumentSpec(
        id="synth_bass_1",
        label="Synth Bass",
        category="Bass",
        gm_program=38,
        soundfont_name="synth_bass_1",
        octave_range="C1-G3",
        role_hint="Punchy electronic sub/octave basslines and driving pulses",
    ),
    InstrumentSpec(
        id="string_ensemble_1",
        label="String Ensemble",
        category="Orchestral",
        gm_program=48,
        soundfont_name="string_ensemble_1",
        octave_range="C3-C6",
        role_hint="Lush sustained harmonies, swells, and cinematic counter-lines",
    ),
    InstrumentSpec(
        id="pizzicato_strings",
        label="Pizzicato Strings",
        category="Orchestral",
        gm_program=45,
        soundfont_name="pizzicato_strings",
        octave_range="C3-G5",
        role_hint="Bouncy plucked orchestral patterns and rhythmic accents",
    ),
    InstrumentSpec(
        id="brass_section",
        label="Brass Section",
        category="Orchestral",
        gm_program=61,
        soundfont_name="brass_section",
        octave_range="C3-G5",
        role_hint="Punchy horn stabs, soulful swells, and upbeat riffs",
    ),
    InstrumentSpec(
        id="lead_2_sawtooth",
        label="Synth Lead",
        category="Synth",
        gm_program=81,
        soundfont_name="lead_2_sawtooth",
        octave_range="C4-C6",
        role_hint="Expressive top-line melodies, hooks, and synth solos",
    ),
    InstrumentSpec(
        id="pad_2_warm",
        label="Warm Synth Pad",
        category="Synth",
        gm_program=89,
        soundfont_name="pad_2_warm",
        octave_range="C3-C5",
        role_hint="Atmospheric sustained chord beds and ambient textures",
    ),
)

INSTRUMENTS_BY_ID: dict[str, InstrumentSpec] = {inst.id: inst for inst in INSTRUMENTS}

DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash"
DEFAULT_SUGGESTIONS_MODEL = "openrouter/free"
DEFAULT_JEV_MODEL = "typesafe/jev-latest"
DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
DEFAULT_OPENROUTER_DECISIONS_URL = "https://openrouter.ai/api/alpha/decisions"

MODEL_PRESETS: tuple[ModelPreset, ...] = (
    ModelPreset(
        id="deepseek/deepseek-v4.1-flash",
        label="DeepSeek V4.1 Flash",
        provider="DeepSeek",
        pricing_hint="~$0.05-0.15 / $0.20-0.57 per 1M",
        notes="Default: strong harmonic creativity and pattern reasoning at ultra-low cost.",
    ),
    ModelPreset(
        id="qwen/qwen3.8-flash",
        label="Qwen 3.8 Flash",
        provider="Qwen",
        pricing_hint="~$0.15 / $0.47 per 1M",
        notes="Fast, crisp JSON structure adherence and cheap cached-input layering.",
    ),
    ModelPreset(
        id="z-ai/glm-5.3-flash",
        label="GLM-5.3 Flash",
        provider="Z.ai",
        pricing_hint="~$0.07-0.15 / $0.21-0.50 per 1M",
        notes="Strong multi-constraint alignment across existing tracks.",
    ),
    ModelPreset(
        id="minimax/minimax-m3.1-flash",
        label="MiniMax M3.1 Flash",
        provider="MiniMax",
        pricing_hint="~$0.15 / $0.60 per 1M",
        notes="Expressive stylistic flair on mood and texture prompts.",
    ),
    ModelPreset(
        id="mistralai/mistral-small-2603",
        label="Mistral Small 4",
        provider="Mistral",
        pricing_hint="~$0.15 / $0.60 per 1M",
        notes="Clean native JSON output with predictable latency.",
    ),
)

KEY_ROOTS: tuple[str, ...] = (
    "C",
    "C#",
    "D",
    "Eb",
    "E",
    "F",
    "F#",
    "G",
    "Ab",
    "A",
    "Bb",
    "B",
)
KEY_MODES: tuple[KeyMode, ...] = (
    "major",
    "minor",
    "dorian",
    "phrygian",
    "lydian",
    "mixolydian",
    "harmonic_minor",
    "pentatonic_minor",
)
MODE_LABELS: dict[KeyMode, str] = {
    "major": "Major",
    "minor": "Minor",
    "dorian": "Dorian",
    "phrygian": "Phrygian",
    "lydian": "Lydian",
    "mixolydian": "Mixolydian",
    "harmonic_minor": "Harmonic Minor",
    "pentatonic_minor": "Minor Pentatonic",
}
GENRE_IDS: tuple[str, ...] = (
    "lofi_neosoul",
    "deep_house",
    "synthwave",
    "jazz_swing",
    "funk",
    "bossa_nova",
    "trap_dark_rnb",
    "uk_garage",
    "reggae_dub",
    "afrobeat",
    "cinematic_ambient",
    "techno_acid",
    "classic_trance",
)


def get_instrument(instrument_id: str) -> InstrumentSpec:
    """Look up a curated instrument by ID, raising ValueError if unknown."""
    if instrument_id not in INSTRUMENTS_BY_ID:
        raise ValueError(f"Unknown instrument_id: {instrument_id!r}")
    return INSTRUMENTS_BY_ID[instrument_id]


def mode_family_for_key_mode(key_mode: KeyMode) -> ModeFamily:
    """Map a KeyMode to its broad minor or major family."""
    if key_mode in _MINOR_FAMILY_MODES:
        return "minor"
    if key_mode in _MAJOR_FAMILY_MODES:
        return "major"
    raise ValueError(f"Unsupported key_mode: {key_mode!r}")


def infer_role_from_instrument(instrument: InstrumentSpec) -> MusicalRole | None:
    """Infer a lightweight musical role from InstrumentSpec when explicit role is absent."""
    if instrument.category == "Bass":
        return "bass"
    if instrument.id == "pad_2_warm":
        return "pad"
    if instrument.id == "lead_2_sawtooth":
        return "melody"
    return None


DEFAULT_QUICK_IDEAS: tuple[QuickIdea, ...] = (
    QuickIdea(
        label="Neo-soul chords",
        instrument_id="electric_piano_1",
        prompt="Warm lush 9th chords with subtle beat-4.5 syncopated anticipations",
    ),
    QuickIdea(
        label="Pocket bass",
        instrument_id="electric_bass_finger",
        prompt="Grooving fingerstyle bassline locking tightly to chord roots and octaves",
    ),
    QuickIdea(
        label="Top-line lead",
        instrument_id="lead_2_sawtooth",
        prompt="Catchy melodic hook with call-and-response phrasing and final-bar turnaround",
    ),
    QuickIdea(
        label="Warm pad bed",
        instrument_id="pad_2_warm",
        prompt="Sparse sustained atmospheric chord bed leaving space for rhythm",
    ),
    QuickIdea(
        label="Funky guitar skank",
        instrument_id="electric_guitar_clean",
        prompt="Tight syncopated chord stabs on the offbeats leaving room on beat 1",
    ),
    QuickIdea(
        label="Pizzicato bounce",
        instrument_id="pizzicato_strings",
        prompt="Playful plucked rhythmic ostinato weaving around the harmonic changes",
    ),
    QuickIdea(
        label="Brass horn stabs",
        instrument_id="brass_section",
        prompt="Punchy soulful horn accents answering phrases at bar endings",
    ),
    QuickIdea(
        label="Bell shimmer",
        instrument_id="vibraphone",
        prompt="Airy upper-register mallet chord extensions and gentle turnaround fills",
    ),
)
