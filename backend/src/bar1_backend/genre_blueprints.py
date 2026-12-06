"""Per-genre anti-patterns, role recipes, and dedicated arp/pad few-shot anchors."""

from __future__ import annotations

from typing import NotRequired, TypedDict

from bar1_backend.catalog import MusicalRole

BarTuples = dict[str, list[list[str | float | int]]]


class MetricsProfileValues(TypedDict):
    """Default numeric rhythm, density, duration, and register envelope for a role."""

    notes_per_bar_range: tuple[float, float]
    syncopation_range: tuple[float, float]
    median_duration_range: tuple[float, float]
    register_band: str


class MetricsProfileOverride(TypedDict, total=False):
    """Optional per-genre overrides merged onto role metric defaults."""

    notes_per_bar_range: tuple[float, float]
    syncopation_range: tuple[float, float]
    median_duration_range: tuple[float, float]
    register_band: str


class RoleRecipeDict(TypedDict):
    """Typed dictionary payload merged into GenrePack.role_recipes."""

    preferred_instruments: tuple[str, ...]
    register_hint: str
    rhythm_recipe: str
    voicing_or_contour: str


class GenreBlueprint(TypedDict):
    """Negative rules, 6 role recipes, and extra arp/pad few-shots for one genre."""

    avoid_rules: str
    role_recipes: dict[MusicalRole, RoleRecipeDict]
    extra_few_shots: dict[str, BarTuples]
    metrics_overrides: NotRequired[dict[MusicalRole, MetricsProfileOverride]]


DEFAULT_ROLE_METRICS: dict[MusicalRole, MetricsProfileValues] = {
    "chords": {
        "notes_per_bar_range": (4.0, 14.0),
        "syncopation_range": (0.25, 0.85),
        "median_duration_range": (0.35, 2.25),
        "register_band": "C3-E5",
    },
    "pad": {
        "notes_per_bar_range": (2.0, 8.0),
        "syncopation_range": (0.0, 0.40),
        "median_duration_range": (1.5, 4.0),
        "register_band": "C3-C5",
    },
    "bass": {
        "notes_per_bar_range": (2.0, 8.0),
        "syncopation_range": (0.25, 0.90),
        "median_duration_range": (0.25, 1.25),
        "register_band": "C1-C3",
    },
    "arp": {
        "notes_per_bar_range": (4.0, 16.0),
        "syncopation_range": (0.40, 0.90),
        "median_duration_range": (0.15, 0.60),
        "register_band": "C4-E5",
    },
    "melody": {
        "notes_per_bar_range": (2.0, 8.0),
        "syncopation_range": (0.35, 1.0),
        "median_duration_range": (0.30, 1.50),
        "register_band": "C4-G5",
    },
    "counter_melody": {
        "notes_per_bar_range": (1.0, 6.0),
        "syncopation_range": (0.35, 1.0),
        "median_duration_range": (0.35, 1.75),
        "register_band": "C4-G5",
    },
}


def _metrics(
    notes_per_bar_range: tuple[float, float],
    syncopation_range: tuple[float, float],
    median_duration_range: tuple[float, float],
) -> MetricsProfileOverride:
    return {
        "notes_per_bar_range": notes_per_bar_range,
        "syncopation_range": syncopation_range,
        "median_duration_range": median_duration_range,
    }


def _recipe(
    preferred_instruments: tuple[str, ...],
    register_hint: str,
    rhythm_recipe: str,
    voicing_or_contour: str,
) -> RoleRecipeDict:
    return {
        "preferred_instruments": preferred_instruments,
        "register_hint": register_hint,
        "rhythm_recipe": rhythm_recipe,
        "voicing_or_contour": voicing_or_contour,
    }


GENRE_BLUEPRINTS: dict[str, GenreBlueprint] = {
    "lofi_neosoul": {
        "avoid_rules": (
            "Avoid stiff quantized block triads on every beat, robotic flat velocities, "
            "dry 16th-note rave arpeggios, or sub-heavy octave-jumping EDM basslines."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("electric_piano_1", "acoustic_grand_piano", "acoustic_guitar_nylon"),
                "C3-E5",
                "Anticipate bar changes on 3.5/3.75, leave beat 2 open, use +0.02..+0.06 rolls",
                "Lush rootless m9, maj9, m11, and altered dominant turnaround voicings",
            ),
            "pad": _recipe(
                ("pad_2_warm", "string_ensemble_1", "electric_piano_1"),
                "C3-C5",
                "Warm 2- to 4-beat sustained swells entering gently behind the chords",
                "Sparse 3- to 4-note 7th/9th shells leaving mid-range breathing room",
            ),
            "bass": _recipe(
                ("electric_bass_finger", "synth_bass_1"),
                "Ab1-C3",
                "Behind-the-beat pocket locking to kick roots with soft ghost pickups",
                "Root-5th-b7 foundation with smooth chromatic approaches into bar turns",
            ),
            "arp": _recipe(
                ("vibraphone", "electric_piano_1", "acoustic_guitar_nylon"),
                "C4-E5",
                "Gentle syncopated 8th/16th broken-chord ripples with tapered velocity (58-82)",
                "Broken m9/maj9 chord extensions (3rd-5th-7th-9th) with airy rests",
            ),
            "melody": _recipe(
                ("electric_piano_1", "vibraphone", "lead_2_sawtooth"),
                "Eb4-E5",
                "Conversational off-beat phrases leaving spacious bar-end rests",
                "Lyrical minor-pentatonic and 9th motifs with downward resolutions",
            ),
            "counter_melody": _recipe(
                ("vibraphone", "string_ensemble_1", "acoustic_guitar_nylon"),
                "C4-E5",
                "Sparse call-and-response echoes answering melody rests in bars 2 and 4",
                "Upper-register guide-tone sighs (7th-to-3rd) avoiding lead unison",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.0, 3.75, 58],
                    ["Eb3", 0.0, 3.75, 56],
                    ["Bb3", 0.0, 3.75, 60],
                    ["D4", 0.0, 3.75, 56],
                ],
                "2": [
                    ["Ab3", 0.0, 3.75, 60],
                    ["C4", 0.0, 3.75, 58],
                    ["Eb4", 0.0, 3.75, 56],
                    ["G4", 0.0, 3.75, 54],
                ],
            },
            "arp": {
                "1": [
                    ["Eb4", 0.0, 0.5, 66],
                    ["G4", 0.5, 0.5, 72],
                    ["Bb4", 1.0, 0.5, 76],
                    ["D5", 1.5, 0.75, 78],
                    ["Bb4", 2.5, 0.5, 70],
                    ["G4", 3.0, 0.5, 68],
                    ["Eb4", 3.5, 0.5, 64],
                ],
                "2": [
                    ["F4", 0.0, 0.5, 68],
                    ["Ab4", 0.5, 0.5, 74],
                    ["C5", 1.0, 0.5, 78],
                    ["Eb5", 1.5, 0.75, 80],
                    ["C5", 2.5, 0.5, 72],
                    ["Ab4", 3.0, 0.5, 68],
                    ["G4", 3.5, 0.5, 64],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((4.0, 12.0), (0.40, 1.0), (0.75, 2.75)),
            "bass": _metrics((2.0, 6.5), (0.45, 1.0), (0.40, 1.50)),
            "arp": _metrics((4.0, 10.0), (0.40, 0.85), (0.30, 0.85)),
            "melody": _metrics((2.0, 6.5), (0.50, 1.0), (0.40, 1.50)),
            "counter_melody": _metrics((1.0, 5.0), (0.45, 1.0), (0.50, 2.0)),
        },
    },
    "deep_house": {
        "avoid_rules": (
            "Avoid placing bass notes on beat 0.0, bright classical V-I cadences, "
            "busy 16th-note trance arps, or heavy quarter-note downbeat chord banging."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("electric_piano_1", "drawbar_organ", "string_ensemble_1"),
                "Eb4-D5",
                "Syncopated off-beat 16th stabs (0.75, 1.5, 2.5, 3.25) around the 4x4 kick",
                "Warm minor 7th, minor 9th, and sus4 club voicings sustaining across 2 bars",
            ),
            "pad": _recipe(
                ("pad_2_warm", "string_ensemble_1", "drawbar_organ"),
                "C3-C5",
                "Slow 1- to 2-bar sustained swells breathing softly behind off-beat stabs",
                "Open root-5th-b7-9th Dorian shells keeping the low-mid clear",
            ),
            "bass": _recipe(
                ("synth_bass_1", "electric_bass_finger"),
                "Bb1-G2",
                "Hypnotic syncopated sub pulse dodging beat 0.0 (hits at 0.75, 1.5, 2.5, 3.25)",
                "Root-b3-5th-b7 Dorian groove staying anchored in the sub octave",
            ),
            "arp": _recipe(
                ("vibraphone", "electric_piano_1", "pizzicato_strings"),
                "C4-D5",
                "Sparse off-beat 8th/16th chord-tone plucks locking to 0.75 and 2.5 pockets",
                "Hypnotic m7/sus4 broken intervals (1-b3-5-b7) with gentle velocity swells",
            ),
            "melody": _recipe(
                ("lead_2_sawtooth", "vibraphone", "electric_piano_1"),
                "G4-D5",
                "Restrained off-beat synth/vocal motifs with space between 2-bar phrases",
                "Dorian hook hovering around 5th-b7-root-9th",
            ),
            "counter_melody": _recipe(
                ("string_ensemble_1", "vibraphone", "electric_piano_1"),
                "C4-G5",
                "Delayed answer tones on beat 2.5 or 3.5 filling gaps left by stabs",
                "Sustained upper 5th/9th response notes avoiding stab register",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.0, 3.85, 62],
                    ["G3", 0.0, 3.85, 60],
                    ["Bb3", 0.0, 3.85, 58],
                    ["Eb4", 0.0, 3.85, 60],
                ],
                "2": [
                    ["D4", 0.0, 3.85, 60],
                    ["F4", 0.0, 3.85, 58],
                    ["G4", 0.0, 3.85, 60],
                    ["Bb4", 0.0, 3.85, 58],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.75, 0.35, 76],
                    ["Eb4", 1.25, 0.35, 72],
                    ["G4", 1.75, 0.35, 80],
                    ["Bb4", 2.5, 0.4, 84],
                    ["G4", 3.25, 0.35, 74],
                    ["Eb4", 3.75, 0.25, 70],
                ],
                "2": [
                    ["D4", 0.75, 0.35, 76],
                    ["F4", 1.25, 0.35, 74],
                    ["G4", 1.75, 0.35, 80],
                    ["Bb4", 2.5, 0.4, 84],
                    ["C5", 3.25, 0.35, 78],
                    ["G4", 3.75, 0.25, 72],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((4.0, 12.0), (0.55, 1.0), (0.25, 1.0)),
            "bass": _metrics((2.5, 7.0), (0.50, 1.0), (0.25, 0.85)),
            "arp": _metrics((4.0, 10.0), (0.55, 1.0), (0.20, 0.60)),
            "melody": _metrics((2.0, 7.0), (0.45, 1.0), (0.25, 1.25)),
            "counter_melody": _metrics((1.5, 5.5), (0.50, 1.0), (0.35, 1.50)),
        },
    },
    "synthwave": {
        "avoid_rules": (
            "Avoid jazz swing or triplet shuffle, chromatic passing tones, "
            "behind-the-beat pocket slop, or dense bebop alterations (#9/b9/13th)."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("string_ensemble_1", "electric_piano_1", "acoustic_grand_piano"),
                "Ab3-Eb5",
                "Straight grid-locked whole-bar or half-bar power pads with zero swing",
                "Wide 80s add9, sus2, and sus4 voicings spanning over an octave",
            ),
            "pad": _recipe(
                ("pad_2_warm", "string_ensemble_1", "electric_piano_1"),
                "C3-C5",
                "Full 1-bar or 2-bar lush analog swells locked cleanly to beat 0.0",
                "Open fifths with bright add9 and sus2 color tones in C3-C5",
            ),
            "bass": _recipe(
                ("synth_bass_1", "electric_bass_finger"),
                "Ab1-C3",
                "Relentless straight 8th-note driving pulse with octave pops on beats 1 and 3",
                "Root-and-octave chugging along i-VI-III-VII changes",
            ),
            "arp": _recipe(
                ("lead_2_sawtooth", "pizzicato_strings", "electric_piano_1"),
                "C4-Eb5",
                "Crisp straight 8th-note or 16th-note rolling analog sequencer pattern",
                "Ascending triad + add9 cycles (1-5-9-b3) tracking each bar's chord",
            ),
            "melody": _recipe(
                ("lead_2_sawtooth", "brass_section", "string_ensemble_1"),
                "G4-Eb5",
                "Anthemic straight 8th and half-note hooks with strong downbeat arrivals",
                "Soaring heroic minor intervals (5th-b7-1-b3)",
            ),
            "counter_melody": _recipe(
                ("string_ensemble_1", "brass_section", "lead_2_sawtooth"),
                "C4-G5",
                "Sustained neon upper harmonies answering main hook phrase endings",
                "Parallel 3rds, 6ths, or octave counter-phrases in diatonic minor",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.0, 3.85, 74],
                    ["G3", 0.0, 3.85, 72],
                    ["D4", 0.0, 3.85, 70],
                    ["Eb4", 0.0, 3.85, 72],
                ],
                "2": [
                    ["Ab3", 0.0, 3.85, 76],
                    ["Eb4", 0.0, 3.85, 72],
                    ["Bb4", 0.0, 3.85, 70],
                    ["C5", 0.0, 3.85, 72],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.0, 0.35, 84],
                    ["G4", 0.5, 0.35, 80],
                    ["D5", 1.0, 0.35, 86],
                    ["Eb5", 1.5, 0.35, 88],
                    ["C4", 2.0, 0.35, 84],
                    ["G4", 2.5, 0.35, 80],
                    ["D5", 3.0, 0.35, 86],
                    ["Eb5", 3.5, 0.35, 88],
                ],
                "2": [
                    ["Ab4", 0.0, 0.35, 86],
                    ["Eb5", 0.5, 0.35, 88],
                    ["Bb4", 1.0, 0.35, 82],
                    ["C5", 1.5, 0.35, 84],
                    ["Ab4", 2.0, 0.35, 86],
                    ["Eb5", 2.5, 0.35, 88],
                    ["Bb4", 3.0, 0.35, 82],
                    ["C5", 3.5, 0.35, 84],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((3.0, 10.0), (0.0, 0.35), (1.25, 4.0)),
            "bass": _metrics((6.0, 16.0), (0.0, 0.60), (0.15, 0.60)),
            "arp": _metrics((6.0, 16.0), (0.25, 0.65), (0.15, 0.55)),
            "melody": _metrics((2.0, 6.5), (0.0, 0.50), (0.50, 2.0)),
            "counter_melody": _metrics((1.5, 5.0), (0.0, 0.50), (0.75, 2.50)),
        },
    },
    "jazz_swing": {
        "avoid_rules": (
            "Avoid rigid straight-16th robotic arps, static root-position power chords, "
            "or un-swung mechanical quantization with flat velocities."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("acoustic_grand_piano", "electric_piano_1", "vibraphone"),
                "F3-E4",
                "Charleston hits (0.0, 1.5) and swung off-beat 8th comping (0.5, 2.5, 3.5)",
                "Rootless 3rd-7th shell voicings enriched with 9ths and 13ths",
            ),
            "pad": _recipe(
                ("string_ensemble_1", "pad_2_warm", "vibraphone"),
                "C3-C5",
                "Lush sustained 2-beat or 4-beat ballad-style background cushions",
                "Warm rootless 3rd-7th-9th voicings leaving walking bass room",
            ),
            "bass": _recipe(
                ("electric_bass_finger", "acoustic_grand_piano"),
                "D2-Db3",
                "Steady quarter-note walking bass (0.0, 1.0, 2.0, 3.0) driving the swing",
                "Chord tones on beats 1 & 3 with scalar/chromatic leading tones on beat 4",
            ),
            "arp": _recipe(
                ("vibraphone", "acoustic_grand_piano", "electric_piano_1"),
                "C4-F5",
                "Flowing swung 8th-note broken-chord lines with subtle off-beat accents",
                "II-V-I chord-tone outlines (3rd-5th-7th-9th) tracing voice-led changes",
            ),
            "melody": _recipe(
                ("vibraphone", "acoustic_grand_piano", "brass_section"),
                "G4-E5",
                "Swung 8th-note bebop phrases starting on off-beats with expressive dynamics",
                "Chord-tone enclosures, 9th/13th extensions, and stepwise approaches",
            ),
            "counter_melody": _recipe(
                ("brass_section", "string_ensemble_1", "vibraphone"),
                "C4-G5",
                "Sparse guide-tone backgrounds and horn swells answering solo phrases",
                "Smooth voice-led 3rds and 7ths moving in contrary motion",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["F3", 0.0, 3.75, 58],
                    ["C4", 0.0, 3.75, 56],
                    ["E4", 0.0, 3.75, 60],
                    ["A4", 0.0, 3.75, 56],
                ],
                "2": [
                    ["F3", 0.0, 1.85, 58],
                    ["B3", 0.0, 1.85, 60],
                    ["E4", 0.0, 1.85, 58],
                    ["E3", 2.0, 1.85, 58],
                    ["B3", 2.0, 1.85, 60],
                    ["D4", 2.0, 1.85, 58],
                ],
            },
            "arp": {
                "1": [
                    ["D4", 0.0, 0.45, 76],
                    ["F4", 0.5, 0.45, 80],
                    ["A4", 1.0, 0.45, 78],
                    ["C5", 1.5, 0.45, 84],
                    ["E5", 2.0, 0.45, 86],
                    ["C5", 2.5, 0.45, 80],
                    ["A4", 3.0, 0.45, 76],
                    ["F4", 3.5, 0.45, 74],
                ],
                "2": [
                    ["G4", 0.0, 0.45, 78],
                    ["B4", 0.5, 0.45, 82],
                    ["D5", 1.0, 0.45, 80],
                    ["F5", 1.5, 0.45, 84],
                    ["E5", 2.0, 0.45, 86],
                    ["C5", 2.5, 0.45, 80],
                    ["B4", 3.0, 0.45, 76],
                    ["G4", 3.5, 0.45, 74],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((3.5, 11.0), (0.45, 1.0), (0.35, 1.50)),
            "bass": _metrics((3.0, 6.5), (0.0, 0.45), (0.50, 1.25)),
            "arp": _metrics((5.0, 12.0), (0.35, 0.85), (0.25, 0.75)),
            "melody": _metrics((2.5, 9.0), (0.45, 1.0), (0.25, 1.0)),
            "counter_melody": _metrics((1.5, 6.0), (0.40, 1.0), (0.40, 1.75)),
        },
    },
    "funk": {
        "avoid_rules": (
            "Avoid sleepy whole-note pads masking the groove, straight un-swung "
            "trance 16ths, or muddy low-register chord voicings below G3."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("electric_guitar_clean", "electric_piano_1", "drawbar_organ"),
                "A3-G4",
                "Punchy beat-1.0 hit plus crisp staccato 16th chops (0.18-0.35 dur)",
                "Tight upper-register dominant 9th, m9, and 13th chord voicings",
            ),
            "pad": _recipe(
                ("drawbar_organ", "pad_2_warm", "string_ensemble_1"),
                "G3-C5",
                "Two-part rhythmic sustained beds leaving air on beats 2 and 4",
                "Slim 3-note 7th/9th upper pads staying cleanly above the bass",
            ),
            "bass": _recipe(
                ("electric_bass_finger", "synth_bass_1"),
                "C2-C3",
                "Heavy beat-1.0 'One' anchor followed by syncopated 16th slaps and rests",
                "Root-b3-5th-b7-octave Dorian/Mixolydian pocket locking to drums",
            ),
            "arp": _recipe(
                ("electric_guitar_clean", "electric_piano_1", "marimba"),
                "C4-E5",
                "Crisp muted 16th-note funky single-note chicken-scratch ostinatos",
                "Dorian 9th/b7 broken cells with rhythmic gaps on beat 2",
            ),
            "melody": _recipe(
                ("brass_section", "lead_2_sawtooth", "electric_guitar_clean"),
                "G4-Eb5",
                "Punchy syncopated horn/synth licks hitting off-beats with short tails",
                "Dorian/minor-pentatonic call-and-response riffs",
            ),
            "counter_melody": _recipe(
                ("brass_section", "electric_guitar_clean", "pizzicato_strings"),
                "C4-E5",
                "Short punctuating horn stabs or guitar licks answering at bar ends",
                "Tight 2- to 3-note horn accents reinforcing the 9th and 13th",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["G3", 0.0, 1.5, 72],
                    ["Bb3", 0.0, 1.5, 70],
                    ["D4", 0.0, 1.5, 74],
                    ["G3", 2.5, 1.25, 70],
                    ["Bb3", 2.5, 1.25, 68],
                    ["Eb4", 2.5, 1.25, 72],
                ],
                "2": [
                    ["A3", 0.0, 1.5, 72],
                    ["C4", 0.0, 1.5, 70],
                    ["Eb4", 0.0, 1.5, 74],
                    ["G3", 2.5, 1.25, 70],
                    ["Bb3", 2.5, 1.25, 68],
                    ["D4", 2.5, 1.25, 72],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.0, 0.2, 92],
                    ["Eb4", 0.75, 0.2, 82],
                    ["G4", 1.0, 0.2, 86],
                    ["Bb4", 1.5, 0.2, 90],
                    ["D5", 2.0, 0.2, 88],
                    ["Bb4", 2.5, 0.2, 84],
                    ["G4", 3.25, 0.2, 82],
                    ["C5", 3.75, 0.2, 90],
                ],
                "2": [
                    ["F4", 0.0, 0.2, 90],
                    ["A4", 0.75, 0.2, 84],
                    ["C5", 1.0, 0.2, 86],
                    ["Eb5", 1.5, 0.2, 92],
                    ["C5", 2.0, 0.2, 84],
                    ["A4", 2.5, 0.2, 82],
                    ["G4", 3.25, 0.2, 84],
                    ["Bb4", 3.5, 0.2, 88],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((5.0, 14.0), (0.50, 1.0), (0.15, 0.60)),
            "pad": _metrics((3.0, 8.0), (0.0, 0.65), (0.75, 3.0)),
            "bass": _metrics((4.0, 11.0), (0.40, 0.90), (0.15, 0.60)),
            "arp": _metrics((6.0, 14.0), (0.45, 0.95), (0.12, 0.45)),
            "melody": _metrics((2.0, 7.5), (0.50, 1.0), (0.20, 0.90)),
            "counter_melody": _metrics((1.5, 6.0), (0.50, 1.0), (0.15, 0.80)),
        },
    },
    "bossa_nova": {
        "avoid_rules": (
            "Avoid heavy swing/triplet shuffle, pounding downbeat rock block chords, "
            "or aggressive staccato EDM synth leads."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("acoustic_guitar_nylon", "electric_piano_1", "acoustic_grand_piano"),
                "E4-D5",
                "Straight 8ths in 2-bar bossa clave: bar 1 (0.0, 1.5, 3.0), bar 2 (0.5, 2.0, 3.5)",
                "Smooth middle-register maj7, m9, and 6/9 voicings",
            ),
            "pad": _recipe(
                ("string_ensemble_1", "pad_2_warm", "electric_piano_1"),
                "C3-C5",
                "Whisper-soft 2-bar sustained string cushions leaving the clave clean",
                "Warm 3rd-7th-9th strings smoothly voice-led across ii-V-I turns",
            ),
            "bass": _recipe(
                ("electric_bass_finger", "synth_bass_1"),
                "G1-G2",
                "Alternating root (0.0, 1.5) and 5th (2.0, 3.5) with gentle anticipations",
                "Warm acoustic/fingerstyle root-5th pedal foundation",
            ),
            "arp": _recipe(
                ("acoustic_guitar_nylon", "vibraphone", "electric_piano_1"),
                "C4-E5",
                "Fingerpicked straight 8th-note nylon guitar rolls weaving across clave beats",
                "Broken maj9 and 6/9 shapes stepping smoothly through 3rd-5th-7th-9th",
            ),
            "melody": _recipe(
                ("acoustic_guitar_nylon", "vibraphone", "acoustic_grand_piano"),
                "G4-D5",
                "Syncopated lyrical straight-8th phrasing floating gently across barlines",
                "Understated stepwise major/dorian lines landing on 7ths and 9ths",
            ),
            "counter_melody": _recipe(
                ("vibraphone", "string_ensemble_1", "acoustic_guitar_nylon"),
                "C4-E5",
                "Delicate long-tone fills entering on beat 1.5 or 3.5 during melody breaths",
                "Soft 6th/9th inner voices moving stepwise",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["E3", 0.0, 3.8, 56],
                    ["B3", 0.0, 3.8, 54],
                    ["D4", 0.0, 3.8, 58],
                    ["G4", 0.0, 3.8, 54],
                ],
                "2": [
                    ["F3", 0.0, 1.85, 56],
                    ["C4", 0.0, 1.85, 54],
                    ["E4", 0.0, 1.85, 58],
                    ["F3", 2.0, 1.85, 56],
                    ["B3", 2.0, 1.85, 54],
                    ["E4", 2.0, 1.85, 58],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.0, 0.45, 72],
                    ["G4", 0.5, 0.45, 74],
                    ["B4", 1.0, 0.45, 76],
                    ["E5", 1.5, 0.45, 80],
                    ["D5", 2.0, 0.45, 76],
                    ["B4", 2.5, 0.45, 74],
                    ["G4", 3.0, 0.45, 72],
                    ["E4", 3.5, 0.45, 70],
                ],
                "2": [
                    ["D4", 0.0, 0.45, 74],
                    ["A4", 0.5, 0.45, 76],
                    ["C5", 1.0, 0.45, 78],
                    ["E5", 1.5, 0.45, 80],
                    ["D5", 2.0, 0.45, 76],
                    ["B4", 2.5, 0.45, 74],
                    ["G4", 3.0, 0.45, 72],
                    ["F4", 3.5, 0.45, 70],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((5.0, 13.0), (0.35, 0.85), (0.35, 1.25)),
            "bass": _metrics((2.5, 6.5), (0.30, 0.75), (0.50, 1.35)),
            "arp": _metrics((5.0, 12.0), (0.35, 0.80), (0.25, 0.75)),
            "melody": _metrics((2.0, 6.5), (0.40, 0.95), (0.45, 1.50)),
            "counter_melody": _metrics((1.0, 5.0), (0.35, 0.90), (0.60, 2.0)),
        },
    },
    "trap_dark_rnb": {
        "avoid_rules": (
            "Avoid bright upbeat major-key triads, bouncy jazz swing, "
            "busy ii-V-I chord changes, or steady quarter-note basslines."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("electric_piano_1", "pad_2_warm", "string_ensemble_1"),
                "C4-Ab4",
                "Sparse dark whole-bar sustains leaving wide space for 808s and hi-hats",
                "Moody i -> bII Phrygian triads and hollow minor 7ths",
            ),
            "pad": _recipe(
                ("pad_2_warm", "string_ensemble_1", "electric_piano_1"),
                "C3-C5",
                "Dark evolving 1-bar drone pads swelling steadily from beat 0.0",
                "Hollow root-5th-b2-b3 Phrygian tension clusters",
            ),
            "bass": _recipe(
                ("synth_bass_1",),
                "C1-G2",
                "Long sustained 808 sub hits on 0.0 and 2.75 with generous space",
                "Deep sub root and b2 Phrygian drops locking to kick hits",
            ),
            "arp": _recipe(
                ("pizzicato_strings", "vibraphone", "electric_piano_1"),
                "C4-Bb4",
                "Haunting hypnotic 8th/16th bell-or-pluck loops repeating across bar halves",
                "Tight minor/Phrygian b2 ostinato cells (1-b3-5-b6-b2)",
            ),
            "melody": _recipe(
                ("vibraphone", "lead_2_sawtooth", "pizzicato_strings"),
                "C4-Ab4",
                "Minimalist descending 8th/quarter motifs leaving bar-end breathing room",
                "Dark Phrygian b2 -> 1 and b6 -> 5 weeping lines",
            ),
            "counter_melody": _recipe(
                ("string_ensemble_1", "vibraphone", "pizzicato_strings"),
                "C4-G5",
                "Sparse high bell/string echoes on beat 2.0 or 3.5 in alternate bars",
                "Eerie sustained octave 5ths and Phrygian half-step sighs",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.0, 3.75, 68],
                    ["G3", 0.0, 3.75, 66],
                    ["Eb4", 0.0, 3.75, 64],
                ],
                "2": [
                    ["Db3", 0.0, 3.75, 70],
                    ["Ab3", 0.0, 3.75, 66],
                    ["F4", 0.0, 3.75, 64],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.0, 0.4, 78],
                    ["Eb4", 0.5, 0.4, 74],
                    ["G4", 1.0, 0.4, 80],
                    ["Ab4", 1.5, 0.4, 84],
                    ["G4", 2.0, 0.4, 76],
                    ["Eb4", 2.5, 0.4, 72],
                    ["C4", 3.0, 0.4, 76],
                    ["G4", 3.5, 0.4, 74],
                ],
                "2": [
                    ["Db4", 0.0, 0.4, 82],
                    ["F4", 0.5, 0.4, 76],
                    ["Ab4", 1.0, 0.4, 84],
                    ["G4", 1.5, 0.4, 78],
                    ["Eb4", 2.0, 0.4, 76],
                    ["Db4", 2.5, 0.4, 80],
                    ["C4", 3.0, 0.4, 78],
                    ["Bb4", 3.5, 0.4, 74],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((2.5, 9.0), (0.0, 0.45), (1.0, 4.0)),
            "bass": _metrics((1.5, 5.0), (0.15, 0.75), (0.60, 2.50)),
            "arp": _metrics((5.0, 14.0), (0.30, 0.80), (0.20, 0.65)),
            "melody": _metrics((2.0, 7.0), (0.20, 0.80), (0.30, 1.25)),
            "counter_melody": _metrics((1.0, 4.5), (0.20, 0.80), (0.40, 1.75)),
        },
    },
    "uk_garage": {
        "avoid_rules": (
            "Avoid straight un-shuffled rigid 16ths, flat downbeat-heavy organ chords "
            "on every beat, or muddy low-mid clusters."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("drawbar_organ", "electric_piano_1", "vibraphone"),
                "Eb4-C5",
                "2-step skippy short stabs (0.0, 0.75, 1.5, 2.75, 3.5) skipping beat 2.0",
                "Soulful minor 7th/9th/11th organ and EP stabs with parallel planing",
            ),
            "pad": _recipe(
                ("pad_2_warm", "string_ensemble_1", "electric_piano_1"),
                "C3-C5",
                "Airy 1-bar or 2-bar warm synth swells sitting smoothly under skippy stabs",
                "Warm m9/m7 pads using 3rd-7th-9th upper extensions",
            ),
            "bass": _recipe(
                ("synth_bass_1", "electric_bass_finger"),
                "Eb2-Bb2",
                "Rubbery 2-step sub skipping beat 2.0 and jumping on 0.75 / 2.75 / 3.5",
                "Syncopated minor pentatonic and octave sub-bass drops",
            ),
            "arp": _recipe(
                ("electric_piano_1", "vibraphone", "pizzicato_strings"),
                "C4-Eb5",
                "Skippy 2-step syncopated 16th/8th arps accenting 0.75, 1.5, and 2.75",
                "Broken m9/m11 keyboard figures dancing around the organ chords",
            ),
            "melody": _recipe(
                ("lead_2_sawtooth", "electric_piano_1", "vibraphone"),
                "Eb4-C5",
                "Choppy soulful vocal-chop style phrases landing on 0.75 and 2.75",
                "Minor-pentatonic R&B hooks with crisp rhythmic rests",
            ),
            "counter_melody": _recipe(
                ("vibraphone", "string_ensemble_1", "electric_piano_1"),
                "C4-G5",
                "Syncopated bell or string replies on 1.5 and 3.5 between main stabs",
                "Upper m9 guide tones adding nocturnal shimmer",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.0, 3.75, 62],
                    ["G3", 0.0, 3.75, 60],
                    ["Bb3", 0.0, 3.75, 58],
                    ["Eb4", 0.0, 3.75, 60],
                ],
                "2": [
                    ["F3", 0.0, 3.75, 62],
                    ["Ab3", 0.0, 3.75, 60],
                    ["C4", 0.0, 3.75, 60],
                    ["Eb4", 0.0, 3.75, 58],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.0, 0.35, 84],
                    ["Eb4", 0.75, 0.3, 80],
                    ["G4", 1.5, 0.35, 86],
                    ["Bb4", 2.0, 0.3, 82],
                    ["D5", 2.75, 0.35, 88],
                    ["Bb4", 3.5, 0.3, 80],
                ],
                "2": [
                    ["F4", 0.0, 0.35, 84],
                    ["Ab4", 0.75, 0.3, 80],
                    ["C5", 1.5, 0.35, 86],
                    ["Eb5", 2.0, 0.3, 84],
                    ["C5", 2.75, 0.35, 88],
                    ["G4", 3.5, 0.3, 80],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((4.0, 12.0), (0.55, 1.0), (0.20, 0.85)),
            "bass": _metrics((2.5, 7.0), (0.50, 1.0), (0.25, 0.85)),
            "arp": _metrics((4.0, 10.0), (0.45, 0.95), (0.20, 0.60)),
            "melody": _metrics((2.0, 7.0), (0.55, 1.0), (0.25, 1.0)),
            "counter_melody": _metrics((1.5, 5.5), (0.50, 1.0), (0.25, 1.25)),
        },
    },
    "reggae_dub": {
        "avoid_rules": (
            "Avoid placing chord chops on whole-beat downbeats (0.0, 1.0, 2.0, 3.0), "
            "dense jazz extensions, or busy non-stop 16th-note rave arpeggios."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("drawbar_organ", "electric_guitar_clean", "electric_piano_1"),
                "Eb4-C5",
                "Strict staccato skank chops on off-beats 0.5, 1.5, 2.5, 3.5 (0.15-0.25 dur)",
                "Tight 3-note middle-register triads or m7 shapes",
            ),
            "pad": _recipe(
                ("pad_2_warm", "drawbar_organ", "string_ensemble_1"),
                "C3-C5",
                "Spacious dub organ/pad washes entering on off-beats (0.5 or 2.5)",
                "Warm root-b3-5th or sus4 swells leaving generous dub space",
            ),
            "bass": _recipe(
                ("electric_bass_finger", "synth_bass_1"),
                "G1-G2",
                "Deep one-drop dub pocket leaving beat 1.0 empty in alternate bars",
                "Heavy root-5th-b3-b7 sub lines with generous breathing room",
            ),
            "arp": _recipe(
                ("electric_guitar_clean", "drawbar_organ", "marimba"),
                "C4-C5",
                "Bubbling reggae organ/guitar off-beat 8th syncopations (0.5, 1.5, 2.5, 3.5)",
                "Crisp single-note triad bubbles (b3-5-1) weaving around the skank",
            ),
            "melody": _recipe(
                ("brass_section", "electric_piano_1", "lead_2_sawtooth"),
                "Eb4-C5",
                "Laid-back horn or melodica phrases starting on beats 1.0 or 1.5 with space",
                "Simple memorable minor-pentatonic hooks",
            ),
            "counter_melody": _recipe(
                ("brass_section", "electric_guitar_clean", "vibraphone"),
                "C4-E5",
                "Echoing dub horn swells and short replies in bar 2 and bar 4 spaces",
                "Sparse 3rd/5th horn harmony phrases",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.5, 1.75, 68],
                    ["Eb3", 0.5, 1.75, 66],
                    ["G3", 0.5, 1.75, 64],
                    ["Bb3", 2.5, 1.25, 66],
                    ["Eb4", 2.5, 1.25, 64],
                    ["G4", 2.5, 1.25, 62],
                ],
                "2": [
                    ["F3", 0.5, 1.75, 68],
                    ["Ab3", 0.5, 1.75, 66],
                    ["C4", 0.5, 1.75, 64],
                    ["Eb3", 2.5, 1.25, 66],
                    ["G3", 2.5, 1.25, 64],
                    ["Bb3", 2.5, 1.25, 62],
                ],
            },
            "arp": {
                "1": [
                    ["Eb4", 0.5, 0.35, 78],
                    ["G4", 1.5, 0.35, 82],
                    ["C5", 2.5, 0.35, 84],
                    ["G4", 3.0, 0.35, 76],
                    ["Eb4", 3.5, 0.35, 74],
                ],
                "2": [
                    ["F4", 0.5, 0.35, 78],
                    ["Ab4", 1.5, 0.35, 82],
                    ["C5", 2.5, 0.35, 84],
                    ["Bb4", 3.0, 0.35, 78],
                    ["G4", 3.5, 0.35, 74],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((4.0, 14.0), (0.75, 1.0), (0.15, 0.50)),
            "pad": _metrics((3.0, 8.0), (0.0, 1.0), (1.0, 3.5)),
            "bass": _metrics((2.0, 5.5), (0.40, 0.95), (0.40, 1.35)),
            "arp": _metrics((3.5, 8.5), (0.55, 1.0), (0.20, 0.65)),
            "melody": _metrics((1.5, 5.0), (0.45, 1.0), (0.40, 1.50)),
            "counter_melody": _metrics((1.0, 4.5), (0.45, 1.0), (0.40, 1.75)),
        },
    },
    "afrobeat": {
        "avoid_rules": (
            "Avoid stiff four-on-the-floor block chords on every quarter note, "
            "busy chromatic jazz runs, or cold quantized trance arpeggios."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("electric_piano_1", "marimba", "electric_guitar_clean"),
                "D4-Bb4",
                "Interlocking 3+3+2 tresillo stabs (0.0, 0.75, 1.5, 2.75) with call gaps",
                "Warm hypnotic m7, m9, and major-6/9 voicings",
            ),
            "pad": _recipe(
                ("pad_2_warm", "string_ensemble_1", "electric_piano_1"),
                "C3-C5",
                "Warm sustained 2-bar bed cushions sitting softly behind the rhythm grid",
                "Open m7/m9 shells supporting the 2- or 4-chord vamp",
            ),
            "bass": _recipe(
                ("electric_bass_finger", "synth_bass_1"),
                "Bb1-G2",
                "Bouncing Amapiano log-drum/Afrobeat syncopation on 0.0, 0.75, 2.75, 3.25",
                "Root-5th-b7 bounce leaving clean pocket for drums",
            ),
            "arp": _recipe(
                ("marimba", "electric_guitar_clean", "vibraphone"),
                "C4-C5",
                "Interlocking 3-3-2 marimba/guitar pluck cells weaving between chord hits",
                "Hypnotic minor-pentatonic and m7 ostinato cells (1-b3-4-5-b7)",
            ),
            "melody": _recipe(
                ("marimba", "brass_section", "vibraphone"),
                "G4-Eb5",
                "Playful syncopated call-and-response motifs on tresillo subdivisions",
                "Memorable pentatonic and minor hooks with bouncy phrasing",
            ),
            "counter_melody": _recipe(
                ("brass_section", "vibraphone", "electric_guitar_clean"),
                "C4-E5",
                "Punchy Afrobeat horn riffs answering marimba/EP calls at bar endings",
                "Harmonized pentatonic 3rds and 4ths stabs",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.0, 3.75, 60],
                    ["G3", 0.0, 3.75, 58],
                    ["Bb3", 0.0, 3.75, 58],
                    ["Eb4", 0.0, 3.75, 60],
                ],
                "2": [
                    ["Bb3", 0.0, 3.75, 60],
                    ["D4", 0.0, 3.75, 58],
                    ["F4", 0.0, 3.75, 58],
                    ["G4", 0.0, 3.75, 56],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.0, 0.35, 84],
                    ["Eb4", 0.75, 0.35, 80],
                    ["G4", 1.5, 0.35, 86],
                    ["Bb4", 2.0, 0.35, 82],
                    ["G4", 2.75, 0.35, 84],
                    ["Eb4", 3.5, 0.35, 78],
                ],
                "2": [
                    ["Bb4", 0.0, 0.35, 84],
                    ["G4", 0.75, 0.35, 80],
                    ["F4", 1.5, 0.35, 82],
                    ["Eb4", 2.0, 0.35, 78],
                    ["G4", 2.75, 0.35, 84],
                    ["C5", 3.5, 0.35, 86],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((4.0, 12.0), (0.45, 1.0), (0.25, 0.90)),
            "bass": _metrics((2.0, 6.5), (0.45, 1.0), (0.25, 0.95)),
            "arp": _metrics((4.0, 10.0), (0.45, 0.95), (0.20, 0.65)),
            "melody": _metrics((2.0, 7.0), (0.45, 1.0), (0.30, 1.15)),
            "counter_melody": _metrics((1.5, 5.5), (0.45, 1.0), (0.25, 1.10)),
        },
    },
    "cinematic_ambient": {
        "avoid_rules": (
            "Avoid rapid 16th-note dance patterns, harsh velocity spikes above 90, "
            "choppy staccato skanks, or crowded chromatic dissonance."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("acoustic_grand_piano", "string_ensemble_1", "vibraphone"),
                "C3-D5",
                "Long 2- to 4-beat breathing chords with soft dynamics (50-78)",
                "Open fifths, add9, sus2, and Lydian #11 voicings with slow changes",
            ),
            "pad": _recipe(
                ("pad_2_warm", "string_ensemble_1", "acoustic_grand_piano"),
                "C3-C5",
                "Full-bar 3.9-beat overlapping atmospheric swells with velvet dynamics",
                "Wide open 5th + 9th + Lydian #4 sustained harmonic clouds",
            ),
            "bass": _recipe(
                ("synth_bass_1", "electric_bass_finger"),
                "C2-D2",
                "Deep whole-bar bowed/sub drone roots changing slowly every 1-2 bars",
                "Pure pedal roots and occasional 5ths anchoring the soundscape",
            ),
            "arp": _recipe(
                ("acoustic_grand_piano", "vibraphone", "pizzicato_strings"),
                "C4-E5",
                "Gentle undulating 8th-note felt-piano/harp ripples (0.9-1.25 dur)",
                "Lydian open intervals (1-5-9-3-#4) blooming softly upward",
            ),
            "melody": _recipe(
                ("string_ensemble_1", "vibraphone", "acoustic_grand_piano"),
                "F#4-B4",
                "Spacious singing half/dotted-quarter lines with long resonant tails",
                "Evocative Lydian #4 and major 7th leaps resolving gently",
            ),
            "counter_melody": _recipe(
                ("vibraphone", "string_ensemble_1", "acoustic_grand_piano"),
                "C4-G5",
                "Sparse echoing bell/violin fragments floating in bar 2 and 4 space",
                "Delicate high 5th and 9th shimmer tones",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.0, 3.9, 60],
                    ["G3", 0.0, 3.9, 58],
                    ["D4", 0.0, 3.9, 56],
                    ["E4", 0.0, 3.9, 58],
                ],
                "2": [
                    ["C3", 0.0, 3.9, 60],
                    ["F#4", 0.0, 3.9, 58],
                    ["A4", 0.0, 3.9, 56],
                    ["B4", 0.0, 3.9, 58],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.0, 0.9, 64],
                    ["G4", 0.5, 0.9, 66],
                    ["D5", 1.0, 0.9, 68],
                    ["E5", 1.5, 1.25, 70],
                    ["D5", 2.5, 0.9, 66],
                    ["G4", 3.0, 0.9, 64],
                ],
                "2": [
                    ["C4", 0.0, 0.9, 64],
                    ["G4", 0.5, 0.9, 66],
                    ["F#4", 1.0, 0.9, 68],
                    ["B4", 1.5, 1.25, 72],
                    ["A4", 2.5, 0.9, 66],
                    ["G4", 3.0, 0.9, 64],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((2.0, 9.0), (0.0, 0.35), (1.5, 4.0)),
            "pad": _metrics((1.0, 6.0), (0.0, 0.25), (1.5, 4.0)),
            "bass": _metrics((1.0, 6.0), (0.0, 0.30), (1.5, 4.0)),
            "arp": _metrics((3.0, 10.0), (0.25, 0.75), (0.35, 1.50)),
            "melody": _metrics((1.0, 6.0), (0.0, 1.0), (1.5, 4.0)),
            "counter_melody": _metrics((1.0, 6.0), (0.0, 0.85), (1.5, 4.0)),
        },
    },
    "techno_acid": {
        "avoid_rules": (
            "Avoid lush jazz 9th/13th chords, swung or triplet grooves, "
            "romantic ballad melodies, or bright major-key progressions."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("lead_2_sawtooth", "drawbar_organ", "electric_piano_1"),
                "C4-G4",
                "Sparse off-beat warehouse rave stabs (0.75, 1.5, 2.5) with 0.25 dur",
                "Stark power-fifth and Phrygian b2 dyads or triads",
            ),
            "pad": _recipe(
                ("pad_2_warm", "string_ensemble_1", "drawbar_organ"),
                "C3-C5",
                "Cold tense 2-bar industrial drones sustaining steadily underneath",
                "Hollow root-fifth and eerie Phrygian b2 dark textures",
            ),
            "bass": _recipe(
                ("synth_bass_1", "electric_bass_finger"),
                "Bb1-C3",
                "Grid-locked 16th-note 303/acid sequence with stark accents (68 vs 118)",
                "Tight 1-octave Phrygian cells cycling root, octave, b2, 5th, b7",
            ),
            "arp": _recipe(
                ("lead_2_sawtooth", "electric_piano_1", "marimba"),
                "C4-C5",
                "Relentless polymetric 16th-note 3-step or 4-step sequencer ostinato",
                "Hypnotic modal Phrygian cells (root-b2-5th-b7) with accent spikes",
            ),
            "melody": _recipe(
                ("lead_2_sawtooth", "pizzicato_strings", "vibraphone"),
                "G4-Db5",
                "Mechanical syncopated 16th/8th hook fragments slicing across the pulse",
                "Minimal 2- to 3-note Phrygian b2 motif with sharp accent contrast",
            ),
            "counter_melody": _recipe(
                ("pizzicato_strings", "lead_2_sawtooth", "string_ensemble_1"),
                "C4-G5",
                "Sparse off-beat metallic bleeps or tension hits in bars 2 and 4",
                "Sharp minor 2nd / 5th callouts complementing the acid riff",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.0, 3.85, 66],
                    ["G3", 0.0, 3.85, 64],
                    ["C4", 0.0, 3.85, 62],
                ],
                "2": [
                    ["C3", 0.0, 3.85, 66],
                    ["Db4", 0.0, 3.85, 62],
                    ["G4", 0.0, 3.85, 64],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.0, 0.2, 108],
                    ["G4", 0.25, 0.2, 72],
                    ["Db4", 0.5, 0.2, 92],
                    ["C4", 0.75, 0.2, 112],
                    ["G4", 1.0, 0.2, 74],
                    ["Db4", 1.25, 0.2, 90],
                    ["C5", 1.5, 0.2, 116],
                    ["G4", 1.75, 0.2, 76],
                    ["C4", 2.0, 0.2, 108],
                    ["Db4", 2.25, 0.2, 88],
                    ["G4", 2.5, 0.2, 110],
                    ["C5", 2.75, 0.2, 114],
                    ["G4", 3.0, 0.2, 78],
                    ["Db4", 3.25, 0.2, 94],
                    ["C4", 3.5, 0.2, 104],
                    ["Bb4", 3.75, 0.2, 84],
                ],
                "2": [
                    ["C4", 0.0, 0.2, 110],
                    ["Eb4", 0.25, 0.2, 76],
                    ["G4", 0.5, 0.2, 96],
                    ["C5", 0.75, 0.2, 114],
                    ["Db4", 1.0, 0.2, 84],
                    ["G4", 1.25, 0.2, 80],
                    ["C4", 1.5, 0.2, 108],
                    ["Bb4", 1.75, 0.2, 92],
                    ["C4", 2.0, 0.2, 110],
                    ["Db4", 2.25, 0.2, 88],
                    ["G4", 2.5, 0.2, 112],
                    ["C5", 2.75, 0.2, 116],
                    ["G4", 3.0, 0.2, 78],
                    ["Eb4", 3.25, 0.2, 88],
                    ["Db4", 3.5, 0.2, 96],
                    ["C4", 3.75, 0.2, 82],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((2.0, 9.0), (0.55, 1.0), (0.12, 0.50)),
            "bass": _metrics((4.0, 16.0), (0.45, 1.0), (0.12, 0.45)),
            "arp": _metrics((8.0, 18.0), (0.50, 0.90), (0.12, 0.40)),
            "melody": _metrics((2.0, 7.0), (0.50, 1.0), (0.15, 1.0)),
            "counter_melody": _metrics((1.0, 5.0), (0.45, 1.0), (0.15, 0.85)),
        },
    },
    "classic_trance": {
        "avoid_rules": (
            "Avoid placing bass notes on beat 0.0, swung or triplet rhythms, "
            "chromatic jazz extensions (7#9/13th), or choppy off-beat reggae skanks."
        ),
        "role_recipes": {
            "chords": _recipe(
                ("string_ensemble_1", "electric_piano_1", "acoustic_grand_piano"),
                "Ab3-Eb5",
                "Full-bar 3.9-beat soaring epic sustains locked straight to beat 0.0",
                "Emotional minor triads with sus2, sus4, and add9 lifts (i-VI-III-VII)",
            ),
            "pad": _recipe(
                ("pad_2_warm", "string_ensemble_1", "electric_piano_1"),
                "C3-C5",
                "Long 1-bar or 2-bar euphoric washes opening steadily across each bar",
                "Wide root-5th-add9-b3 atmospheric trance beds in C3-C5",
            ),
            "bass": _recipe(
                ("synth_bass_1", "electric_bass_finger"),
                "Ab1-C3",
                "Rolling 16th-note gallops and octave pops strictly dodging beat 0.0",
                "Root-and-octave driving bassline locking tightly to chord roots",
            ),
            "arp": _recipe(
                ("lead_2_sawtooth", "pizzicato_strings", "vibraphone"),
                "C4-F5",
                "Relentless straight 16th-note euphoric gated sequence across all 16 steps",
                "Ascending and alternating chord-tone + 9th/sus4 soaring patterns",
            ),
            "melody": _recipe(
                ("lead_2_sawtooth", "string_ensemble_1", "acoustic_grand_piano"),
                "G4-F5",
                "Soaring anthem hooks combining dotted-quarter peaks with 16th pickups",
                "Emotional minor melodies highlighting 5th-b6-b7-octave lifts",
            ),
            "counter_melody": _recipe(
                ("string_ensemble_1", "vibraphone", "lead_2_sawtooth"),
                "C4-G5",
                "Singing upper-register counter-lines blooming during lead sustains",
                "Expressive high strings or bells tracing 3rds and 6ths above the pad",
            ),
        },
        "extra_few_shots": {
            "pad": {
                "1": [
                    ["C3", 0.0, 3.9, 74],
                    ["G3", 0.0, 3.9, 72],
                    ["D4", 0.0, 3.9, 70],
                    ["Eb4", 0.0, 3.9, 72],
                ],
                "2": [
                    ["Ab3", 0.0, 3.9, 74],
                    ["Eb4", 0.0, 3.9, 72],
                    ["Bb4", 0.0, 3.9, 70],
                    ["C5", 0.0, 3.9, 72],
                ],
            },
            "arp": {
                "1": [
                    ["C4", 0.0, 0.2, 86],
                    ["G4", 0.25, 0.2, 78],
                    ["Eb5", 0.5, 0.2, 92],
                    ["G4", 0.75, 0.2, 78],
                    ["D5", 1.0, 0.2, 88],
                    ["G4", 1.25, 0.2, 78],
                    ["Eb5", 1.5, 0.2, 94],
                    ["G4", 1.75, 0.2, 80],
                    ["C5", 2.0, 0.2, 88],
                    ["G4", 2.25, 0.2, 78],
                    ["Eb5", 2.5, 0.2, 94],
                    ["G4", 2.75, 0.2, 80],
                    ["F5", 3.0, 0.2, 96],
                    ["Eb5", 3.25, 0.2, 90],
                    ["D5", 3.5, 0.2, 92],
                    ["Bb4", 3.75, 0.2, 86],
                ],
                "2": [
                    ["Ab4", 0.0, 0.2, 88],
                    ["Eb5", 0.25, 0.2, 92],
                    ["C5", 0.5, 0.2, 86],
                    ["Eb5", 0.75, 0.2, 92],
                    ["Ab4", 1.0, 0.2, 86],
                    ["Eb5", 1.25, 0.2, 94],
                    ["C5", 1.5, 0.2, 88],
                    ["Eb5", 1.75, 0.2, 92],
                    ["Bb4", 2.0, 0.2, 90],
                    ["F5", 2.25, 0.2, 96],
                    ["D5", 2.5, 0.2, 92],
                    ["F5", 2.75, 0.2, 96],
                    ["Bb4", 3.0, 0.2, 90],
                    ["D5", 3.25, 0.2, 92],
                    ["Eb5", 3.5, 0.2, 94],
                    ["G4", 3.75, 0.2, 84],
                ],
            },
        },
        "metrics_overrides": {
            "chords": _metrics((3.0, 14.0), (0.0, 0.60), (0.75, 4.0)),
            "bass": _metrics((6.0, 16.0), (0.55, 1.0), (0.12, 0.45)),
            "arp": _metrics((8.0, 18.0), (0.50, 0.90), (0.12, 0.40)),
            "melody": _metrics((3.0, 12.0), (0.30, 0.85), (0.18, 1.25)),
            "counter_melody": _metrics((2.0, 8.0), (0.20, 0.75), (0.40, 2.0)),
        },
    },
}
