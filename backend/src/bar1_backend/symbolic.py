"""Pure-Python symbolic composition engines for voice-led chords, pads, bass, and arps."""

from __future__ import annotations

import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field

from bar1_backend.arrangement import ArrangementContext
from bar1_backend.catalog import (
    KEY_MODES,
    InstrumentSpec,
    KeyMode,
    LoopBars,
    SymbolicRole,
    mode_family_for_key_mode,
)
from bar1_backend.genres import GENRES_BY_ID, GenrePack, expand_chords_for_bars
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.theory import (
    BEATS_PER_BAR,
    MIN_DURATION_BEATS,
    BarChordSegment,
    chord_pitch_classes,
    loop_beats_for_bars,
    midi_to_pitch,
    parse_bar_chords,
    parse_octave_range,
    scale_pitch_classes,
)

VALID_VOICINGS: frozenset[str] = frozenset(
    {"close", "spread", "shell", "rootless", "stab", "pad_swell", "power_triad"}
)
VALID_CHORD_RHYTHMS: frozenset[str] = frozenset(
    {
        "sustained",
        "half_bar_pulse",
        "offbeat_stab",
        "syncopated_comp",
        "bossa_clave",
        "reggae_skank",
        "trance_gate",
        "four_on_floor",
        "pad_breathe",
    }
)
VALID_BASS_PATTERNS: frozenset[str] = frozenset(
    {
        "rolling_16th",
        "offbeat_pump",
        "driving_8th",
        "pocket_sync",
        "walking_quarter",
        "bossa_root_fifth",
        "one_drop",
        "sub_808",
        "acid_16th",
    }
)
VALID_ARP_PATTERNS: frozenset[str] = frozenset(
    {
        "up",
        "down",
        "up_down",
        "down_up",
        "trance_rolling",
        "broken_chord",
        "chord_pulse",
    }
)
VALID_ARP_RATES: frozenset[str] = frozenset({"8th", "16th"})
_DOWNBEAT_DODGING_BASS_PATTERNS: frozenset[str] = frozenset({"rolling_16th", "offbeat_pump"})
_ROLE_LABELS: dict[SymbolicRole, str] = {
    "chords": "Chords",
    "pad": "Pad",
    "bass": "Bass",
    "arp": "Arp",
}
_DEFAULT_GENRE_ID = "lofi_neosoul"
_DEFAULT_STRUM_ROLL_GENRES: frozenset[str] = frozenset({"lofi_neosoul", "bossa_nova"})
_DEFAULT_STRUM_ROLL = 0.02
_MAX_STRUM_ROLL = 0.08
_ACCENT_VEL_DELTA: dict[str, int] = {
    "accent": 8,
    "strong": 8,
    "normal": 0,
    "soft": -8,
    "ghost": -12,
}


class SymbolicDirective(BaseModel):
    """Compact LLM-emitted symbolic composition plan compiled locally by Python."""

    engine: SymbolicRole
    voicing: str | None = None
    rhythm: str | None = None
    arp_pattern: str | None = None
    arp_rate: Literal["8th", "16th"] | None = None
    octaves: Literal[1, 2] | None = None
    gate: float | None = None
    octave_shift: int | None = Field(default=None, ge=-1, le=1)
    velocity: int | None = Field(default=None, ge=45, le=115)
    turnaround: bool | None = None
    variation: int = Field(default=0, ge=0)
    chords: list[str] | None = None
    bar_patterns: dict[str, list[list[Any]]] | None = None
    strum_roll: float | None = Field(default=None, ge=0.0, le=0.08)
    arp_steps: list[int | str] | None = None


class GenreSymbolicPreset(BaseModel):
    """Deterministic composition parameters for one `(genre_id, role, variation)` slot."""

    voicing: str = "close"
    rhythm: str = "sustained"
    arp_pattern: str = "up"
    arp_rate: Literal["8th", "16th"] = "16th"
    octaves: Literal[1, 2] = 1
    gate: float = 0.75
    octave_shift: int = 0
    velocity: int = 84
    turnaround: bool = True
    description: str = ""


def _p_chords(
    voicing: str,
    rhythm: str,
    velocity: int = 82,
    octave_shift: int = 0,
    turnaround: bool = True,
    description: str = "",
) -> GenreSymbolicPreset:
    return GenreSymbolicPreset(
        voicing=voicing,
        rhythm=rhythm,
        velocity=velocity,
        octave_shift=octave_shift,
        turnaround=turnaround,
        description=description or f"{voicing} {rhythm}",
    )


def _p_bass(
    rhythm: str,
    velocity: int = 94,
    octave_shift: int = 0,
    turnaround: bool = True,
    description: str = "",
) -> GenreSymbolicPreset:
    return GenreSymbolicPreset(
        rhythm=rhythm,
        velocity=velocity,
        octave_shift=octave_shift,
        turnaround=turnaround,
        description=description or rhythm,
    )


def _p_arp(
    arp_pattern: str,
    arp_rate: Literal["8th", "16th"],
    octaves: Literal[1, 2] = 1,
    gate: float = 0.75,
    velocity: int = 84,
    octave_shift: int = 0,
    turnaround: bool = True,
    description: str = "",
) -> GenreSymbolicPreset:
    return GenreSymbolicPreset(
        arp_pattern=arp_pattern,
        arp_rate=arp_rate,
        octaves=octaves,
        gate=gate,
        velocity=velocity,
        octave_shift=octave_shift,
        turnaround=turnaround,
        description=description or f"{arp_pattern} {arp_rate}",
    )


GENRE_SYMBOLIC_PRESETS: dict[str, dict[SymbolicRole, tuple[GenreSymbolicPreset, ...]]] = {
    "lofi_neosoul": {
        "chords": (
            _p_chords("rootless", "syncopated_comp", 76, description="warm rootless neo-soul comp"),
            _p_chords("spread", "sustained", 74, description="lush held Rhodes 9th bed"),
            _p_chords("close", "half_bar_pulse", 78, description="gentle half-bar Rhodes swells"),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 64, description="velvet warm pad bed"),
            _p_chords("rootless", "sustained", 62, description="soft rootless string pad"),
            _p_chords("close", "half_bar_pulse", 66, description="breathing two-chord pad"),
        ),
        "bass": (
            _p_bass("pocket_sync", 88, description="behind-the-beat pocket bass"),
            _p_bass("walking_quarter", 86, description="smooth jazz-hop walking bass"),
            _p_bass("bossa_root_fifth", 84, description="warm root-5th neo-soul anchor"),
        ),
        "arp": (
            _p_arp("broken_chord", "8th", 1, 0.80, 74, description="airy broken 9th ripples"),
            _p_arp("up_down", "8th", 2, 0.72, 76, description="two-octave gentle chime arp"),
            _p_arp("up", "16th", 1, 0.65, 72, description="soft 16th Rhodes shimmer"),
        ),
    },
    "deep_house": {
        "chords": (
            _p_chords("stab", "offbeat_stab", 88, description="syncopated Dorian club stabs"),
            _p_chords("rootless", "syncopated_comp", 84, description="warm soulful house chords"),
            _p_chords("close", "half_bar_pulse", 82, description="deep pulsing club chords"),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 66, description="hypnotic Dorian pad cushion"),
            _p_chords("close", "sustained", 64, description="tight deep-house pad atmosphere"),
            _p_chords("spread", "offbeat_stab", 72, description="subtle off-beat pad pulse"),
        ),
        "bass": (
            _p_bass("offbeat_pump", 96, description="off-beat sub pump dodging beat 1"),
            _p_bass("rolling_16th", 94, description="rolling house bass dodging kick"),
            _p_bass(
                "offbeat_pump", 98, turnaround=False, description="hypnotic straight off-beat sub"
            ),
        ),
        "arp": (
            _p_arp("broken_chord", "16th", 1, 0.65, 80, description="hypnotic m7 16th pluck"),
            _p_arp("up", "8th", 2, 0.75, 78, description="Dorian two-octave 8th pulse"),
            _p_arp("chord_pulse", "16th", 1, 0.55, 82, description="syncopated club stab arp"),
        ),
    },
    "synthwave": {
        "chords": (
            _p_chords("spread", "sustained", 80, description="wide 80s analog power sustain"),
            _p_chords(
                "power_triad", "half_bar_pulse", 84, description="retro half-bar synth chords"
            ),
            _p_chords("close", "four_on_floor", 82, description="driving quarter-note neon chords"),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 72, description="lush analog Juno pad swell"),
            _p_chords("close", "sustained", 70, description="tight midrange retro synth bed"),
            _p_chords("power_triad", "half_bar_pulse", 74, description="bright 80s chorus pad"),
        ),
        "bass": (
            _p_bass("driving_8th", 96, description="relentless 8th-note octave chug"),
            _p_bass("rolling_16th", 94, description="16th-note outrun sequencer bass"),
            _p_bass("pocket_sync", 92, description="punchy syncopated synth bass"),
        ),
        "arp": (
            _p_arp("up", "8th", 2, 0.75, 86, description="classic 80s ascending 8th arp"),
            _p_arp("up_down", "16th", 2, 0.65, 88, description="neon 16th pendulum sequencer"),
            _p_arp("down_up", "8th", 1, 0.80, 84, description="tight analog octave-locked arp"),
        ),
    },
    "jazz_swing": {
        "chords": (
            _p_chords(
                "shell", "syncopated_comp", 80, description="Charleston 3rd-7th shell comping"
            ),
            _p_chords("rootless", "bossa_clave", 78, description="rootless Bill Evans comping"),
            _p_chords("close", "half_bar_pulse", 76, description="ballad-style piano voicing"),
        ),
        "pad": (
            _p_chords("shell", "pad_breathe", 62, description="warm string guide-tone bed"),
            _p_chords("pad_swell", "sustained", 60, description="velvet ballad string cushion"),
            _p_chords("rootless", "half_bar_pulse", 64, description="smooth 2-beat jazz swell"),
        ),
        "bass": (
            _p_bass("walking_quarter", 90, description="steady quarter-note walking bass"),
            _p_bass("bossa_root_fifth", 86, description="two-feel root-5th jazz anchor"),
            _p_bass("pocket_sync", 88, description="syncopated upright-style pocket"),
        ),
        "arp": (
            _p_arp("broken_chord", "8th", 1, 0.82, 78, description="swung 8th vibraphone outlines"),
            _p_arp("up_down", "8th", 2, 0.78, 80, description="flowing two-octave jazz changes"),
            _p_arp("down_up", "8th", 1, 0.75, 76, description="descending-start guide-tone line"),
        ),
    },
    "funk": {
        "chords": (
            _p_chords("stab", "syncopated_comp", 90, description="tight upper-register funk chops"),
            _p_chords("rootless", "offbeat_stab", 88, description="syncopated 9th/13th stabs"),
            _p_chords("close", "four_on_floor", 86, description="punchy clav/guitar quarter chops"),
        ),
        "pad": (
            _p_chords("close", "half_bar_pulse", 70, description="warm organ cushion leaving air"),
            _p_chords("shell", "sustained", 68, description="slim 3rd-7th organ bed"),
            _p_chords("pad_swell", "syncopated_comp", 72, description="rhythmic funk organ swells"),
        ),
        "bass": (
            _p_bass("pocket_sync", 100, description="heavy-one syncopated funk pocket"),
            _p_bass("acid_16th", 98, description="tight accented 16th slap line"),
            _p_bass("driving_8th", 94, description="driving 8th-note disco-funk bass"),
        ),
        "arp": (
            _p_arp("chord_pulse", "16th", 1, 0.45, 88, description="muted 16th chicken-scratch"),
            _p_arp("broken_chord", "16th", 1, 0.50, 86, description="syncopated Dorian 9th cell"),
            _p_arp("up", "8th", 2, 0.60, 84, description="bouncy two-octave funk pluck"),
        ),
    },
    "bossa_nova": {
        "chords": (
            _p_chords("shell", "bossa_clave", 78, description="2-bar Brazilian bossa clave"),
            _p_chords("close", "syncopated_comp", 76, description="intimate nylon guitar comping"),
            _p_chords("rootless", "half_bar_pulse", 74, description="smooth Rio Rhodes voicings"),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 60, description="whisper-soft string cushion"),
            _p_chords("shell", "sustained", 58, description="warm 3rd-7th string bed"),
            _p_chords("close", "half_bar_pulse", 62, description="gentle ii-V-I string swell"),
        ),
        "bass": (
            _p_bass("bossa_root_fifth", 86, description="alternating root-5th bossa bass"),
            _p_bass("walking_quarter", 84, description="smooth acoustic walking bass"),
            _p_bass("pocket_sync", 85, description="syncopated Brazilian bass pulse"),
        ),
        "arp": (
            _p_arp("broken_chord", "8th", 1, 0.85, 74, description="fingerpicked nylon 8th rolls"),
            _p_arp("up_down", "8th", 1, 0.80, 76, description="flowing maj7 guitar arpeggio"),
            _p_arp("down", "8th", 2, 0.82, 72, description="descending gentle Rio cascade"),
        ),
    },
    "trap_dark_rnb": {
        "chords": (
            _p_chords("close", "sustained", 76, description="sparse dark Phrygian sustains"),
            _p_chords(
                "power_triad", "half_bar_pulse", 74, description="moody half-bar minor voicings"
            ),
            _p_chords("spread", "syncopated_comp", 78, description="nocturnal R&B chord stabs"),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 66, description="dark atmospheric drone pad"),
            _p_chords("power_triad", "sustained", 64, description="hollow fifth nocturnal bed"),
            _p_chords("spread", "half_bar_pulse", 68, description="evolving dark synth cushion"),
        ),
        "bass": (
            _p_bass("sub_808", 104, description="sustained 808 sub drops"),
            _p_bass("one_drop", 100, description="spacious trap sub pocket"),
            _p_bass("pocket_sync", 98, description="syncopated dark R&B 808 glide"),
        ),
        "arp": (
            _p_arp("up_down", "8th", 1, 0.72, 78, description="haunting minor bell ostinato"),
            _p_arp("down", "16th", 1, 0.62, 80, description="dark descending 16th pluck"),
            _p_arp(
                "broken_chord", "8th", 2, 0.75, 76, description="two-octave nocturnal bell cell"
            ),
        ),
    },
    "uk_garage": {
        "chords": (
            _p_chords("stab", "offbeat_stab", 88, description="2-step skippy organ stabs"),
            _p_chords("close", "syncopated_comp", 86, description="soulful m9 garage chords"),
            _p_chords("rootless", "trance_gate", 84, description="choppy syncopated garage gate"),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 64, description="airy nocturnal 2-step pad"),
            _p_chords("rootless", "sustained", 62, description="warm m9 atmospheric bed"),
            _p_chords("spread", "half_bar_pulse", 66, description="velvet garage string swell"),
        ),
        "bass": (
            _p_bass("pocket_sync", 98, description="rubbery 2-step sub bass"),
            _p_bass("offbeat_pump", 96, description="skippy off-beat garage sub"),
            _p_bass("rolling_16th", 94, description="rolling 16th bassline"),
        ),
        "arp": (
            _p_arp("broken_chord", "16th", 1, 0.60, 84, description="skippy 2-step 16th keys"),
            _p_arp("chord_pulse", "16th", 1, 0.55, 86, description="syncopated garage chord arp"),
            _p_arp("up_down", "8th", 2, 0.70, 82, description="shuffled two-octave EP ripple"),
        ),
    },
    "reggae_dub": {
        "chords": (
            _p_chords("stab", "reggae_skank", 86, description="strict off-beat organ skank"),
            _p_chords(
                "power_triad", "reggae_skank", 88, octave_shift=1, description="bright upper skank"
            ),
            _p_chords(
                "close", "reggae_skank", 82, turnaround=False, description="steady dub triad chop"
            ),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 66, description="spacious off-beat dub wash"),
            _p_chords("power_triad", "offbeat_stab", 70, description="off-beat dub organ swell"),
            _p_chords("close", "reggae_skank", 68, description="soft skanking pad bed"),
        ),
        "bass": (
            _p_bass("one_drop", 98, description="deep one-drop dub pocket"),
            _p_bass("offbeat_pump", 94, description="heavy off-beat dub sub"),
            _p_bass("pocket_sync", 96, description="warm root-5th reggae groove"),
        ),
        "arp": (
            _p_arp(
                "broken_chord", "8th", 1, 0.68, 78, description="bubbling reggae off-beat pluck"
            ),
            _p_arp("up", "8th", 1, 0.62, 80, description="crisp dub triad bubble"),
            _p_arp("chord_pulse", "8th", 2, 0.65, 76, description="two-octave dub echo bubble"),
        ),
    },
    "afrobeat": {
        "chords": (
            _p_chords("close", "syncopated_comp", 84, description="interlocking 3-3-2 EP groove"),
            _p_chords("stab", "bossa_clave", 86, description="syncopated Afrobeat clave stabs"),
            _p_chords("shell", "offbeat_stab", 82, description="airy Amapiano off-beat chords"),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 62, description="warm Amapiano pad cushion"),
            _p_chords("close", "sustained", 60, description="hypnotic sustained m7 bed"),
            _p_chords("spread", "half_bar_pulse", 64, description="spacious lush Afrobeat bed"),
        ),
        "bass": (
            _p_bass("pocket_sync", 96, description="bouncing log-drum syncopation"),
            _p_bass("bossa_root_fifth", 92, description="warm root-5th Afrobeat groove"),
            _p_bass("one_drop", 94, description="spacious syncopated pocket bass"),
        ),
        "arp": (
            _p_arp(
                "broken_chord", "16th", 1, 0.68, 82, description="interlocking marimba 16th cell"
            ),
            _p_arp("chord_pulse", "8th", 1, 0.72, 84, description="rhythmic pentatonic ostinato"),
            _p_arp("up_down", "16th", 2, 0.62, 80, description="two-octave log-perc ripple"),
        ),
    },
    "cinematic_ambient": {
        "chords": (
            _p_chords("spread", "sustained", 68, description="wide felt-piano Lydian sustains"),
            _p_chords(
                "power_triad", "sustained", 64, description="sparse open-triad piano sustains"
            ),
            _p_chords("close", "half_bar_pulse", 70, description="gentle evolving piano pulse"),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 60, description="atmospheric ambient drone"),
            _p_chords("power_triad", "sustained", 58, description="open-triad cinematic cloud"),
            _p_chords("close", "half_bar_pulse", 62, description="slow breathing harmonic swell"),
        ),
        "bass": (
            _p_bass("sub_808", 76, description="deep cinematic pedal drone"),
            _p_bass("one_drop", 74, description="spacious bowed sub anchor"),
            _p_bass("bossa_root_fifth", 78, description="warm root-5th film foundation"),
        ),
        "arp": (
            _p_arp("up", "8th", 2, 0.90, 68, description="gentle ascending felt-piano ripple"),
            _p_arp("up_down", "8th", 2, 0.88, 66, description="undulating ambient harp wave"),
            _p_arp("broken_chord", "8th", 1, 0.92, 70, description="legato single-octave bloom"),
        ),
    },
    "techno_acid": {
        "chords": (
            _p_chords("power_triad", "offbeat_stab", 92, description="sparse warehouse rave stabs"),
            _p_chords("stab", "trance_gate", 90, description="rhythmic gated acid stabs"),
            _p_chords(
                "close", "four_on_floor", 88, description="hypnotic driving industrial chord"
            ),
        ),
        "pad": (
            _p_chords(
                "power_triad", "pad_breathe", 68, description="cold Phrygian industrial drone"
            ),
            _p_chords(
                "spread",
                "sustained",
                66,
                octave_shift=1,
                description="high eerie open-fifth warehouse pad",
            ),
            _p_chords("spread", "half_bar_pulse", 70, description="tense pulsing techno bed"),
        ),
        "bass": (
            _p_bass("acid_16th", 104, description="grid-locked accented 303 acid line"),
            _p_bass("rolling_16th", 100, description="relentless 16th warehouse sub"),
            _p_bass("driving_8th", 98, description="pounding 8th-note techno bass"),
        ),
        "arp": (
            _p_arp(
                "trance_rolling", "16th", 1, 0.55, 96, description="hypnotic 16th 303 sequencer"
            ),
            _p_arp("chord_pulse", "16th", 1, 0.45, 98, description="acid accented pedal pulse"),
            _p_arp("up", "16th", 2, 0.50, 94, description="two-octave relentless rave arp"),
        ),
    },
    "classic_trance": {
        "chords": (
            _p_chords(
                "power_triad", "sustained", 80, description="soaring full-bar trance sustains"
            ),
            _p_chords("spread", "half_bar_pulse", 82, description="wide anthemic half-bar chords"),
            _p_chords("stab", "trance_gate", 86, description="euphoric gated 16th trance pad"),
        ),
        "pad": (
            _p_chords("pad_swell", "pad_breathe", 72, description="euphoric sustained trance wash"),
            _p_chords("close", "sustained", 70, description="tight midrange supersaw pad bed"),
            _p_chords("spread", "half_bar_pulse", 74, description="pulsing anthemic synth pad"),
        ),
        "bass": (
            _p_bass("rolling_16th", 98, description="rolling 16th gallop dodging kick"),
            _p_bass("offbeat_pump", 100, description="off-beat Euro-trance pump"),
            _p_bass("rolling_16th", 96, turnaround=False, description="steady octave-pop gallop"),
        ),
        "arp": (
            _p_arp(
                "trance_rolling", "16th", 2, 0.72, 90, description="soaring 16th trance sequence"
            ),
            _p_arp("up_down", "16th", 2, 0.62, 88, description="two-octave euphoric pendulum"),
            _p_arp("up", "16th", 1, 0.80, 86, description="tight driving 16th ascending arp"),
        ),
    },
}


def _resolve_genre_id(genre: GenrePack | None, settings: LoopSettings | None = None) -> str:
    if genre is not None and genre.id in GENRE_SYMBOLIC_PRESETS:
        return genre.id
    if settings is not None and settings.genre in GENRE_SYMBOLIC_PRESETS:
        return settings.genre
    return _DEFAULT_GENRE_ID


def _coerce_choice(raw_val: Any, valid: frozenset[str]) -> str | None:
    if not isinstance(raw_val, str):
        return None
    cleaned = raw_val.strip().lower()
    return cleaned if cleaned in valid else None


def _coerce_optional_int_in_range(raw_val: Any, low: int, high: int) -> int | None:
    if isinstance(raw_val, bool) or not isinstance(raw_val, (int, float)):
        return None
    val = round(raw_val)
    return val if low <= val <= high else None


def _coerce_optional_octaves(raw_val: Any) -> Literal[1, 2] | None:
    if isinstance(raw_val, bool) or not isinstance(raw_val, (int, float)):
        return None
    val = int(raw_val)
    if val == 1:
        return 1
    if val == 2:
        return 2
    return None


def _coerce_optional_gate(raw_val: Any) -> float | None:
    if isinstance(raw_val, bool) or not isinstance(raw_val, (int, float)):
        return None
    val = float(raw_val)
    return round(val, 4) if 0.20 <= val <= 0.95 else None


def _coerce_optional_strum_roll(raw_val: Any) -> float | None:
    if isinstance(raw_val, bool) or not isinstance(raw_val, (int, float)):
        return None
    val = float(raw_val)
    return round(val, 4) if 0.0 <= val <= _MAX_STRUM_ROLL else None


def _coerce_optional_bar_patterns(raw_val: Any) -> dict[str, list[list[Any]]] | None:
    if not isinstance(raw_val, dict):
        return None
    cleaned: dict[str, list[list[Any]]] = {}
    for raw_key, raw_rows in raw_val.items():
        try:
            bar_num = int(str(raw_key).strip())
        except ValueError:
            continue
        if not 1 <= bar_num <= 8 or not isinstance(raw_rows, list):
            continue
        valid_rows: list[list[Any]] = []
        for row in raw_rows:
            if not isinstance(row, (list, tuple)) or len(row) < 2:
                continue
            raw_beat, raw_dur = row[0], row[1]
            if isinstance(raw_beat, bool) or not isinstance(raw_beat, (int, float)):
                continue
            if isinstance(raw_dur, bool) or not isinstance(raw_dur, (int, float)):
                continue
            beat = float(raw_beat)
            dur = float(raw_dur)
            if not (0.0 <= beat < float(BEATS_PER_BAR)) or dur <= 0.0:
                continue
            valid_rows.append([round(beat, 4), round(dur, 4), *list(row[2:])])
        if valid_rows:
            cleaned[str(bar_num)] = valid_rows
    return cleaned or None


def _coerce_optional_arp_steps(raw_val: Any) -> list[int | str] | None:
    if not isinstance(raw_val, list):
        return None
    cleaned: list[int | str] = []
    for item in raw_val:
        if isinstance(item, bool):
            continue
        if isinstance(item, int):
            if 0 <= item <= 15:
                cleaned.append(item)
            continue
        if isinstance(item, str):
            token = item.strip()
            if token in (".", "-", "_") or token.lower() == "rest":
                cleaned.append(".")
            elif token.isdigit():
                val = int(token)
                if 0 <= val <= 15:
                    cleaned.append(val)
    if not cleaned or not any(isinstance(step, int) for step in cleaned):
        return None
    return cleaned


def _accent_vel_delta(raw_val: Any) -> int:
    if isinstance(raw_val, str):
        return _ACCENT_VEL_DELTA.get(raw_val.strip().lower(), 0)
    if not isinstance(raw_val, bool) and isinstance(raw_val, (int, float)):
        return max(-20, min(20, round(raw_val)))
    return 0


def _select_bar_pattern_rows(
    bar_patterns: dict[str, list[list[Any]]],
    bar_idx: int,
) -> list[list[Any]] | None:
    by_num: dict[int, list[list[Any]]] = {}
    for raw_key, rows in bar_patterns.items():
        try:
            bar_num = int(str(raw_key).strip())
        except ValueError:
            continue
        if 1 <= bar_num <= 8 and isinstance(rows, list) and rows:
            by_num[bar_num] = rows
    if not by_num:
        return None
    direct_key = bar_idx + 1
    if direct_key in by_num:
        return by_num[direct_key]
    period = max(by_num.keys())
    cycled_key = (bar_idx % period) + 1
    if cycled_key in by_num:
        return by_num[cycled_key]
    sorted_keys = sorted(by_num.keys())
    return by_num[sorted_keys[bar_idx % len(sorted_keys)]]


def parse_symbolic_directive(raw: dict[str, Any]) -> SymbolicDirective:
    """Parse and resiliently coerce an LLM-emitted symbolic JSON block into SymbolicDirective."""
    if not isinstance(raw, dict):
        raise ValueError("Symbolic directive must be a JSON object.")

    raw_engine = raw.get("engine")
    if not isinstance(raw_engine, str):
        raise ValueError("Symbolic directive is missing a valid 'engine' field.")
    engine_clean = raw_engine.strip().lower()
    if engine_clean not in _ROLE_LABELS:
        raise ValueError(f"Unsupported symbolic engine: {raw_engine!r}")
    engine: SymbolicRole = engine_clean  # type: ignore[assignment]

    rhythm_vocab = VALID_BASS_PATTERNS if engine == "bass" else VALID_CHORD_RHYTHMS
    raw_arp_rate = _coerce_choice(raw.get("arp_rate"), VALID_ARP_RATES)
    arp_rate: Literal["8th", "16th"] | None = (
        raw_arp_rate if raw_arp_rate in ("8th", "16th") else None  # type: ignore[assignment]
    )

    raw_chords = raw.get("chords")
    chords: list[str] | None = None
    if isinstance(raw_chords, list):
        cleaned_chords = [item.strip() for item in raw_chords if isinstance(item, str)]
        if any(cleaned_chords):
            chords = cleaned_chords

    raw_turnaround = raw.get("turnaround")
    turnaround = raw_turnaround if isinstance(raw_turnaround, bool) else None

    raw_variation = raw.get("variation")
    variation = (
        int(raw_variation)
        if isinstance(raw_variation, int)
        and not isinstance(raw_variation, bool)
        and raw_variation >= 0
        else 0
    )

    return SymbolicDirective(
        engine=engine,
        voicing=_coerce_choice(raw.get("voicing"), VALID_VOICINGS),
        rhythm=_coerce_choice(raw.get("rhythm"), rhythm_vocab) if engine != "arp" else None,
        arp_pattern=_coerce_choice(raw.get("arp_pattern"), VALID_ARP_PATTERNS),
        arp_rate=arp_rate,
        octaves=_coerce_optional_octaves(raw.get("octaves")),
        gate=_coerce_optional_gate(raw.get("gate")),
        octave_shift=_coerce_optional_int_in_range(raw.get("octave_shift"), -1, 1),
        velocity=_coerce_optional_int_in_range(raw.get("velocity"), 45, 115),
        turnaround=turnaround,
        variation=variation,
        chords=chords,
        bar_patterns=_coerce_optional_bar_patterns(raw.get("bar_patterns")),
        strum_roll=_coerce_optional_strum_roll(raw.get("strum_roll")),
        arp_steps=_coerce_optional_arp_steps(raw.get("arp_steps")),
    )


def _fallback_tonic_triad(key_root: str, key_mode: KeyMode) -> str:
    if key_mode not in KEY_MODES:
        raise ValueError(f"Unsupported key_mode: {key_mode!r}")
    family = mode_family_for_key_mode(key_mode)
    return key_root if family == "major" else f"{key_root}m"


def resolve_effective_bars_chords(
    chords: list[str],
    key_root: str,
    key_mode: KeyMode,
    loop_bars: LoopBars,
) -> list[str]:
    """Expand/mirror chords to `loop_bars` and replace blank/invalid symbols with a tonic triad."""
    expanded = expand_chords_for_bars(chords, bars=loop_bars)
    fallback_symbol = _fallback_tonic_triad(key_root, key_mode)
    resolved: list[str] = []
    for symbol in expanded:
        clean = symbol.strip()
        if not clean:
            resolved.append(fallback_symbol)
            continue
        segments = parse_bar_chords(clean)
        if not segments:
            resolved.append(fallback_symbol)
            continue
        valid_parts: list[str] = []
        for seg in segments:
            root_pc, _, tone_pcs = chord_pitch_classes(seg.symbol)
            if root_pc is None or not tone_pcs:
                valid_parts.append(fallback_symbol)
            else:
                valid_parts.append(seg.symbol)
        resolved.append(" | ".join(valid_parts))
    return resolved


def _parse_bar_harmony(
    symbol: str,
    key_root: str,
    key_mode: KeyMode,
    scale_pcs: set[int],
) -> tuple[int, int | None, set[int]]:
    root_pc, slash_bass_pc, tone_pcs = chord_pitch_classes(symbol)
    if root_pc is None or not tone_pcs:
        fallback = _fallback_tonic_triad(key_root, key_mode)
        root_pc, slash_bass_pc, tone_pcs = chord_pitch_classes(fallback)
    assert root_pc is not None
    if len(tone_pcs) == 1:
        # Unrecognized suffix (e.g. "Cxyz"): add diatonic triad tones inside key scale.
        ordered_scale = sorted((pc - root_pc) % 12 for pc in scale_pcs)
        for interval in (3, 4, 7, 6, 8, 5, 2):
            if len(tone_pcs) >= 3:
                break
            if interval in ordered_scale:
                tone_pcs.add((root_pc + interval) % 12)
    return root_pc, slash_bass_pc, tone_pcs


def _clamp_midi_by_octave(midi: int, min_midi: int, max_midi: int) -> int:
    if min_midi <= midi <= max_midi:
        return midi
    pc = midi % 12
    candidates = [m for m in range(min_midi, max_midi + 1) if m % 12 == pc]
    if candidates:
        return min(candidates, key=lambda m: (abs(m - midi), m))
    return max(min_midi, min(max_midi, midi))


def _fit_pc_in_range(pc: int, target_midi: int, low_midi: int, high_midi: int) -> int:
    candidates = [m for m in range(low_midi, high_midi + 1) if m % 12 == pc]
    if candidates:
        return min(candidates, key=lambda m: (abs(m - target_midi), m))
    return _clamp_midi_by_octave(target_midi, low_midi, high_midi)


def _make_note(
    midi: int,
    start_beat: float,
    duration_beats: float,
    velocity: int,
    min_midi: int,
    max_midi: int,
    loop_beats: float,
) -> NoteEvent:
    clamped_midi = _clamp_midi_by_octave(midi, min_midi, max_midi)
    clamped_start = round(max(0.0, min(loop_beats - MIN_DURATION_BEATS, start_beat)), 4)
    max_dur = max(MIN_DURATION_BEATS, loop_beats - clamped_start)
    clamped_dur = round(max(MIN_DURATION_BEATS, min(duration_beats, max_dur)), 4)
    clamped_vel = max(45, min(120, velocity))
    return NoteEvent(
        midi=clamped_midi,
        pitch=midi_to_pitch(clamped_midi),
        start_beat=clamped_start,
        duration_beats=clamped_dur,
        velocity=clamped_vel,
    )


def _compute_chord_register(
    min_midi: int,
    max_midi: int,
    role: Literal["chords", "pad"],
    voicing: str,
    octave_shift: int,
    arrangement: ArrangementContext | None = None,
) -> tuple[int, int]:
    span = max_midi - min_midi
    if arrangement is not None:
        arr_low = max(min_midi, arrangement.target_low_midi)
        arr_high = min(max_midi, arrangement.target_high_midi)
        if arr_high - arr_low >= min(12, span):
            return arr_low, arr_high

    shift = max(-1, min(1, octave_shift)) * 12
    if role == "pad":
        pref_low, pref_high = 48, 72
    elif voicing in ("stab", "power_triad"):
        pref_low, pref_high = 55, 76
    else:
        pref_low, pref_high = 48, 76

    reg_low = max(min_midi, pref_low + shift)
    reg_high = min(max_midi, pref_high + shift)
    if reg_high - reg_low < min(12, span):
        center = max(min_midi, min(max_midi, (pref_low + pref_high) // 2 + shift))
        width = min(24, span)
        reg_low = max(min_midi, center - width // 2)
        reg_high = min(max_midi, reg_low + width)
        if reg_high == max_midi:
            reg_low = max(min_midi, max_midi - width)
    return reg_low, reg_high


def _select_voicing_pcs(
    root_pc: int,
    slash_bass_pc: int | None,
    tone_pcs: set[int],
    voicing: str,
) -> list[int]:
    """Order and filter chord pitch classes according to requested voicing color."""

    def pick_by_intervals(intervals: tuple[int, ...]) -> list[int]:
        found: list[int] = []
        for interval in intervals:
            pc = (root_pc + interval) % 12
            if pc in tone_pcs and pc not in found:
                found.append(pc)
        return found

    thirds = pick_by_intervals((3, 4, 2, 5))
    fifths = pick_by_intervals((7, 6, 8))
    sevenths = pick_by_intervals((10, 11, 9))
    extensions = pick_by_intervals((2, 1, 5, 6, 8, 9))

    def build_ordered(base: list[int], limit: int = 5) -> list[int]:
        ordered: list[int] = []
        if slash_bass_pc is not None:
            ordered.append(slash_bass_pc)
        for pc in base:
            if pc not in ordered:
                ordered.append(pc)
        for pc in sorted(tone_pcs):
            if pc not in ordered and len(ordered) < limit:
                ordered.append(pc)
        return ordered[:limit]

    if voicing == "power_triad":
        core = [root_pc, *thirds[:1], *fifths[:1]]
        return build_ordered(core, limit=3)

    if voicing == "shell":
        bass = slash_bass_pc if slash_bass_pc is not None else root_pc
        color = sevenths[:1] or fifths[:1]
        core = [bass, *thirds[:1], *color]
        if len(core) < 3:
            core.extend(fifths[:1] + extensions[:1])
        return build_ordered(core, limit=3)

    if voicing == "rootless":
        if slash_bass_pc is not None:
            core = [slash_bass_pc, *thirds[:1], *sevenths[:1], *extensions[:1], *fifths[:1]]
            return build_ordered(core, limit=4)
        non_root = [pc for pc in (*thirds, *sevenths, *extensions, *fifths) if pc != root_pc]
        deduped: list[int] = []
        for pc in non_root:
            if pc not in deduped:
                deduped.append(pc)
        if len(deduped) >= 3:
            return deduped[:4]
        return build_ordered([root_pc, *thirds, *fifths, *sevenths], limit=4)

    if voicing == "stab":
        core = (
            [slash_bass_pc, *thirds[:1], *fifths[:1], *sevenths[:1]]
            if slash_bass_pc is not None
            else (
                [*thirds[:1], *sevenths[:1], *fifths[:1], *extensions[:1]]
                if sevenths
                else [root_pc, *thirds[:1], *fifths[:1]]
            )
        )
        return build_ordered(core, limit=4)

    # "close", "spread", "pad_swell"
    core = [root_pc, *thirds[:1], *fifths[:1], *sevenths[:1], *extensions[:1]]
    limit = 4 if voicing in ("spread", "pad_swell") else 5
    return build_ordered(core, limit=limit)


def _generate_voicing_candidates(
    pcs: list[int],
    required_bass_pc: int | None,
    voicing: str,
    reg_low: int,
    reg_high: int,
) -> list[list[int]]:
    unique_pcs = list(dict.fromkeys(pcs))
    if not unique_pcs:
        return []

    candidates: list[list[int]] = []
    seen: set[tuple[int, ...]] = set()

    def _add(notes: list[int]) -> None:
        ordered = sorted(set(notes))
        if len(ordered) != len(unique_pcs):
            return
        if ordered[0] < reg_low or ordered[-1] > reg_high:
            return
        if required_bass_pc is not None and (ordered[0] % 12) != required_bass_pc:
            return
        key = tuple(ordered)
        if key not in seen:
            seen.add(key)
            candidates.append(ordered)

    allowed_starts = {required_bass_pc} if required_bass_pc is not None else set(unique_pcs)
    for m0 in range(reg_low, reg_high + 1):
        if (m0 % 12) not in allowed_starts:
            continue
        close_stack = [m0]
        for pc in unique_pcs:
            if pc == m0 % 12:
                continue
            offset = (pc - m0) % 12
            if offset == 0:
                offset = 12
            close_stack.append(m0 + offset)
        close_stack.sort()
        _add(close_stack)

        # Open / drop-2 variants for wider spread/pad textures and smooth cross-bar pivots.
        if len(close_stack) >= 3 and voicing in ("spread", "pad_swell", "close", "rootless"):
            for lift_idx in range(1, len(close_stack)):
                lifted = list(close_stack)
                lifted[lift_idx] += 12
                _add(lifted)
        if len(close_stack) >= 4 and voicing in ("spread", "pad_swell"):
            spread_two = [
                close_stack[0],
                close_stack[1] + 12,
                close_stack[2],
                *(n + 12 for n in close_stack[3:]),
            ]
            _add(spread_two)

    if not candidates:
        # Fallback within exact register without requiring full tight stack.
        center = (reg_low + reg_high) // 2
        fallback: list[int] = []
        if required_bass_pc is not None:
            bass_candidates = [
                m for m in range(reg_low, reg_high + 1) if m % 12 == required_bass_pc
            ]
            if bass_candidates:
                bass_note = min(bass_candidates, key=lambda m: (abs(m - (reg_low + 4)), m))
                fallback.append(bass_note)
                for pc in unique_pcs:
                    if pc == required_bass_pc:
                        continue
                    above = [m for m in range(bass_note + 1, reg_high + 1) if m % 12 == pc]
                    if above:
                        target = max(bass_note + 4, center)
                        fallback.append(min(above, key=lambda m: (abs(m - target), m)))
                    else:
                        in_reg = [m for m in range(reg_low, reg_high + 1) if m % 12 == pc]
                        if in_reg:
                            fallback.append(min(in_reg, key=lambda m: (abs(m - center), m)))
        if not fallback:
            for pc in unique_pcs:
                in_reg = [m for m in range(reg_low, reg_high + 1) if m % 12 == pc]
                if in_reg:
                    fallback.append(min(in_reg, key=lambda m: (abs(m - center), m)))
        deduped = sorted(set(fallback))
        if deduped:
            candidates.append(deduped)

    return candidates


def _voicing_distance(prev: list[int], curr: list[int]) -> float:
    if len(prev) == len(curr):
        return float(sum(abs(a - b) for a, b in zip(prev, curr, strict=True)))
    # Order-preserving monotonic alignment when consecutive chords have different voice counts.
    shorter, longer = (prev, curr) if len(prev) < len(curr) else (curr, prev)
    n_short, n_long = len(shorter), len(longer)
    dp = [[float("inf")] * (n_long + 1) for _ in range(n_short + 1)]
    for j in range(n_long + 1):
        dp[0][j] = 0.0
    for i in range(1, n_short + 1):
        for j in range(i, n_long - (n_short - i) + 1):
            dp[i][j] = min(
                dp[i][j - 1],
                dp[i - 1][j - 1] + abs(shorter[i - 1] - longer[j - 1]),
            )
    matched = dp[n_short][n_long]
    mean_diff = abs(sum(curr) / len(curr) - sum(prev) / len(prev))
    return matched + 0.5 * mean_diff


def _solve_bar_voicings(
    harmonies: list[tuple[int, int | None, set[int]]],
    voicing: str,
    reg_low: int,
    reg_high: int,
) -> list[list[int]]:
    target_center = (reg_low + reg_high) / 2.0
    chosen: list[list[int]] = []
    prev_sig: tuple[int, int | None, frozenset[int]] | None = None

    for bar_idx, (root_pc, slash_bass_pc, tone_pcs) in enumerate(harmonies):
        pcs = _select_voicing_pcs(root_pc, slash_bass_pc, tone_pcs, voicing)
        sig = (root_pc, slash_bass_pc, frozenset(pcs))
        if bar_idx > 0 and prev_sig == sig:
            chosen.append(list(chosen[-1]))
            continue

        candidates = _generate_voicing_candidates(
            pcs=pcs,
            required_bass_pc=slash_bass_pc,
            voicing=voicing,
            reg_low=reg_low,
            reg_high=reg_high,
        )
        if not candidates:
            chosen.append([])
            prev_sig = sig
            continue

        desired_bass = slash_bass_pc if slash_bass_pc is not None else root_pc
        if not chosen:
            best = min(
                candidates,
                key=lambda cand: (
                    abs((sum(cand) / len(cand)) - target_center)
                    + (0.5 if (cand[0] % 12) != desired_bass else 0.0)
                    + (
                        -1.5
                        if voicing in ("spread", "pad_swell") and (cand[-1] - cand[0]) >= 12
                        else 0.0
                    )
                ),
            )
        else:
            prev = chosen[-1]
            best = min(
                candidates,
                key=lambda cand: (
                    _voicing_distance(prev, cand)
                    + 0.15 * abs((sum(cand) / len(cand)) - target_center)
                    + (
                        -0.6
                        if voicing in ("spread", "pad_swell") and (cand[-1] - cand[0]) >= 12
                        else 0.0
                    )
                ),
            )
        chosen.append(best)
        prev_sig = sig

    return chosen


def _chord_rhythm_slots(
    rhythm: str,
    bar_idx: int,
    variation: int,
    genre: GenrePack | None,
) -> list[tuple[float, float, int]]:
    """Return `(beat_in_bar, duration, velocity_offset)` slots for one 4/4 bar."""
    is_even = bar_idx % 2 == 1
    var = variation % 3
    if rhythm == "reggae_skank":
        return [(0.5, 0.25, 2), (1.5, 0.25, -2), (2.5, 0.25, 4), (3.5, 0.25, -4)]
    if rhythm == "pad_breathe":
        if genre is not None and genre.offbeat_chords_only:
            return [(0.5, 1.75, 2), (2.5, 1.25, -2)]
        return [(0.0, 3.85, 0)] if var != 2 else [(0.0, 1.85, 2), (2.0, 1.85, -2)]
    if rhythm == "sustained":
        return [(0.0, 3.85, 2)]
    if rhythm == "half_bar_pulse":
        return [(0.0, 1.85, 4), (2.0, 1.85, -2)]
    if rhythm == "four_on_floor":
        return [(0.0, 0.75, 6), (1.0, 0.75, -2), (2.0, 0.75, 3), (3.0, 0.75, -4)]
    if rhythm == "bossa_clave":
        if is_even:
            return [(0.5, 0.75, 0), (2.0, 1.0, 4), (3.5, 0.4, -4)]
        return [(0.0, 0.75, 4), (1.5, 1.0, 6), (3.0, 0.75, -2)]
    if rhythm == "offbeat_stab":
        if is_even:
            return [(0.75, 0.45, 4), (2.5, 0.5, 6), (3.5, 0.35, -4)]
        return [(0.75, 0.45, 2), (1.5, 0.45, 6), (2.5, 0.5, 4), (3.25, 0.4, -4)]
    if rhythm == "trance_gate":
        if var == 1:
            return [
                (0.0, 0.2, 6),
                (0.75, 0.2, 2),
                (1.5, 0.2, 4),
                (2.0, 0.2, 6),
                (2.75, 0.2, 2),
                (3.5, 0.2, 0),
            ]
        return [
            (0.0, 0.2, 6),
            (0.5, 0.2, -4),
            (0.75, 0.2, 2),
            (1.5, 0.2, 4),
            (2.0, 0.2, 6),
            (2.5, 0.2, -4),
            (2.75, 0.2, 2),
            (3.5, 0.2, 0),
        ]
    # "syncopated_comp" default
    if is_even:
        return [(0.5, 0.75, 0), (1.75, 0.5, -2), (2.75, 0.65, 4), (3.5, 0.4, -4)]
    return [(0.0, 1.2, 6), (1.5, 0.8, 2), (2.75, 0.5, 4), (3.5, 0.4, -4)]


def _turnaround_top_shift(
    voicing_notes: list[int],
    allowed_pcs: set[int],
    reg_low: int,
    reg_high: int,
) -> list[int]:
    if len(voicing_notes) < 2:
        return list(voicing_notes)
    top = voicing_notes[-1]
    for delta in (2, 1, -1, -2, 3, -3):
        cand = top + delta
        if reg_low <= cand <= reg_high and (cand % 12) in allowed_pcs and cand not in voicing_notes:
            return sorted([*voicing_notes[:-1], cand])
    return list(voicing_notes)


def _segment_index_for_beat(segments: list[BarChordSegment], beat_in_bar: float) -> int:
    for idx, seg in enumerate(segments):
        if seg.start_beat <= beat_in_bar < seg.end_beat:
            return idx
    return len(segments) - 1


def _custom_chord_slots(rows: list[list[Any]]) -> list[tuple[float, float, int, bool]]:
    slots: list[tuple[float, float, int, bool]] = []
    for row in rows:
        if not isinstance(row, (list, tuple)) or len(row) < 2:
            continue
        raw_beat, raw_dur = row[0], row[1]
        if isinstance(raw_beat, bool) or not isinstance(raw_beat, (int, float)):
            continue
        if isinstance(raw_dur, bool) or not isinstance(raw_dur, (int, float)):
            continue
        beat = float(raw_beat)
        dur = float(raw_dur)
        if not (0.0 <= beat < float(BEATS_PER_BAR)) or dur <= 0.0:
            continue
        vel_delta = _accent_vel_delta(row[2]) if len(row) >= 3 else 0
        anticipate_next = bool(row[3]) if len(row) >= 4 and isinstance(row[3], bool) else False
        slots.append((round(beat, 4), round(dur, 4), vel_delta, anticipate_next))
    slots.sort(key=lambda item: item[0])
    return slots


def _custom_bass_slots(rows: list[list[Any]]) -> list[tuple[float, float, str, int]]:
    slots: list[tuple[float, float, str, int]] = []
    for row in rows:
        if not isinstance(row, (list, tuple)) or len(row) < 2:
            continue
        raw_beat, raw_dur = row[0], row[1]
        if isinstance(raw_beat, bool) or not isinstance(raw_beat, (int, float)):
            continue
        if isinstance(raw_dur, bool) or not isinstance(raw_dur, (int, float)):
            continue
        beat = float(raw_beat)
        dur = float(raw_dur)
        if not (0.0 <= beat < float(BEATS_PER_BAR)) or dur <= 0.0:
            continue
        token = (
            row[2].strip().lower()
            if len(row) >= 3 and isinstance(row[2], str) and row[2].strip()
            else "root"
        )
        vel_delta = _accent_vel_delta(row[3]) if len(row) >= 4 else 0
        slots.append((round(beat, 4), round(dur, 4), token, vel_delta))
    slots.sort(key=lambda item: item[0])
    return slots


def compose_chords(
    chords: list[str],
    key_root: str,
    key_mode: KeyMode,
    loop_bars: LoopBars,
    instrument: InstrumentSpec,
    role: Literal["chords", "pad"] = "chords",
    voicing: str = "close",
    rhythm: str = "sustained",
    octave_shift: int = 0,
    velocity: int = 84,
    turnaround: bool = True,
    variation: int = 0,
    genre: GenrePack | None = None,
    bar_patterns: dict[str, list[list[Any]]] | None = None,
    strum_roll: float | None = None,
    arrangement: ArrangementContext | None = None,
) -> list[NoteEvent]:
    """Compose voice-led straight-grid chord or pad NoteEvents inside instrument range."""
    resolved_voicing = voicing if voicing in VALID_VOICINGS else "close"
    resolved_rhythm = rhythm if rhythm in VALID_CHORD_RHYTHMS else "sustained"
    if genre is not None and genre.offbeat_chords_only and role == "chords":
        resolved_rhythm = "reggae_skank"

    if strum_roll is not None:
        effective_roll = max(0.0, min(_MAX_STRUM_ROLL, float(strum_roll)))
    elif role == "chords" and genre is not None and genre.id in _DEFAULT_STRUM_ROLL_GENRES:
        effective_roll = _DEFAULT_STRUM_ROLL
    else:
        effective_roll = 0.0

    min_midi, max_midi = parse_octave_range(instrument.octave_range)
    reg_low, reg_high = _compute_chord_register(
        min_midi=min_midi,
        max_midi=max_midi,
        role=role,
        voicing=resolved_voicing,
        octave_shift=octave_shift,
        arrangement=arrangement,
    )
    scale_pcs = scale_pitch_classes(key_root, key_mode)
    resolved_chords = resolve_effective_bars_chords(chords, key_root, key_mode, loop_bars)

    bar_seg_lists: list[list[BarChordSegment]] = []
    all_harmonies: list[tuple[int, int | None, set[int]]] = []
    for sym in resolved_chords:
        segs = parse_bar_chords(sym)
        if not segs:
            segs = [
                BarChordSegment(
                    0.0, float(BEATS_PER_BAR), _fallback_tonic_triad(key_root, key_mode)
                )
            ]
        bar_seg_lists.append(segs)
        for seg in segs:
            all_harmonies.append(_parse_bar_harmony(seg.symbol, key_root, key_mode, scale_pcs))

    all_voicings = _solve_bar_voicings(all_harmonies, resolved_voicing, reg_low, reg_high)
    bar_entries: list[
        list[tuple[BarChordSegment, tuple[int, int | None, set[int]], list[int]]]
    ] = []
    cursor = 0
    for segs in bar_seg_lists:
        entries: list[tuple[BarChordSegment, tuple[int, int | None, set[int]], list[int]]] = []
        for seg in segs:
            entries.append((seg, all_harmonies[cursor], all_voicings[cursor]))
            cursor += 1
        bar_entries.append(entries)

    loop_beats = loop_beats_for_bars(loop_bars)
    notes: list[NoteEvent] = []
    phrase_arc = (0, -2, 2, 3, -1, -3, 2, 4)

    for bar_idx in range(loop_bars):
        bar_start = bar_idx * float(BEATS_PER_BAR)
        entries = bar_entries[bar_idx]
        segs = bar_seg_lists[bar_idx]
        if not any(v for _, _, v in entries):
            continue

        using_custom_slots = False
        slots: list[tuple[float, float, int, bool]] = []
        if bar_patterns:
            custom_rows = _select_bar_pattern_rows(bar_patterns, bar_idx)
            if custom_rows:
                slots = _custom_chord_slots(custom_rows)
                using_custom_slots = bool(slots)

        if not using_custom_slots:
            slots = [
                (beat, dur, vel_delta, False)
                for beat, dur, vel_delta in _chord_rhythm_slots(
                    resolved_rhythm, bar_idx, variation, genre
                )
            ]
            if len(entries) == 2 and not any(beat >= 2.0 for beat, _, _, _ in slots):
                slots.append((2.0, 1.85, -2, False))
                slots.sort(key=lambda item: item[0])

        # Subtle turnaround anticipation on bar 4 (and bar 8) for held chord rhythms.
        is_turn_bar = turnaround and bar_idx in (3, loop_bars - 1)
        if (
            not using_custom_slots
            and is_turn_bar
            and role == "chords"
            and resolved_rhythm in ("sustained", "half_bar_pulse")
            and not (genre is not None and genre.offbeat_chords_only)
        ):
            last_beat, last_dur, last_vel, last_ant = slots[-1]
            slots = [
                *slots[:-1],
                (last_beat, min(last_dur, max(0.5, 3.4 - last_beat)), last_vel, last_ant),
                (3.5, 0.45, -2, False),
            ]

        for slot_idx, (beat_in_bar, planned_dur, beat_vel_delta, anticipate_next) in enumerate(
            slots
        ):
            next_beat = (
                slots[slot_idx + 1][0] if slot_idx + 1 < len(slots) else float(BEATS_PER_BAR)
            )
            if len(entries) == 2 and beat_in_bar < 2.0 and not anticipate_next:
                next_beat = min(next_beat, 2.0)
            dur = min(planned_dur, max(MIN_DURATION_BEATS, next_beat - beat_in_bar - 0.03))
            start = bar_start + beat_in_bar

            if anticipate_next:
                _, (_, _, tone_pcs), voicing_notes = bar_entries[(bar_idx + 1) % loop_bars][0]
            else:
                seg_idx = _segment_index_for_beat(segs, beat_in_bar)
                _, (_, _, tone_pcs), voicing_notes = entries[seg_idx]

            if not voicing_notes:
                continue

            if (
                not anticipate_next
                and is_turn_bar
                and slot_idx == len(slots) - 1
                and beat_in_bar >= 2.0
            ):
                use_notes = _turnaround_top_shift(
                    voicing_notes, scale_pcs | tone_pcs, reg_low, reg_high
                )
            else:
                use_notes = voicing_notes

            num_voices = len(use_notes)
            for v_idx, midi in enumerate(use_notes):
                # Expressive inner/top voice shaping so velocities are never flat.
                if v_idx == num_voices - 1:
                    voice_delta = 3
                elif v_idx == 0:
                    voice_delta = 1
                else:
                    voice_delta = -2 - (v_idx % 2)
                vel = (
                    velocity + phrase_arc[bar_idx % len(phrase_arc)] + beat_vel_delta + voice_delta
                )
                voice_offset = round(v_idx * effective_roll, 4)
                voice_dur = max(MIN_DURATION_BEATS, dur - voice_offset)
                notes.append(
                    _make_note(
                        midi=midi,
                        start_beat=start + voice_offset,
                        duration_beats=voice_dur,
                        velocity=vel,
                        min_midi=min_midi,
                        max_midi=max_midi,
                        loop_beats=loop_beats,
                    )
                )

    notes.sort(key=lambda item: (item.start_beat, item.midi))
    return notes


def _bass_rhythm_slots(
    pattern: str,
    bar_idx: int,
    variation: int,
    turnaround: bool,
) -> list[tuple[float, float, str, int]]:
    is_even = bar_idx % 2 == 1
    var = variation % 3
    end_token = "approach" if turnaround else "fifth"

    if pattern == "rolling_16th":
        if var == 2:
            return [
                (0.25, 0.22, "anchor", -8),
                (0.5, 0.22, "anchor", 8),
                (0.75, 0.22, "fifth", 2),
                (1.25, 0.22, "anchor", -8),
                (1.5, 0.22, "octave", 8),
                (1.75, 0.22, "fifth", 0),
                (2.25, 0.22, "anchor", -6),
                (2.5, 0.22, "anchor", 8),
                (2.75, 0.22, "octave", 4),
                (3.25, 0.22, "anchor", -6),
                (3.5, 0.22, "octave", 6),
                (3.75, 0.22, end_token, 0),
            ]
        return [
            (0.25, 0.22, "anchor", -8),
            (0.5, 0.22, "anchor", 8),
            (0.75, 0.22, "octave", 2),
            (1.25, 0.22, "anchor", -8),
            (1.5, 0.22, "anchor", 8),
            (1.75, 0.22, "octave", 2),
            (2.25, 0.22, "anchor", -6),
            (2.5, 0.22, "fifth", 8),
            (2.75, 0.22, "octave", 2),
            (3.25, 0.22, "anchor", -6),
            (3.5, 0.22, end_token, 6),
            (3.75, 0.22, "octave", 0),
        ]

    if pattern == "offbeat_pump":
        if var == 1:
            return [
                (0.75, 0.5, "anchor", 8),
                (1.5, 0.5, "anchor", 2),
                (2.5, 0.5, "third", 6),
                (3.25, 0.5, end_token, -2),
            ]
        return [
            (0.5, 0.45, "anchor", 8),
            (1.5, 0.45, "anchor", 2),
            (2.5, 0.45, "octave", 6),
            (3.5, 0.45, end_token, -2),
        ]

    if pattern == "driving_8th":
        return [
            (0.0, 0.38, "anchor", 8),
            (0.5, 0.38, "anchor", -4),
            (1.0, 0.38, "octave", 4),
            (1.5, 0.38, "anchor", -4),
            (2.0, 0.38, "anchor", 6),
            (2.5, 0.38, "fifth", -2),
            (3.0, 0.38, "octave", 4),
            (3.5, 0.38, end_token, 0),
        ]

    if pattern == "walking_quarter":
        return [
            (0.0, 0.88, "anchor", 8),
            (1.0, 0.88, "third", -2),
            (2.0, 0.88, "fifth", 4),
            (3.0, 0.88, "approach" if turnaround else "b7_or_fifth", -2),
        ]

    if pattern == "bossa_root_fifth":
        return [
            (0.0, 1.35, "anchor", 6),
            (1.5, 0.42, "anchor", -6),
            (2.0, 1.35, "fifth", 4),
            (3.5, 0.42, end_token, -4),
        ]

    if pattern == "one_drop":
        if is_even:
            return [
                (1.0, 0.9, "anchor", 8),
                (2.5, 0.75, "fifth", 2),
                (3.5, 0.42, end_token, -4),
            ]
        return [
            (0.0, 0.95, "anchor", 10),
            (1.5, 0.45, "fifth", -4),
            (2.5, 0.95, "anchor", 6),
        ]

    if pattern == "sub_808":
        if is_even:
            return [
                (0.0, 1.75, "anchor", 10),
                (3.0, 0.8, "fifth" if not turnaround else "approach", -4),
            ]
        return [
            (0.0, 1.45, "anchor", 10),
            (2.75, 1.0, "anchor", 4),
        ]

    if pattern == "acid_16th":
        return [
            (0.0, 0.2, "anchor", 12),
            (0.5, 0.2, "anchor", -14),
            (0.75, 0.2, "octave", 14),
            (1.25, 0.2, "anchor", -10),
            (1.5, 0.2, "fifth", 6),
            (2.0, 0.2, "anchor", 10),
            (2.75, 0.2, "octave", 14),
            (3.5, 0.2, end_token, 2),
        ]

    # "pocket_sync" default
    if is_even:
        return [
            (0.0, 0.65, "anchor", 8),
            (0.75, 0.45, "anchor", -6),
            (1.5, 0.7, "fifth", 2),
            (2.75, 0.45, "octave", 4),
            (3.5, 0.42, end_token, -2),
        ]
    return [
        (0.0, 1.15, "anchor", 8),
        (1.5, 0.45, "fifth", -4),
        (2.25, 0.45, "b7_or_fifth", 2),
        (3.0, 0.4, "octave", 4),
        (3.5, 0.42, end_token, -2),
    ]


def _pick_chord_interval_pc(
    root_pc: int, tone_pcs: set[int], intervals: tuple[int, ...]
) -> int | None:
    for interval in intervals:
        cand = (root_pc + interval) % 12
        if cand in tone_pcs:
            return cand
    return None


def _pick_diatonic_approach_midi(
    anchor_midi: int,
    next_anchor_midi: int,
    scale_pcs: set[int],
    bass_low: int,
    bass_high: int,
) -> int:
    candidates = [
        m
        for m in range(bass_low, bass_high + 1)
        if (m % 12) in scale_pcs and 1 <= abs(m - next_anchor_midi) <= 3
    ]
    if candidates:
        return min(
            candidates,
            key=lambda m: (
                abs(m - next_anchor_midi),
                1 if m == anchor_midi else 0,
                abs(m - anchor_midi),
                m,
            ),
        )
    fallback = [m for m in range(bass_low, bass_high + 1) if (m % 12) in scale_pcs]
    if fallback:
        return min(fallback, key=lambda m: (abs(m - next_anchor_midi), m))
    return anchor_midi


def _enforce_strict_monophony(notes: list[NoteEvent], loop_beats: float) -> list[NoteEvent]:
    """Guarantee zero simultaneous onsets and zero overlapping bass note intervals."""
    if not notes:
        return []
    ordered = sorted(notes, key=lambda n: (n.start_beat, -n.velocity, n.midi))
    deduped: list[NoteEvent] = []
    for note in ordered:
        if deduped and note.start_beat - deduped[-1].start_beat <= 0.05 + 1e-6:
            continue
        deduped.append(note)

    trimmed: list[NoteEvent] = []
    for idx, note in enumerate(deduped):
        next_start = deduped[idx + 1].start_beat if idx + 1 < len(deduped) else loop_beats
        max_dur = next_start - note.start_beat
        gap = 0.01 if max_dur > MIN_DURATION_BEATS + 0.01 else 0.0
        dur = round(max(MIN_DURATION_BEATS, min(note.duration_beats, max_dur - gap)), 4)
        trimmed.append(note.model_copy(update={"duration_beats": dur}))
    return trimmed


def _pick_diatonic_passing_midi(
    anchor_midi: int,
    next_anchor_midi: int,
    scale_pcs: set[int],
    bass_low: int,
    bass_high: int,
) -> int:
    low_bound = min(anchor_midi, next_anchor_midi)
    high_bound = max(anchor_midi, next_anchor_midi)
    if high_bound - low_bound >= 2:
        between = [
            m
            for m in range(max(bass_low, low_bound + 1), min(bass_high, high_bound - 1) + 1)
            if (m % 12) in scale_pcs
        ]
        if between:
            mid = (anchor_midi + next_anchor_midi) / 2.0
            return min(between, key=lambda m: (abs(m - mid), abs(m - anchor_midi), m))
    return _pick_diatonic_approach_midi(
        anchor_midi=anchor_midi,
        next_anchor_midi=next_anchor_midi,
        scale_pcs=scale_pcs,
        bass_low=bass_low,
        bass_high=bass_high,
    )


def compose_bass(
    chords: list[str],
    key_root: str,
    key_mode: KeyMode,
    loop_bars: LoopBars,
    instrument: InstrumentSpec,
    pattern: str = "pocket_sync",
    octave_shift: int = 0,
    velocity: int = 92,
    turnaround: bool = True,
    variation: int = 0,
    genre: GenrePack | None = None,
    bar_patterns: dict[str, list[list[Any]]] | None = None,
) -> list[NoteEvent]:
    """Compose a strictly monophonic genre bassline inside instrument range."""
    resolved_pattern = pattern if pattern in VALID_BASS_PATTERNS else "pocket_sync"
    if (
        genre is not None
        and genre.bass_avoid_downbeat
        and resolved_pattern not in _DOWNBEAT_DODGING_BASS_PATTERNS
    ):
        resolved_pattern = (
            "rolling_16th"
            if resolved_pattern in ("driving_8th", "acid_16th") or genre.id == "classic_trance"
            else "offbeat_pump"
        )

    min_midi, max_midi = parse_octave_range(instrument.octave_range)
    bass_low = min_midi
    bass_high = min(max_midi, max(60, min_midi + 18))
    shift = max(-1, min(1, octave_shift)) * 12
    base_target = 31 if resolved_pattern == "sub_808" else 38
    target_midi = max(
        bass_low,
        min(bass_high - 6 if bass_high - bass_low >= 12 else bass_high, base_target + shift),
    )

    scale_pcs = scale_pitch_classes(key_root, key_mode)
    resolved_chords = resolve_effective_bars_chords(chords, key_root, key_mode, loop_bars)

    bar_seg_lists: list[list[BarChordSegment]] = []
    bar_entries: list[list[tuple[BarChordSegment, tuple[int, int | None, set[int]], int]]] = []
    for sym in resolved_chords:
        segs = parse_bar_chords(sym)
        if not segs:
            segs = [
                BarChordSegment(
                    0.0, float(BEATS_PER_BAR), _fallback_tonic_triad(key_root, key_mode)
                )
            ]
        bar_seg_lists.append(segs)
        entries: list[tuple[BarChordSegment, tuple[int, int | None, set[int]], int]] = []
        for seg in segs:
            harmony = _parse_bar_harmony(seg.symbol, key_root, key_mode, scale_pcs)
            root_pc, slash_bass_pc, _ = harmony
            anchor_pc = slash_bass_pc if slash_bass_pc is not None else root_pc
            anchor_midi = _fit_pc_in_range(anchor_pc, target_midi, bass_low, bass_high)
            entries.append((seg, harmony, anchor_midi))
        bar_entries.append(entries)

    loop_beats = loop_beats_for_bars(loop_bars)
    raw_notes: list[NoteEvent] = []

    for bar_idx in range(loop_bars):
        bar_start = bar_idx * float(BEATS_PER_BAR)
        segs = bar_seg_lists[bar_idx]
        entries = bar_entries[bar_idx]

        using_custom_slots = False
        slots: list[tuple[float, float, str, int]] = []
        if bar_patterns:
            custom_rows = _select_bar_pattern_rows(bar_patterns, bar_idx)
            if custom_rows:
                slots = _custom_bass_slots(custom_rows)
                using_custom_slots = bool(slots)
        if not using_custom_slots:
            slots = _bass_rhythm_slots(resolved_pattern, bar_idx, variation, turnaround)

        seen_seg_indices: set[int] = set()
        for beat_in_bar, dur, token, vel_delta in slots:
            if genre is not None and genre.bass_avoid_downbeat and beat_in_bar <= 0.05:
                continue
            seg_idx = _segment_index_for_beat(segs, beat_in_bar)
            is_first_in_new_seg = seg_idx > 0 and seg_idx not in seen_seg_indices
            seen_seg_indices.add(seg_idx)
            effective_token = (
                "anchor" if (is_first_in_new_seg and not using_custom_slots) else token
            )
            _, (root_pc, _, tone_pcs), anchor_midi = entries[seg_idx]
            if seg_idx + 1 < len(entries):
                next_anchor_midi = entries[seg_idx + 1][2]
            else:
                next_anchor_midi = bar_entries[(bar_idx + 1) % loop_bars][0][2]

            fifth_pc = _pick_chord_interval_pc(root_pc, tone_pcs, (7, 6, 8))
            third_pc = _pick_chord_interval_pc(root_pc, tone_pcs, (3, 4, 2, 5))
            seventh_pc = _pick_chord_interval_pc(root_pc, tone_pcs, (10, 11, 9))

            octave_midi = anchor_midi + 12 if anchor_midi + 12 <= bass_high else anchor_midi
            fifth_midi = (
                _fit_pc_in_range(fifth_pc, anchor_midi + 5, bass_low, bass_high)
                if fifth_pc is not None
                else octave_midi
            )
            third_midi = (
                _fit_pc_in_range(third_pc, anchor_midi + 3, bass_low, bass_high)
                if third_pc is not None
                else fifth_midi
            )
            seventh_midi = (
                _fit_pc_in_range(seventh_pc, anchor_midi + 8, bass_low, bass_high)
                if seventh_pc is not None
                else fifth_midi
            )
            approach_midi = _pick_diatonic_approach_midi(
                anchor_midi=anchor_midi,
                next_anchor_midi=next_anchor_midi,
                scale_pcs=scale_pcs,
                bass_low=bass_low,
                bass_high=bass_high,
            )
            passing_midi = _pick_diatonic_passing_midi(
                anchor_midi=anchor_midi,
                next_anchor_midi=next_anchor_midi,
                scale_pcs=scale_pcs,
                bass_low=bass_low,
                bass_high=bass_high,
            )

            token_map = {
                "anchor": anchor_midi,
                "root": anchor_midi,
                "1": anchor_midi,
                "octave": octave_midi,
                "8": octave_midi,
                "fifth": fifth_midi,
                "5": fifth_midi,
                "third": third_midi,
                "3": third_midi,
                "seventh": seventh_midi,
                "7": seventh_midi,
                "b7_or_fifth": seventh_midi,
                "approach": approach_midi,
                "passing": passing_midi,
            }
            midi = token_map.get(effective_token, anchor_midi)
            raw_notes.append(
                _make_note(
                    midi=midi,
                    start_beat=bar_start + beat_in_bar,
                    duration_beats=dur,
                    velocity=velocity + vel_delta,
                    min_midi=min_midi,
                    max_midi=max_midi,
                    loop_beats=loop_beats,
                )
            )

    return _enforce_strict_monophony(raw_notes, loop_beats)


def _build_arp_pool(
    tone_pcs: set[int],
    min_midi: int,
    max_midi: int,
    octaves: Literal[1, 2],
    octave_shift: int,
    arrangement: ArrangementContext | None = None,
) -> list[int]:
    eff_min = min_midi
    eff_max = max_midi
    has_arr_window = False
    if arrangement is not None:
        arr_low = max(min_midi, arrangement.target_low_midi)
        arr_high = min(max_midi, arrangement.target_high_midi)
        if arr_high - arr_low >= min(12, max_midi - min_midi):
            eff_min, eff_max = arr_low, arr_high
            has_arr_window = True

    span = eff_max - eff_min
    effective_octaves: Literal[1, 2] = 1 if span < 18 else octaves
    window_width = 24 if effective_octaves == 2 else 12
    shift = max(-1, min(1, octave_shift)) * 12

    if has_arr_window:
        win_low = eff_min
        win_high = min(eff_max, win_low + window_width)
    else:
        pref_low = 48 + shift if effective_octaves == 2 else 60 + shift
        win_low = max(eff_min, pref_low)
        if win_low + window_width > eff_max:
            win_low = max(eff_min, eff_max - window_width)
        win_high = min(eff_max, win_low + window_width)

    pool = [m for m in range(win_low, win_high + 1) if (m % 12) in tone_pcs]
    if not pool:
        pool = [m for m in range(eff_min, eff_max + 1) if (m % 12) in tone_pcs]
    if not pool:
        pool = [m for m in range(min_midi, max_midi + 1) if (m % 12) in tone_pcs]
    return pool


def _arp_sequence_for_pool(
    pool: list[int], pattern: str, bar_idx: int, variation: int
) -> list[int]:
    n = len(pool)
    if n == 1:
        return pool
    if pattern == "up":
        return list(pool)
    if pattern == "down":
        return list(reversed(pool))
    if pattern == "up_down":
        return [*pool, *reversed(pool[1:-1])] if n >= 3 else [*pool, *reversed(pool)]
    if pattern == "down_up":
        rev = list(reversed(pool))
        return [*rev, *pool[1:-1]] if n >= 3 else [*rev, *pool]
    if pattern == "trance_rolling":
        high = pool[-1]
        mid = pool[min(n - 1, max(1, n // 2))]
        low = pool[0]
        second = pool[min(1, n - 1)]
        third = pool[min(2, n - 1)]
        if variation % 3 == 2:
            return [low, high, mid, second, low, high, third, mid]
        return [low, second, high, second, third, mid, high, second]
    if pattern == "chord_pulse":
        root = pool[0]
        seq: list[int] = []
        for idx in range(1, n):
            seq.extend([root, pool[idx]])
        return seq or [root]
    # "broken_chord"
    if n >= 4:
        indices = (0, 2, 1, 3, 2, 1) if bar_idx % 2 == 0 else (0, 1, 3, 2, 3, 1)
        return [pool[i % n] for i in indices]
    if n == 3:
        return [pool[0], pool[2], pool[1], pool[2]]
    return [pool[0], pool[1]]


def _arp_metric_velocity(base_velocity: int, beat_in_bar: float, bar_idx: int) -> int:
    phrase_delta = (0, -2, 2, 3, -1, -2, 2, 4)[bar_idx % 8]
    if abs(beat_in_bar) < 1e-6:
        beat_delta = 6
    elif abs(beat_in_bar % 1.0) < 1e-6:
        beat_delta = 3 if abs(beat_in_bar - 2.0) < 1e-6 else 1
    elif abs((beat_in_bar % 1.0) - 0.5) < 1e-6:
        beat_delta = 2 if beat_in_bar >= 2.0 else -2
    else:
        beat_delta = -7
    return base_velocity + phrase_delta + beat_delta


def compose_arp(
    chords: list[str],
    key_root: str,
    key_mode: KeyMode,
    loop_bars: LoopBars,
    instrument: InstrumentSpec,
    pattern: str = "up",
    rate: Literal["8th", "16th"] = "16th",
    octaves: Literal[1, 2] = 1,
    gate: float = 0.75,
    octave_shift: int = 0,
    velocity: int = 84,
    turnaround: bool = True,
    variation: int = 0,
    genre: GenrePack | None = None,
    arp_steps: list[int | str] | None = None,
    arrangement: ArrangementContext | None = None,
) -> list[NoteEvent]:
    """Compose a straight-grid chord-tone arpeggiator inside instrument range."""
    resolved_pattern = pattern if pattern in VALID_ARP_PATTERNS else "up"
    resolved_rate: Literal["8th", "16th"] = rate if rate in ("8th", "16th") else "16th"
    step = 0.5 if resolved_rate == "8th" else 0.25
    clamped_gate = max(0.20, min(0.95, float(gate)))
    note_dur = round(max(MIN_DURATION_BEATS, step * clamped_gate), 4)

    min_midi, max_midi = parse_octave_range(instrument.octave_range)
    arp_upper_limit = max_midi
    if arrangement is not None:
        arr_low = max(min_midi, arrangement.target_low_midi)
        arr_high = min(max_midi, arrangement.target_high_midi)
        if arr_high - arr_low >= min(12, max_midi - min_midi):
            arp_upper_limit = arr_high

    scale_pcs = scale_pitch_classes(key_root, key_mode)
    resolved_chords = resolve_effective_bars_chords(chords, key_root, key_mode, loop_bars)

    use_custom_steps = bool(
        arp_steps and any(isinstance(tok, int) and not isinstance(tok, bool) for tok in arp_steps)
    )

    loop_beats = loop_beats_for_bars(loop_bars)
    steps_per_bar = round(BEATS_PER_BAR / step)
    notes: list[NoteEvent] = []

    for bar_idx in range(loop_bars):
        bar_start = bar_idx * float(BEATS_PER_BAR)
        segs = parse_bar_chords(resolved_chords[bar_idx])
        if not segs:
            segs = [
                BarChordSegment(
                    0.0, float(BEATS_PER_BAR), _fallback_tonic_triad(key_root, key_mode)
                )
            ]
        seg_pools: list[tuple[list[int], list[int]]] = []
        for seg in segs:
            _, _, tone_pcs = _parse_bar_harmony(seg.symbol, key_root, key_mode, scale_pcs)
            pool = _build_arp_pool(
                tone_pcs=tone_pcs,
                min_midi=min_midi,
                max_midi=max_midi,
                octaves=octaves,
                octave_shift=octave_shift,
                arrangement=arrangement,
            )
            seq = _arp_sequence_for_pool(pool, resolved_pattern, bar_idx, variation) if pool else []
            seg_pools.append((pool, seq))

        is_turn_bar = turnaround and bar_idx in (3, loop_bars - 1)
        emit_idx = 0
        for step_idx in range(steps_per_bar):
            beat_in_bar = round(step_idx * step, 4)
            if genre is not None and genre.offbeat_chords_only:
                mod_beat = beat_in_bar % 1.0
                if abs(mod_beat) < 1e-6:
                    continue
            seg_idx = _segment_index_for_beat(segs, beat_in_bar)
            pool, seq = seg_pools[seg_idx]
            if not pool:
                continue

            if use_custom_steps and arp_steps is not None:
                token = arp_steps[step_idx % len(arp_steps)]
                if isinstance(token, bool) or not isinstance(token, int):
                    continue
                midi = pool[token % len(pool)]
            else:
                midi = seq[emit_idx % len(seq)]
                emit_idx += 1

            if is_turn_bar and beat_in_bar >= 2.0 and midi + 12 <= arp_upper_limit:
                midi += 12
            vel = _arp_metric_velocity(velocity, beat_in_bar, bar_idx)
            notes.append(
                _make_note(
                    midi=midi,
                    start_beat=bar_start + beat_in_bar,
                    duration_beats=note_dur,
                    velocity=vel,
                    min_midi=min_midi,
                    max_midi=max_midi,
                    loop_beats=loop_beats,
                )
            )

    notes.sort(key=lambda item: (item.start_beat, item.midi))
    return notes


def compile_symbolic_directive(
    directive: SymbolicDirective,
    settings: LoopSettings,
    instrument: InstrumentSpec,
    genre: GenrePack | None,
    effective_chords: list[str],
    loop_bars: LoopBars,
    arrangement: ArrangementContext | None = None,
) -> list[NoteEvent]:
    """Compile a validated SymbolicDirective into straight-grid NoteEvents."""
    genre_id = _resolve_genre_id(genre, settings)
    resolved_genre = genre if genre is not None else GENRES_BY_ID.get(settings.genre)
    presets = GENRE_SYMBOLIC_PRESETS[genre_id][directive.engine]
    preset = presets[directive.variation % len(presets)]
    octave_shift = preset.octave_shift if directive.octave_shift is None else directive.octave_shift
    velocity = preset.velocity if directive.velocity is None else directive.velocity
    turnaround = preset.turnaround if directive.turnaround is None else directive.turnaround

    if directive.engine in ("chords", "pad"):
        return compose_chords(
            chords=effective_chords,
            key_root=settings.key_root,
            key_mode=settings.key_mode,
            loop_bars=loop_bars,
            instrument=instrument,
            role=directive.engine,
            voicing=directive.voicing or preset.voicing,
            rhythm=directive.rhythm or preset.rhythm,
            octave_shift=octave_shift,
            velocity=velocity,
            turnaround=turnaround,
            variation=directive.variation,
            genre=resolved_genre,
            bar_patterns=directive.bar_patterns,
            strum_roll=directive.strum_roll,
            arrangement=arrangement,
        )

    if directive.engine == "bass":
        return compose_bass(
            chords=effective_chords,
            key_root=settings.key_root,
            key_mode=settings.key_mode,
            loop_bars=loop_bars,
            instrument=instrument,
            pattern=directive.rhythm or preset.rhythm,
            octave_shift=octave_shift,
            velocity=velocity,
            turnaround=turnaround,
            variation=directive.variation,
            genre=resolved_genre,
            bar_patterns=directive.bar_patterns,
        )

    return compose_arp(
        chords=effective_chords,
        key_root=settings.key_root,
        key_mode=settings.key_mode,
        loop_bars=loop_bars,
        instrument=instrument,
        pattern=directive.arp_pattern or preset.arp_pattern,
        rate=directive.arp_rate or preset.arp_rate,
        octaves=directive.octaves or preset.octaves,
        gate=directive.gate if directive.gate is not None else preset.gate,
        octave_shift=octave_shift,
        velocity=velocity,
        turnaround=turnaround,
        variation=directive.variation,
        genre=resolved_genre,
        arp_steps=directive.arp_steps,
        arrangement=arrangement,
    )


def compose_symbolic_track(
    settings: LoopSettings,
    role: SymbolicRole,
    instrument: InstrumentSpec,
    genre: GenrePack,
    effective_chords: list[str],
    variation: int = 0,
    arrangement: ArrangementContext | None = None,
) -> TrackData:
    """Compose a complete TrackData directly from a genre preset and variation index."""
    genre_id = _resolve_genre_id(genre, settings)
    presets = GENRE_SYMBOLIC_PRESETS[genre_id][role]
    preset = presets[variation % len(presets)]
    resolved_chords = resolve_effective_bars_chords(
        effective_chords, settings.key_root, settings.key_mode, settings.bars
    )
    directive = SymbolicDirective(
        engine=role,
        voicing=preset.voicing,
        rhythm=preset.rhythm,
        arp_pattern=preset.arp_pattern,
        arp_rate=preset.arp_rate,
        octaves=preset.octaves,
        gate=preset.gate,
        octave_shift=preset.octave_shift,
        velocity=preset.velocity,
        turnaround=preset.turnaround,
        variation=variation,
    )
    notes = compile_symbolic_directive(
        directive=directive,
        settings=settings,
        instrument=instrument,
        genre=genre,
        effective_chords=resolved_chords,
        loop_bars=settings.bars,
        arrangement=arrangement,
    )

    role_label = _ROLE_LABELS[role]
    chart_preview = " - ".join(resolved_chords[:4])
    prompt_by_role = {
        "chords": (
            f"{genre.label} chords in {settings.key_root} {settings.key_mode} "
            f"({preset.description})"
        ),
        "pad": (
            f"{genre.label} atmospheric pad in {settings.key_root} {settings.key_mode} "
            f"({preset.description})"
        ),
        "bass": (
            f"{genre.label} bassline locking to chords in {settings.key_root} {settings.key_mode}"
        ),
        "arp": (
            f"{genre.label} arpeggiator locking to chords in "
            f"{settings.key_root} {settings.key_mode}"
        ),
    }
    summary_detail = (
        f"{preset.arp_pattern} {preset.arp_rate}"
        if role == "arp"
        else f"{preset.voicing}/{preset.rhythm}"
        if role in ("chords", "pad")
        else preset.rhythm
    )
    volume_by_role: dict[SymbolicRole, float] = {
        "chords": 0.80,
        "pad": 0.76,
        "bass": 0.86,
        "arp": 0.80,
    }

    return TrackData(
        id=uuid.uuid4().hex[:12],
        name=f"{genre.label} {role_label}"[:120],
        instrument_id=instrument.id,
        prompt=prompt_by_role[role][:1000],
        musical_summary=f"{role_label} ({summary_detail}) over {chart_preview}"[:500],
        notes=notes,
        bars=settings.bars,
        muted=False,
        solo=False,
        volume=volume_by_role[role],
    )
