"""Curated genre style packs, transposed few-shot MIDI anchors, and pychord chart tools."""

from __future__ import annotations

import json
import re
from typing import Literal

from pychord import Chord
from pydantic import BaseModel, Field

from bar1_backend.catalog import (
    MUSICAL_ROLES,
    InstrumentSpec,
    KeyMode,
    MusicalRole,
    SwingGrid,
    infer_role_from_instrument,
)
from bar1_backend.genre_blueprints import (
    DEFAULT_ROLE_METRICS,
    GENRE_BLUEPRINTS,
    BarTuples,
    GenreBlueprint,
    MetricsProfileOverride,
)
from bar1_backend.theory import parse_bar_chords, root_semitone, transpose_pitch_name

ChromaticTolerance = Literal["strict", "moderate", "chromatic"]


class RoleRecipe(BaseModel):
    """Per-role orchestration, register, rhythm, and voicing blueprint."""

    preferred_instruments: tuple[str, ...]
    register_hint: str
    rhythm_recipe: str
    voicing_or_contour: str


class GenreMetricsProfile(BaseModel):
    """Numeric rhythm, density, duration, and register target envelope for one genre/role."""

    notes_per_bar_range: tuple[float, float]
    syncopation_range: tuple[float, float]
    median_duration_range: tuple[float, float]
    register_band: str


class GenrePack(BaseModel):
    """Harmonic, rhythmic, groove, and few-shot blueprint for a musical genre."""

    id: str
    label: str
    description: str
    bpm_range: tuple[int, int]
    recommended_modes: tuple[KeyMode, ...]
    default_swing: float
    default_swing_grid: SwingGrid
    default_humanize: float
    default_pocket_beats: float
    chromatic_tolerance: ChromaticTolerance = "moderate"
    bass_avoid_downbeat: bool = False
    offbeat_chords_only: bool = False
    harmonic_rules: str
    rhythmic_rules: str
    avoid_rules: str = ""
    role_recipes: dict[MusicalRole, RoleRecipe] = Field(default_factory=dict)
    metrics_profiles: dict[MusicalRole, GenreMetricsProfile] = Field(default_factory=dict)
    chord_templates: tuple[tuple[str, ...], ...]
    few_shot_c_bars: dict[str, BarTuples]


_BASE_GENRES: tuple[GenrePack, ...] = (
    GenrePack(
        id="lofi_neosoul",
        label="Lo-Fi / Neo-Soul",
        description="Warm 9th/11th voicings, lazy behind-the-beat pocket, chromatic approaches.",
        bpm_range=(72, 96),
        recommended_modes=("minor", "dorian", "major"),
        default_swing=0.35,
        default_swing_grid="16th",
        default_humanize=0.018,
        default_pocket_beats=0.02,
        chromatic_tolerance="chromatic",
        harmonic_rules=(
            "Favor lush m9, maj9, m11, and altered dominant turnaround chords (7#9/7b9) in bar 8. "
            "Use smooth voice-leading (keep common tones near C4-E5) instead of big leaps."
        ),
        rhythmic_rules=(
            "Anticipate bar transitions on beat 3.5 or 3.75, leave beat 2 open for snare feel, "
            "and vary velocities (58-92) with gentle rolled chord starts (+0.02 to +0.06 beats)."
        ),
        chord_templates=(
            ("Cm9", "Cm9", "Abmaj9", "Fm11", "Dm7b5", "G7#9", "Cm9", "G7alt"),
            ("Cmaj9", "A7", "Dm9", "G13", "Em9", "A7b9", "Dm9", "G13"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["C4", 0.0, 2.5, 72],
                    ["Eb4", 0.02, 2.5, 76],
                    ["G4", 0.04, 2.5, 74],
                    ["Bb4", 0.05, 2.5, 70],
                    ["D5", 0.06, 2.5, 68],
                    ["Ab3", 3.5, 1.5, 78],
                    ["C4", 3.52, 1.5, 74],
                    ["Eb4", 3.53, 1.5, 75],
                    ["G4", 3.54, 1.5, 72],
                ],
                "2": [
                    ["F3", 1.5, 2.0, 76],
                    ["Ab3", 1.52, 2.0, 74],
                    ["C4", 1.53, 2.0, 78],
                    ["Eb4", 1.54, 2.0, 72],
                    ["G4", 1.55, 2.0, 70],
                ],
            },
            "bass": {
                "1": [
                    ["C2", 0.0, 1.25, 86],
                    ["G2", 1.5, 0.5, 72],
                    ["Bb2", 2.25, 0.75, 78],
                    ["Ab1", 3.5, 1.25, 88],
                ],
                "2": [
                    ["F2", 1.5, 1.25, 82],
                    ["Eb2", 3.25, 0.25, 68],
                    ["D2", 3.5, 0.5, 76],
                ],
            },
            "melody": {
                "1": [
                    ["G4", 0.5, 0.75, 74],
                    ["Bb4", 1.25, 0.5, 80],
                    ["D5", 1.75, 1.25, 84],
                    ["C5", 3.5, 0.5, 72],
                ],
                "2": [
                    ["Bb4", 0.25, 0.75, 78],
                    ["G4", 1.5, 1.5, 75],
                    ["Eb4", 3.25, 0.75, 68],
                ],
            },
        },
    ),
    GenrePack(
        id="deep_house",
        label="Deep House",
        description="Dorian minor 7th/9th off-beat stabs, hypnotic sub pulse, club swing.",
        bpm_range=(118, 126),
        recommended_modes=("dorian", "minor"),
        default_swing=0.45,
        default_swing_grid="16th",
        default_humanize=0.008,
        default_pocket_beats=0.0,
        chromatic_tolerance="moderate",
        bass_avoid_downbeat=True,
        harmonic_rules=(
            "Stick tightly to minor 7th, minor 9th, and sus4 voicings in Dorian or Natural Minor. "
            "Avoid busy classical cadences; sustain harmonic tension across 2-bar blocks."
        ),
        rhythmic_rules=(
            "Anchor stabs around off-beat 16ths (0.75, 1.5, 2.5, 3.25) so they bounce around "
            "a four-on-the-floor kick. Keep basslines syncopated and dodging downbeat 1.0."
        ),
        chord_templates=(
            ("Cm9", "Cm9", "Fm7", "Gm7", "Cm9", "Cm9", "EbMaj7", "Dm7"),
            ("Cm7", "Dm7", "Ebmaj7", "Fm7", "Cm7", "Bb6", "Abmaj7", "Gm7"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["Eb4", 0.75, 0.5, 88],
                    ["G4", 0.75, 0.5, 84],
                    ["Bb4", 0.75, 0.5, 82],
                    ["D5", 0.75, 0.5, 80],
                    ["Eb4", 2.5, 0.75, 92],
                    ["G4", 2.5, 0.75, 86],
                    ["Bb4", 2.5, 0.75, 84],
                ],
                "2": [
                    ["F4", 0.0, 0.5, 82],
                    ["Ab4", 0.0, 0.5, 80],
                    ["C5", 0.0, 0.5, 84],
                    ["Eb4", 3.25, 0.5, 76],
                    ["G4", 3.25, 0.5, 74],
                    ["Bb4", 3.25, 0.5, 72],
                ],
            },
            "bass": {
                "1": [
                    ["C2", 0.75, 0.5, 98],
                    ["C2", 1.5, 0.5, 90],
                    ["Eb2", 2.5, 0.5, 94],
                    ["G2", 3.25, 0.5, 88],
                ],
                "2": [
                    ["C2", 0.75, 0.5, 96],
                    ["Bb1", 1.75, 0.5, 86],
                    ["F2", 2.5, 0.75, 92],
                    ["G2", 3.5, 0.5, 84],
                ],
            },
            "melody": {
                "1": [["G4", 0.75, 0.5, 80], ["Bb4", 1.5, 0.75, 86], ["C5", 2.5, 0.5, 82]],
                "2": [["D5", 0.5, 0.5, 78], ["C5", 1.5, 1.0, 84], ["G4", 3.0, 0.75, 75]],
            },
        },
    ),
    GenrePack(
        id="synthwave",
        label="Synthwave / Retrowave",
        description="Driving straight 8th/16th octave bass, wide add9/sus4 pads, neon hooks.",
        bpm_range=(96, 122),
        recommended_modes=("minor", "major", "dorian"),
        default_swing=0.0,
        default_swing_grid="16th",
        default_humanize=0.004,
        default_pocket_beats=0.0,
        chromatic_tolerance="strict",
        harmonic_rules=(
            "Use cinematic 80s progressions (i-VI-III-VII, i-iv-VI-V) with lush add9, sus2, and "
            "sus4 color tones. Keep voicings wide and open across octaves."
        ),
        rhythmic_rules=(
            "Strict straight 8th or 16th grid with zero swing. Basslines drive relentlessly on "
            "repeated 8th notes with octave pops; pads hold full 1-2 bar swells."
        ),
        chord_templates=(
            ("Cm", "Ab", "Eb", "Bb", "Cm", "Ab", "Fm7", "Gsus4"),
            ("Cadd9", "G/B", "Am7", "Fmaj7", "Cadd9", "G", "Fadd9", "G"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["C4", 0.0, 3.75, 78],
                    ["G4", 0.0, 3.75, 76],
                    ["D5", 0.0, 3.75, 74],
                    ["Eb5", 0.0, 3.75, 72],
                ],
                "2": [
                    ["Ab3", 0.0, 3.75, 80],
                    ["Eb4", 0.0, 3.75, 76],
                    ["Bb4", 0.0, 3.75, 74],
                    ["C5", 0.0, 3.75, 75],
                ],
            },
            "bass": {
                "1": [
                    ["C2", 0.0, 0.35, 96],
                    ["C2", 0.5, 0.35, 88],
                    ["C3", 1.0, 0.35, 92],
                    ["C2", 1.5, 0.35, 88],
                    ["C2", 2.0, 0.35, 94],
                    ["C2", 2.5, 0.35, 86],
                    ["C3", 3.0, 0.35, 92],
                    ["C2", 3.5, 0.35, 88],
                ],
                "2": [
                    ["Ab1", 0.0, 0.35, 96],
                    ["Ab1", 0.5, 0.35, 88],
                    ["Ab2", 1.0, 0.35, 92],
                    ["Ab1", 1.5, 0.35, 86],
                    ["Ab1", 2.0, 0.35, 94],
                    ["Ab1", 2.5, 0.35, 86],
                    ["Ab2", 3.0, 0.35, 90],
                    ["Bb1", 3.5, 0.35, 88],
                ],
            },
            "melody": {
                "1": [["G4", 0.0, 1.5, 92], ["Bb4", 1.5, 0.5, 86], ["C5", 2.0, 2.0, 96]],
                "2": [["Eb5", 0.0, 1.0, 94], ["D5", 1.0, 1.0, 88], ["C5", 2.0, 1.5, 90]],
            },
        },
    ),
    GenrePack(
        id="jazz_swing",
        label="Jazz / Swing",
        description="8th-note triplet swing, rootless shell/9th/13th comping, walking bass.",
        bpm_range=(105, 165),
        recommended_modes=("major", "dorian", "mixolydian", "minor"),
        default_swing=0.85,
        default_swing_grid="8th",
        default_humanize=0.015,
        default_pocket_beats=0.0,
        chromatic_tolerance="chromatic",
        harmonic_rules=(
            "Build ii-V-I and vi-ii-V-I turnarounds with 3rd-7th shell voicings plus 9ths/13ths. "
            "Use chromatic leading tones on beat 4 in walking basslines."
        ),
        rhythmic_rules=(
            "Comp rhythmically on Charleston (0.0 and 1.5) and off-beat 8ths (0.5, 2.5, 3.5) so "
            "swing shines. Walking bass plays steady quarter notes (0.0, 1.0, 2.0, 3.0)."
        ),
        chord_templates=(
            ("Dm9", "G13", "Cmaj9", "A7b9", "Dm9", "G7#9", "Em7", "A7alt"),
            ("Cm9", "Fm9", "Dm7b5", "G7b9", "Cm9", "Ab13", "Dm7b5", "G7alt"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["F3", 0.0, 0.75, 76],
                    ["C4", 0.0, 0.75, 74],
                    ["E4", 0.0, 0.75, 78],
                    ["F3", 1.5, 1.25, 84],
                    ["C4", 1.5, 1.25, 80],
                    ["E4", 1.5, 1.25, 82],
                ],
                "2": [
                    ["F3", 0.5, 0.5, 74],
                    ["B3", 0.5, 0.5, 78],
                    ["E4", 0.5, 0.5, 76],
                    ["F3", 2.5, 1.0, 82],
                    ["B3", 2.5, 1.0, 80],
                    ["E4", 2.5, 1.0, 84],
                ],
            },
            "bass": {
                "1": [
                    ["D2", 0.0, 0.9, 90],
                    ["F2", 1.0, 0.9, 82],
                    ["A2", 2.0, 0.9, 84],
                    ["Ab2", 3.0, 0.9, 80],
                ],
                "2": [
                    ["G2", 0.0, 0.9, 90],
                    ["B2", 1.0, 0.9, 84],
                    ["D3", 2.0, 0.9, 86],
                    ["Db3", 3.0, 0.9, 82],
                ],
            },
            "melody": {
                "1": [
                    ["A4", 0.5, 0.5, 82],
                    ["C5", 1.0, 0.5, 86],
                    ["E5", 1.5, 1.0, 90],
                    ["D5", 2.5, 1.0, 84],
                ],
                "2": [["B4", 0.0, 0.5, 84], ["A4", 0.5, 0.5, 78], ["G4", 1.5, 1.5, 86]],
            },
        },
    ),
    GenrePack(
        id="funk",
        label="Funk",
        description="Tight staccato 9th/13th chops, syncopated slap/finger 16th bass pocket.",
        bpm_range=(95, 120),
        recommended_modes=("dorian", "mixolydian", "pentatonic_minor"),
        default_swing=0.38,
        default_swing_grid="16th",
        default_humanize=0.01,
        default_pocket_beats=0.0,
        chromatic_tolerance="moderate",
        harmonic_rules=(
            "Camp on dominant 9th, m9, or m11 grooves with chromatic half-step slide-ins. "
            "Use tight upper-register chord voicings (G3-G5) so the low end stays uncluttered."
        ),
        rhythmic_rules=(
            "Hit beat 1.0 hard, then play crisp staccato 16th-note chops (duration 0.18-0.35) "
            "on 1.75, 2.5, 3.25. Leave plenty of rhythmic rests for tight pocket."
        ),
        chord_templates=(
            ("Cm9", "Cm9", "F9", "F9", "Cm9", "Cm9", "Ab9", "G7#9"),
            ("C9", "C9", "F9", "C9", "C9", "Eb9", "F9", "G9"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["Bb3", 0.0, 0.25, 98],
                    ["D4", 0.0, 0.25, 94],
                    ["Eb4", 0.0, 0.25, 92],
                    ["G4", 0.0, 0.25, 95],
                    ["Bb3", 1.75, 0.25, 84],
                    ["D4", 1.75, 0.25, 82],
                    ["Eb4", 1.75, 0.25, 80],
                    ["Bb3", 2.5, 0.35, 90],
                    ["D4", 2.5, 0.35, 88],
                    ["Eb4", 2.5, 0.35, 86],
                ],
                "2": [
                    ["A3", 0.75, 0.25, 88],
                    ["C4", 0.75, 0.25, 86],
                    ["Eb4", 0.75, 0.25, 84],
                    ["G4", 0.75, 0.25, 86],
                    ["Bb3", 3.5, 0.25, 92],
                    ["D4", 3.5, 0.25, 88],
                    ["Eb4", 3.5, 0.25, 86],
                ],
            },
            "bass": {
                "1": [
                    ["C2", 0.0, 0.5, 108],
                    ["C2", 0.75, 0.25, 80],
                    ["Eb2", 1.5, 0.25, 86],
                    ["G2", 2.25, 0.25, 84],
                    ["Bb2", 2.75, 0.25, 92],
                    ["C3", 3.25, 0.35, 96],
                ],
                "2": [
                    ["C2", 0.0, 0.35, 104],
                    ["F2", 1.0, 0.5, 94],
                    ["G2", 2.5, 0.25, 86],
                    ["Bb2", 3.0, 0.25, 90],
                    ["C3", 3.5, 0.25, 94],
                ],
            },
            "melody": {
                "1": [["G4", 0.5, 0.25, 88], ["Bb4", 0.75, 0.5, 94], ["C5", 2.5, 0.35, 92]],
                "2": [["Eb5", 0.75, 0.25, 90], ["C5", 1.5, 0.5, 86], ["G4", 3.25, 0.25, 82]],
            },
        },
    ),
    GenrePack(
        id="bossa_nova",
        label="Bossa Nova",
        description="Straight 2-bar clave syncopations, maj7/m9 jazz guitar/piano, root-5th bass.",
        bpm_range=(110, 138),
        recommended_modes=("major", "minor", "dorian"),
        default_swing=0.0,
        default_swing_grid="16th",
        default_humanize=0.012,
        default_pocket_beats=0.0,
        chromatic_tolerance="chromatic",
        harmonic_rules=(
            "Use lush maj7, m9, 6/9, and subtle chromatic descending ii-V substitutions. "
            "Avoid heavy triad banging; voice chords smoothly in the middle register."
        ),
        rhythmic_rules=(
            "Straight 8ths with the signature 2-bar bossa clave pattern: "
            "bar 1 hits (0.0, 1.5, 3.0), bar 2 hits (0.5, 2.0, 3.5). "
            "Bass alternates root (0.0, 1.5) and 5th (2.0, 3.5)."
        ),
        chord_templates=(
            ("Cmaj9", "Cmaj9", "D9", "D9", "Dm9", "G13", "Cmaj9", "G7b9"),
            ("Cm9", "Fm9", "Bb13", "Ebmaj9", "Abmaj7", "Dm7b5", "G7b9", "Cm9"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["E4", 0.0, 0.75, 76],
                    ["G4", 0.0, 0.75, 74],
                    ["B4", 0.0, 0.75, 72],
                    ["D5", 0.0, 0.75, 70],
                    ["E4", 1.5, 1.0, 82],
                    ["G4", 1.5, 1.0, 78],
                    ["B4", 1.5, 1.0, 76],
                    ["E4", 3.0, 0.75, 78],
                    ["G4", 3.0, 0.75, 74],
                    ["B4", 3.0, 0.75, 72],
                ],
                "2": [
                    ["E4", 0.5, 0.75, 74],
                    ["G4", 0.5, 0.75, 72],
                    ["B4", 0.5, 0.75, 70],
                    ["E4", 2.0, 1.0, 80],
                    ["G4", 2.0, 1.0, 76],
                    ["B4", 2.0, 1.0, 74],
                    ["E4", 3.5, 0.5, 72],
                    ["G4", 3.5, 0.5, 70],
                ],
            },
            "bass": {
                "1": [
                    ["C2", 0.0, 1.25, 86],
                    ["C2", 1.5, 0.45, 74],
                    ["G2", 2.0, 1.25, 82],
                    ["G2", 3.5, 0.45, 72],
                ],
                "2": [
                    ["C2", 0.0, 1.25, 86],
                    ["C2", 1.5, 0.45, 74],
                    ["G2", 2.0, 1.25, 82],
                    ["G1", 3.5, 0.45, 74],
                ],
            },
            "melody": {
                "1": [["B4", 0.5, 1.0, 78], ["D5", 2.0, 1.0, 82], ["G4", 3.5, 0.75, 74]],
                "2": [["A4", 0.5, 1.5, 80], ["G4", 2.5, 1.25, 76]],
            },
        },
    ),
    GenrePack(
        id="trap_dark_rnb",
        label="Trap / Dark R&B",
        description="Phrygian/Harmonic Minor b2 tension, hypnotic plucks, sustained sub.",
        bpm_range=(115, 155),
        recommended_modes=("phrygian", "harmonic_minor", "minor"),
        default_swing=0.12,
        default_swing_grid="16th",
        default_humanize=0.008,
        default_pocket_beats=0.0,
        chromatic_tolerance="strict",
        harmonic_rules=(
            "Lean heavily on i -> bII (half-step Phrygian tension) and i -> VI -> V progressions. "
            "Keep chord textures dark, moody, and sparse without bright major extensions."
        ),
        rhythmic_rules=(
            "Leave wide space between long sustained sub-bass hits (0.0, 1.5, 2.75) while upper "
            "plucks or arps weave haunting 8th/16th ostinatos."
        ),
        chord_templates=(
            ("Cm", "Dbmaj7", "Cm", "Bb", "Abmaj7", "Dbmaj7", "G", "Cm"),
            ("Cm7", "Abmaj7", "Fm7", "G", "Cm7", "Db", "Bb", "G"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["C4", 0.0, 3.5, 78],
                    ["Eb4", 0.0, 3.5, 74],
                    ["G4", 0.0, 3.5, 76],
                ],
                "2": [
                    ["Db4", 0.0, 3.5, 82],
                    ["F4", 0.0, 3.5, 76],
                    ["Ab4", 0.0, 3.5, 74],
                ],
            },
            "bass": {
                "1": [["C1", 0.0, 1.5, 108], ["C1", 2.75, 1.0, 102]],
                "2": [["Db1", 0.0, 2.0, 106], ["G1", 3.0, 0.75, 96]],
            },
            "melody": {
                "1": [
                    ["G4", 0.0, 0.5, 80],
                    ["Ab4", 0.5, 0.5, 84],
                    ["G4", 1.0, 0.5, 76],
                    ["Eb4", 1.5, 1.0, 82],
                ],
                "2": [
                    ["F4", 0.0, 0.5, 80],
                    ["Eb4", 0.5, 0.5, 76],
                    ["Db4", 1.0, 1.5, 86],
                    ["C4", 3.0, 0.75, 78],
                ],
            },
        },
    ),
    GenrePack(
        id="uk_garage",
        label="UK Garage / 2-Step",
        description="Heavy 16th-note shuffle, skipped beat-2 organ/EP stabs, rubbery sub bass.",
        bpm_range=(126, 136),
        recommended_modes=("minor", "dorian"),
        default_swing=0.62,
        default_swing_grid="16th",
        default_humanize=0.008,
        default_pocket_beats=0.0,
        chromatic_tolerance="moderate",
        harmonic_rules=(
            "Use soulful minor 7th/9th/11th organ and electric piano stabs with parallel chromatic "
            "planing across bars 4 and 8."
        ),
        rhythmic_rules=(
            "2-step bounce: place crisp short stabs on 0.0, 0.75, 1.5, 2.75, 3.5 so the heavy 16th "
            "swing drives the groove. Bass skips beat 1.0 or jumps octaves on beat 2.75."
        ),
        chord_templates=(
            ("Cm9", "Fm9", "Abmaj7", "Gm7", "Cm9", "Bb7", "Abmaj7", "G7#9"),
            ("Cm7", "Dm7", "Ebmaj7", "Gm7", "Fm9", "Bb13", "Ebmaj7", "G7"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["Eb4", 0.0, 0.35, 92],
                    ["G4", 0.0, 0.35, 88],
                    ["Bb4", 0.0, 0.35, 86],
                    ["Eb4", 0.75, 0.25, 84],
                    ["G4", 0.75, 0.25, 82],
                    ["Bb4", 0.75, 0.25, 80],
                    ["Eb4", 2.75, 0.5, 90],
                    ["G4", 2.75, 0.5, 86],
                ],
                "2": [
                    ["F4", 0.75, 0.35, 88],
                    ["Ab4", 0.75, 0.35, 84],
                    ["C5", 0.75, 0.35, 86],
                    ["F4", 2.5, 0.5, 90],
                    ["Ab4", 2.5, 0.5, 86],
                ],
            },
            "bass": {
                "1": [
                    ["C2", 0.0, 0.65, 102],
                    ["Eb2", 1.5, 0.35, 88],
                    ["G2", 2.75, 0.35, 94],
                    ["Bb2", 3.5, 0.35, 88],
                ],
                "2": [["F2", 0.75, 0.75, 98], ["Eb2", 2.25, 0.5, 88], ["G2", 3.25, 0.5, 92]],
            },
            "melody": {
                "1": [["Bb4", 0.75, 0.5, 84], ["C5", 1.5, 0.5, 88], ["G4", 2.75, 0.75, 82]],
                "2": [["Ab4", 0.5, 0.5, 80], ["G4", 1.5, 0.75, 84], ["Eb4", 3.25, 0.5, 78]],
            },
        },
    ),
    GenrePack(
        id="reggae_dub",
        label="Reggae / Dub",
        description="Crisp off-beat skank chops on the 'ands', deep spacious one-drop bass.",
        bpm_range=(68, 92),
        recommended_modes=("minor", "major", "dorian"),
        default_swing=0.25,
        default_swing_grid="8th",
        default_humanize=0.014,
        default_pocket_beats=0.015,
        chromatic_tolerance="strict",
        offbeat_chords_only=True,
        harmonic_rules=(
            "Simple 2- to 4-chord vamps (i-iv, i-VII, I-V-vi-IV) voiced tightly in middle triads "
            "or m7s without dense jazz clutter."
        ),
        rhythmic_rules=(
            "Signature reggae skank: short staccato chops strictly on off-beats 0.5, 1.5, 2.5, 3.5 "
            "(duration 0.15-0.25). Dub bass leaves beat 1.0 open in alternate bars."
        ),
        chord_templates=(
            ("Cm", "Cm", "Fm", "Fm", "Cm", "Bb", "Ab", "G"),
            ("C", "G", "Am", "F", "C", "G", "F", "G"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["Eb4", 0.5, 0.2, 88],
                    ["G4", 0.5, 0.2, 86],
                    ["C5", 0.5, 0.2, 84],
                    ["Eb4", 1.5, 0.2, 86],
                    ["G4", 1.5, 0.2, 84],
                    ["C5", 1.5, 0.2, 82],
                    ["Eb4", 2.5, 0.2, 90],
                    ["G4", 2.5, 0.2, 86],
                    ["Eb4", 3.5, 0.2, 84],
                    ["G4", 3.5, 0.2, 82],
                ],
                "2": [
                    ["Eb4", 0.5, 0.2, 88],
                    ["G4", 0.5, 0.2, 86],
                    ["Eb4", 1.5, 0.2, 84],
                    ["G4", 1.5, 0.2, 82],
                    ["Eb4", 2.5, 0.2, 90],
                    ["G4", 2.5, 0.2, 86],
                    ["Eb4", 3.5, 0.2, 84],
                    ["G4", 3.5, 0.2, 82],
                ],
            },
            "bass": {
                "1": [["C2", 0.0, 0.75, 100], ["G2", 1.5, 0.5, 86], ["C2", 2.5, 1.0, 96]],
                "2": [["Eb2", 1.0, 0.75, 92], ["G1", 2.5, 0.75, 90], ["Bb1", 3.5, 0.45, 84]],
            },
            "melody": {
                "1": [["G4", 1.5, 0.75, 80], ["Eb4", 2.5, 1.0, 76]],
                "2": [["C5", 1.0, 0.75, 82], ["Bb4", 2.5, 1.0, 78]],
            },
        },
    ),
    GenrePack(
        id="afrobeat",
        label="Afrobeat / Amapiano",
        description="3-3-2 interlocking syncopated marimba/EP grooves, bouncing log-drum bass.",
        bpm_range=(100, 118),
        recommended_modes=("minor", "dorian", "pentatonic_minor"),
        default_swing=0.30,
        default_swing_grid="16th",
        default_humanize=0.012,
        default_pocket_beats=0.0,
        chromatic_tolerance="strict",
        harmonic_rules=(
            "Warm hypnotic 2- or 4-chord loops using m7, m9, and major 6/9 voicings. "
            "Focus on interlocking melodic-percussive cells over complex chord changes."
        ),
        rhythmic_rules=(
            "Build around the 3+3+2 tresillo pulse (0.0, 0.75, 1.5, 2.0, 2.75, 3.5). "
            "Leave clear call-and-response gaps between bars 1 and 2."
        ),
        chord_templates=(
            ("Cm7", "Bb6", "Abmaj7", "Gm7", "Cm7", "Bb6", "Fm9", "Gm7"),
            ("Cm9", "Fm7", "Cm9", "Gm7", "Abmaj7", "Bb6", "Cm9", "Gm7"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["Eb4", 0.0, 0.5, 86],
                    ["G4", 0.0, 0.5, 84],
                    ["Bb4", 0.0, 0.5, 82],
                    ["Eb4", 0.75, 0.5, 80],
                    ["G4", 0.75, 0.5, 78],
                    ["Eb4", 1.5, 0.75, 88],
                    ["G4", 1.5, 0.75, 84],
                ],
                "2": [
                    ["D4", 0.0, 0.5, 84],
                    ["F4", 0.0, 0.5, 82],
                    ["Bb4", 0.0, 0.5, 80],
                    ["D4", 2.75, 0.75, 86],
                    ["F4", 2.75, 0.75, 82],
                ],
            },
            "bass": {
                "1": [["C2", 0.0, 0.5, 98], ["C2", 0.75, 0.5, 90], ["G2", 2.75, 0.5, 94]],
                "2": [["Bb1", 0.0, 0.5, 96], ["F2", 1.5, 0.5, 88], ["G2", 3.25, 0.5, 92]],
            },
            "melody": {
                "1": [
                    ["G4", 0.0, 0.35, 86],
                    ["Bb4", 0.75, 0.35, 84],
                    ["C5", 1.5, 0.5, 90],
                    ["Eb5", 2.75, 0.5, 88],
                ],
                "2": [["C5", 0.5, 0.5, 82], ["Bb4", 1.5, 0.5, 80], ["G4", 2.5, 1.0, 78]],
            },
        },
    ),
    GenrePack(
        id="cinematic_ambient",
        label="Cinematic / Ambient",
        description="Lydian/Aeolian sustained swells, open fifths, spacious emotional motifs.",
        bpm_range=(64, 96),
        recommended_modes=("lydian", "minor", "major"),
        default_swing=0.0,
        default_swing_grid="16th",
        default_humanize=0.022,
        default_pocket_beats=0.0,
        chromatic_tolerance="strict",
        harmonic_rules=(
            "Favor open fifths, add9, sus2, and Lydian #11 swells. Use slow 2-bar harmonic rhythm "
            "so timbres breathe and evolve."
        ),
        rhythmic_rules=(
            "Long overlapping durations (2.0-4.0 beats) with soft dynamics (50-82). "
            "Avoid dense rhythmic chatter; place sparse bell/piano motif notes delicately."
        ),
        chord_templates=(
            ("Cadd9", "Cadd9", "D/C", "D/C", "Am9", "Fmaj7", "Gsus4", "Cadd9"),
            ("Cm9", "Abmaj7", "Ebsus2", "Bbadd9", "Fm9", "Abmaj7", "Gsus4", "Cm9"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [["C3", 0.0, 3.9, 64], ["G3", 0.0, 3.9, 62], ["D4", 0.0, 3.9, 60]],
                "2": [["F#4", 0.0, 3.9, 66], ["A4", 0.0, 3.9, 62], ["D5", 0.0, 3.9, 60]],
            },
            "bass": {
                "1": [["C2", 0.0, 3.9, 72]],
                "2": [["D2", 0.0, 3.9, 74]],
            },
            "melody": {
                "1": [["G4", 0.5, 1.5, 68], ["B4", 2.5, 1.25, 72]],
                "2": [["F#4", 0.5, 2.5, 74]],
            },
        },
    ),
    GenrePack(
        id="techno_acid",
        label="Techno / Acid",
        description="Hypnotic 16th Phrygian/minor ostinatos, accent stabs, relentless pulse.",
        bpm_range=(126, 145),
        recommended_modes=("phrygian", "minor", "pentatonic_minor"),
        default_swing=0.0,
        default_swing_grid="16th",
        default_humanize=0.004,
        default_pocket_beats=0.0,
        chromatic_tolerance="strict",
        harmonic_rules=(
            "Stay strictly modal (Phrygian b2 or minor root-octave-b7) within a tight 1-octave "
            "cell. Tension comes from rhythm and velocity accents, not lush chords."
        ),
        rhythmic_rules=(
            "Grid-locked 16th notes with dramatic velocity accents (55 vs 118) creating a hypnotic "
            "3-over-4 or 16th polymetric pulse. Stabs hit sparsely on off-beats."
        ),
        chord_templates=(
            ("Cm", "Cm", "Db", "Cm", "Cm", "Cm", "Db", "Bb"),
            ("Cm", "Cm", "Cm", "Cm", "Gm", "Gm", "Db", "Cm"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [["C4", 0.75, 0.25, 96], ["G4", 0.75, 0.25, 92], ["Db4", 2.5, 0.25, 94]],
                "2": [["C4", 1.5, 0.25, 90], ["G4", 1.5, 0.25, 88]],
            },
            "bass": {
                "1": [
                    ["C2", 0.0, 0.2, 114],
                    ["C2", 0.5, 0.2, 68],
                    ["C3", 0.75, 0.2, 118],
                    ["C2", 1.25, 0.2, 74],
                    ["Db2", 1.5, 0.2, 108],
                    ["C2", 2.0, 0.2, 112],
                    ["C2", 2.75, 0.2, 116],
                    ["Bb1", 3.5, 0.2, 96],
                ],
                "2": [
                    ["C2", 0.0, 0.2, 114],
                    ["C2", 0.75, 0.2, 112],
                    ["G2", 1.5, 0.2, 104],
                    ["C2", 2.0, 0.2, 110],
                    ["Db2", 2.75, 0.2, 116],
                    ["C2", 3.5, 0.2, 92],
                ],
            },
            "melody": {
                "1": [["C5", 0.25, 0.2, 88], ["Db5", 1.0, 0.2, 98], ["C5", 2.25, 0.2, 86]],
                "2": [["G4", 0.75, 0.2, 92], ["Db5", 2.5, 0.25, 102]],
            },
        },
    ),
    GenrePack(
        id="classic_trance",
        label="Classic Trance (Dutch)",
        description=(
            "Magik/Tranceport-era 136-140 BPM minor/sus4 swells, rolling 16th bass, soaring arps."
        ),
        bpm_range=(134, 140),
        recommended_modes=("minor", "dorian", "phrygian", "harmonic_minor"),
        default_swing=0.0,
        default_swing_grid="16th",
        default_humanize=0.004,
        default_pocket_beats=0.0,
        chromatic_tolerance="strict",
        bass_avoid_downbeat=True,
        harmonic_rules=(
            "Favor emotional minor progressions (i-VI-III-VII, i-VI-VII-i, i-iv-VI-V) with "
            "sus2, sus4, and add9 lifts (Cm, Abadd9, Eb, Bb, Fm7, Gsus4). Sustain harmonic "
            "tension across 1-2 bar blocks without dense jazz 9th/13th clutter."
        ),
        rhythmic_rules=(
            "Grid-locked straight 16ths with zero swing. Bass drives with off-beat 8ths "
            "(0.5, 1.5, 2.5, 3.5) or rolling 16th-note gallops and octave pops dodging beat 1.0; "
            "pads hold 1-2 bar swells while leads weave 16th arps and soaring anthem hooks."
        ),
        chord_templates=(
            ("Cm", "Ab", "Eb", "Bb", "Cm", "Abadd9", "Fm7", "Gsus4"),
            ("Cm9", "Abmaj7", "Bb6", "Cm", "Fm7", "Abadd9", "Ebsus2", "Gsus4"),
        ),
        few_shot_c_bars={
            "chords": {
                "1": [
                    ["C4", 0.0, 3.9, 78],
                    ["G4", 0.0, 3.9, 76],
                    ["D5", 0.0, 3.9, 72],
                    ["Eb5", 0.0, 3.9, 74],
                ],
                "2": [
                    ["Ab3", 0.0, 3.9, 78],
                    ["Eb4", 0.0, 3.9, 76],
                    ["Bb4", 0.0, 3.9, 74],
                    ["C5", 0.0, 3.9, 76],
                ],
            },
            "bass": {
                "1": [
                    ["C2", 0.25, 0.2, 84],
                    ["C2", 0.5, 0.22, 108],
                    ["C3", 0.75, 0.2, 96],
                    ["C2", 1.25, 0.2, 84],
                    ["C2", 1.5, 0.22, 108],
                    ["C3", 1.75, 0.2, 96],
                    ["C2", 2.25, 0.2, 86],
                    ["C2", 2.5, 0.22, 110],
                    ["C3", 2.75, 0.2, 96],
                    ["C2", 3.25, 0.2, 86],
                    ["C2", 3.5, 0.22, 108],
                    ["G2", 3.75, 0.2, 94],
                ],
                "2": [
                    ["Ab1", 0.25, 0.2, 84],
                    ["Ab1", 0.5, 0.22, 108],
                    ["Ab2", 0.75, 0.2, 96],
                    ["Ab1", 1.25, 0.2, 84],
                    ["Ab1", 1.5, 0.22, 108],
                    ["Ab2", 1.75, 0.2, 96],
                    ["Bb1", 2.25, 0.2, 86],
                    ["Bb1", 2.5, 0.22, 110],
                    ["Bb2", 2.75, 0.2, 98],
                    ["Bb1", 3.25, 0.2, 86],
                    ["Bb1", 3.5, 0.22, 108],
                    ["G2", 3.75, 0.2, 94],
                ],
            },
            "melody": {
                "1": [
                    ["C5", 0.0, 0.2, 88],
                    ["G4", 0.25, 0.2, 78],
                    ["Eb5", 0.5, 0.2, 94],
                    ["G4", 0.75, 0.2, 78],
                    ["D5", 1.0, 0.2, 90],
                    ["G4", 1.25, 0.2, 78],
                    ["Eb5", 1.5, 0.2, 96],
                    ["G4", 1.75, 0.2, 80],
                    ["C5", 2.0, 0.2, 88],
                    ["G4", 2.25, 0.2, 78],
                    ["Eb5", 2.5, 0.2, 94],
                    ["G4", 2.75, 0.2, 80],
                    ["F5", 3.0, 0.2, 96],
                    ["Eb5", 3.25, 0.2, 90],
                    ["D5", 3.5, 0.4, 92],
                ],
                "2": [
                    ["C5", 0.0, 1.25, 98],
                    ["Bb4", 1.5, 0.5, 88],
                    ["G4", 2.0, 1.25, 94],
                    ["Eb5", 3.5, 0.45, 96],
                ],
            },
        },
    ),
)


def _build_role_metrics_profile(
    role: MusicalRole,
    role_recipes: dict[MusicalRole, RoleRecipe],
    override: MetricsProfileOverride | None = None,
) -> GenreMetricsProfile:
    base = DEFAULT_ROLE_METRICS[role]
    ov = override or {}
    recipe = role_recipes.get(role)
    register_band = (
        recipe.register_hint.strip()
        if recipe is not None and recipe.register_hint.strip()
        else ov.get("register_band", base["register_band"])
    )
    return GenreMetricsProfile(
        notes_per_bar_range=ov.get("notes_per_bar_range", base["notes_per_bar_range"]),
        syncopation_range=ov.get("syncopation_range", base["syncopation_range"]),
        median_duration_range=ov.get("median_duration_range", base["median_duration_range"]),
        register_band=register_band,
    )


def _build_metrics_profiles(
    blueprint: GenreBlueprint,
    role_recipes: dict[MusicalRole, RoleRecipe],
) -> dict[MusicalRole, GenreMetricsProfile]:
    overrides = blueprint.get("metrics_overrides", {})
    return {
        role: _build_role_metrics_profile(role, role_recipes, overrides.get(role))
        for role in MUSICAL_ROLES
    }


def _attach_blueprint(pack: GenrePack) -> GenrePack:
    blueprint = GENRE_BLUEPRINTS[pack.id]
    role_recipes: dict[MusicalRole, RoleRecipe] = {
        role: RoleRecipe(**recipe_data) for role, recipe_data in blueprint["role_recipes"].items()
    }
    merged_few_shots: dict[str, BarTuples] = {
        **pack.few_shot_c_bars,
        **blueprint["extra_few_shots"],
    }
    metrics_profiles = _build_metrics_profiles(blueprint, role_recipes)
    return pack.model_copy(
        update={
            "avoid_rules": blueprint["avoid_rules"],
            "role_recipes": role_recipes,
            "metrics_profiles": metrics_profiles,
            "few_shot_c_bars": merged_few_shots,
        }
    )


GENRES: tuple[GenrePack, ...] = tuple(_attach_blueprint(pack) for pack in _BASE_GENRES)
GENRES_BY_ID: dict[str, GenrePack] = {genre.id: genre for genre in GENRES}

_MUSICAL_ROLES_MAP: dict[str, MusicalRole] = {role: role for role in MUSICAL_ROLES}

# Companion/spacing clauses describe *other* arrangement layers rather than the
# target track's own role (e.g. "Warm Rhodes chords leaving room for the bass").
_COMPANION_CLAUSE_RE = re.compile(
    r"(?<!-)\b(?:"
    r"over(?!-|\s+the\s+top\b|\s+(?:the\s+loop\b|bars?\b|(?:\d+|two|four|eight)[- ]bars?\b))"
    r"|under(?!-)"
    r"|above(?!-|\s+[A-G][#b]?[0-9]\b)"
    r"|below(?!-|\s+[A-G][#b]?[0-9]\b)"
    r"|behind(?!-)"
    r"|around(?!-|\s+(?:with\b|\d+\s*bpm\b|bar\s+\d))"
    r"|against(?!-)"
    r"|beneath(?!-)"
    r"|underneath(?!-)"
    r"|alongside(?!-)"
    r"|supporting(?!-)"
    r"|complementing(?!-)"
    r"|(?:inter)?lock(?:ing|ed)?(?:\s+\w+)?\s+(?:with|to)\b"
    r"|(?:(?:leaving|making|giving)\s+)?(?:space|room)\s+(?:for|to)\b"
    r")",
    re.IGNORECASE,
)
_LEADING_ADJECTIVE_COMPANION_RE = re.compile(
    r"^(?:supporting|complementing)\b(?!\s+(?:the|a|an|this|that|my|our|their|existing|other)\b)",
    re.IGNORECASE,
)
_CLAUSE_SEPARATOR_RE = re.compile(r"[,:;]")

# Order breaks exact same-start-position ties only (e.g. "chord bed" -> pad vs chords).
_ROLE_PROMPT_PATTERNS: tuple[tuple[MusicalRole, re.Pattern[str]], ...] = (
    (
        "arp",
        re.compile(
            r"\b(?:arps?|arpeggios?|arpeggiat(?:e|ed|ing|ions?|ors?)|"
            r"broken[- ]chords?|chord[- ]arps?|chord[- ]arpeggios?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "pad",
        re.compile(
            r"\b(?:pads?|chord[- ]beds?|chord[- ]pads?|swells?|drones?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "counter_melody",
        re.compile(
            r"\b(?:counter[-_ ]?melod(?:y|ies)|countermelod(?:y|ies)|"
            r"counter[-_ ]?lines?|harmony[-_ ]?lines?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "bass",
        re.compile(
            r"\b(?:sub[- ]?bass(?:es)?|bass(?:es|lines?)?|808s?|log[- ]?drums?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "melody",
        re.compile(
            r"\b(?:melod(?:y|ies)|top[- ]?lines?|toplines?|lead[- ]?lines?|leads?|hooks?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "chords",
        re.compile(r"\b(?:chords?|comping|voicings?|stabs?|skanks?|triads?)\b", re.IGNORECASE),
    ),
)
_MELODIC_ADJECTIVE_RE = re.compile(r"\bmelodic\b", re.IGNORECASE)


def _extract_subject_clause(clean_prompt: str) -> str:
    """Strip leading or trailing companion/spacing clauses to isolate the subject phrase."""
    search_start = 0
    if _LEADING_ADJECTIVE_COMPANION_RE.match(clean_prompt) is not None:
        search_start = len(clean_prompt.split(maxsplit=1)[0])

    match = _COMPANION_CLAUSE_RE.search(clean_prompt, pos=search_start)
    if match is None:
        return clean_prompt

    if match.start() == 0:
        separator = _CLAUSE_SEPARATOR_RE.search(clean_prompt, pos=match.end())
        if separator is None:
            return ""
        remainder = clean_prompt[separator.end() :].lstrip()
        trailing = _COMPANION_CLAUSE_RE.search(remainder)
        return remainder[: trailing.start()] if trailing is not None else remainder

    return clean_prompt[: match.start()]


def _match_role_in_clause(clause: str) -> MusicalRole | None:
    """Return the earliest-matching role keyword in a clause, breaking ties by specificity."""
    best_match: tuple[int, int, MusicalRole] | None = None
    for priority, (role, pattern) in enumerate(_ROLE_PROMPT_PATTERNS):
        match = pattern.search(clause)
        if match is None:
            continue
        candidate = (match.start(), priority, role)
        if best_match is None or candidate < best_match:
            best_match = candidate
    if best_match is not None:
        return best_match[2]
    if _MELODIC_ADJECTIVE_RE.search(clause) is not None:
        return "melody"
    return None


def resolve_musical_role(
    jev_role: str | None,
    prompt: str,
    instrument: InstrumentSpec | None,
) -> MusicalRole | None:
    """Resolve musical role via Jev classification, prompt keywords, then instrument fallback."""
    if jev_role is not None:
        normalized = jev_role.strip().lower()
        if normalized in _MUSICAL_ROLES_MAP:
            return _MUSICAL_ROLES_MAP[normalized]

    clean_prompt = prompt.strip()
    if clean_prompt:
        subject = _extract_subject_clause(clean_prompt)
        if subject.strip():
            matched_role = _match_role_in_clause(subject)
            if matched_role is not None:
                return matched_role

    if instrument is not None:
        return infer_role_from_instrument(instrument)
    return None


def get_genre(genre_id: str) -> GenrePack:
    """Look up a curated genre pack by ID, raising ValueError if unknown."""
    if genre_id not in GENRES_BY_ID:
        raise ValueError(f"Unknown genre: {genre_id!r}")
    return GENRES_BY_ID[genre_id]


def get_genre_metrics_profile(
    genre: GenrePack | None,
    role: MusicalRole | None,
) -> GenreMetricsProfile | None:
    """Return the numeric metrics profile for `(genre, role)`, or `None` if unset."""
    if genre is None or role is None:
        return None
    cached = genre.metrics_profiles.get(role)
    if cached is not None:
        return cached
    if role not in DEFAULT_ROLE_METRICS:
        return None
    blueprint = GENRE_BLUEPRINTS.get(genre.id)
    override = blueprint.get("metrics_overrides", {}).get(role) if blueprint is not None else None
    return _build_role_metrics_profile(role, genre.role_recipes, override)


def transpose_bars_from_c(bars: BarTuples, target_key_root: str) -> BarTuples:
    """Transpose C-rooted compact bar tuples into target_key_root."""
    semitones = root_semitone(target_key_root)
    if semitones > 6:
        semitones -= 12
    transposed: BarTuples = {}
    for bar_key, items in bars.items():
        new_items: list[list[str | float | int]] = []
        for item in items:
            pitch = str(item[0])
            new_pitch = transpose_pitch_name(pitch, semitones) if semitones != 0 else pitch
            new_items.append([new_pitch, item[1], item[2], item[3]])
        transposed[bar_key] = new_items
    return transposed


def format_few_shot_example(genre: GenrePack, target_key_root: str, role: str | None) -> str:
    """Return a compact 2-bar transposed example tailored to the track's musical role."""
    role_bucket = "chords"
    if role == "bass":
        role_bucket = "bass"
    elif role == "arp":
        role_bucket = "arp"
    elif role == "pad":
        role_bucket = "pad"
    elif role in {"melody", "counter_melody"}:
        role_bucket = "melody"
    bars = genre.few_shot_c_bars.get(role_bucket) or genre.few_shot_c_bars["chords"]
    transposed = transpose_bars_from_c(bars, target_key_root)
    return json.dumps(transposed, separators=(",", ":"))


def _transpose_chord_symbol(symbol: str, semitones: int) -> str:
    if semitones == 0:
        return symbol
    try:
        chord = Chord(symbol)
        chord.transpose(semitones)
        return chord.chord
    except ValueError:
        return symbol


def suggest_chord_progression(
    genre_id: str,
    key_root: str,
    key_mode: KeyMode,
    variation: int = 0,
    bars: int = 4,
) -> tuple[list[str], str]:
    """Generate a 4-bar or 8-bar chord progression for the requested genre and key."""
    resolved_genre_id = genre_id if genre_id in GENRES_BY_ID else "lofi_neosoul"
    pack = GENRES_BY_ID[resolved_genre_id]
    if bars == 4:
        halves = [half for tmpl in pack.chord_templates for half in (tmpl[:4], tmpl[4:8])]
        template = halves[variation % len(halves)]
    else:
        template = pack.chord_templates[variation % len(pack.chord_templates)]
    semitones = root_semitone(key_root)
    chords = [_transpose_chord_symbol(symbol, semitones) for symbol in template[:bars]]

    # If user picked major but template bar 1 starts minor (or vice versa), adapt bar 1 cleanly
    # only when major/minor contrast is clear; keep modal color progressions intact otherwise.
    if key_mode == "major" and chords[0] == f"{key_root}m":
        chords[0] = key_root
    return chords, resolved_genre_id


def _describe_single_chord_tones(symbol: str) -> str:
    try:
        tones = [str(tone) for tone in Chord(symbol).components(visible=True)]
        return f"{symbol} ({', '.join(tones)})"
    except ValueError:
        return symbol


def describe_chord_tones(chords: list[str], bars: int = 8) -> list[str]:
    """Resolve chord symbols (including 'A | B' half-bar splits) into pitch-class lists."""
    descriptions: list[str] = []
    for raw in chords[:bars]:
        segments = parse_bar_chords(raw)
        if not segments:
            descriptions.append("")
            continue
        descriptions.append(
            " | ".join(_describe_single_chord_tones(seg.symbol) for seg in segments)
        )
    return descriptions


def expand_chords_for_bars(chords: list[str], bars: int = 4) -> list[str]:
    """Return a chord list sized to `bars`, mirroring bars 1-4 into blank bars 5-8 when needed."""
    padded = [chords[idx].strip() if idx < len(chords) else "" for idx in range(bars)]
    if bars == 8 and any(padded[:4]):
        for idx in range(4, 8):
            if not padded[idx] and padded[idx - 4]:
                padded[idx] = padded[idx - 4]
    return padded


def format_chord_chart_for_prompt(
    chords: list[str],
    bars: int = 4,
    inferred: bool = False,
) -> str:
    """Format a 4-bar or 8-bar chord chart with pychord tones for prompt conditioning."""
    if not any(symbol.strip() for symbol in chords[:bars]):
        return ""
    sliced = chords[:4] if bars == 4 else expand_chords_for_bars(chords, bars=bars)
    described = describe_chord_tones(sliced, bars=bars)
    lines = [f"Bar {idx}: {text or '(free)'}" for idx, text in enumerate(described, start=1)]
    header = (
        f"Inferred {bars}-bar Chord Chart from existing tracks "
        "(stay locked to these implied chords and guide tones):"
        if inferred
        else f"Shared {bars}-bar Chord Chart (stay locked to these chords and guide tones):"
    )
    return f"{header}\n" + "\n".join(lines)
