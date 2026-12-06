"""Curated 78-progression chord catalog, transposition, validation, and auto-genre inference."""

from __future__ import annotations

import re
from typing import Literal

from pychord import Chord
from pydantic import BaseModel

from bar1_backend.catalog import (
    GENRE_IDS,
    KeyMode,
    LoopBars,
    mode_family_for_key_mode,
)
from bar1_backend.theory import parse_bar_chords, root_semitone

ChordSpice = Literal["classic", "lush", "adventurous"]
ModeMatch = Literal["exact", "family", "other"]

_MODE_MATCH_ORDER: dict[ModeMatch, int] = {"exact": 0, "family": 1, "other": 2}
_VALID_GENRE_IDS: frozenset[str] = frozenset(GENRE_IDS)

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


class ResolvedProgression(BaseModel):
    """Key-transposed and mode-ranked chord progression ready for UI/API delivery."""

    id: str
    genre_id: str
    title: str
    feeling: str
    mode: KeyMode
    spice: ChordSpice
    mode_match: ModeMatch
    chords: list[str]
    roman_numerals: list[str]


def _matches_frontend_grammar(symbol: str) -> bool:
    """Verify a single chord token matches frontend/src/music/chords.ts grammar."""
    chord_part = symbol
    if "/" in symbol:
        slash_match = _SLASH_BASS_RE.match(symbol)
        if slash_match is None:
            return False
        chord_part = slash_match.group(1).strip()

    root_match = _ROOT_RE.match(chord_part)
    if root_match is None:
        return False

    unwrapped = _PAREN_MODIFIER_RE.sub(r"\1", root_match.group(3))
    if "(" in unwrapped or ")" in unwrapped:
        return False

    quality = "plain"
    remainder = unwrapped
    for pattern, base_quality in _QUALITY_PREFIXES:
        match = pattern.match(unwrapped)
        if match is not None:
            quality = base_quality
            remainder = match.group(1)
            break

    ext_match = _EXTENSION_RE.match(remainder.lower())
    if ext_match is None:
        return False
    ext = ext_match.group(1) or ""
    modifier_tail = ext_match.group(2) or ""

    if quality == "mmaj" and ext not in {"7", "9", "11", "13"}:
        return False
    if ext == "5" and quality != "plain":
        return False

    while modifier_tail:
        mod_match = _MODIFIER_RE.match(modifier_tail)
        if mod_match is None:
            return False
        token = mod_match.group(1)
        modifier_tail = mod_match.group(2)
        if token == "alt" and quality != "plain":
            return False

    return True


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


def list_progressions(
    genre_id: str,
    key_root: str,
    key_mode: KeyMode,
    bars: LoopBars,
    bpm: int = 110,
) -> tuple[list[ResolvedProgression], str, bool]:
    """Return 6 key-transposed progressions ranked by exact, family, then other mode match."""
    if bars not in (4, 8):
        raise ValueError(f"Unsupported loop bars: {bars!r}")

    if genre_id == "auto":
        resolved_genre = infer_genre_from_settings(bpm, key_mode)
        inferred = True
    elif genre_id in _VALID_GENRE_IDS:
        resolved_genre = genre_id
        inferred = False
    else:
        resolved_genre = "lofi_neosoul"
        inferred = False

    semitones = root_semitone(key_root) % 12
    resolved_items: list[ResolvedProgression] = []
    for preset in CHORD_PROGRESSIONS:
        if preset.genre_id != resolved_genre:
            continue
        raw_chords = preset.chords_c_4 if bars == 4 else preset.chords_c_8
        numerals = preset.roman_numerals_4 if bars == 4 else preset.roman_numerals_8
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
