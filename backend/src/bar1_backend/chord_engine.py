"""Curated 78-progression chord catalog, transposition, validation, and auto-genre inference."""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Literal

from pychord import Chord
from pydantic import BaseModel

from bar1_backend.catalog import (
    GENRE_IDS,
    KeyMode,
    LoopBars,
    mode_family_for_key_mode,
)
from bar1_backend.schemas import (
    ChordAlternativeCategory,
    ChordAlternativeItem,
    ChordProgressionItem,
    ChordSpice,
    ChordTransform,
    ModeMatch,
)
from bar1_backend.theory import (
    diatonic_degree_specs,
    expand_chords_for_bars,
    parse_bar_chords,
    pc_name,
    root_semitone,
)

ResolvedProgression = ChordProgressionItem
ChordAlternative = ChordAlternativeItem

_MODE_MATCH_ORDER: dict[ModeMatch, int] = {"exact": 0, "family": 1, "other": 2}
_VALID_GENRE_IDS: frozenset[str] = frozenset(GENRE_IDS)

ChordKind = Literal[
    "major",
    "minor",
    "dominant",
    "half_dim",
    "dim",
    "aug",
    "sus4",
    "sus2",
    "power",
]


@dataclass(frozen=True)
class _ParsedChord:
    root: str
    root_pc: int
    kind: ChordKind
    ext: str
    mod_tokens: tuple[str, ...]
    is_explicit_maj: bool
    slash_bass: str | None


_SLASH_BASS_RE = re.compile(r"^(.+)/([A-G][#b]?)$")
_ROOT_RE = re.compile(r"^([A-G])([#b]?)(.*)$")
_PAREN_MODIFIER_RE = re.compile(
    r"\(([#b+-]?(?:5|9|11|13)|maj(?:7|9|11|13)|add(?:2|4|6|9|11|13)|sus[24]?|alt)\)",
    re.IGNORECASE,
)
_QUALITY_PREFIXES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"^(?:m|[mM][iI][nN]|-)(?:[mM][aA][jJ]|M)(.*)$"), "mmaj"),
    (re.compile(r"^[mM][aA][jJ](.*)$"), "maj"),
    (re.compile(r"^M(.*)$"), "maj"),
    (re.compile(r"^Δ(.*)$"), "delta"),
    (re.compile(r"^[mM][iI][nN](.*)$"), "min"),
    (re.compile(r"^(?:m|-)(.*)$"), "min"),
    (re.compile(r"^(?:[dD][iI][mM]|o|°)(.*)$"), "dim"),
    (re.compile(r"^ø(.*)$"), "hdim"),
    (re.compile(r"^(?:[aA][uU][gG]|\+)(.*)$"), "aug"),
)
_EXTENSION_RE = re.compile(r"^(6/9|69|5|6|7|9|11|13)?(.*)$")
_MODIFIER_RE = re.compile(
    r"^(sus4|sus2|sus|add13|add11|add9|add6|add4|add2|"
    r"[b-]5|[#+]5|[b-]9|[#+]9|[#+]11|[b-]13|alt)(.*)$"
)


class ChordProgressionPreset(BaseModel):
    """Curated chord progression template stored in C with 4-bar and 8-bar forms."""

    id: str
    genre_id: str
    title: str
    feeling: str
    mode: KeyMode
    spice: ChordSpice
    roman_numerals_4: tuple[str, str, str, str]
    roman_numerals_8: tuple[str, str, str, str, str, str, str, str]
    chords_c_4: tuple[str, str, str, str]
    chords_c_8: tuple[str, str, str, str, str, str, str, str]


class SuggestedProgressionResult(BaseModel):
    """Result of deterministic progression suggestion or locked-bar shuffle."""

    chords: list[str]
    genre_used: str
    progression_id: str | None
    title: str | None
    feeling: str | None
    roman_numerals: list[str]
    spice: ChordSpice


@lru_cache(maxsize=1024)
def _parse_single_chord(symbol: str) -> _ParsedChord | None:
    clean = symbol.strip()
    if not clean:
        return None
    slash_bass: str | None = None
    chord_part = clean
    if "/" in clean:
        slash_match = _SLASH_BASS_RE.match(clean)
        if slash_match is None:
            return None
        chord_part = slash_match.group(1).strip()
        slash_bass = slash_match.group(2)

    root_match = _ROOT_RE.match(chord_part)
    if root_match is None:
        return None

    root = root_match.group(1).upper() + root_match.group(2)
    try:
        root_pc = root_semitone(root)
    except ValueError:
        return None

    unwrapped = _PAREN_MODIFIER_RE.sub(r"\1", root_match.group(3))
    if "(" in unwrapped or ")" in unwrapped:
        return None

    base_quality = "plain"
    remainder = unwrapped
    for pattern, quality_name in _QUALITY_PREFIXES:
        match = pattern.match(unwrapped)
        if match is not None:
            base_quality = quality_name
            remainder = match.group(1)
            break

    ext_match = _EXTENSION_RE.match(remainder.lower())
    if ext_match is None:
        return None
    ext = ext_match.group(1) or ""
    tail = ext_match.group(2) or ""
    if base_quality == "mmaj" and ext not in {"7", "9", "11", "13"}:
        return None
    if ext == "5" and base_quality != "plain":
        return None

    tokens: list[str] = []
    while tail:
        mod_match = _MODIFIER_RE.match(tail)
        if mod_match is None:
            return None
        token = mod_match.group(1)
        if token == "alt" and base_quality != "plain":
            return None
        tokens.append(token)
        tail = mod_match.group(2)
    mod_tokens = tuple(tokens)

    is_explicit_maj = base_quality in {"maj", "delta"}
    if ext == "5" and base_quality == "plain":
        kind: ChordKind = "power"
    elif base_quality == "hdim" or (base_quality == "min" and "b5" in mod_tokens):
        kind = "half_dim"
    elif base_quality == "dim":
        kind = "dim"
    elif base_quality == "aug":
        kind = "aug"
    elif "sus4" in mod_tokens or "sus" in mod_tokens:
        kind = "sus4"
    elif "sus2" in mod_tokens:
        kind = "sus2"
    elif base_quality in {"min", "mmaj"}:
        kind = "minor"
    elif base_quality == "plain" and (
        ext in {"7", "9", "11", "13"}
        or any(t in {"#9", "b9", "#5", "b13", "#11", "alt"} for t in mod_tokens)
    ):
        kind = "dominant"
    else:
        kind = "major"

    return _ParsedChord(
        root=root,
        root_pc=root_pc,
        kind=kind,
        ext=ext,
        mod_tokens=mod_tokens,
        is_explicit_maj=is_explicit_maj,
        slash_bass=slash_bass,
    )


def _matches_frontend_grammar(symbol: str) -> bool:
    """Verify a single chord token matches frontend/src/music/chords.ts grammar."""
    return _parse_single_chord(symbol) is not None


@lru_cache(maxsize=1024)
def _validate_single_chord(symbol: str) -> bool:
    clean = symbol.strip()
    if not clean or not _matches_frontend_grammar(clean):
        return False
    try:
        parsed = Chord(clean)
        _ = parsed.components(visible=False)
    except ValueError:
        return False
    return True


def validate_chord_bar(bar_symbol: str) -> bool:
    """Validate a single bar symbol (including 'A | B' splits) for backend and frontend."""
    stripped = bar_symbol.strip()
    if not stripped:
        return False
    raw_parts = [part.strip() for part in stripped.split("|")]
    if len(raw_parts) > 2 or any(not part for part in raw_parts):
        return False
    segments = parse_bar_chords(stripped)
    return bool(segments) and all(_validate_single_chord(seg.symbol) for seg in segments)


@lru_cache(maxsize=1024)
def _transpose_single_chord(symbol: str, semitones: int) -> str:
    shift = semitones % 12
    if shift == 0:
        return symbol
    try:
        chord = Chord(symbol)
        chord.transpose(shift)
        return chord.chord
    except ValueError:
        return symbol


def transpose_bar_chord(bar_symbol: str, semitones: int) -> str:
    """Transpose a chord bar (supporting slash chords and 'A | B' half-bar splits)."""
    segments = parse_bar_chords(bar_symbol)
    if not segments:
        return ""
    return " | ".join(_transpose_single_chord(seg.symbol, semitones) for seg in segments)


def infer_genre_from_settings(bpm: int, key_mode: KeyMode) -> str:
    """Heuristically map tempo (BPM) and KeyMode to one of the 13 curated genre IDs."""
    if bpm < 96:
        if bpm < 72 or key_mode == "lydian":
            return "cinematic_ambient"
        if key_mode in {"phrygian", "harmonic_minor"}:
            return "trap_dark_rnb"
        if key_mode == "major" and bpm <= 84:
            return "reggae_dub"
        return "lofi_neosoul"

    if bpm < 118:
        if key_mode in {"mixolydian", "pentatonic_minor"}:
            return "funk"
        if key_mode == "lydian":
            return "cinematic_ambient" if bpm < 102 else "synthwave"
        if key_mode == "major":
            return "bossa_nova" if bpm >= 110 else "synthwave"
        if key_mode in {"phrygian", "harmonic_minor"}:
            return "trap_dark_rnb"
        if key_mode == "dorian":
            return "funk" if bpm < 108 else "afrobeat"
        return "synthwave"

    if bpm <= 126:
        if key_mode in {"dorian", "minor"}:
            return "deep_house"
        if key_mode in {"phrygian", "harmonic_minor"}:
            return "trap_dark_rnb"
        if key_mode == "mixolydian":
            return "jazz_swing"
        if key_mode == "major":
            return "bossa_nova"
        if key_mode == "lydian":
            return "synthwave"
        return "funk"

    if bpm <= 133:
        if key_mode in {"minor", "dorian"}:
            return "uk_garage"
        if key_mode in {"phrygian", "pentatonic_minor"}:
            return "techno_acid"
        if key_mode == "harmonic_minor":
            return "trap_dark_rnb"
        return "jazz_swing"

    if bpm <= 142:
        if key_mode in {"minor", "dorian", "harmonic_minor"}:
            return "classic_trance"
        if key_mode in {"phrygian", "pentatonic_minor"}:
            return "techno_acid"
        return "jazz_swing"

    if key_mode in {"major", "lydian", "mixolydian", "dorian"}:
        return "jazz_swing"
    if key_mode == "pentatonic_minor":
        return "techno_acid"
    return "trap_dark_rnb"


def _mode_match_for_preset(preset_mode: KeyMode, target_mode: KeyMode) -> ModeMatch:
    if preset_mode == target_mode:
        return "exact"
    if mode_family_for_key_mode(preset_mode) == mode_family_for_key_mode(target_mode):
        return "family"
    return "other"


CHORD_PROGRESSIONS: tuple[ChordProgressionPreset, ...] = (
    # --- lofi_neosoul (6) ---
    ChordProgressionPreset(
        id="lofi_neosoul_rainy_window_tape",
        genre_id="lofi_neosoul",
        title="Rainy Window Tape",
        feeling="Dusty minor 9ths into a warm soulful turnaround.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i9", "bVImaj9", "iv11", "V7#9"),
        roman_numerals_8=("i9", "i9", "bVImaj9", "iv11", "iiø7", "V7#9", "i9", "V7b9"),
        chords_c_4=("Cm9", "Abmaj9", "Fm11", "G7#9"),
        chords_c_8=("Cm9", "Cm9", "Abmaj9", "Fm11", "Dm7b5", "G7#9", "Cm9", "G7b9"),
    ),
    ChordProgressionPreset(
        id="lofi_neosoul_velvet_rhodes_pocket",
        genre_id="lofi_neosoul",
        title="Velvet Rhodes Pocket",
        feeling="Smooth Dorian Rhodes groove with bright IV9 lift.",
        mode="dorian",
        spice="lush",
        roman_numerals_4=("i9", "IV9", "bVII9", "i9"),
        roman_numerals_8=("i9", "IV9", "bVII9", "i9", "ii7", "IV13", "bIIImaj9", "IV9"),
        chords_c_4=("Cm9", "F9", "Bb9", "Cm9"),
        chords_c_8=("Cm9", "F9", "Bb9", "Cm9", "Dm7", "F13", "Ebmaj9", "F9"),
    ),
    ChordProgressionPreset(
        id="lofi_neosoul_sunday_morning_walk",
        genre_id="lofi_neosoul",
        title="Sunday Morning Walk",
        feeling="Sunlit neo-soul major 9ths with relaxed ii-V warmth.",
        mode="major",
        spice="classic",
        roman_numerals_4=("Imaj9", "VI7", "ii9", "V13"),
        roman_numerals_8=("Imaj9", "VI7", "ii9", "V13", "iii9", "VI7b9", "ii9", "V13"),
        chords_c_4=("Cmaj9", "A7", "Dm9", "G13"),
        chords_c_8=("Cmaj9", "A7", "Dm9", "G13", "Em9", "A7b9", "Dm9", "G13"),
    ),
    ChordProgressionPreset(
        id="lofi_neosoul_honey_jazz_cadence",
        genre_id="lofi_neosoul",
        title="Honey Jazz Cadence",
        feeling="Tender gospel-inflected major chords with half-bar passing motion.",
        mode="major",
        spice="lush",
        roman_numerals_4=("Imaj9", "iii7 | vi9", "ii9", "V13 | IV/V"),
        roman_numerals_8=(
            "Imaj9",
            "I/III | IVmaj9",
            "iii7 | vi9",
            "ii9 | V13",
            "Imaj9",
            "VI7b9",
            "ii9",
            "V13 | V7b9",
        ),
        chords_c_4=("Cmaj9", "Em7 | Am9", "Dm9", "G13 | F/G"),
        chords_c_8=(
            "Cmaj9",
            "C/E | Fmaj9",
            "Em7 | Am9",
            "Dm9 | G13",
            "Cmaj9",
            "A7b9",
            "Dm9",
            "G13 | G7b9",
        ),
    ),
    ChordProgressionPreset(
        id="lofi_neosoul_midnight_gospel_turnaround",
        genre_id="lofi_neosoul",
        title="Midnight Gospel Turnaround",
        feeling="Chromatic neo-soul reharmonization with gritty dominant alterations.",
        mode="minor",
        spice="adventurous",
        roman_numerals_4=("i9", "bVImaj9", "iiø7 | V7#9", "i9 | bII9"),
        roman_numerals_8=(
            "i9",
            "iv11",
            "bVImaj9",
            "iiø7 | V7#9",
            "bIIImaj9",
            "bVI13",
            "iiø7 | V7b13",
            "i9 | V7#5",
        ),
        chords_c_4=("Cm9", "Abmaj9", "Dm7b5 | G7#9", "Cm9 | Db9"),
        chords_c_8=(
            "Cm9",
            "Fm11",
            "Abmaj9",
            "Dm7b5 | G7#9",
            "Ebmaj9",
            "Ab13",
            "Dm7b5 | G7b13",
            "Cm9 | G7#5",
        ),
    ),
    ChordProgressionPreset(
        id="lofi_neosoul_bittersweet_soul",
        genre_id="lofi_neosoul",
        title="Bittersweet Soul",
        feeling="Floating Dorian 11ths and tritone-sub passing motion.",
        mode="dorian",
        spice="adventurous",
        roman_numerals_4=("i11", "IV13", "bIIImaj9 | bII9", "i9"),
        roman_numerals_8=(
            "i11",
            "IV13",
            "ii7 | V13",
            "i9",
            "bVImaj9",
            "IV9",
            "bIIImaj9 | bII9",
            "i11",
        ),
        chords_c_4=("Cm11", "F13", "Ebmaj9 | Db9", "Cm9"),
        chords_c_8=("Cm11", "F13", "Dm7 | G13", "Cm9", "Abmaj9", "F9", "Ebmaj9 | Db9", "Cm11"),
    ),
    # --- deep_house (6) ---
    ChordProgressionPreset(
        id="deep_house_warehouse_strobe_groove",
        genre_id="deep_house",
        title="Warehouse Strobe Groove",
        feeling="Hypnotic deep house minor 9th and 7th club pulse.",
        mode="dorian",
        spice="classic",
        roman_numerals_4=("i9", "i9", "iv7", "v7"),
        roman_numerals_8=("i9", "i9", "iv7", "v7", "i9", "i9", "bIIImaj7", "ii7"),
        chords_c_4=("Cm9", "Cm9", "Fm7", "Gm7"),
        chords_c_8=("Cm9", "Cm9", "Fm7", "Gm7", "Cm9", "Cm9", "Ebmaj7", "Dm7"),
    ),
    ChordProgressionPreset(
        id="deep_house_late_night_sub",
        genre_id="deep_house",
        title="Late Night Sub",
        feeling="Moody natural minor club progression with warm sub movement.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i7", "ii7", "bIIImaj7", "iv7"),
        roman_numerals_8=("i7", "ii7", "bIIImaj7", "iv7", "i7", "bVII6", "bVImaj7", "v7"),
        chords_c_4=("Cm7", "Dm7", "Ebmaj7", "Fm7"),
        chords_c_8=("Cm7", "Dm7", "Ebmaj7", "Fm7", "Cm7", "Bb6", "Abmaj7", "Gm7"),
    ),
    ChordProgressionPreset(
        id="deep_house_velvet_afterhours_pad",
        genre_id="deep_house",
        title="Velvet Afterhours Pad",
        feeling="Lush extended Dorian 9th and 13th chords for late sets.",
        mode="dorian",
        spice="lush",
        roman_numerals_4=("i9", "IV13", "bIIImaj9", "ii7"),
        roman_numerals_8=("i9", "IV13", "bIIImaj9", "ii7", "i11", "IV9", "bVII6", "v7"),
        chords_c_4=("Cm9", "F13", "Ebmaj9", "Dm7"),
        chords_c_8=("Cm9", "F13", "Ebmaj9", "Dm7", "Cm11", "F9", "Bb6", "Gm7"),
    ),
    ChordProgressionPreset(
        id="deep_house_berlin_loft_drift",
        genre_id="deep_house",
        title="Berlin Loft Drift",
        feeling="Deep hypnotic minor climb with dark chromatic tension.",
        mode="minor",
        spice="adventurous",
        roman_numerals_4=("i11", "bVImaj9", "iv9", "bII9 | v7"),
        roman_numerals_8=(
            "i11",
            "bIIImaj9",
            "bVImaj9",
            "iv9",
            "i9",
            "bVII9",
            "bVImaj7",
            "bIImaj7 | v7",
        ),
        chords_c_4=("Cm11", "Abmaj9", "Fm9", "Db9 | Gm7"),
        chords_c_8=("Cm11", "Ebmaj9", "Abmaj9", "Fm9", "Cm9", "Bb9", "Abmaj7", "Dbmaj7 | Gm7"),
    ),
    ChordProgressionPreset(
        id="deep_house_balearic_sunset_terrace",
        genre_id="deep_house",
        title="Balearic Sunset Terrace",
        feeling="Warm sunlit major 9th deep house lift for open-air decks.",
        mode="major",
        spice="lush",
        roman_numerals_4=("Imaj9", "vi9", "IVmaj9", "V13"),
        roman_numerals_8=("Imaj9", "vi9", "IVmaj9", "V13", "iii7", "vi9", "ii9", "V9sus4"),
        chords_c_4=("Cmaj9", "Am9", "Fmaj9", "G13"),
        chords_c_8=("Cmaj9", "Am9", "Fmaj9", "G13", "Em7", "Am9", "Dm9", "G9sus4"),
    ),
    ChordProgressionPreset(
        id="deep_house_chicago_organ_pump",
        genre_id="deep_house",
        title="Chicago Organ Pump",
        feeling="Gospel-tinged Mixolydian organ stabs with suspended release.",
        mode="mixolydian",
        spice="adventurous",
        roman_numerals_4=("I9sus4", "bVIImaj9", "IV9", "I7"),
        roman_numerals_8=("I9sus4", "bVIImaj9", "IV9", "I7", "v7", "IVmaj7", "bVII9", "I9sus4"),
        chords_c_4=("C9sus4", "Bbmaj9", "F9", "C7"),
        chords_c_8=("C9sus4", "Bbmaj9", "F9", "C7", "Gm7", "Fmaj7", "Bb9", "C9sus4"),
    ),
    # --- synthwave (6) ---
    ChordProgressionPreset(
        id="synthwave_neon_highway_drive",
        genre_id="synthwave",
        title="Neon Highway Drive",
        feeling="Iconic 80s minor anthem built for driving analog arps.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i", "bVI", "bIII", "bVII"),
        roman_numerals_8=("i", "bVI", "bIII", "bVII", "i", "bVI", "iv7", "Vsus4"),
        chords_c_4=("Cm", "Ab", "Eb", "Bb"),
        chords_c_8=("Cm", "Ab", "Eb", "Bb", "Cm", "Ab", "Fm7", "Gsus4"),
    ),
    ChordProgressionPreset(
        id="synthwave_sunset_arcade_credits",
        genre_id="synthwave",
        title="Sunset Arcade Credits",
        feeling="Bright anthemic 80s major lift with nostalgic slash bass.",
        mode="major",
        spice="classic",
        roman_numerals_4=("Iadd9", "V/VII", "vi7", "IVmaj7"),
        roman_numerals_8=("Iadd9", "V/VII", "vi7", "IVmaj7", "Iadd9", "V", "IVadd9", "V"),
        chords_c_4=("Cadd9", "G/B", "Am7", "Fmaj7"),
        chords_c_8=("Cadd9", "G/B", "Am7", "Fmaj7", "Cadd9", "G", "Fadd9", "G"),
    ),
    ChordProgressionPreset(
        id="synthwave_midnight_vhs_haze",
        genre_id="synthwave",
        title="Midnight VHS Haze",
        feeling="Dreamy minor 9th and sus2 synth swells with warm nostalgia.",
        mode="minor",
        spice="lush",
        roman_numerals_4=("i9", "bVImaj7", "bIIIsus2", "bVIIadd9"),
        roman_numerals_8=(
            "i9",
            "bVImaj7",
            "bIIIsus2",
            "bVIIadd9",
            "iv9",
            "bVImaj9",
            "bVII6",
            "Vsus4",
        ),
        chords_c_4=("Cm9", "Abmaj7", "Ebsus2", "Bbadd9"),
        chords_c_8=("Cm9", "Abmaj7", "Ebsus2", "Bbadd9", "Fm9", "Abmaj9", "Bb6", "Gsus4"),
    ),
    ChordProgressionPreset(
        id="synthwave_chrome_rain_chase",
        genre_id="synthwave",
        title="Chrome Rain Chase",
        feeling="Driving Dorian synth pulse lifting onto bright major IV.",
        mode="dorian",
        spice="lush",
        roman_numerals_4=("i", "IV", "bVII", "i"),
        roman_numerals_8=("i9", "IVadd9", "bVII6", "i", "i9", "IV", "bIIImaj7", "IVsus4"),
        chords_c_4=("Cm", "F", "Bb", "Cm"),
        chords_c_8=("Cm9", "Fadd9", "Bb6", "Cm", "Cm9", "F", "Ebmaj7", "Fsus4"),
    ),
    ChordProgressionPreset(
        id="synthwave_starlight_horizon_pad",
        genre_id="synthwave",
        title="Starlight Horizon Pad",
        feeling="Soaring Lydian II-over-I shimmer for cinematic outrun hooks.",
        mode="lydian",
        spice="adventurous",
        roman_numerals_4=("Iadd9", "II/I", "vi9", "Vadd9"),
        roman_numerals_8=("Iadd9", "II/I", "vi9", "Vadd9", "Imaj7#11", "II", "vi7", "IVmaj7"),
        chords_c_4=("Cadd9", "D/C", "Am9", "Gadd9"),
        chords_c_8=("Cadd9", "D/C", "Am9", "Gadd9", "Cmaj7#11", "D", "Am7", "Fmaj7"),
    ),
    ChordProgressionPreset(
        id="synthwave_cyber_noir_skyline",
        genre_id="synthwave",
        title="Cyber Noir Skyline",
        feeling="Moody darkwave tension with minor-major7 and chromatic lift.",
        mode="minor",
        spice="adventurous",
        roman_numerals_4=("immaj7", "i7", "bVImaj7", "V7#5"),
        roman_numerals_8=(
            "immaj7",
            "i7",
            "bVImaj7",
            "V7#5",
            "iv9",
            "bIIImaj7",
            "bVImaj7",
            "Vsus4 | V7",
        ),
        chords_c_4=("Cmmaj7", "Cm7", "Abmaj7", "G7#5"),
        chords_c_8=("Cmmaj7", "Cm7", "Abmaj7", "G7#5", "Fm9", "Ebmaj7", "Abmaj7", "Gsus4 | G7"),
    ),
    # --- jazz_swing (6) ---
    ChordProgressionPreset(
        id="jazz_swing_blue_note_turnaround",
        genre_id="jazz_swing",
        title="Blue Note Turnaround",
        feeling="Classic swinging ii-V-I-VI changes in smoky jazz club style.",
        mode="major",
        spice="classic",
        roman_numerals_4=("ii9", "V13", "Imaj9", "VI7b9"),
        roman_numerals_8=("ii9", "V13", "Imaj9", "VI7b9", "ii9", "V7#9", "iii7", "VI7#5"),
        chords_c_4=("Dm9", "G13", "Cmaj9", "A7b9"),
        chords_c_8=("Dm9", "G13", "Cmaj9", "A7b9", "Dm9", "G7#9", "Em7", "A7#5"),
    ),
    ChordProgressionPreset(
        id="jazz_swing_smoky_cellar_minor",
        genre_id="jazz_swing",
        title="Smoky Cellar Minor",
        feeling="Standard minor iiø7-V7b9-i9 swing changes with crisp turnarounds.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i9", "iv9", "iiø7", "V7b9"),
        roman_numerals_8=("i9", "iv9", "iiø7", "V7b9", "i9", "bVI13", "iiø7", "V7#5"),
        chords_c_4=("Cm9", "Fm9", "Dm7b5", "G7b9"),
        chords_c_8=("Cm9", "Fm9", "Dm7b5", "G7b9", "Cm9", "Ab13", "Dm7b5", "G7#5"),
    ),
    ChordProgressionPreset(
        id="jazz_swing_modal_quartet_vamp",
        genre_id="jazz_swing",
        title="Modal Quartet Vamp",
        feeling="Cool modal Dorian quartet voicings with spacious harmonic shifts.",
        mode="dorian",
        spice="lush",
        roman_numerals_4=("i11", "i11", "bII9", "i11"),
        roman_numerals_8=("i11", "i11", "bII9", "i11", "i9", "IV13", "bVII9", "i11"),
        chords_c_4=("Cm11", "Cm11", "Db9", "Cm11"),
        chords_c_8=("Cm11", "Cm11", "Db9", "Cm11", "Cm9", "F13", "Bb9", "Cm11"),
    ),
    ChordProgressionPreset(
        id="jazz_swing_seventh_street_blues",
        genre_id="jazz_swing",
        title="Seventh Street Blues",
        feeling="Swinging Mixolydian jazz-blues 9ths and 13ths with crisp turnbacks.",
        mode="mixolydian",
        spice="lush",
        roman_numerals_4=("I13", "IV9", "I9 | VI7b9", "ii9 | V13"),
        roman_numerals_8=(
            "I13",
            "IV9",
            "I13",
            "I9",
            "IV9",
            "#IVdim7",
            "I9 | VI7b9",
            "ii9 | V13",
        ),
        chords_c_4=("C13", "F9", "C9 | A7b9", "Dm9 | G13"),
        chords_c_8=("C13", "F9", "C13", "C9", "F9", "F#dim7", "C9 | A7b9", "Dm9 | G13"),
    ),
    ChordProgressionPreset(
        id="jazz_swing_coltrane_step_change",
        genre_id="jazz_swing",
        title="Coltrane Step Change",
        feeling="Adventurous major-third cycle with Lydian #11 sparkle.",
        mode="major",
        spice="adventurous",
        roman_numerals_4=("Imaj7#11 | bIII7", "bVImaj9 | VII7", "IIImaj9 | V7", "Imaj9"),
        roman_numerals_8=(
            "Imaj7#11 | bIII7",
            "bVImaj9 | VII7",
            "IIImaj9",
            "ii9 | V13",
            "Imaj9 | bIII7",
            "bVImaj9 | V13b9",
            "Imaj7#11",
            "ii9 | V7#9",
        ),
        chords_c_4=("Cmaj7#11 | Eb7", "Abmaj9 | B7", "Emaj9 | G7", "Cmaj9"),
        chords_c_8=(
            "Cmaj7#11 | Eb7",
            "Abmaj9 | B7",
            "Emaj9",
            "Dm9 | G13",
            "Cmaj9 | Eb7",
            "Abmaj9 | G13b9",
            "Cmaj7#11",
            "Dm9 | G7#9",
        ),
    ),
    ChordProgressionPreset(
        id="jazz_swing_bebop_altered_sprint",
        genre_id="jazz_swing",
        title="Bebop Altered Sprint",
        feeling="Fast minor swing with diminished passing and altered V tension.",
        mode="harmonic_minor",
        spice="adventurous",
        roman_numerals_4=("immaj7", "iiø7 | V7b9", "bVImaj7 | VIIdim7", "i6 | V7#9"),
        roman_numerals_8=(
            "immaj7",
            "iiø7 | V7b9",
            "i6",
            "iv9 | bVII13",
            "bIIImaj7",
            "bVImaj7 | VIIdim7",
            "iiø7 | V7b13",
            "i6 | V7#9",
        ),
        chords_c_4=("Cmmaj7", "Dm7b5 | G7b9", "Abmaj7 | Bdim7", "Cm6 | G7#9"),
        chords_c_8=(
            "Cmmaj7",
            "Dm7b5 | G7b9",
            "Cm6",
            "Fm9 | Bb13",
            "Ebmaj7",
            "Abmaj7 | Bdim7",
            "Dm7b5 | G7b13",
            "Cm6 | G7#9",
        ),
    ),
    # --- funk (6) ---
    ChordProgressionPreset(
        id="funk_tight_pocket_vamp",
        genre_id="funk",
        title="Tight Pocket Vamp",
        feeling="Classic 16th-note Dorian clavinet and horn pocket.",
        mode="dorian",
        spice="classic",
        roman_numerals_4=("i9", "i9", "IV9", "IV9"),
        roman_numerals_8=("i9", "i9", "IV9", "IV9", "i9", "i9", "bVI9", "V7#9"),
        chords_c_4=("Cm9", "Cm9", "F9", "F9"),
        chords_c_8=("Cm9", "Cm9", "F9", "F9", "Cm9", "Cm9", "Ab9", "G7#9"),
    ),
    ChordProgressionPreset(
        id="funk_brass_section_bounce",
        genre_id="funk",
        title="Brass Section Bounce",
        feeling="Punchy Mixolydian 9th groove with snappy IV-V turnaround.",
        mode="mixolydian",
        spice="classic",
        roman_numerals_4=("I9", "I9", "IV9", "I9"),
        roman_numerals_8=("I9", "I9", "IV9", "I9", "I9", "bIII9", "IV9", "V9"),
        chords_c_4=("C9", "C9", "F9", "C9"),
        chords_c_8=("C9", "C9", "F9", "C9", "C9", "Eb9", "F9", "G9"),
    ),
    ChordProgressionPreset(
        id="funk_slap_bass_strut",
        genre_id="funk",
        title="Slap Bass Strut",
        feeling="Syncopated minor-pentatonic root vamp with sharp 7#9 stabs.",
        mode="pentatonic_minor",
        spice="lush",
        roman_numerals_4=("i7", "bIII7", "iv7", "V7#9"),
        roman_numerals_8=("i7", "bIII7", "iv7", "V7#9", "i7", "bVII7", "iv7", "i7 | V7#9"),
        chords_c_4=("Cm7", "Eb7", "Fm7", "G7#9"),
        chords_c_8=("Cm7", "Eb7", "Fm7", "G7#9", "Cm7", "Bb7", "Fm7", "Cm7 | G7#9"),
    ),
    ChordProgressionPreset(
        id="funk_velvet_disco_clav",
        genre_id="funk",
        title="Velvet Disco Clav",
        feeling="Silky boogie Dorian changes with slick passing chords.",
        mode="dorian",
        spice="lush",
        roman_numerals_4=("i9", "IV13", "bIIImaj9", "V9sus4"),
        roman_numerals_8=("i9", "IV13", "bIIImaj9", "V9sus4", "i11", "IV9", "bVII13", "V7#9"),
        chords_c_4=("Cm9", "F13", "Ebmaj9", "G9sus4"),
        chords_c_8=("Cm9", "F13", "Ebmaj9", "G9sus4", "Cm11", "F9", "Bb13", "G7#9"),
    ),
    ChordProgressionPreset(
        id="funk_pfunk_mothership_lift",
        genre_id="funk",
        title="P-Funk Mothership Lift",
        feeling="Heavy chromatic horn stabs and dominant 7#9#5 attitude.",
        mode="mixolydian",
        spice="adventurous",
        roman_numerals_4=("I7#9", "bVII9", "bVI9", "V7#9#5"),
        roman_numerals_8=("I7#9", "bVII9", "bVI9", "V7#9#5", "I9", "IV13", "bIII9 | II9", "I7#9"),
        chords_c_4=("C7#9", "Bb9", "Ab9", "G7#9#5"),
        chords_c_8=("C7#9", "Bb9", "Ab9", "G7#9#5", "C9", "F13", "Eb9 | D9", "C7#9"),
    ),
    ChordProgressionPreset(
        id="funk_jazz_funk_fusion_break",
        genre_id="funk",
        title="Jazz-Funk Fusion Break",
        feeling="Syncopated minor 11th fusion turnaround with chromatic bass.",
        mode="pentatonic_minor",
        spice="adventurous",
        roman_numerals_4=("i11", "bVII9sus4", "bVI9 | V7#9", "i11"),
        roman_numerals_8=(
            "i11",
            "bVII9sus4",
            "iv9",
            "bVI9 | V7#9",
            "i11",
            "bIIImaj9",
            "bII13",
            "i11 | V7#9",
        ),
        chords_c_4=("Cm11", "Bb9sus4", "Ab9 | G7#9", "Cm11"),
        chords_c_8=(
            "Cm11",
            "Bb9sus4",
            "Fm9",
            "Ab9 | G7#9",
            "Cm11",
            "Ebmaj9",
            "Db13",
            "Cm11 | G7#9",
        ),
    ),
    # --- bossa_nova (6) ---
    ChordProgressionPreset(
        id="bossa_nova_ipanema_breeze",
        genre_id="bossa_nova",
        title="Ipanema Breeze",
        feeling="Classic sunlit bossa major 9th to II9 and gentle ii-V7b9.",
        mode="major",
        spice="classic",
        roman_numerals_4=("Imaj9", "II9", "ii9", "V13"),
        roman_numerals_8=("Imaj9", "Imaj9", "II9", "II9", "ii9", "V13", "Imaj9", "V7b9"),
        chords_c_4=("Cmaj9", "D9", "Dm9", "G13"),
        chords_c_8=("Cmaj9", "Cmaj9", "D9", "D9", "Dm9", "G13", "Cmaj9", "G7b9"),
    ),
    ChordProgressionPreset(
        id="bossa_nova_rio_midnight_cafe",
        genre_id="bossa_nova",
        title="Rio Midnight Cafe",
        feeling="Tender minor bossa cycle with descending iiø7-V7b9 cadence.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i9", "iv9", "iiø7", "V7b9"),
        roman_numerals_8=("i9", "iv9", "bVII13", "bIIImaj9", "bVImaj7", "iiø7", "V7b9", "i9"),
        chords_c_4=("Cm9", "Fm9", "Dm7b5", "G7b9"),
        chords_c_8=("Cm9", "Fm9", "Bb13", "Ebmaj9", "Abmaj7", "Dm7b5", "G7b9", "Cm9"),
    ),
    ChordProgressionPreset(
        id="bossa_nova_copacabana_rain",
        genre_id="bossa_nova",
        title="Copacabana Rain",
        feeling="Warm 69 bossa nylon chords with chromatic diminished passing.",
        mode="major",
        spice="lush",
        roman_numerals_4=("I69", "#Idim7", "ii9", "V13b9"),
        roman_numerals_8=("I69", "#Idim7", "ii9", "V13b9", "iii7", "bIIIdim7", "ii9", "V13 | V7b9"),
        chords_c_4=("C69", "C#dim7", "Dm9", "G13b9"),
        chords_c_8=("C69", "C#dim7", "Dm9", "G13b9", "Em7", "Ebdim7", "Dm9", "G13 | G7b9"),
    ),
    ChordProgressionPreset(
        id="bossa_nova_velvet_nylon_sway",
        genre_id="bossa_nova",
        title="Velvet Nylon Sway",
        feeling="Smooth Dorian bossa with warm IV13 and bVIImaj7 color.",
        mode="dorian",
        spice="lush",
        roman_numerals_4=("i9", "IV13", "bVIImaj7", "ii7 | V7b9"),
        roman_numerals_8=("i9", "IV13", "bVIImaj7", "ii7 | V7b9", "i9", "IV9", "bIIImaj9", "V7b13"),
        chords_c_4=("Cm9", "F13", "Bbmaj7", "Dm7 | G7b9"),
        chords_c_8=("Cm9", "F13", "Bbmaj7", "Dm7 | G7b9", "Cm9", "F9", "Ebmaj9", "G7b13"),
    ),
    ChordProgressionPreset(
        id="bossa_nova_jobim_sky_shimmer",
        genre_id="bossa_nova",
        title="Jobim Sky Shimmer",
        feeling="Floating Lydian maj7#11 and pedal-bass harmonic poetry.",
        mode="lydian",
        spice="adventurous",
        roman_numerals_4=("Imaj7#11", "II/I", "vii7", "II9 | V13"),
        roman_numerals_8=(
            "Imaj7#11",
            "II/I",
            "vii7",
            "II9 | V13",
            "Imaj9",
            "II7#11",
            "ii9",
            "bIImaj7#11",
        ),
        chords_c_4=("Cmaj7#11", "D/C", "Bm7", "D9 | G13"),
        chords_c_8=("Cmaj7#11", "D/C", "Bm7", "D9 | G13", "Cmaj9", "D7#11", "Dm9", "Dbmaj7#11"),
    ),
    ChordProgressionPreset(
        id="bossa_nova_saudade_blue_cadence",
        genre_id="bossa_nova",
        title="Saudade Blue Cadence",
        feeling="Bittersweet harmonic-minor bossa with chromatic bVI7 pull.",
        mode="harmonic_minor",
        spice="adventurous",
        roman_numerals_4=("i69", "bVI7", "iiø7", "V7b13"),
        roman_numerals_8=("i69", "bVI7", "iiø7", "V7b13", "immaj7", "iv9", "bII9", "i69"),
        chords_c_4=("Cm69", "Ab7", "Dm7b5", "G7b13"),
        chords_c_8=("Cm69", "Ab7", "Dm7b5", "G7b13", "Cmmaj7", "Fm9", "Db9", "Cm69"),
    ),
    # --- trap_dark_rnb (6) ---
    ChordProgressionPreset(
        id="trap_dark_rnb_obsidian_808_drop",
        genre_id="trap_dark_rnb",
        title="Obsidian 808 Drop",
        feeling="Menacing Phrygian half-step tension built for heavy 808s.",
        mode="phrygian",
        spice="classic",
        roman_numerals_4=("i", "bIImaj7", "i", "bVII"),
        roman_numerals_8=("i", "bIImaj7", "i", "bVII", "bVI", "bIImaj7", "V", "i"),
        chords_c_4=("Cm", "Dbmaj7", "Cm", "Bb"),
        chords_c_8=("Cm", "Dbmaj7", "Cm", "Bb", "Abmaj7", "Dbmaj7", "G", "Cm"),
    ),
    ChordProgressionPreset(
        id="trap_dark_rnb_velvet_after_dark",
        genre_id="trap_dark_rnb",
        title="Velvet After Dark",
        feeling="Moody dark R&B minor 7th progression with emotional iv pull.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i7", "bVImaj7", "iv7", "V"),
        roman_numerals_8=("i7", "bVImaj7", "iv7", "V", "i7", "bII", "bVII", "V"),
        chords_c_4=("Cm7", "Abmaj7", "Fm7", "G"),
        chords_c_8=("Cm7", "Abmaj7", "Fm7", "G", "Cm7", "Db", "Bb", "G"),
    ),
    ChordProgressionPreset(
        id="trap_dark_rnb_crimson_bell_ritual",
        genre_id="trap_dark_rnb",
        title="Crimson Bell Ritual",
        feeling="Haunting harmonic minor bells with sharp V7b9 resolution.",
        mode="harmonic_minor",
        spice="lush",
        roman_numerals_4=("i", "bVImaj7", "iv9", "V7b9"),
        roman_numerals_8=("i", "bVImaj7", "iv9", "V7b9", "i", "VIIdim7", "bVImaj7", "V7b9"),
        chords_c_4=("Cm", "Abmaj7", "Fm9", "G7b9"),
        chords_c_8=("Cm", "Abmaj7", "Fm9", "G7b9", "Cm", "Bdim7", "Abmaj7", "G7b9"),
    ),
    ChordProgressionPreset(
        id="trap_dark_rnb_late_text_glow",
        genre_id="trap_dark_rnb",
        title="Late Text Glow",
        feeling="Lush nocturnal R&B minor 9th and 11th late-night voicings.",
        mode="minor",
        spice="lush",
        roman_numerals_4=("i9", "bVII6", "bVImaj9", "iv11"),
        roman_numerals_8=("i9", "bVII6", "bVImaj9", "iv11", "i9", "bIIImaj9", "bVImaj7", "Vsus4"),
        chords_c_4=("Cm9", "Bb6", "Abmaj9", "Fm11"),
        chords_c_8=("Cm9", "Bb6", "Abmaj9", "Fm11", "Cm9", "Ebmaj9", "Abmaj7", "Gsus4"),
    ),
    ChordProgressionPreset(
        id="trap_dark_rnb_shadow_palace_choir",
        genre_id="trap_dark_rnb",
        title="Shadow Palace Choir",
        feeling="Eerie Phrygian choir chords with stark suspended tension.",
        mode="phrygian",
        spice="adventurous",
        roman_numerals_4=("iadd9", "bIImaj7", "bviim7", "bII9"),
        roman_numerals_8=("iadd9", "bIImaj7", "bviim7", "bII9", "isus2", "bVImaj7", "bII", "V7#5"),
        chords_c_4=("Cmadd9", "Dbmaj7", "Bbm7", "Db9"),
        chords_c_8=("Cmadd9", "Dbmaj7", "Bbm7", "Db9", "Csus2", "Abmaj7", "Db", "G7#5"),
    ),
    ChordProgressionPreset(
        id="trap_dark_rnb_bittersweet_neon_trap",
        genre_id="trap_dark_rnb",
        title="Bittersweet Neon Trap",
        feeling="Emotional major 7th ballad borrowing minor iv for dark contrast.",
        mode="major",
        spice="adventurous",
        roman_numerals_4=("Imaj7", "iii7", "IVmaj7", "iv7"),
        roman_numerals_8=("Imaj7", "iii7", "IVmaj7", "iv7", "vi9", "iii7", "IVadd9", "iv9"),
        chords_c_4=("Cmaj7", "Em7", "Fmaj7", "Fm7"),
        chords_c_8=("Cmaj7", "Em7", "Fmaj7", "Fm7", "Am9", "Em7", "Fadd9", "Fm9"),
    ),
    # --- uk_garage (6) ---
    ChordProgressionPreset(
        id="uk_garage_two_step_shuffle",
        genre_id="uk_garage",
        title="Two-Step Shuffle",
        feeling="Classic London 2-step minor 9th and soulful bVI-v7 bounce.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i9", "iv9", "bVImaj7", "v7"),
        roman_numerals_8=("i9", "iv9", "bVImaj7", "v7", "i9", "bVII7", "bVImaj7", "V7#9"),
        chords_c_4=("Cm9", "Fm9", "Abmaj7", "Gm7"),
        chords_c_8=("Cm9", "Fm9", "Abmaj7", "Gm7", "Cm9", "Bb7", "Abmaj7", "G7#9"),
    ),
    ChordProgressionPreset(
        id="uk_garage_pirate_radio_organ",
        genre_id="uk_garage",
        title="Pirate Radio Organ",
        feeling="Bouncy Dorian organ chords with upbeat garage IV7 lift.",
        mode="dorian",
        spice="classic",
        roman_numerals_4=("i7", "ii7", "bIIImaj7", "v7"),
        roman_numerals_8=("i7", "ii7", "bIIImaj7", "v7", "iv9", "bVII13", "bIIImaj7", "V7"),
        chords_c_4=("Cm7", "Dm7", "Ebmaj7", "Gm7"),
        chords_c_8=("Cm7", "Dm7", "Ebmaj7", "Gm7", "Fm9", "Bb13", "Ebmaj7", "G7"),
    ),
    ChordProgressionPreset(
        id="uk_garage_south_london_rain",
        genre_id="uk_garage",
        title="South London Rain",
        feeling="Lush extended garage pads with silky half-bar turnarounds.",
        mode="minor",
        spice="lush",
        roman_numerals_4=("i9", "iv11", "bIIImaj9", "ii7 | V7b9"),
        roman_numerals_8=(
            "i9",
            "iv11",
            "bIIImaj9",
            "ii7 | V7b9",
            "i9",
            "bVImaj9",
            "iv9",
            "bVII9 | V7#9",
        ),
        chords_c_4=("Cm9", "Fm11", "Ebmaj9", "Dm7 | G7b9"),
        chords_c_8=("Cm9", "Fm11", "Ebmaj9", "Dm7 | G7b9", "Cm9", "Abmaj9", "Fm9", "Bb9 | G7#9"),
    ),
    ChordProgressionPreset(
        id="uk_garage_bassline_skipper",
        genre_id="uk_garage",
        title="Bassline Skipper",
        feeling="Syncopated Dorian bass-driven 2-step with chromatic passing.",
        mode="dorian",
        spice="adventurous",
        roman_numerals_4=("i11", "IV13", "bIIImaj9 | bII9", "i9"),
        roman_numerals_8=(
            "i11",
            "IV13",
            "bIIImaj9 | bII9",
            "i9",
            "ii7",
            "IV9",
            "bVImaj7 | bVII9",
            "i11",
        ),
        chords_c_4=("Cm11", "F13", "Ebmaj9 | Db9", "Cm9"),
        chords_c_8=("Cm11", "F13", "Ebmaj9 | Db9", "Cm9", "Dm7", "F9", "Abmaj7 | Bb9", "Cm11"),
    ),
    ChordProgressionPreset(
        id="uk_garage_summer_festival_2step",
        genre_id="uk_garage",
        title="Summer Festival 2-Step",
        feeling="Bright uplifting UKG major 9th and soulful vi-ii-V groove.",
        mode="major",
        spice="lush",
        roman_numerals_4=("Imaj9", "vi9", "ii9", "V13"),
        roman_numerals_8=("Imaj9", "vi9", "ii9", "V13", "IVmaj9", "iii7", "ii9", "V9sus4"),
        chords_c_4=("Cmaj9", "Am9", "Dm9", "G13"),
        chords_c_8=("Cmaj9", "Am9", "Dm9", "G13", "Fmaj9", "Em7", "Dm9", "G9sus4"),
    ),
    ChordProgressionPreset(
        id="uk_garage_dubplate_soul_brass",
        genre_id="uk_garage",
        title="Dubplate Soul Brass",
        feeling="Punchy Mixolydian 9sus4 dubplate chords with bVII bounce.",
        mode="mixolydian",
        spice="adventurous",
        roman_numerals_4=("I9sus4", "bVII9", "IVadd9", "I7"),
        roman_numerals_8=("I9sus4", "bVII9", "IVadd9", "I7", "v9", "bVII13", "IV9", "I9sus4"),
        chords_c_4=("C9sus4", "Bb9", "Fadd9", "C7"),
        chords_c_8=("C9sus4", "Bb9", "Fadd9", "C7", "Gm9", "Bb13", "F9", "C9sus4"),
    ),
    # --- reggae_dub (6) ---
    ChordProgressionPreset(
        id="reggae_dub_kingston_dub_skank",
        genre_id="reggae_dub",
        title="Kingston Dub Skank",
        feeling="Classic minor roots skank anchored on i and iv.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i", "iv", "i", "bVII"),
        roman_numerals_8=("i", "i", "iv", "iv", "i", "bVII", "bVI", "V"),
        chords_c_4=("Cm", "Fm", "Cm", "Bb"),
        chords_c_8=("Cm", "Cm", "Fm", "Fm", "Cm", "Bb", "Ab", "G"),
    ),
    ChordProgressionPreset(
        id="reggae_dub_sunny_one_drop",
        genre_id="reggae_dub",
        title="Sunny One Drop",
        feeling="Warm uplifting major roots progression for one-drop skanks.",
        mode="major",
        spice="classic",
        roman_numerals_4=("I", "V", "vi", "IV"),
        roman_numerals_8=("I", "V", "vi", "IV", "I", "V", "IV", "V"),
        chords_c_4=("C", "G", "Am", "F"),
        chords_c_8=("C", "G", "Am", "F", "C", "G", "F", "G"),
    ),
    ChordProgressionPreset(
        id="reggae_dub_steppers_organ_bubble",
        genre_id="reggae_dub",
        title="Steppers Organ Bubble",
        feeling="Hypnotic Dorian steppers bubble with bright IV7 color.",
        mode="dorian",
        spice="lush",
        roman_numerals_4=("i7", "IV7", "i7", "bVII6"),
        roman_numerals_8=("i7", "IV7", "i7", "bVII6", "i7", "IV9", "ii7", "i7"),
        chords_c_4=("Cm7", "F7", "Cm7", "Bb6"),
        chords_c_8=("Cm7", "F7", "Cm7", "Bb6", "Cm7", "F9", "Dm7", "Cm7"),
    ),
    ChordProgressionPreset(
        id="reggae_dub_echo_chamber_minor",
        genre_id="reggae_dub",
        title="Echo Chamber Minor",
        feeling="Spacious minor 7th dub changes with smoky V7 turnaround.",
        mode="minor",
        spice="lush",
        roman_numerals_4=("i7", "iv7", "bVImaj7", "V7"),
        roman_numerals_8=("i7", "iv7", "bVImaj7", "V7", "i9", "bVII7", "bVImaj7", "V7sus4"),
        chords_c_4=("Cm7", "Fm7", "Abmaj7", "G7"),
        chords_c_8=("Cm7", "Fm7", "Abmaj7", "G7", "Cm9", "Bb7", "Abmaj7", "G7sus4"),
    ),
    ChordProgressionPreset(
        id="reggae_dub_lovers_rock_silk",
        genre_id="reggae_dub",
        title="Lovers Rock Silk",
        feeling="Sweet soulful major 7th and 9th lovers-rock cadence.",
        mode="major",
        spice="adventurous",
        roman_numerals_4=("Imaj7", "V/VII", "vi9", "IVmaj9"),
        roman_numerals_8=("Imaj7", "V/VII", "vi9", "IVmaj9", "iii7", "vi9", "ii9", "V9sus4"),
        chords_c_4=("Cmaj7", "G/B", "Am9", "Fmaj9"),
        chords_c_8=("Cmaj7", "G/B", "Am9", "Fmaj9", "Em7", "Am9", "Dm9", "G9sus4"),
    ),
    ChordProgressionPreset(
        id="reggae_dub_roots_brass_skank",
        genre_id="reggae_dub",
        title="Roots Brass Skank",
        feeling="Upbeat Mixolydian horn-section skank with bVII-IV bounce.",
        mode="mixolydian",
        spice="adventurous",
        roman_numerals_4=("I7", "bVII", "IV", "I7"),
        roman_numerals_8=("I7", "bVII", "IV", "I7", "I9", "bVII6", "IV9", "I7"),
        chords_c_4=("C7", "Bb", "F", "C7"),
        chords_c_8=("C7", "Bb", "F", "C7", "C9", "Bb6", "F9", "C7"),
    ),
    # --- afrobeat (6) ---
    ChordProgressionPreset(
        id="afrobeat_lagos_sunset_groove",
        genre_id="afrobeat",
        title="Lagos Sunset Groove",
        feeling="Warm hypnotic Afro-pop minor 7th and bVII6 cycle.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i7", "bVII6", "bVImaj7", "v7"),
        roman_numerals_8=("i7", "bVII6", "bVImaj7", "v7", "i7", "bVII6", "iv9", "v7"),
        chords_c_4=("Cm7", "Bb6", "Abmaj7", "Gm7"),
        chords_c_8=("Cm7", "Bb6", "Abmaj7", "Gm7", "Cm7", "Bb6", "Fm9", "Gm7"),
    ),
    ChordProgressionPreset(
        id="afrobeat_palm_wine_bounce",
        genre_id="afrobeat",
        title="Palm Wine Bounce",
        feeling="Bright Dorian guitar pocket lifting through IV7 and v7.",
        mode="dorian",
        spice="classic",
        roman_numerals_4=("i9", "IV7", "i9", "v7"),
        roman_numerals_8=("i9", "IV7", "i9", "v7", "i9", "bVII6", "IV9", "v7"),
        chords_c_4=("Cm9", "F7", "Cm9", "Gm7"),
        chords_c_8=("Cm9", "F7", "Cm9", "Gm7", "Cm9", "Bb6", "F9", "Gm7"),
    ),
    ChordProgressionPreset(
        id="afrobeat_highlife_horn_pocket",
        genre_id="afrobeat",
        title="Highlife Horn Pocket",
        feeling="Syncopated pentatonic-minor vamp with lush 11th colors.",
        mode="pentatonic_minor",
        spice="lush",
        roman_numerals_4=("i11", "bIII6", "iv9", "v7"),
        roman_numerals_8=("i11", "bIII6", "iv9", "v7", "i11", "bVII6", "iv9", "i11"),
        chords_c_4=("Cm11", "Eb6", "Fm9", "Gm7"),
        chords_c_8=("Cm11", "Eb6", "Fm9", "Gm7", "Cm11", "Bb6", "Fm9", "Cm11"),
    ),
    ChordProgressionPreset(
        id="afrobeat_golden_coast_guitar",
        genre_id="afrobeat",
        title="Golden Coast Guitar",
        feeling="Sunny West African major progression with suspended V lift.",
        mode="major",
        spice="lush",
        roman_numerals_4=("Iadd9", "IVmaj7", "vi7", "V9sus4"),
        roman_numerals_8=("Iadd9", "IVmaj7", "vi7", "V9sus4", "Iadd9", "IV6", "ii9", "V13"),
        chords_c_4=("Cadd9", "Fmaj7", "Am7", "G9sus4"),
        chords_c_8=("Cadd9", "Fmaj7", "Am7", "G9sus4", "Cadd9", "F6", "Dm9", "G13"),
    ),
    ChordProgressionPreset(
        id="afrobeat_fela_brass_vamp",
        genre_id="afrobeat",
        title="Fela Brass Vamp",
        feeling="Driving Mixolydian 9th and 13th horn call-and-response.",
        mode="mixolydian",
        spice="adventurous",
        roman_numerals_4=("I9", "bVII9", "IV13", "I9"),
        roman_numerals_8=("I9", "bVII9", "IV13", "I9", "I13", "IV9", "bVII9", "I7#9"),
        chords_c_4=("C9", "Bb9", "F13", "C9"),
        chords_c_8=("C9", "Bb9", "F13", "C9", "C13", "F9", "Bb9", "C7#9"),
    ),
    ChordProgressionPreset(
        id="afrobeat_midnight_amapiano_drift",
        genre_id="afrobeat",
        title="Midnight Amapiano Drift",
        feeling="Deep log-drum-ready Dorian 9ths with glossy bIIImaj7 lift.",
        mode="dorian",
        spice="adventurous",
        roman_numerals_4=("i9", "bIIImaj9", "IV13", "ii7"),
        roman_numerals_8=("i9", "bIIImaj9", "IV13", "ii7", "i11", "bVImaj7", "IV9", "v9"),
        chords_c_4=("Cm9", "Ebmaj9", "F13", "Dm7"),
        chords_c_8=("Cm9", "Ebmaj9", "F13", "Dm7", "Cm11", "Abmaj7", "F9", "Gm9"),
    ),
    # --- cinematic_ambient (6) ---
    ChordProgressionPreset(
        id="cinematic_ambient_floating_glass_horizon",
        genre_id="cinematic_ambient",
        title="Floating Glass Horizon",
        feeling="Wide Lydian Cadd9 and II-over-I orchestral shimmer.",
        mode="lydian",
        spice="classic",
        roman_numerals_4=("Iadd9", "II/I", "vi9", "IVmaj7"),
        roman_numerals_8=("Iadd9", "Iadd9", "II/I", "II/I", "vi9", "IVmaj7", "Vsus4", "Iadd9"),
        chords_c_4=("Cadd9", "D/C", "Am9", "Fmaj7"),
        chords_c_8=("Cadd9", "Cadd9", "D/C", "D/C", "Am9", "Fmaj7", "Gsus4", "Cadd9"),
    ),
    ChordProgressionPreset(
        id="cinematic_ambient_nordic_fog_swell",
        genre_id="cinematic_ambient",
        title="Nordic Fog Swell",
        feeling="Expansive minor 9th and sus2 strings bed for slow builds.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i9", "bVImaj7", "bIIIsus2", "bVIIadd9"),
        roman_numerals_8=(
            "i9",
            "bVImaj7",
            "bIIIsus2",
            "bVIIadd9",
            "iv9",
            "bVImaj7",
            "Vsus4",
            "i9",
        ),
        chords_c_4=("Cm9", "Abmaj7", "Ebsus2", "Bbadd9"),
        chords_c_8=("Cm9", "Abmaj7", "Ebsus2", "Bbadd9", "Fm9", "Abmaj7", "Gsus4", "Cm9"),
    ),
    ChordProgressionPreset(
        id="cinematic_ambient_cathedral_dawn_light",
        genre_id="cinematic_ambient",
        title="Cathedral Dawn Light",
        feeling="Tender major add9 and slash-bass inversions with warm lift.",
        mode="major",
        spice="lush",
        roman_numerals_4=("Iadd9", "V/VII", "vi9", "IVmaj9"),
        roman_numerals_8=("Iadd9", "V/VII", "vi9", "IVmaj9", "I/III", "IVadd9", "Vsus4", "Iadd9"),
        chords_c_4=("Cadd9", "G/B", "Am9", "Fmaj9"),
        chords_c_8=("Cadd9", "G/B", "Am9", "Fmaj9", "C/E", "Fadd9", "Gsus4", "Cadd9"),
    ),
    ChordProgressionPreset(
        id="cinematic_ambient_astral_drift_pulse",
        genre_id="cinematic_ambient",
        title="Astral Drift Pulse",
        feeling="Lush Lydian maj7#11 and gentle vi9 film score texture.",
        mode="lydian",
        spice="lush",
        roman_numerals_4=("Imaj7#11", "IIadd9", "vi9", "V6"),
        roman_numerals_8=("Imaj7#11", "IIadd9", "vi9", "V6", "Imaj9", "II/I", "iii7", "Imaj7#11"),
        chords_c_4=("Cmaj7#11", "Dadd9", "Am9", "G6"),
        chords_c_8=("Cmaj7#11", "Dadd9", "Am9", "G6", "Cmaj9", "D/C", "Em7", "Cmaj7#11"),
    ),
    ChordProgressionPreset(
        id="cinematic_ambient_eclipse_over_mountains",
        genre_id="cinematic_ambient",
        title="Eclipse Over Mountains",
        feeling="Dramatic minor-to-bVI trailer swell with suspended release.",
        mode="minor",
        spice="adventurous",
        roman_numerals_4=("iadd9", "bVImaj9", "bIIImaj9", "Vsus4"),
        roman_numerals_8=(
            "iadd9",
            "bVImaj9",
            "bIIImaj9",
            "Vsus4",
            "iv11",
            "bIImaj7",
            "bVImaj9",
            "iadd9",
        ),
        chords_c_4=("Cmadd9", "Abmaj9", "Ebmaj9", "Gsus4"),
        chords_c_8=("Cmadd9", "Abmaj9", "Ebmaj9", "Gsus4", "Fm11", "Dbmaj7", "Abmaj9", "Cmadd9"),
    ),
    ChordProgressionPreset(
        id="cinematic_ambient_deep_ocean_signal",
        genre_id="cinematic_ambient",
        title="Deep Ocean Signal",
        feeling="Mysterious Dorian 11th and IV9 underwater soundscape.",
        mode="dorian",
        spice="adventurous",
        roman_numerals_4=("i11", "IV9", "bVIImaj9", "i11"),
        roman_numerals_8=("i11", "IV9", "bVIImaj9", "i11", "bIIImaj9", "IVadd9", "ii7", "i11"),
        chords_c_4=("Cm11", "F9", "Bbmaj9", "Cm11"),
        chords_c_8=("Cm11", "F9", "Bbmaj9", "Cm11", "Ebmaj9", "Fadd9", "Dm7", "Cm11"),
    ),
    # --- techno_acid (6) ---
    ChordProgressionPreset(
        id="techno_acid_warehouse_acid_303",
        genre_id="techno_acid",
        title="Warehouse Acid 303",
        feeling="Raw Phrygian i-to-bII tension built for squelchy 303 lines.",
        mode="phrygian",
        spice="classic",
        roman_numerals_4=("i", "i", "bII", "i"),
        roman_numerals_8=("i", "i", "bII", "i", "i", "i", "bII", "bVII"),
        chords_c_4=("Cm", "Cm", "Db", "Cm"),
        chords_c_8=("Cm", "Cm", "Db", "Cm", "Cm", "Cm", "Db", "Bb"),
    ),
    ChordProgressionPreset(
        id="techno_acid_industrial_steel_pulse",
        genre_id="techno_acid",
        title="Industrial Steel Pulse",
        feeling="Relentless dark minor root lock with stark bVI hammer.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i", "i", "v", "i"),
        roman_numerals_8=("i", "i", "i", "i", "v", "v", "bII", "i"),
        chords_c_4=("Cm", "Cm", "Gm", "Cm"),
        chords_c_8=("Cm", "Cm", "Cm", "Cm", "Gm", "Gm", "Db", "Cm"),
    ),
    ChordProgressionPreset(
        id="techno_acid_hypnotic_tunnel_riff",
        genre_id="techno_acid",
        title="Hypnotic Tunnel Riff",
        feeling="Driving pentatonic-minor fifths and sus2 warehouse drone.",
        mode="pentatonic_minor",
        spice="lush",
        roman_numerals_4=("I5", "Isus2", "bIII5", "IV5"),
        roman_numerals_8=("I5", "Isus2", "bIII5", "IV5", "I5", "bVII5", "IV5", "I5"),
        chords_c_4=("C5", "Csus2", "Eb5", "F5"),
        chords_c_8=("C5", "Csus2", "Eb5", "F5", "C5", "Bb5", "F5", "C5"),
    ),
    ChordProgressionPreset(
        id="techno_acid_detuned_rave_siren",
        genre_id="techno_acid",
        title="Detuned Rave Siren",
        feeling="Tense Phrygian bIImaj7 and minor 7th warehouse build.",
        mode="phrygian",
        spice="adventurous",
        roman_numerals_4=("i7", "bIImaj7", "bvii7", "i7"),
        roman_numerals_8=("i7", "bIImaj7", "bvii7", "i7", "i7", "bVImaj7", "bIImaj7", "Vsus4"),
        chords_c_4=("Cm7", "Dbmaj7", "Bbm7", "Cm7"),
        chords_c_8=("Cm7", "Dbmaj7", "Bbm7", "Cm7", "Cm7", "Abmaj7", "Dbmaj7", "Gsus4"),
    ),
    ChordProgressionPreset(
        id="techno_acid_detroit_chord_stab",
        genre_id="techno_acid",
        title="Detroit Chord Stab",
        feeling="Classic Detroit Mixolydian 9sus4 and bVII dubby chord stabs.",
        mode="mixolydian",
        spice="lush",
        roman_numerals_4=("I9sus4", "I9sus4", "bVIImaj7", "IV9"),
        roman_numerals_8=("I9sus4", "I9sus4", "bVIImaj7", "IV9", "I9sus4", "v7", "bVII9", "I9sus4"),
        chords_c_4=("C9sus4", "C9sus4", "Bbmaj7", "F9"),
        chords_c_8=("C9sus4", "C9sus4", "Bbmaj7", "F9", "C9sus4", "Gm7", "Bb9", "C9sus4"),
    ),
    ChordProgressionPreset(
        id="techno_acid_peak_time_horizon",
        genre_id="techno_acid",
        title="Peak Time Horizon",
        feeling="Euphoric peak-time Lydian power-fifth and II/I synth lift.",
        mode="lydian",
        spice="adventurous",
        roman_numerals_4=("I5", "II/I", "vi7", "Iadd9"),
        roman_numerals_8=("I5", "II/I", "vi7", "Iadd9", "I5", "II5", "vi7", "V5"),
        chords_c_4=("C5", "D/C", "Am7", "Cadd9"),
        chords_c_8=("C5", "D/C", "Am7", "Cadd9", "C5", "D5", "Am7", "G5"),
    ),
    # --- classic_trance (6) ---
    ChordProgressionPreset(
        id="classic_trance_ibiza_sunrise_anthem",
        genre_id="classic_trance",
        title="Ibiza Sunrise Anthem",
        feeling="Iconic Dutch trance i-bVI-bIII-bVII supersaw euphoria.",
        mode="minor",
        spice="classic",
        roman_numerals_4=("i", "bVI", "bIII", "bVII"),
        roman_numerals_8=("i", "bVI", "bIII", "bVII", "i", "bVIadd9", "iv7", "Vsus4"),
        chords_c_4=("Cm", "Ab", "Eb", "Bb"),
        chords_c_8=("Cm", "Ab", "Eb", "Bb", "Cm", "Abadd9", "Fm7", "Gsus4"),
    ),
    ChordProgressionPreset(
        id="classic_trance_euphoric_gate_swell",
        genre_id="classic_trance",
        title="Euphoric Gate Swell",
        feeling="Uplifting minor 9th and add9 trance pads with sus4 lift.",
        mode="minor",
        spice="lush",
        roman_numerals_4=("i9", "bVImaj7", "bVII6", "Vsus4"),
        roman_numerals_8=(
            "i9",
            "bVImaj7",
            "bVII6",
            "i",
            "iv7",
            "bVIadd9",
            "bIIIsus2",
            "Vsus4",
        ),
        chords_c_4=("Cm9", "Abmaj7", "Bb6", "Gsus4"),
        chords_c_8=("Cm9", "Abmaj7", "Bb6", "Cm", "Fm7", "Abadd9", "Ebsus2", "Gsus4"),
    ),
    ChordProgressionPreset(
        id="classic_trance_cathedral_supersaw_lead",
        genre_id="classic_trance",
        title="Cathedral Supersaw Lead",
        feeling="Dramatic harmonic-minor trance tension before the drop.",
        mode="harmonic_minor",
        spice="adventurous",
        roman_numerals_4=("i", "bVImaj7", "iv9", "V7b9"),
        roman_numerals_8=("i", "bVImaj7", "iv9", "V7b9", "iadd9", "bVImaj7", "VIIdim7", "V7"),
        chords_c_4=("Cm", "Abmaj7", "Fm9", "G7b9"),
        chords_c_8=("Cm", "Abmaj7", "Fm9", "G7b9", "Cmadd9", "Abmaj7", "Bdim7", "G7"),
    ),
    ChordProgressionPreset(
        id="classic_trance_balearic_pier_flight",
        genre_id="classic_trance",
        title="Balearic Pier Flight",
        feeling="Warm driving Dorian trance with bright IV major lift.",
        mode="dorian",
        spice="lush",
        roman_numerals_4=("i9", "IVadd9", "bVII", "i"),
        roman_numerals_8=("i9", "IVadd9", "bVII", "i", "bIIImaj7", "IVadd9", "bVII6", "Vsus4"),
        chords_c_4=("Cm9", "Fadd9", "Bb", "Cm"),
        chords_c_8=("Cm9", "Fadd9", "Bb", "Cm", "Ebmaj7", "Fadd9", "Bb6", "Gsus4"),
    ),
    ChordProgressionPreset(
        id="classic_trance_golden_hour_uplift",
        genre_id="classic_trance",
        title="Golden Hour Uplift",
        feeling="Joyful major-key euphoric trance breakdown and climax.",
        mode="major",
        spice="classic",
        roman_numerals_4=("Iadd9", "V/VII", "vi7", "IVmaj9"),
        roman_numerals_8=("Iadd9", "V/VII", "vi7", "IVmaj9", "Iadd9", "V", "vi9", "Vsus4"),
        chords_c_4=("Cadd9", "G/B", "Am7", "Fmaj9"),
        chords_c_8=("Cadd9", "G/B", "Am7", "Fmaj9", "Cadd9", "G", "Am9", "Gsus4"),
    ),
    ChordProgressionPreset(
        id="classic_trance_stratosphere_breakdown",
        genre_id="classic_trance",
        title="Stratosphere Breakdown",
        feeling="Soaring Lydian breakdown pads with radiant II-over-I climax.",
        mode="lydian",
        spice="adventurous",
        roman_numerals_4=("Imaj7#11", "II/I", "vi9", "Vsus4"),
        roman_numerals_8=("Imaj7#11", "II/I", "vi9", "Vsus4", "Iadd9", "IIadd9", "IVmaj7", "Vsus4"),
        chords_c_4=("Cmaj7#11", "D/C", "Am9", "Gsus4"),
        chords_c_8=("Cmaj7#11", "D/C", "Am9", "Gsus4", "Cadd9", "Dadd9", "Fmaj7", "Gsus4"),
    ),
)

CHORD_PROGRESSIONS_BY_ID: dict[str, ChordProgressionPreset] = {
    preset.id: preset for preset in CHORD_PROGRESSIONS
}


def _group_progressions_by_genre() -> dict[str, tuple[ChordProgressionPreset, ...]]:
    grouped: dict[str, list[ChordProgressionPreset]] = {}
    for preset in CHORD_PROGRESSIONS:
        grouped.setdefault(preset.genre_id, []).append(preset)
    return {genre: tuple(items) for genre, items in grouped.items()}


CHORD_PROGRESSIONS_BY_GENRE: dict[str, tuple[ChordProgressionPreset, ...]] = (
    _group_progressions_by_genre()
)

_SHORTLIST_MIN_SIZE = 12
_SHORTLIST_MAX_SIZE = 18
_SHORTLIST_DEFAULT_SIZE = 16
_SPICE_ORDER: dict[ChordSpice, int] = {"classic": 0, "lush": 1, "adventurous": 2}
_PROMPT_STOP_WORDS: frozenset[str] = frozenset(
    {
        "a",
        "an",
        "and",
        "bar",
        "bars",
        "chord",
        "chords",
        "for",
        "give",
        "in",
        "is",
        "it",
        "loop",
        "make",
        "me",
        "my",
        "of",
        "on",
        "or",
        "progression",
        "some",
        "the",
        "to",
        "with",
    }
)
_WORD_CHUNK_RE = re.compile(r"[a-z0-9]+(?:[-&/][a-z0-9]+)*")


def _extract_prompt_tokens(text: str) -> set[str]:
    """Extract normalized alphanumeric and collapsed compound tokens for keyword matching."""
    tokens: set[str] = set()
    for chunk in _WORD_CHUNK_RE.findall(text.lower()):
        collapsed = re.sub(r"[-&/]", "", chunk)
        if len(collapsed) >= 2 and collapsed not in _PROMPT_STOP_WORDS:
            tokens.add(collapsed)
        for part in re.split(r"[-&/]", chunk):
            if len(part) >= 2 and part not in _PROMPT_STOP_WORDS:
                tokens.add(part)
    return tokens


def _bpm_proximity_score(bpm: int, bpm_range: tuple[int, int]) -> float:
    lo, hi = bpm_range
    if lo <= bpm <= hi:
        mid = (lo + hi) / 2.0
        half_span = max(1.0, (hi - lo) / 2.0)
        centrality = 1.0 - min(1.0, abs(bpm - mid) / half_span)
        return 3.0 + 0.5 * centrality
    dist = lo - bpm if bpm < lo else bpm - hi
    return max(0.0, 3.0 - dist / 12.0)


def _spice_match_score(preset_spice: ChordSpice, target_spice: ChordSpice) -> float:
    diff = abs(_SPICE_ORDER[preset_spice] - _SPICE_ORDER[target_spice])
    if diff == 0:
        return 1.5
    if diff == 1:
        return 0.5
    return 0.0


def shortlist_auto_genre_presets(
    *,
    bpm: int,
    key_mode: KeyMode,
    spice: ChordSpice,
    prompt: str = "",
    limit: int = _SHORTLIST_DEFAULT_SIZE,
) -> list[ChordProgressionPreset]:
    """Deterministically select 12-18 cross-genre candidate presets for auto-genre Jev routing."""
    from bar1_backend.genres import GENRES_BY_ID

    bounded_limit = max(_SHORTLIST_MIN_SIZE, min(_SHORTLIST_MAX_SIZE, limit))
    prompt_tokens = _extract_prompt_tokens(prompt)
    inferred_genre = infer_genre_from_settings(bpm, key_mode)

    scored: list[tuple[float, int, int, ChordProgressionPreset]] = []
    for idx, preset in enumerate(CHORD_PROGRESSIONS):
        genre_pack = GENRES_BY_ID.get(preset.genre_id)
        bpm_score = (
            _bpm_proximity_score(bpm, genre_pack.bpm_range) if genre_pack is not None else 0.0
        )
        mode_match = _mode_match_for_preset(preset.mode, key_mode)
        mode_score = 2.5 if mode_match == "exact" else (1.25 if mode_match == "family" else 0.0)
        spice_score = _spice_match_score(preset.spice, spice)
        inferred_bonus = 0.5 if preset.genre_id == inferred_genre else 0.0

        keyword_score = 0.0
        if prompt_tokens:
            label_text = (
                f"{genre_pack.label} {preset.genre_id.replace('_', ' ')}"
                if genre_pack is not None
                else preset.genre_id.replace("_", " ")
            )
            label_overlap = len(prompt_tokens & _extract_prompt_tokens(label_text))
            keyword_score += min(6.0, label_overlap * 3.0)

            if genre_pack is not None:
                desc_overlap = len(prompt_tokens & _extract_prompt_tokens(genre_pack.description))
                keyword_score += min(2.25, desc_overlap * 0.75)

            preset_text = f"{preset.title} {preset.feeling}"
            preset_overlap = len(prompt_tokens & _extract_prompt_tokens(preset_text))
            keyword_score += min(3.75, preset_overlap * 1.25)

        total_score = bpm_score + mode_score + spice_score + inferred_bonus + keyword_score
        scored.append((-total_score, _MODE_MATCH_ORDER[mode_match], idx, preset))

    scored.sort(key=lambda item: (item[0], item[1], item[2]))
    return [item[3] for item in scored[:bounded_limit]]


def list_progressions(
    genre_id: str,
    key_root: str,
    key_mode: KeyMode,
    bars: LoopBars,
    bpm: int = 110,
) -> tuple[list[ResolvedProgression], str, bool]:
    """Return 6 key-transposed progressions ranked by exact, family, then other mode match."""
    loop_bars = _normalize_bars_arg(bars)

    if genre_id == "auto":
        resolved_genre = infer_genre_from_settings(bpm, key_mode)
        inferred = True
    elif genre_id in _VALID_GENRE_IDS:
        resolved_genre = genre_id
        inferred = False
    else:
        resolved_genre = "lofi_neosoul"
        inferred = False

    semitones = root_semitone(key_root)
    resolved_items: list[ResolvedProgression] = []
    for preset in CHORD_PROGRESSIONS_BY_GENRE.get(resolved_genre, ()):
        raw_chords = preset.chords_c_4 if loop_bars == 4 else preset.chords_c_8
        numerals = preset.roman_numerals_4 if loop_bars == 4 else preset.roman_numerals_8
        mode_match = _mode_match_for_preset(preset.mode, key_mode)
        resolved_items.append(
            ResolvedProgression(
                id=preset.id,
                genre_id=preset.genre_id,
                title=preset.title,
                feeling=preset.feeling,
                mode=preset.mode,
                spice=preset.spice,
                mode_match=mode_match,
                chords=[transpose_bar_chord(bar, semitones) for bar in raw_chords],
                roman_numerals=list(numerals),
            )
        )

    resolved_items.sort(key=lambda item: _MODE_MATCH_ORDER[item.mode_match])
    return resolved_items, resolved_genre, inferred


_JAZZY_GENRES: frozenset[str] = frozenset(
    {"lofi_neosoul", "jazz_swing", "bossa_nova", "deep_house", "uk_garage", "afrobeat"}
)
_DARK_GENRES: frozenset[str] = frozenset({"trap_dark_rnb", "techno_acid", "cinematic_ambient"})


def _normalize_bars_arg(bars: int) -> LoopBars:
    if bars == 4:
        return 4
    if bars == 8:
        return 8
    raise ValueError(f"Unsupported loop bars: {bars!r}")


def _normalize_locked_bars(locked_bars: list[int] | None, bars: LoopBars) -> set[int]:
    return {i for i in (locked_bars or []) if 0 <= i < bars}


def _validate_and_build(root: str, suffix: str, slash_bass: str | None, fallback: str) -> str:
    if slash_bass:
        with_slash = f"{root}{suffix}/{slash_bass}"
        if validate_chord_bar(with_slash):
            return with_slash
    plain = f"{root}{suffix}"
    if validate_chord_bar(plain):
        return plain
    return fallback


def _is_dominant_function(parsed: _ParsedChord, key_root_pc: int, key_mode: KeyMode) -> bool:
    if parsed.kind == "dominant":
        return True
    if parsed.kind == "major" and not parsed.is_explicit_maj:
        interval = (parsed.root_pc - key_root_pc) % 12
        if interval == 7:
            return True
        if key_mode == "mixolydian" and interval == 0:
            return True
        if key_mode == "dorian" and interval == 5:
            return True
    return False


def _spice_suffix_for_parsed(
    parsed: _ParsedChord,
    key_root_pc: int,
    key_mode: KeyMode,
    spice: ChordSpice,
) -> str:
    interval = (parsed.root_pc - key_root_pc) % 12
    is_minor_mode = mode_family_for_key_mode(key_mode) == "minor"
    dominant = _is_dominant_function(parsed, key_root_pc, key_mode)

    if spice == "classic":
        if parsed.kind == "power":
            return "5"
        if parsed.kind == "sus2":
            return "sus2"
        if parsed.kind == "sus4":
            return "7sus4" if parsed.ext in {"7", "9", "11", "13"} else "sus4"
        if parsed.kind == "half_dim":
            return "m7b5"
        if parsed.kind == "dim":
            return "dim7" if parsed.ext == "7" else "dim"
        if parsed.kind == "aug":
            return "aug"
        if parsed.kind == "minor":
            return "m" if parsed.ext in {"", "6", "69"} and not parsed.mod_tokens else "m7"
        if dominant:
            return "7" if parsed.ext or parsed.kind == "dominant" else ""
        if parsed.is_explicit_maj or parsed.ext in {"7", "9", "11", "13"}:
            return "maj7"
        return ""

    if spice == "lush":
        if parsed.kind == "power":
            return "sus2"
        if parsed.kind == "sus2":
            return "add9"
        if parsed.kind == "sus4":
            return "9sus4"
        if parsed.kind == "half_dim":
            return "m7b5"
        if parsed.kind == "dim":
            return "dim7"
        if parsed.kind == "aug":
            return "7#5" if dominant else "maj7"
        if parsed.kind == "minor":
            return "m11" if interval == 5 and parsed.ext in {"9", "11"} else "m9"
        if dominant:
            if is_minor_mode and interval == 7 and not parsed.ext:
                return "7"
            return "13" if parsed.ext == "9" else "9"
        if interval == 5 and key_mode == "lydian":
            return "maj9"
        return "maj9"

    # spice == "adventurous"
    if parsed.kind == "power":
        return "m9" if is_minor_mode else "add9"
    if parsed.kind == "sus2":
        return "m11" if is_minor_mode else "maj7#11"
    if parsed.kind == "sus4":
        return "9sus4"
    if parsed.kind == "half_dim":
        return "m7b5"
    if parsed.kind == "dim":
        return "dim7"
    if parsed.kind == "aug":
        return "7#5"
    if parsed.kind == "minor":
        if parsed.ext == "11":
            return "m69"
        if parsed.ext == "9":
            return "m11"
        return "m11" if interval in {0, 5} else "m9"
    if dominant:
        if is_minor_mode:
            return "7b13" if parsed.ext == "7" and "#9" in parsed.mod_tokens else "7#9"
        return "7#9" if parsed.ext == "13" else "13"
    if (key_mode == "lydian" and interval == 0) or (not is_minor_mode and interval == 5):
        return "maj7#11"
    if parsed.ext == "9":
        return "maj7#11"
    return "maj9" if interval in {3, 8} else "69"


def _simplify_triad_suffix(parsed: _ParsedChord) -> str:
    mapping: dict[ChordKind, str] = {
        "major": "",
        "dominant": "",
        "minor": "m",
        "half_dim": "dim",
        "dim": "dim",
        "aug": "aug",
        "sus4": "sus4",
        "sus2": "sus2",
        "power": "5",
    }
    return mapping[parsed.kind]


def _step_spicier_suffix(parsed: _ParsedChord, key_root_pc: int, key_mode: KeyMode) -> str:
    is_minor_mode = mode_family_for_key_mode(key_mode) == "minor"
    dominant = _is_dominant_function(parsed, key_root_pc, key_mode)
    if not parsed.ext and not parsed.mod_tokens and parsed.kind in {"major", "minor", "dominant"}:
        return _spice_suffix_for_parsed(parsed, key_root_pc, key_mode, "lush")
    if parsed.ext == "7" and not parsed.mod_tokens:
        if parsed.kind == "minor":
            return "m9"
        if dominant:
            return "7#9" if is_minor_mode else "13"
        return "maj9"
    return _spice_suffix_for_parsed(parsed, key_root_pc, key_mode, "adventurous")


def _darker_color_segment(
    parsed: _ParsedChord,
    key_root: str,
    key_root_pc: int,
    key_mode: KeyMode,
    original: str,
) -> str:
    interval = (parsed.root_pc - key_root_pc) % 12
    is_minor_mode = mode_family_for_key_mode(key_mode) == "minor"

    if parsed.kind == "dominant" or (parsed.kind == "major" and interval == 7):
        return _validate_and_build(parsed.root, "7b9", parsed.slash_bass, original)
    if not is_minor_mode:
        if interval == 5 and parsed.kind == "major":
            return _validate_and_build(parsed.root, "m7", parsed.slash_bass, original)
        if interval == 9 and parsed.kind == "minor":
            b6_root = pc_name((key_root_pc + 8) % 12, key_root, key_mode)
            return _validate_and_build(b6_root, "maj7", None, original)
        if interval == 4 and parsed.kind == "minor":
            b3_root = pc_name((key_root_pc + 3) % 12, key_root, key_mode)
            return _validate_and_build(b3_root, "maj7", None, original)
        if interval == 2 and parsed.kind == "minor":
            return _validate_and_build(parsed.root, "m7b5", parsed.slash_bass, original)
        if interval == 0 and parsed.kind == "major":
            return _validate_and_build(parsed.root, "maj7", parsed.slash_bass, original)
    else:
        if interval == 5 and parsed.kind == "major":
            return _validate_and_build(parsed.root, "m7", parsed.slash_bass, original)
        if interval == 5 and parsed.kind == "minor":
            return _validate_and_build(parsed.root, "m7b5", parsed.slash_bass, original)
        if interval == 2 and parsed.kind == "minor":
            return _validate_and_build(parsed.root, "m7b5", parsed.slash_bass, original)
        if interval == 10 and parsed.kind == "major":
            b6_root = pc_name((key_root_pc + 8) % 12, key_root, key_mode)
            return _validate_and_build(b6_root, "maj7", None, original)
        if interval == 8 and parsed.kind == "major":
            return _validate_and_build(parsed.root, "m7", parsed.slash_bass, original)
        if interval == 0 and parsed.kind == "minor":
            return _validate_and_build(parsed.root, "m6", parsed.slash_bass, original)
    return original


def _brighter_color_segment(
    parsed: _ParsedChord,
    key_root: str,
    key_root_pc: int,
    key_mode: KeyMode,
    original: str,
) -> str:
    interval = (parsed.root_pc - key_root_pc) % 12
    is_minor_mode = mode_family_for_key_mode(key_mode) == "minor"

    if parsed.kind == "dominant":
        return _validate_and_build(parsed.root, "13", parsed.slash_bass, original)
    if is_minor_mode:
        if interval == 5 and parsed.kind == "minor":
            return _validate_and_build(parsed.root, "9", parsed.slash_bass, original)
        if interval == 7 and parsed.kind == "minor":
            return _validate_and_build(parsed.root, "9", parsed.slash_bass, original)
        if interval == 8 and parsed.kind == "major":
            return _validate_and_build(parsed.root, "maj7#11", parsed.slash_bass, original)
        if interval == 1 and parsed.kind == "major":
            ii_root = pc_name((key_root_pc + 2) % 12, key_root, key_mode)
            return _validate_and_build(ii_root, "m7", None, original)
        if interval == 0 and parsed.kind == "minor":
            return _validate_and_build(parsed.root, "m69", parsed.slash_bass, original)
    else:
        if interval == 5 and parsed.kind == "minor":
            return _validate_and_build(parsed.root, "maj9", parsed.slash_bass, original)
        if interval == 5 and parsed.kind == "major":
            return _validate_and_build(parsed.root, "maj7#11", parsed.slash_bass, original)
        if interval == 2 and parsed.kind == "minor":
            return _validate_and_build(parsed.root, "9", parsed.slash_bass, original)
        if interval == 0 and parsed.kind == "major":
            return _validate_and_build(parsed.root, "maj7#11", parsed.slash_bass, original)
    return original


def _transform_bar_segments(
    bar_symbol: str,
    key_root: str,
    key_mode: KeyMode,
    segment_fn: tuple[str, ChordSpice | None],
) -> str:
    segments = parse_bar_chords(bar_symbol)
    if not segments:
        return bar_symbol
    key_root_pc = root_semitone(key_root) % 12
    mode_name, spice_arg = segment_fn
    out_parts: list[str] = []
    for seg in segments:
        parsed = _parse_single_chord(seg.symbol)
        if parsed is None:
            out_parts.append(seg.symbol)
            continue
        if mode_name == "spice" and spice_arg is not None:
            suffix = _spice_suffix_for_parsed(parsed, key_root_pc, key_mode, spice_arg)
            transformed = _validate_and_build(parsed.root, suffix, parsed.slash_bass, seg.symbol)
        elif mode_name == "simplify_triads":
            suffix = _simplify_triad_suffix(parsed)
            transformed = _validate_and_build(parsed.root, suffix, parsed.slash_bass, seg.symbol)
        elif mode_name == "make_spicier":
            suffix = _step_spicier_suffix(parsed, key_root_pc, key_mode)
            transformed = _validate_and_build(parsed.root, suffix, parsed.slash_bass, seg.symbol)
        elif mode_name == "darker_color":
            transformed = _darker_color_segment(parsed, key_root, key_root_pc, key_mode, seg.symbol)
        elif mode_name == "brighter_color":
            transformed = _brighter_color_segment(
                parsed, key_root, key_root_pc, key_mode, seg.symbol
            )
        else:
            transformed = seg.symbol
        out_parts.append(transformed)
    joined = " | ".join(out_parts)
    return joined if validate_chord_bar(joined) else bar_symbol


def apply_spice_level(
    chords: list[str],
    key_root: str,
    key_mode: KeyMode,
    spice: ChordSpice,
    locked_bars: list[int] | None = None,
    bars: LoopBars = 4,
) -> list[str]:
    """Deterministically restyle unlocked bars to match classic, lush, or adventurous spice."""
    loop_bars = _normalize_bars_arg(bars)
    locked = _normalize_locked_bars(locked_bars, loop_bars)
    padded = expand_chords_for_bars(chords, loop_bars)
    return [
        bar
        if idx in locked or not bar
        else _transform_bar_segments(bar, key_root, key_mode, ("spice", spice))
        for idx, bar in enumerate(padded)
    ]


def _build_turnaround_bar(
    current_bar: str,
    target_bar: str,
    key_root: str,
    key_mode: KeyMode,
) -> str:
    key_root_pc = root_semitone(key_root) % 12
    target_segments = parse_bar_chords(target_bar)
    target_parsed = _parse_single_chord(target_segments[0].symbol) if target_segments else None
    target_pc = target_parsed.root_pc if target_parsed is not None else key_root_pc
    target_is_minor = (
        target_parsed.kind in {"minor", "half_dim", "dim"}
        if target_parsed is not None
        else mode_family_for_key_mode(key_mode) == "minor"
    )
    ii_name = pc_name((target_pc + 2) % 12, key_root, key_mode)
    v_name = pc_name((target_pc + 7) % 12, key_root, key_mode)

    if target_is_minor:
        ii_chord = f"{ii_name}m7" if key_mode == "dorian" else f"{ii_name}m7b5"
        v_chord = f"{v_name}7#9"
    else:
        ii_chord = f"{ii_name}m9"
        v_chord = f"{v_name}13"

    split_turnaround = f"{ii_chord} | {v_chord}"
    if "|" in current_bar and current_bar.strip() == split_turnaround:
        alt_v = f"{v_name}7b9" if target_is_minor else f"{v_name}7#9"
        alt_split = f"{ii_chord} | {alt_v}"
        if validate_chord_bar(alt_split):
            return alt_split
    if validate_chord_bar(split_turnaround):
        return split_turnaround
    fallback_dom = f"{v_name}7#9"
    return fallback_dom if validate_chord_bar(fallback_dom) else current_bar


def transform_chords(
    chords: list[str],
    key_root: str,
    key_mode: KeyMode,
    transform: ChordTransform,
    locked_bars: list[int] | None = None,
    bars: LoopBars = 4,
) -> list[str]:
    """Apply a deterministic harmonic transform across unlocked bars while preserving locks."""
    loop_bars = _normalize_bars_arg(bars)
    locked = _normalize_locked_bars(locked_bars, loop_bars)
    padded = expand_chords_for_bars(chords, loop_bars)

    if transform == "add_turnaround":
        out = list(padded)
        last_idx = loop_bars - 1
        if last_idx not in locked:
            out[last_idx] = _build_turnaround_bar(padded[last_idx], padded[0], key_root, key_mode)
        return out

    mode_map: dict[ChordTransform, tuple[str, ChordSpice | None]] = {
        "simplify_triads": ("simplify_triads", None),
        "add_extensions": ("spice", "lush"),
        "make_spicier": ("make_spicier", None),
        "darker_color": ("darker_color", None),
        "brighter_color": ("brighter_color", None),
    }
    tx_spec = mode_map[transform]
    return [
        bar
        if idx in locked or not bar
        else _transform_bar_segments(bar, key_root, key_mode, tx_spec)
        for idx, bar in enumerate(padded)
    ]


def _diatonic_degree_chords(
    key_root: str,
    key_mode: KeyMode,
    spice: ChordSpice,
) -> list[str]:
    specs = diatonic_degree_specs(key_root, key_mode, restrict_pentatonic=False)
    candidates: list[str] = []
    for spec in specs:
        if spice == "classic":
            base_sym = f"{spec.root_name}{spec.triad_suffix}"
        else:
            base_sym = f"{spec.root_name}{spec.seventh_suffix}"
            base_sym = _transform_bar_segments(base_sym, key_root, key_mode, ("spice", spice))
        if validate_chord_bar(base_sym):
            candidates.append(base_sym)
    return candidates


def suggest_progression(
    genre_id: str,
    key_root: str,
    key_mode: KeyMode,
    bars: LoopBars = 4,
    variation: int = 0,
    spice: ChordSpice | None = None,
    current_chords: list[str] | None = None,
    locked_bars: list[int] | None = None,
    bpm: int = 110,
) -> SuggestedProgressionResult:
    """Suggest a mode-ranked progression or shuffle unlocked bars around locked slots."""
    loop_bars = _normalize_bars_arg(bars)
    items, genre_used, _ = list_progressions(
        genre_id=genre_id,
        key_root=key_root,
        key_mode=key_mode,
        bars=loop_bars,
        bpm=bpm,
    )
    selected = items[variation % len(items)]
    effective_spice: ChordSpice = spice if spice is not None else selected.spice
    locked = _normalize_locked_bars(locked_bars, loop_bars)

    if current_chords is not None and len(current_chords) >= loop_bars and len(locked) == loop_bars:
        return SuggestedProgressionResult(
            chords=list(current_chords[:loop_bars]),
            genre_used=genre_used,
            progression_id=None,
            title=None,
            feeling=None,
            roman_numerals=[],
            spice=effective_spice,
        )

    candidate_chords = list(selected.chords)
    if spice is not None and spice != selected.spice:
        candidate_chords = apply_spice_level(
            candidate_chords,
            key_root,
            key_mode,
            spice,
            locked_bars=None,
            bars=loop_bars,
        )

    if not locked or not current_chords:
        return SuggestedProgressionResult(
            chords=candidate_chords,
            genre_used=genre_used,
            progression_id=selected.id,
            title=selected.title,
            feeling=selected.feeling,
            roman_numerals=list(selected.roman_numerals),
            spice=effective_spice,
        )

    out = list(candidate_chords)
    pinnable = {i for i in locked if i < len(current_chords) and current_chords[i].strip()}
    for i in pinnable:
        out[i] = current_chords[i].strip()

    diatonic_pool = _diatonic_degree_chords(key_root, key_mode, effective_spice)
    for i in range(loop_bars):
        if i in pinnable:
            continue
        left_collide = (
            i > 0
            and out[i] == out[i - 1]
            and ((i - 1) in pinnable or candidate_chords[i] != candidate_chords[i - 1])
        )
        right_collide = (
            i + 1 < loop_bars
            and out[i] == out[i + 1]
            and ((i + 1) in pinnable or candidate_chords[i] != candidate_chords[i + 1])
        )
        if not (left_collide or right_collide):
            continue
        neighbors = {out[j] for j in (i - 1, i + 1) if 0 <= j < loop_bars}
        for alt in diatonic_pool:
            if alt not in neighbors:
                out[i] = alt
                break

    return SuggestedProgressionResult(
        chords=out,
        genre_used=genre_used,
        progression_id=selected.id,
        title=selected.title,
        feeling=selected.feeling,
        roman_numerals=list(selected.roman_numerals),
        spice=effective_spice,
    )


@dataclass(frozen=True)
class _ScoredAlternative:
    alt: ChordAlternative
    score: float


_ALTERED_MODIFIERS: frozenset[str] = frozenset(
    {"#9", "b9", "+9", "-9", "#5", "+5", "b13", "-13", "#11", "+11", "alt"}
)


def _score_alternative(
    symbol: str,
    category: ChordAlternativeCategory,
    spice: ChordSpice,
    genre_id: str,
    base_weight: float,
) -> float:
    score = base_weight
    segments = parse_bar_chords(symbol)
    parsed_segments = [
        parsed for seg in segments if (parsed := _parse_single_chord(seg.symbol)) is not None
    ]
    has_altered = any(tok in _ALTERED_MODIFIERS for p in parsed_segments for tok in p.mod_tokens)
    has_ext = any(p.ext in {"9", "11", "13", "69"} for p in parsed_segments)
    has_7 = any(p.ext == "7" for p in parsed_segments)
    has_dark_color = any(
        p.kind in {"half_dim", "sus2", "sus4"} or "b9" in p.mod_tokens for p in parsed_segments
    )
    is_split = "|" in symbol

    if spice == "classic":
        if has_altered:
            score -= 2.5
        elif has_ext and not is_split:
            score -= 0.8
        elif has_7 or not has_ext:
            score += 1.5
    elif spice == "lush":
        if has_ext:
            score += 1.6
        if has_altered:
            score += 0.2
    else:  # adventurous
        if has_altered or is_split:
            score += 2.0
        if has_ext:
            score += 1.2
        if category in {"borrowed", "substitute"}:
            score += 0.6

    if (genre_id in _JAZZY_GENRES and (is_split or has_ext)) or (
        genre_id in _DARK_GENRES and has_dark_color
    ):
        score += 0.7
    return score


def compute_bar_alternatives(
    chords: list[str],
    bar_index: int,
    key_root: str,
    key_mode: KeyMode,
    genre_id: str,
    spice: ChordSpice = "lush",
    bars: LoopBars = 4,
) -> list[ChordAlternative]:
    """Return 4-6 ranked, unique, validated harmonic alternatives for one bar."""
    loop_bars = _normalize_bars_arg(bars)
    if not 0 <= bar_index < loop_bars:
        raise ValueError(f"bar_index out of range: {bar_index!r}")

    padded = expand_chords_for_bars(chords, loop_bars)
    current_bar = padded[bar_index]
    next_bar = padded[(bar_index + 1) % loop_bars]

    key_root_pc = root_semitone(key_root) % 12
    is_minor_mode = mode_family_for_key_mode(key_mode) == "minor"

    current_segs = parse_bar_chords(current_bar)
    current_parsed = _parse_single_chord(current_segs[0].symbol) if current_segs else None
    next_segs = parse_bar_chords(next_bar)
    next_parsed = _parse_single_chord(next_segs[0].symbol) if next_segs else None

    raw_candidates: list[_ScoredAlternative] = []

    def add_candidate(
        symbol: str,
        category: ChordAlternativeCategory,
        label: str,
        base_weight: float,
    ) -> None:
        if symbol == current_bar or not validate_chord_bar(symbol):
            return
        raw_candidates.append(
            _ScoredAlternative(
                alt=ChordAlternative(symbol=symbol, category=category, label=label),
                score=_score_alternative(symbol, category, spice, genre_id, base_weight),
            )
        )

    # 1. Color (same-root variations, or diatonic fallback when bar is blank/unparseable)
    if current_parsed is not None:
        r = current_parsed.root
        dominant = _is_dominant_function(current_parsed, key_root_pc, key_mode)
        if dominant:
            color_specs = [
                ("9", "Dominant 9th color", 4.0),
                ("13", "Warm 13th voicing", 3.8),
                ("7sus4", "Suspended dominant", 3.5),
                ("7", "Clean dominant 7th", 3.4),
                ("7#9", "Soulful #9 tension", 3.3),
                ("7b9", "Dark b9 tension", 3.1),
            ]
        elif current_parsed.kind == "minor":
            color_specs = [
                ("m9", "Minor 9th warmth", 4.2),
                ("m7", "Classic minor 7th", 3.9),
                ("m11", "Spacious minor 11th", 3.7),
                ("m69", "Velvet minor 6/9", 3.4),
                ("madd9", "Open minor add9", 3.2),
                ("m", "Clean minor triad", 3.0),
            ]
        elif current_parsed.kind in {"half_dim", "dim"}:
            color_specs = [
                ("m7b5", "Half-diminished 7th", 4.0),
                ("dim7", "Full diminished 7th", 3.6),
                ("m7", "Softened minor 7th", 3.2),
            ]
        elif current_parsed.kind in {"sus2", "sus4", "power"}:
            color_specs = [
                ("9sus4", "Lush 9sus4 suspension", 4.1),
                ("7sus4", "Classic 7sus4", 3.8),
                ("add9", "Open add9 color", 3.6),
                ("sus2", "Airy sus2 voicing", 3.3),
                ("m9" if is_minor_mode else "maj9", "Resolved 9th color", 3.1),
            ]
        else:
            color_specs = [
                ("maj9", "Lush major 9th", 4.2),
                ("maj7", "Classic major 7th", 3.9),
                ("69", "Warm major 6/9", 3.6),
                ("maj7#11", "Lydian #11 shimmer", 3.4),
                ("add9", "Bright add9 triad", 3.2),
                ("", "Clean major triad", 3.0),
            ]
        for suffix, label, weight in color_specs:
            sym = _validate_and_build(r, suffix, current_parsed.slash_bass, "")
            if sym:
                add_candidate(sym, "color", label, weight)
    else:
        diatonic = _diatonic_degree_chords(key_root, key_mode, spice)
        neighbor_bars = {
            padded[(bar_index - 1) % loop_bars],
            padded[(bar_index + 1) % loop_bars],
        }
        for rank, sym in enumerate(diatonic):
            bonus = 0.8 if sym not in neighbor_bars else 0.0
            add_candidate(sym, "color", "Diatonic fit", 4.0 + bonus - rank * 0.15)

    # 2. Functional substitutes
    if current_parsed is not None:
        if _is_dominant_function(current_parsed, key_root_pc, key_mode):
            tritone_root = pc_name((current_parsed.root_pc + 6) % 12, key_root, key_mode)
            add_candidate(f"{tritone_root}7", "substitute", "Tritone sub (bII7)", 4.1)
            add_candidate(f"{tritone_root}9", "substitute", "Tritone sub 9th", 3.9)
            add_candidate(f"{tritone_root}7#11", "substitute", "Tritone sub #11", 3.7)
            vii_dim_root = pc_name((current_parsed.root_pc + 4) % 12, key_root, key_mode)
            add_candidate(f"{vii_dim_root}dim7", "substitute", "Diminished dominant sub", 3.3)
        elif current_parsed.kind == "minor":
            rel_maj = pc_name((current_parsed.root_pc + 3) % 12, key_root, key_mode)
            sub_maj = pc_name((current_parsed.root_pc + 8) % 12, key_root, key_mode)
            add_candidate(f"{rel_maj}maj7", "substitute", "Relative major sub", 4.0)
            add_candidate(f"{rel_maj}maj9", "substitute", "Relative major 9th", 3.8)
            add_candidate(f"{sub_maj}maj7", "substitute", "Third-related sub", 3.5)
        else:
            rel_min = pc_name((current_parsed.root_pc + 9) % 12, key_root, key_mode)
            ii_rel = pc_name((current_parsed.root_pc + 2) % 12, key_root, key_mode)
            add_candidate(f"{rel_min}m7", "substitute", "Relative minor sub", 4.0)
            add_candidate(f"{rel_min}m9", "substitute", "Relative minor 9th", 3.8)
            add_candidate(f"{ii_rel}m7", "substitute", "Mediant/subdominant sub", 3.4)
    else:
        for sym in _diatonic_degree_chords(key_root, key_mode, "classic")[1:4]:
            add_candidate(sym, "substitute", "Diatonic substitute", 3.5)

    # 3. Modal interchange / borrowed chords
    if is_minor_mode:
        iv_name = pc_name((key_root_pc + 5) % 12, key_root, key_mode)
        b2_name = pc_name((key_root_pc + 1) % 12, key_root, key_mode)
        v_name = pc_name((key_root_pc + 7) % 12, key_root, key_mode)
        i_name = pc_name(key_root_pc, key_root, key_mode)
        borrowed_pool = [
            (f"{iv_name}9", "Dorian IV9 lift", 3.8),
            (f"{b2_name}maj7", "Phrygian bIImaj7", 3.7),
            (f"{v_name}7b9", "Harmonic minor V7b9", 3.6),
            (f"{i_name}maj7", "Picardy major lift", 3.2),
        ]
    else:
        iv_name = pc_name((key_root_pc + 5) % 12, key_root, key_mode)
        b6_name = pc_name((key_root_pc + 8) % 12, key_root, key_mode)
        b7_name = pc_name((key_root_pc + 10) % 12, key_root, key_mode)
        b3_name = pc_name((key_root_pc + 3) % 12, key_root, key_mode)
        borrowed_pool = [
            (f"{iv_name}m7", "Borrowed minor iv7", 3.9),
            (f"{b6_name}maj7", "Borrowed bVImaj7", 3.7),
            (f"{b7_name}9", "Mixolydian bVII9", 3.6),
            (f"{b3_name}maj7", "Borrowed bIIImaj7", 3.3),
        ]
    for sym, label, weight in borrowed_pool:
        add_candidate(sym, "borrowed", label, weight)

    # 4. Leading (secondary dominant or ii | V into next bar)
    target_pc = next_parsed.root_pc if next_parsed is not None else key_root_pc
    target_is_minor = (
        next_parsed.kind in {"minor", "half_dim", "dim"}
        if next_parsed is not None
        else is_minor_mode
    )
    lead_v = pc_name((target_pc + 7) % 12, key_root, key_mode)
    lead_ii = pc_name((target_pc + 2) % 12, key_root, key_mode)
    if target_is_minor:
        leading_pool = [
            (f"{lead_v}7#9", "Altered V7#9 lead-in", 4.3),
            (f"{lead_ii}m7b5 | {lead_v}7#9", "Half-bar iiø-V7#9 turnaround", 4.1),
            (f"{lead_ii}m7b5 | {lead_v}7", "Half-bar iiø-V7 turnaround", 3.9),
            (f"{lead_v}7b9", "Harmonic V7b9 lead-in", 3.8),
            (f"{lead_v}7", "Dominant V7 lead-in", 3.7),
        ]
    else:
        leading_pool = [
            (f"{lead_v}13", "Lush V13 lead-in", 4.2),
            (f"{lead_ii}m9 | {lead_v}13", "Half-bar ii9-V13 turnaround", 4.1),
            (f"{lead_ii}m7 | {lead_v}7", "Half-bar ii-V7 turnaround", 3.9),
            (f"{lead_v}9sus4", "Suspended V9sus4 lead-in", 3.7),
            (f"{lead_v}7", "Secondary V7 lead-in", 3.6),
        ]
    for sym, label, weight in leading_pool:
        add_candidate(sym, "leading", label, weight)

    # Deduplicate by symbol keeping highest score, prioritizing leading on tie
    best_by_symbol: dict[str, _ScoredAlternative] = {}
    for entry in raw_candidates:
        existing = best_by_symbol.get(entry.alt.symbol)
        if existing is None or (entry.score, entry.alt.category == "leading") > (
            existing.score,
            existing.alt.category == "leading",
        ):
            best_by_symbol[entry.alt.symbol] = entry

    ranked = sorted(best_by_symbol.values(), key=lambda item: item.score, reverse=True)
    selected: list[ChordAlternative] = []
    seen_symbols: set[str] = set()

    # Guarantee category diversity (at least one leading/color/substitute/borrowed when available)
    for cat in ("leading", "color", "substitute", "borrowed"):
        for item in ranked:
            if item.alt.category == cat and item.alt.symbol not in seen_symbols:
                selected.append(item.alt)
                seen_symbols.add(item.alt.symbol)
                break

    for item in ranked:
        if len(selected) >= 6:
            break
        if item.alt.symbol not in seen_symbols:
            selected.append(item.alt)
            seen_symbols.add(item.alt.symbol)

    return selected[:6]
