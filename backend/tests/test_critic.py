from helpers import make_note, make_track

from bar1_backend.catalog import INSTRUMENTS_BY_ID
from bar1_backend.critic import (
    clamp_track_violations,
    critique_track,
    score_genre_fit,
    score_melodic_craft,
)
from bar1_backend.genres import get_genre
from bar1_backend.reference_starters import STARTER_SPECS
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.theory import midi_to_pitch, parse_octave_range, pitch_to_midi, tile_notes_to_bars


def _note(
    pitch: str,
    start_beat: float,
    duration_beats: float = 0.5,
    velocity: int = 84,
) -> NoteEvent:
    return make_note(pitch, start_beat, duration_beats=duration_beats, velocity=velocity)


def _track(
    notes: list[NoteEvent],
    instrument_id: str = "electric_piano_1",
    bars: int = 4,
    track_id: str = "t1",
    name: str = "Test Track",
) -> TrackData:
    return make_track(
        notes,
        track_id=track_id,
        name=name,
        instrument_id=instrument_id,
        bars=bars,  # type: ignore[arg-type]
    )


def test_octave_range_flags_out_of_range_and_clamps_by_octaves() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]  # E1-G3 -> 28..55
    settings = LoopSettings(key_root="C", key_mode="major", bars=4)
    track = _track(
        [
            _note("E4", 0.0, 1.0),  # 64 -> outside [28, 55], shifts -12 to E3 (52)
            _note("G2", 4.0, 1.0),
            _note("C2", 8.0, 1.0),
            _note("C1", 12.0, 1.0),  # 24 -> outside [28, 55], shifts +12 to C2 (36)
        ],
        instrument_id="electric_bass_finger",
    )

    report = critique_track(track, settings, bass_inst, existing_tracks=[], role="bass")
    assert [issue.category for issue in report.hard_issues] == ["octave_range", "octave_range"]
    assert [issue.bar for issue in report.hard_issues] == [1, 4]

    clamped, count = clamp_track_violations(track, settings, bass_inst, role="bass")
    assert count == 2
    assert clamped.notes[0].midi == 52
    assert clamped.notes[0].pitch == "E3"
    assert clamped.notes[0].midi % 12 == pitch_to_midi("E4") % 12
    assert clamped.notes[3].midi == 36
    assert clamped.notes[3].pitch == "C2"
    assert all(28 <= note.midi <= 55 for note in clamped.notes)

    recheck = critique_track(clamped, settings, bass_inst, existing_tracks=[], role="bass")
    assert recheck.hard_issues == []


def test_bass_chord_clash_early_beat_vs_chord_tone_inversion() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm", "Cm", "Cm", "Cm"])

    # D2 (in C minor scale, NOT in Cm chord tones) at beat 0.0 triggers HARD chord_clash -> C2.
    clashing = _track(
        [
            _note("D2", 0.0, 1.0),
            _note("Eb2", 4.0, 1.0),  # valid chord-tone 3rd over Cm
            _note("G2", 8.0, 1.0),
            _note("C2", 12.0, 1.0),
        ],
        instrument_id="electric_bass_finger",
    )
    report = critique_track(clashing, settings, bass_inst, existing_tracks=[], role="bass")
    assert len(report.hard_issues) == 1
    assert report.hard_issues[0].category == "chord_clash"
    assert report.hard_issues[0].bar == 1

    clamped, count = clamp_track_violations(clashing, settings, bass_inst, role="bass")
    assert count == 1
    assert clamped.notes[0].pitch == "C2"
    assert clamped.notes[0].midi == pitch_to_midi("C2")
    assert clamped.notes[1].pitch == "Eb2"  # untouched

    recheck = critique_track(clamped, settings, bass_inst, existing_tracks=[], role="bass")
    assert recheck.hard_issues == []

    # Reggae dub bar-2 style Eb2 at beat 1.0 over Cm passes cleanly with 0 hard issues.
    reggae_bass = _track(
        [
            _note("C2", 0.0, 0.75),
            _note("Eb2", 5.0, 0.75),  # bar 2 beat 1.0 -> inside [0.0, 1.5), chord tone of Cm
            _note("C2", 8.0, 0.75),
            _note("G1", 13.0, 0.75),  # bar 4 beat 1.0 -> chord tone of Cm
        ],
        instrument_id="electric_bass_finger",
    )
    reggae_report = critique_track(
        reggae_bass, settings, bass_inst, existing_tracks=[], genre=get_genre("reggae_dub")
    )
    assert reggae_report.hard_issues == []


def test_scale_clash_strict_tier_and_excess_clamping() -> None:
    keys_inst = INSTRUMENTS_BY_ID["electric_piano_1"]
    strict_genre = get_genre("synthwave")
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4)

    # Sustained (>= 0.5) out-of-scale note on weak beat -> HARD.
    sustained = _track(
        [
            _note("C4", 0.0, 0.5),
            _note("F#4", 1.5, 0.5),
            _note("G4", 4.0, 0.5),
            _note("Eb4", 8.0, 0.5),
            _note("Bb4", 12.0, 0.5),
        ]
    )
    rep_sustained = critique_track(sustained, settings, keys_inst, [], genre=strict_genre)
    assert any(i.category == "scale_clash" and i.bar == 1 for i in rep_sustained.hard_issues)

    # Strong-beat (1.0) brief out-of-scale note -> HARD.
    strong_beat = _track(
        [
            _note("C4", 0.0, 0.5),
            _note("F#4", 1.0, 0.25),
            _note("G4", 2.0, 0.5),
            _note("Eb4", 4.0, 0.5),
            _note("Bb4", 8.0, 0.5),
            _note("C5", 12.0, 0.5),
        ]
    )
    rep_strong = critique_track(strong_beat, settings, keys_inst, [], genre=strict_genre)
    assert any(i.category == "scale_clash" and i.bar == 1 for i in rep_strong.hard_issues)

    # 1 brief weak-beat passing tone out of 8 notes (12.5% <= 15%) -> SOFT only, untouched by clamp.
    within_allowance = _track(
        [
            _note("C4", 0.0, 0.5),
            _note("F#4", 0.5, 0.25),  # brief weak-beat passing tone
            _note("G4", 1.0, 0.5),
            _note("Eb4", 4.0, 0.5),
            _note("F4", 5.0, 0.5),
            _note("G4", 8.0, 0.5),
            _note("Bb4", 12.0, 0.5),
            _note("C5", 14.0, 0.5),
        ]
    )
    rep_soft = critique_track(within_allowance, settings, keys_inst, [], genre=strict_genre)
    assert rep_soft.hard_issues == []
    assert any(i.category == "scale_clash" for i in rep_soft.soft_issues)
    untouched, count = clamp_track_violations(
        within_allowance, settings, keys_inst, genre=strict_genre
    )
    assert count == 0
    assert untouched.notes == within_allowance.notes

    # 2 brief weak-beat passing tones out of 8 notes (25% > 15%) -> HARD; clamp keeps 1, snaps 1.
    over_allowance = _track(
        [
            _note("C4", 0.0, 0.5),
            _note("F#4", 0.5, 0.25),
            _note("G4", 1.0, 0.5),
            _note("Eb4", 4.0, 0.5),
            _note("E4", 5.5, 0.25),  # 2nd brief weak-beat out-of-scale note
            _note("G4", 8.0, 0.5),
            _note("Bb4", 12.0, 0.5),
            _note("C5", 14.0, 0.5),
        ]
    )
    rep_over = critique_track(over_allowance, settings, keys_inst, [], genre=strict_genre)
    assert any(i.category == "scale_clash" for i in rep_over.hard_issues)

    clamped_over, clamp_count = clamp_track_violations(
        over_allowance, settings, keys_inst, genre=strict_genre
    )
    assert clamp_count == 1
    out_of_scale_remaining = [
        n for n in clamped_over.notes if n.midi % 12 not in {0, 2, 3, 5, 7, 8, 10}
    ]
    assert len(out_of_scale_remaining) == 1
    assert (
        critique_track(clamped_over, settings, keys_inst, [], genre=strict_genre).hard_issues == []
    )


def test_scale_clash_moderate_and_chromatic_tiers_and_borrowed_chords() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    moderate_genre = get_genre("deep_house")
    chromatic_genre = get_genre("jazz_swing")
    c_minor = LoopSettings(key_root="C", key_mode="minor", bars=4)

    # Moderate: sustained (>= 0.75) clash is HARD even in a 12-note track (8.3% < 10%).
    mod_sustained = _track(
        [
            _note("C4", 0.0, 0.5),
            _note("F#4", 1.5, 0.75),
            _note("G4", 2.5, 0.5),
            *[_note("Eb4", 4.0 + i, 0.5) for i in range(4)],
            *[_note("G4", 8.0 + i, 0.5) for i in range(4)],
            _note("C5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )
    assert any(
        i.category == "scale_clash"
        for i in critique_track(
            mod_sustained, c_minor, lead_inst, [], genre=moderate_genre
        ).hard_issues
    )

    # Moderate: downbeat (0.0 or 2.0) brief clash is HARD even in a 12-note track.
    mod_downbeat = _track(
        [
            _note("C4", 0.0, 0.5),
            _note("F#4", 2.0, 0.25),
            _note("G4", 3.0, 0.5),
            *[_note("Eb4", 4.0 + i, 0.5) for i in range(4)],
            *[_note("G4", 8.0 + i, 0.5) for i in range(4)],
            _note("C5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )
    assert any(
        i.category == "scale_clash"
        for i in critique_track(
            mod_downbeat, c_minor, lead_inst, [], genre=moderate_genre
        ).hard_issues
    )

    # Moderate: 1 brief non-downbeat passing tone in 10 notes (10% <= 10%) -> SOFT only.
    mod_soft = _track(
        [
            _note("C4", 0.0, 0.5),
            _note("F#4", 1.5, 0.25),
            _note("G4", 2.0, 0.5),
            _note("Bb4", 3.0, 0.5),
            _note("Eb4", 4.0, 0.5),
            _note("F4", 5.0, 0.5),
            _note("G4", 6.0, 0.5),
            _note("C5", 8.0, 0.5),
            _note("Bb4", 10.0, 0.5),
            _note("G4", 12.0, 0.5),
        ],
        instrument_id="lead_2_sawtooth",
    )
    rep_mod_soft = critique_track(mod_soft, c_minor, lead_inst, [], genre=moderate_genre)
    assert rep_mod_soft.hard_issues == []
    assert any(i.category == "scale_clash" for i in rep_mod_soft.soft_issues)

    # Chromatic: brief (<0.75) and resolving (>=1.0 -> +1 semitone) approach notes pass cleanly.
    c_major = LoopSettings(key_root="C", key_mode="major", bars=4)
    chrom_ok = _track(
        [
            _note("C4", 0.0, 1.0),
            _note("F#4", 1.0, 0.5),  # brief < 0.75
            _note("G4", 1.5, 1.0),
            _note("Ab4", 4.0, 1.0),  # >= 1.0, resolves -1 semitone to G4
            _note("G4", 5.0, 1.0),
            _note("E4", 8.0, 1.0),
            _note("D4", 10.0, 1.0),
            _note("C4", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )
    rep_chrom_ok = critique_track(chrom_ok, c_major, lead_inst, [], genre=chromatic_genre)
    assert rep_chrom_ok.hard_issues == []

    # Chromatic: sustained (>= 1.0) non-resolving note -> HARD.
    chrom_bad = _track(
        [
            _note("F#4", 0.0, 1.5),  # jumps to C4 (6 semitones) -> non-resolving
            _note("C4", 2.0, 1.0),
            _note("D4", 4.0, 1.0),
            _note("E4", 6.0, 1.0),
            _note("G4", 8.0, 1.0),
            _note("A4", 10.0, 1.0),
            _note("B4", 12.0, 1.0),
            _note("C5", 14.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )
    assert any(
        i.category == "scale_clash"
        for i in critique_track(
            chrom_bad, c_major, lead_inst, [], genre=chromatic_genre
        ).hard_issues
    )

    # Chromatic: >25% out-of-set brief notes (3/8 = 37.5%) -> HARD.
    chrom_excess = _track(
        [
            _note("C#4", 0.5, 0.25),
            _note("D4", 1.0, 0.5),
            _note("Eb4", 2.5, 0.25),
            _note("E4", 3.0, 0.5),
            _note("F#4", 4.5, 0.25),
            _note("G4", 5.0, 0.5),
            _note("A4", 8.0, 1.0),
            _note("C5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )
    assert any(
        i.category == "scale_clash"
        for i in critique_track(
            chrom_excess, c_major, lead_inst, [], genre=chromatic_genre
        ).hard_issues
    )

    # Borrowed/altered chart chords (G7alt, Dbmaj7, EbMaj7) are allowed in their bar even in strict!
    strict_genre = get_genre("synthwave")
    borrowed_settings = LoopSettings(
        key_root="C",
        key_mode="minor",
        bars=4,
        chords=["Cm", "G7alt", "Dbmaj7", "EbMaj7"],
    )
    borrowed_track = _track(
        [
            _note("Eb4", 0.0, 2.0),  # Cm
            _note("B4", 4.0, 2.0),  # B is M3 of G7alt
            _note("Db4", 8.0, 2.0),  # Db is root of Dbmaj7
            _note("D4", 12.0, 2.0),  # D is M7 of EbMaj7
        ],
        instrument_id="lead_2_sawtooth",
    )
    assert (
        critique_track(
            borrowed_track, borrowed_settings, lead_inst, [], genre=strict_genre
        ).hard_issues
        == []
    )


def test_bass_polyphony_triggers_hard_and_clamps_to_root_or_lowest_valid() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm", "Fm", "Cm", "G"])
    track = _track(
        [
            # Bar 1: G2 (lowest) collides with C3 (chord root of Cm) within 0.03 beats -> keep C3!
            _note("G2", 0.0, 1.0),
            _note("C3", 0.03, 1.0),
            # Bar 2: Ab2 and C3 (valid chord tones of Fm, no F present) -> keep lowest Ab2.
            _note("Ab2", 4.0, 1.0),
            _note("C3", 4.0, 1.0),
            _note("C2", 8.0, 1.0),
            _note("G2", 12.0, 1.0),
        ],
        instrument_id="electric_bass_finger",
    )

    report = critique_track(track, settings, bass_inst, [], role="bass")
    poly_issues = [i for i in report.hard_issues if i.category == "bass_polyphony"]
    assert {i.bar for i in poly_issues} == {1, 2}

    clamped, count = clamp_track_violations(track, settings, bass_inst, role="bass")
    assert count == 2
    assert [(n.pitch, round(n.start_beat, 2)) for n in clamped.notes] == [
        ("C3", 0.03),
        ("Ab2", 4.0),
        ("C2", 8.0),
        ("G2", 12.0),
    ]
    assert critique_track(clamped, settings, bass_inst, [], role="bass").hard_issues == []


def test_bass_polyphony_rolled_cluster_prevents_residual_collision() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm", "Cm", "Cm", "Cm"])
    rolled = _track(
        [
            # Rolled spread 0.00..0.06 where 0.04 is chord root C2 and 0.06 is Bb2.
            _note("G2", 0.00, 1.0),
            _note("Eb2", 0.02, 1.0),
            _note("C2", 0.04, 1.0),
            _note("Bb2", 0.06, 1.0),
            _note("C2", 4.0, 1.0),
            _note("G2", 8.0, 1.0),
            _note("C2", 12.0, 1.0),
        ],
        instrument_id="electric_bass_finger",
    )

    clamped, count = clamp_track_violations(rolled, settings, bass_inst, role="bass")
    assert count == 3
    assert [(n.pitch, round(n.start_beat, 2)) for n in clamped.notes] == [
        ("C2", 0.04),
        ("C2", 4.0),
        ("G2", 8.0),
        ("C2", 12.0),
    ]
    recheck = critique_track(clamped, settings, bass_inst, [], role="bass")
    assert [i for i in recheck.hard_issues if i.category == "bass_polyphony"] == []
    assert recheck.hard_issues == []


def test_genre_rhythm_rules_and_sparse_fixture_exemption() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    keys_inst = INSTRUMENTS_BY_ID["electric_piano_1"]
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4)

    # classic_trance bass hitting beat 0.0 in 3/4 active bars (75% > 60%) -> HARD genre_rhythm.
    trance = get_genre("classic_trance")
    trance_downbeat_bass = _track(
        [
            _note("C2", 0.0, 0.5),
            _note("C2", 4.0, 0.5),
            _note("C2", 8.0, 0.5),
            _note("C2", 12.5, 0.5),
        ],
        instrument_id="electric_bass_finger",
    )
    trance_rep = critique_track(trance_downbeat_bass, settings, bass_inst, [], genre=trance)
    assert any(i.category == "genre_rhythm" for i in trance_rep.hard_issues)

    # Sparse fixture (<4 notes) must NOT trigger genre_rhythm.
    sparse_bass = _track(
        [_note("C2", 0.0, 1.0), _note("G2", 4.0, 1.0)],
        instrument_id="electric_bass_finger",
    )
    assert critique_track(sparse_bass, settings, bass_inst, [], genre=trance).hard_issues == []

    # reggae_dub chords hitting downbeats trigger HARD genre_rhythm for role="chords" and role=None.
    reggae = get_genre("reggae_dub")
    reggae_downbeat_chords = _track(
        [
            _note("C4", 0.0, 0.5),
            _note("Eb4", 0.0, 0.5),
            _note("G4", 0.0, 0.5),
            _note("C4", 2.0, 0.5),
            _note("Eb4", 2.0, 0.5),
            _note("G4", 2.0, 0.5),
        ],
        instrument_id="electric_piano_1",
    )
    rep_role_chords = critique_track(
        reggae_downbeat_chords, settings, keys_inst, [], genre=reggae, role="chords"
    )
    assert any(i.category == "genre_rhythm" for i in rep_role_chords.hard_issues)

    rep_role_none = critique_track(
        reggae_downbeat_chords, settings, keys_inst, [], genre=reggae, role=None
    )
    assert any(i.category == "genre_rhythm" for i in rep_role_none.hard_issues)

    # Single-note lead melody on downbeats in reggae_dub (role=None, <2 chord onset groups) passes.
    reggae_melody = _track(
        [
            _note("C5", 0.0, 0.5),
            _note("Eb5", 1.0, 0.5),
            _note("G5", 2.0, 0.5),
            _note("C5", 3.0, 0.5),
        ],
        instrument_id="lead_2_sawtooth",
    )
    assert (
        critique_track(reggae_melody, settings, lead_inst, [], genre=reggae, role=None).hard_issues
        == []
    )


def test_register_masking_and_sparse_bars_are_soft_only_and_score_ordering() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4)

    existing_keys = _track(
        [
            _note("C4", 0.0, 2.0),
            _note("Eb4", 4.0, 2.0),
            _note("G4", 8.0, 2.0),
            _note("Bb4", 12.0, 2.0),
        ],
        instrument_id="electric_piano_1",
        track_id="keys",
        name="Rhodes",
    )
    existing_bass = _track(
        [_note("C2", 0.0, 2.0), _note("G2", 4.0, 2.0)],
        instrument_id="electric_bass_finger",
        track_id="bass",
        name="Bass",
    )

    # 5/8 notes (62.5%: > 60% soft masking, <= 65% hard crowding) overlap within +/-3 semitones
    # without minor-2nd rubs against existing_keys.
    masked_lead = _track(
        [
            _note("D4", 0.5, 1.0),  # +2 semitones over C4 (0..2)
            _note("C6", 2.5, 0.5),  # clear of C4
            _note("F4", 4.5, 1.0),  # +2 semitones over Eb4 (4..6)
            _note("C6", 6.5, 0.5),  # clear of Eb4
            _note("Bb4", 8.5, 0.5),  # +3 semitones over G4 (8..10)
            _note("F4", 9.0, 0.5),  # -2 semitones under G4 (8..10)
            _note("C5", 12.5, 1.0),  # +2 semitones over Bb4 (12..14)
            _note("C6", 14.5, 0.5),  # far from Bb4
        ],
        instrument_id="lead_2_sawtooth",
    )
    clean_lead = _track(
        [
            _note("C5", 0.0, 1.0),
            _note("Eb5", 4.0, 1.0),
            _note("G5", 8.0, 1.0),
            _note("Bb5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )
    sparse_lead = _track([_note("C5", 0.0, 1.0)], instrument_id="lead_2_sawtooth")
    hard_lead = _track(
        [
            _note("C3", 0.0, 1.0),  # octave_range hard issue (lead is C4-C6)
            _note("Eb5", 4.0, 1.0),
            _note("G5", 8.0, 1.0),
            _note("Bb5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )

    rep_clean = critique_track(clean_lead, settings, lead_inst, [existing_keys, existing_bass])
    rep_masked = critique_track(masked_lead, settings, lead_inst, [existing_keys, existing_bass])
    rep_sparse = critique_track(sparse_lead, settings, lead_inst, [existing_bass])
    rep_hard = critique_track(hard_lead, settings, lead_inst, [existing_bass])

    assert rep_clean.hard_issues == []
    assert rep_clean.soft_issues == []
    assert rep_clean.score == 1.0

    assert rep_masked.hard_issues == []
    assert any(i.category == "register_masking" for i in rep_masked.soft_issues)
    assert rep_sparse.hard_issues == []
    assert any(i.category == "sparse_bars" for i in rep_sparse.soft_issues)

    assert 0.0 <= rep_hard.score < rep_masked.score < rep_clean.score <= 1.0
    assert rep_hard.score < rep_sparse.score < rep_clean.score
    assert any("Rhodes" in issue.message for issue in rep_masked.soft_issues)
    assert any("Bar 1" in issue.message for issue in rep_hard.hard_issues)


def test_check_bar_range_5_to_8_preserves_bars_1_to_4_verbatim() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=8, chords=["Cm"] * 4)

    # Bars 1..4 intentionally contain out-of-range, out-of-scale, polyphony, and chord clash!
    bars_1_to_4 = [
        _note("E4", 0.0, 1.0),  # out of range & chord clash
        _note("F#4", 0.02, 1.0),  # polyphony & out of scale
        _note("D2", 4.0, 1.0),  # chord clash
    ]
    clean_5_to_8 = [
        _note("C2", 16.0, 1.0),
        _note("Eb2", 20.0, 1.0),
        _note("G2", 24.0, 1.0),
        _note("C2", 28.0, 1.0),
    ]
    track_clean_ext = _track(
        bars_1_to_4 + clean_5_to_8, instrument_id="electric_bass_finger", bars=8
    )
    rep_clean = critique_track(
        track_clean_ext, settings, bass_inst, [], role="bass", check_bar_range=(5, 8)
    )
    assert rep_clean.hard_issues == []

    # Now introduce violations in bars 5..8 and verify bars 1..4 stay verbatim after clamping.
    dirty_5_to_8 = [
        _note("Eb4", 16.0, 1.0),  # bar 5: out of range (valid Cm 3rd) -> Eb3 (51)
        _note("D2", 20.0, 1.0),  # bar 6: chord clash over Cm -> C2 (36)
        _note("G2", 24.0, 1.0),
        _note("C2", 28.0, 1.0),
    ]
    track_dirty_ext = _track(
        bars_1_to_4 + dirty_5_to_8, instrument_id="electric_bass_finger", bars=8
    )
    rep_dirty = critique_track(
        track_dirty_ext, settings, bass_inst, [], role="bass", check_bar_range=(5, 8)
    )
    assert {i.bar for i in rep_dirty.hard_issues} == {5, 6}

    clamped, count = clamp_track_violations(
        track_dirty_ext, settings, bass_inst, role="bass", check_bar_range=(5, 8)
    )
    assert count == 2
    assert [n for n in clamped.notes if n.start_beat < 16.0] == bars_1_to_4
    ext_notes = [n for n in clamped.notes if n.start_beat >= 16.0]
    assert ext_notes[0].midi == pitch_to_midi("Eb3")
    assert ext_notes[1].pitch == "C2"
    assert (
        critique_track(
            clamped, settings, bass_inst, [], role="bass", check_bar_range=(5, 8)
        ).hard_issues
        == []
    )


def test_clamp_deduplicates_snapped_collisions_and_sorts() -> None:
    keys_inst = INSTRUMENTS_BY_ID["electric_piano_1"]
    strict_genre = get_genre("synthwave")
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm", "Cm", "Cm", "Cm"])
    track = _track(
        [
            _note("G4", 0.0, 1.0),
            _note("E4", 0.0, 1.0),  # snaps to Eb4, colliding with existing Eb4 at 0.0
            _note("Eb4", 0.0, 1.0, velocity=96),
            _note("C4", 4.0, 1.0),
            _note("G4", 8.0, 1.0),
            _note("C4", 12.0, 1.0),
        ]
    )
    clamped, count = clamp_track_violations(track, settings, keys_inst, genre=strict_genre)
    assert count >= 1
    beat_zero = [n for n in clamped.notes if n.start_beat == 0.0]
    assert [(n.pitch, n.midi) for n in beat_zero] == [("Eb4", 63), ("G4", 67)]
    assert clamped.notes == sorted(clamped.notes, key=lambda n: (n.start_beat, n.midi))


def test_edge_cases_empty_tracks_slash_chords_polyphony_tiers_and_extreme_score() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    c_minor = LoopSettings(key_root="C", key_mode="minor", bars=4)

    # Empty track: no hard issues, sparse_bars soft only, clamp returns untouched.
    empty = _track([], instrument_id="electric_bass_finger")
    empty_rep = critique_track(empty, c_minor, bass_inst, [])
    assert empty_rep.hard_issues == []
    assert [i.category for i in empty_rep.soft_issues] == ["sparse_bars"]
    assert clamp_track_violations(empty, c_minor, bass_inst) == (empty, 0)

    # Empty checked range (bars 5..8 empty on 8-bar track) returns untouched.
    only_bar1 = _track([_note("C2", 0.0, 1.0)], instrument_id="electric_bass_finger", bars=8)
    assert clamp_track_violations(only_bar1, c_minor, bass_inst, check_bar_range=(5, 8)) == (
        only_bar1,
        0,
    )

    # Slash chord D/C on bass: E2 at 0.0 clashes -> snaps to C2 (slash bass); beat 2.0 allowed.
    slash_settings = LoopSettings(
        key_root="C", key_mode="major", bars=4, chords=["D/C", "D/C", "D/C", "D/C"]
    )
    slash_bass = _track(
        [
            _note("E2", 0.0, 1.0),  # clashes with D/C -> clamps to C2
            _note("E2", 6.0, 1.0),  # bar 2 beat 2.0 (outside [0.0, 1.5)) -> allowed
            _note("C2", 8.0, 1.0),
            _note("D2", 12.0, 1.0),
        ],
        instrument_id="electric_bass_finger",
    )
    clamped_slash, slash_count = clamp_track_violations(slash_bass, slash_settings, bass_inst)
    assert slash_count == 1
    assert clamped_slash.notes[0].pitch == "C2"

    # Bass polyphony fallback tiers when no chord tone exists: scale tone beats out-of-scale tone.
    poly_tiers = _track(
        [
            _note("F#2", 0.0, 1.0),  # out of C minor scale
            _note("D2", 0.0, 1.0),  # in C minor scale (tier 2) -> wins over F#2 (tier 3)
            _note("C2", 4.0, 1.0),
            _note("G2", 8.0, 1.0),
            _note("C2", 12.0, 1.0),
        ],
        instrument_id="electric_bass_finger",
    )
    clamped_poly, poly_count = clamp_track_violations(poly_tiers, c_minor, bass_inst)
    assert poly_count == 1
    assert clamped_poly.notes[0].pitch == "D2"

    # Chromatic gap > 1.0 beat does NOT count as resolving even if +-1 semitone.
    chromatic_genre = get_genre("jazz_swing")
    c_major = LoopSettings(key_root="C", key_mode="major", bars=4)
    delayed_gap = _track(
        [
            _note("F#4", 0.0, 1.0),  # ends at 1.0, next note at 2.5 (gap 1.5 > 1.0)
            _note("F#4", 0.0, 0.5),  # simultaneous onset ignored by resolution scan
            _note("G4", 2.5, 1.0),
            _note("C5", 4.0, 1.0),
            _note("E5", 8.0, 1.0),
            _note("G4", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )
    rep_gap = critique_track(delayed_gap, c_major, lead_inst, [], genre=chromatic_genre)
    assert any(i.category == "scale_clash" and i.bar == 1 for i in rep_gap.hard_issues)

    # Extreme multi-bar hard violations compress score cleanly within [0.0, 1.0].
    extreme_settings = LoopSettings(key_root="C", key_mode="minor", bars=8, genre="synthwave")
    extreme = _track(
        [
            _note("E3", bar_idx * 4.0, 1.0)
            for bar_idx in range(8)  # 8 bars x (octave_range + scale_clash) = 16 hard issues
        ],
        instrument_id="lead_2_sawtooth",
        bars=8,
    )
    rep_extreme = critique_track(
        extreme, extreme_settings, lead_inst, [], genre=get_genre("synthwave")
    )
    assert len(rep_extreme.hard_issues) >= 8
    assert 0.0 <= rep_extreme.score <= 1.0


def test_score_melodic_craft_prefers_singable_phrasing_over_monotone_and_giant_leaps() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    settings = LoopSettings(
        key_root="A",
        key_mode="minor",
        bars=4,
        chords=["Am7", "Fmaj7", "Dm7", "Em7"],
    )

    singable = _track(
        [
            # Bar 1 (Am7): stepwise/3rd lyric phrase with dynamic contour & rest
            _note("C5", 0.0, 0.75, 92),
            _note("D5", 0.75, 0.5, 84),
            _note("E5", 1.5, 1.0, 98),
            _note("C5", 3.0, 0.75, 80),
            # Bar 2 (Fmaj7)
            _note("A4", 4.0, 0.75, 90),
            _note("C5", 5.0, 0.5, 86),
            _note("E5", 6.0, 1.25, 100),
            # Bar 3 (Dm7)
            _note("F5", 8.0, 0.5, 96),
            _note("D5", 8.5, 0.5, 84),
            _note("A4", 9.5, 1.0, 88),
            _note("C5", 11.0, 0.75, 82),
            # Bar 4 (Em7): turnaround resolving cleanly
            _note("B4", 12.0, 1.0, 94),
            _note("G4", 13.0, 0.5, 80),
            _note("E4", 14.0, 1.5, 76),
        ],
        instrument_id="lead_2_sawtooth",
    )

    monotone = _track(
        [
            _note("A4", bar_idx * 4.0 + beat, 0.5, 80)
            for bar_idx in range(4)
            for beat in (0.0, 0.5, 1.0, 1.5)
        ],
        instrument_id="lead_2_sawtooth",
    )

    leapy = _track(
        [
            _note("A4" if step % 2 == 0 else "C6", bar_idx * 4.0 + step * 1.0, 0.5, 80)
            for bar_idx in range(4)
            for step in range(4)
        ],
        instrument_id="lead_2_sawtooth",
    )

    assert critique_track(singable, settings, lead_inst, []).hard_issues == []
    assert critique_track(monotone, settings, lead_inst, []).hard_issues == []
    assert critique_track(leapy, settings, lead_inst, []).hard_issues == []

    singable_score = score_melodic_craft(singable, settings, lead_inst)
    monotone_score = score_melodic_craft(monotone, settings, lead_inst)
    leapy_score = score_melodic_craft(leapy, settings, lead_inst)

    assert 0.0 <= singable_score <= 1.0
    assert 0.0 <= monotone_score <= 1.0
    assert 0.0 <= leapy_score <= 1.0
    assert singable_score > monotone_score + 0.15
    assert singable_score > leapy_score + 0.15


def test_score_melodic_craft_handles_edge_inputs_without_errors() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    no_chord_settings = LoopSettings(key_root="C", key_mode="major", bars=4, chords=[])

    empty_track = _track([], instrument_id="lead_2_sawtooth")
    assert score_melodic_craft(empty_track, no_chord_settings, lead_inst) == 0.0

    single_note = _track([_note("C5", 0.0, 1.0, 84)], instrument_id="lead_2_sawtooth")
    single_score = score_melodic_craft(single_note, no_chord_settings, lead_inst)
    assert 0.0 <= single_score <= 1.0

    ext_settings = LoopSettings(key_root="C", key_mode="major", bars=8, chords=[])
    eight_bar_track = _track(
        [
            _note("C5", 0.0, 1.0, 80),
            _note("E5", 16.0, 0.5, 88),
            _note("G5", 17.0, 1.0, 96),
            _note("E5", 20.0, 1.5, 84),
        ],
        instrument_id="lead_2_sawtooth",
        bars=8,
    )
    window_score = score_melodic_craft(
        eight_bar_track,
        ext_settings,
        lead_inst,
        check_bar_range=(5, 8),
    )
    assert 0.0 <= window_score <= 1.0

    # Existing critique_track().score stays untouched at 1.0 for clean tracks regardless of craft.
    clean_monotone = _track(
        [_note("C5", bar_idx * 4.0, 1.0, 80) for bar_idx in range(4)],
        instrument_id="lead_2_sawtooth",
    )
    assert critique_track(clean_monotone, no_chord_settings, lead_inst, []).score == 1.0


def test_critic_flags_and_clamps_inter_track_minor2nd_clash() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    settings = LoopSettings(
        key_root="C",
        key_mode="minor",
        bars=4,
        chords=["Cm7", "Cm7", "Cm7", "Cm7"],
    )
    existing_chords = _track(
        [
            _note("Eb4", 0.0, 4.0),
            _note("G4", 0.0, 4.0),
            _note("Eb4", 4.0, 4.0),
            _note("G4", 4.0, 4.0),
            _note("Eb4", 8.0, 4.0),
            _note("G4", 8.0, 4.0),
            _note("Eb4", 12.0, 4.0),
            _note("G4", 12.0, 4.0),
        ],
        instrument_id="electric_piano_1",
        track_id="chords",
        name="Chords",
    )
    candidate_melody = _track(
        [
            _note("E4", 0.0, 1.0),  # major 3rd against Eb4 in Cm7 -> inter_track_clash
            _note("C5", 4.0, 1.0),
            _note("G5", 8.0, 1.0),
            _note("C5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )

    report = critique_track(candidate_melody, settings, lead_inst, [existing_chords], role="melody")
    assert any(
        issue.category == "inter_track_clash" and issue.bar == 1 for issue in report.hard_issues
    )

    clamped, count = clamp_track_violations(
        candidate_melody,
        settings,
        lead_inst,
        role="melody",
        existing_tracks=[existing_chords],
    )
    assert count >= 1
    assert clamped.notes[0].midi % 12 in {0, 3, 7, 10}
    recheck = critique_track(clamped, settings, lead_inst, [existing_chords], role="melody")
    assert not any(issue.category == "inter_track_clash" for issue in recheck.hard_issues)
    assert recheck.hard_issues == []


def test_critic_promotes_severe_register_crowding_and_clamps_by_octave() -> None:
    piano_inst = INSTRUMENTS_BY_ID["acoustic_grand_piano"]  # C2-C6 (36..84)
    min_midi, max_midi = parse_octave_range(piano_inst.octave_range)
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm"] * 4)
    existing_chords = _track(
        [_note("C4", bar * 4.0, 3.5) for bar in range(4)]
        + [_note("Eb4", bar * 4.0, 3.5) for bar in range(4)]
        + [_note("G4", bar * 4.0, 3.5) for bar in range(4)],
        instrument_id="electric_piano_1",
        track_id="chords",
        name="Chords",
    )
    # 100% of notes sit inside C4-G4 (within +/-3 semitones of existing_chords).
    crowded_melody = _track(
        [
            _note("C4", 0.0, 1.0),
            _note("Eb4", 2.0, 1.0),
            _note("G4", 4.0, 1.0),
            _note("Eb4", 6.0, 1.0),
            _note("C4", 8.0, 1.0),
            _note("G4", 10.0, 1.0),
            _note("Eb4", 12.0, 1.0),
            _note("C4", 14.0, 1.0),
        ],
        instrument_id="acoustic_grand_piano",
    )

    report = critique_track(crowded_melody, settings, piano_inst, [existing_chords], role="melody")
    assert any(issue.category == "register_crowding" for issue in report.hard_issues)

    clamped, count = clamp_track_violations(
        crowded_melody,
        settings,
        piano_inst,
        role="melody",
        existing_tracks=[existing_chords],
    )
    assert count == len(crowded_melody.notes)
    shifts = {
        new.midi - old.midi for old, new in zip(crowded_melody.notes, clamped.notes, strict=True)
    }
    assert shifts in ({12}, {-12})
    assert all(min_midi <= note.midi <= max_midi for note in clamped.notes)

    recheck = critique_track(clamped, settings, piano_inst, [existing_chords], role="melody")
    assert not any(issue.category == "register_crowding" for issue in recheck.hard_issues)


def test_critic_narrow_instrument_register_clamp_stays_in_range() -> None:
    pad_inst = INSTRUMENTS_BY_ID["pad_2_warm"]  # C3-C5 (48..72)
    min_midi, max_midi = parse_octave_range(pad_inst.octave_range)
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm"] * 4)
    existing_chords = _track(
        [_note("C4", bar * 4.0, 3.5) for bar in range(4)]
        + [_note("Eb4", bar * 4.0, 3.5) for bar in range(4)]
        + [_note("G4", bar * 4.0, 3.5) for bar in range(4)],
        instrument_id="electric_piano_1",
        track_id="chords",
        name="Chords",
    )
    # Case 1: Shiftable downward into C3-G3 while staying inside C3-C5.
    shiftable_pad = _track(
        [_note("C4", bar * 4.0, 2.0) for bar in range(4)]
        + [_note("G4", bar * 4.0 + 2.0, 1.5) for bar in range(4)],
        instrument_id="pad_2_warm",
    )
    clamped_shiftable, _ = clamp_track_violations(
        shiftable_pad,
        settings,
        pad_inst,
        role="pad",
        existing_tracks=[existing_chords],
    )
    assert all(min_midi <= note.midi <= max_midi for note in clamped_shiftable.notes)

    # Case 2: Spans full C3..C5 so neither +12 nor -12 fits -> never raises or leaves C3-C5.
    full_span_pad = _track(
        [
            _note("C3", 0.0, 2.0),
            _note("C4", 0.0, 2.0),
            _note("Eb4", 4.0, 2.0),
            _note("G4", 8.0, 2.0),
            _note("Eb4", 12.0, 2.0),
            _note("C5", 12.0, 2.0),
        ],
        instrument_id="pad_2_warm",
    )
    clamped_full, _ = clamp_track_violations(
        full_span_pad,
        settings,
        pad_inst,
        role="pad",
        existing_tracks=[existing_chords],
    )
    assert all(min_midi <= note.midi <= max_midi for note in clamped_full.notes)


def test_critic_flags_lead_polyphony_unless_prompt_asks_for_harmonized() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm"] * 4)
    poly_lead = _track(
        [
            _note("C5", 0.0, 2.5, velocity=90),
            _note("Eb5", 0.0, 2.5, velocity=86),  # simultaneous chordal lead -> top voice Eb5
            _note("G5", 1.5, 1.0, velocity=88),  # starts while Eb5 tail overlaps -> trim Eb5 tail
            _note("C5", 4.0, 1.0),
            _note("Eb5", 8.0, 1.0),
            _note("G5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )

    rep_default = critique_track(poly_lead, settings, lead_inst, [], role="melody")
    assert any(
        issue.category == "lead_polyphony" and issue.bar == 1 for issue in rep_default.hard_issues
    )

    clamped, count = clamp_track_violations(poly_lead, settings, lead_inst, role="melody")
    assert count >= 1
    bar1_notes = [n for n in clamped.notes if n.start_beat < 4.0]
    assert [(n.pitch, n.start_beat) for n in bar1_notes] == [("Eb5", 0.0), ("G5", 1.5)]
    assert bar1_notes[0].start_beat + bar1_notes[0].duration_beats <= 1.5 + 1e-6

    recheck = critique_track(clamped, settings, lead_inst, [], role="melody")
    assert not any(issue.category == "lead_polyphony" for issue in recheck.hard_issues)

    rep_harmonized = critique_track(
        poly_lead,
        settings,
        lead_inst,
        [],
        role="melody",
        prompt="harmonized octave synth lead",
    )
    assert not any(issue.category == "lead_polyphony" for issue in rep_harmonized.hard_issues)


def test_genre_profile_soft_advisory_has_zero_score_penalty() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    deep_house = get_genre("deep_house")
    settings = LoopSettings(
        key_root="C",
        key_mode="dorian",
        bars=4,
        genre="deep_house",
        chords=["Cm9", "Cm9", "Fm7", "Gm7"],
    )
    # Sparse ambient lead: 1 long on-beat note/bar -> violates deep_house melody metrics profile.
    sparse_ambient_lead = _track(
        [
            _note("G5", 0.0, 3.5, 76),
            _note("Bb5", 4.0, 3.5, 78),
            _note("C5", 8.0, 3.5, 76),
            _note("D5", 12.0, 3.5, 74),
        ],
        instrument_id="lead_2_sawtooth",
    )

    report = critique_track(
        sparse_ambient_lead,
        settings,
        lead_inst,
        [],
        genre=deep_house,
        role="melody",
    )
    assert report.hard_issues == []
    assert any(issue.category == "genre_profile" for issue in report.soft_issues)
    assert report.score == 1.0


def test_score_melodic_craft_rewards_motivic_recurrence_over_wandering_and_verbatim_copy() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    settings = LoopSettings(
        key_root="A",
        key_mode="minor",
        bars=4,
        chords=["Am", "F", "Dm", "Em"],
    )

    # (a) Bar 1-2 motif echoed with melodic variation in bars 3-4.
    motivic = _track(
        [
            # Bar 1 (Am)
            _note("A4", 0.0, 0.75, 90),
            _note("C5", 0.75, 0.5, 84),
            _note("E5", 1.5, 1.0, 96),
            _note("D5", 2.75, 0.5, 82),
            # Bar 2 (F)
            _note("C5", 4.0, 0.75, 88),
            _note("A4", 4.75, 0.5, 82),
            _note("C5", 5.5, 1.25, 92),
            # Bar 3 (Dm): echoes bar 1 rhythm & rising contour shifted to Dm
            _note("D5", 8.0, 0.75, 92),
            _note("F5", 8.75, 0.5, 86),
            _note("A5", 9.5, 1.0, 100),
            _note("G5", 10.75, 0.5, 84),
            # Bar 4 (Em): echoes bar 2 rhythm with resolving turnaround
            _note("E5", 12.0, 0.75, 90),
            _note("B4", 12.75, 0.5, 82),
            _note("E5", 13.5, 1.25, 94),
        ],
        instrument_id="lead_2_sawtooth",
    )

    # (b) Aimless wandering scale notes with unrelated rhythms & contours across every bar.
    wandering = _track(
        [
            _note("A4", 0.0, 0.5, 90),
            _note("E5", 1.25, 0.25, 84),
            _note("B4", 2.5, 0.75, 94),
            _note("G5", 4.5, 0.25, 88),
            _note("C5", 5.0, 0.5, 82),
            _note("F5", 6.75, 0.75, 92),
            _note("B4", 8.25, 0.25, 86),
            _note("D5", 9.0, 1.0, 96),
            _note("A5", 10.5, 0.25, 84),
            _note("C5", 12.25, 0.5, 88),
            _note("G4", 13.0, 0.25, 80),
            _note("E5", 14.25, 1.25, 94),
        ],
        instrument_id="lead_2_sawtooth",
    )

    # (c) Bar 1 copied verbatim 4 times.
    verbatim = _track(
        [
            _note(pitch, bar * 4.0 + beat, dur, vel)
            for bar in range(4)
            for pitch, beat, dur, vel in (
                ("A4", 0.0, 0.75, 90),
                ("C5", 0.75, 0.5, 84),
                ("E5", 1.5, 1.0, 96),
                ("D5", 2.75, 0.5, 82),
            )
        ],
        instrument_id="lead_2_sawtooth",
    )

    assert critique_track(motivic, settings, lead_inst, [], role="melody").hard_issues == []
    assert critique_track(wandering, settings, lead_inst, [], role="melody").hard_issues == []
    assert critique_track(verbatim, settings, lead_inst, [], role="melody").hard_issues == []

    motivic_score = score_melodic_craft(motivic, settings, lead_inst, role="melody")
    wandering_score = score_melodic_craft(wandering, settings, lead_inst, role="melody")
    verbatim_score = score_melodic_craft(verbatim, settings, lead_inst, role="melody")

    assert motivic_score > wandering_score
    assert motivic_score > verbatim_score


def test_critic_respects_half_bar_chord_splits() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    strict_genre = get_genre("synthwave")
    # In F major, B4 is outside the key scale, so B4 on beat 2.0 is only legal because G7 is active!
    settings = LoopSettings(
        key_root="F",
        key_mode="major",
        bars=4,
        chords=["Dm7 | G7", "Cmaj7", "Dm7 | G7", "Cmaj7"],
    )
    track = _track(
        [
            _note("F4", 0.0, 1.5),  # chord tone of Dm7 (first half of bar 1)
            _note("B4", 2.0, 1.5),  # chord tone of G7 (second half of bar 1)
            _note("E5", 4.0, 2.0),  # chord tone of Cmaj7
            _note("F4", 8.0, 1.5),
            _note("B4", 10.0, 1.5),
            _note("E5", 12.0, 2.0),
        ],
        instrument_id="lead_2_sawtooth",
    )

    report = critique_track(track, settings, lead_inst, [], genre=strict_genre, role="melody")
    assert report.hard_issues == []


def test_bundled_starter_clips_score_well_on_genre_fit() -> None:
    assert len(STARTER_SPECS) == 52
    for spec in STARTER_SPECS:
        genre = get_genre(spec.genre_id)
        raw_notes = [
            NoteEvent(
                midi=midi,
                pitch=midi_to_pitch(midi),
                start_beat=start_beat,
                duration_beats=duration_beats,
                velocity=velocity,
            )
            for midi, start_beat, duration_beats, velocity in spec.notes
        ]
        tiled = tile_notes_to_bars(raw_notes, source_bars=2, target_bars=4)
        track = _track(tiled, instrument_id="electric_piano_1", bars=4, name=spec.name)
        fit = score_genre_fit(track, genre, spec.role)
        assert fit >= 0.55, f"{spec.id} ({spec.genre_id}/{spec.role}) scored {fit} < 0.55"


def test_critic_detects_inter_track_clash_from_sustained_barline_crossing_note() -> None:
    keys_inst = INSTRUMENTS_BY_ID["electric_piano_1"]
    settings = LoopSettings(key_root="C", key_mode="major", bars=4, chords=["C", "F", "G", "C"])
    existing_pad = _track(
        [_note("C5", 3.5, 1.5)],  # starts in bar 1 beat 3.5, crosses into bar 2 until beat 5.0
        instrument_id="pad_2_warm",
        track_id="pad-1",
    )
    candidate_melody = _track(
        [
            _note("B4", 4.0, 1.0),  # bar 2 beat 1: non-chord tone rubbing m2 against C5
            _note("A4", 8.0, 1.0),
            _note("C5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
        track_id="lead-1",
    )
    report = critique_track(candidate_melody, settings, keys_inst, [existing_pad], role="melody")
    assert any(
        issue.category == "inter_track_clash" and issue.bar == 2 for issue in report.hard_issues
    )


def test_monophony_onset_tolerance_boundary_for_bass_and_lead() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm"] * 4)

    bass_track = _track(
        [
            # Bar 1: exact 0.05-beat gap -> flagged and collapsed to chord root C3.
            _note("G2", 0.0, 0.5),
            _note("C3", 0.05, 0.5),
            # Bar 2: 0.051-beat gap -> just outside tolerance, neither flagged nor collapsed.
            _note("C2", 4.0, 0.05),
            _note("G2", 4.051, 0.5),
            _note("C2", 8.0, 1.0),
            _note("G2", 12.0, 1.0),
        ],
        instrument_id="electric_bass_finger",
    )
    bass_report = critique_track(bass_track, settings, bass_inst, [], role="bass")
    bass_poly = [i for i in bass_report.hard_issues if i.category == "bass_polyphony"]
    assert [(i.bar, "beat(s) 0.0;" in i.message) for i in bass_poly] == [(1, True)]

    clamped_bass, bass_count = clamp_track_violations(bass_track, settings, bass_inst, role="bass")
    assert bass_count == 1
    assert [(n.pitch, round(n.start_beat, 3)) for n in clamped_bass.notes] == [
        ("C3", 0.05),
        ("C2", 4.0),
        ("G2", 4.051),
        ("C2", 8.0),
        ("G2", 12.0),
    ]
    assert critique_track(clamped_bass, settings, bass_inst, [], role="bass").hard_issues == []

    lead_track = _track(
        [
            # Bar 1: exact 0.05-beat gap -> flagged and collapsed to higher pitch Eb5.
            _note("C5", 0.0, 0.5, velocity=95),
            _note("Eb5", 0.05, 0.5, velocity=80),
            # Bar 2: 0.051-beat gap -> outside tolerance, neither flagged nor collapsed.
            _note("C5", 4.0, 0.05, velocity=85),
            _note("Eb5", 4.051, 0.5, velocity=85),
            _note("G5", 8.0, 1.0),
            _note("C5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )
    lead_report = critique_track(lead_track, settings, lead_inst, [], role="melody")
    lead_poly = [i for i in lead_report.hard_issues if i.category == "lead_polyphony"]
    assert [(i.bar, "beat(s) 0.0;" in i.message) for i in lead_poly] == [(1, True)]

    clamped_lead, lead_count = clamp_track_violations(
        lead_track, settings, lead_inst, role="melody"
    )
    assert lead_count == 1
    assert [(n.pitch, round(n.start_beat, 3)) for n in clamped_lead.notes] == [
        ("Eb5", 0.05),
        ("C5", 4.0),
        ("Eb5", 4.051),
        ("G5", 8.0),
        ("C5", 12.0),
    ]
    assert critique_track(clamped_lead, settings, lead_inst, [], role="melody").hard_issues == []


def test_monophony_does_not_merge_adjacent_notes_across_bar_boundary() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm"] * 4)

    # Gap across bar 1 -> bar 2 is 0.03 beats (<= 0.05), but different bars must never merge.
    bass_track = _track(
        [
            _note("C2", 0.0, 1.0),
            _note("G2", 3.97, 0.5),
            _note("C2", 4.0, 1.0),
            _note("G2", 8.0, 1.0),
            _note("C2", 12.0, 1.0),
        ],
        instrument_id="electric_bass_finger",
    )
    bass_report = critique_track(bass_track, settings, bass_inst, [], role="bass")
    assert [i for i in bass_report.hard_issues if i.category == "bass_polyphony"] == []

    clamped_bass, bass_count = clamp_track_violations(bass_track, settings, bass_inst, role="bass")
    assert bass_count == 0
    assert [(n.pitch, n.start_beat, n.duration_beats) for n in clamped_bass.notes] == [
        ("C2", 0.0, 1.0),
        ("G2", 3.97, 0.5),
        ("C2", 4.0, 1.0),
        ("G2", 8.0, 1.0),
        ("C2", 12.0, 1.0),
    ]

    lead_track = _track(
        [
            _note("C5", 0.0, 1.0),
            _note("G5", 3.97, 0.5),
            _note("Eb5", 4.0, 1.0),
            _note("G5", 8.0, 1.0),
            _note("C5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )
    lead_report = critique_track(lead_track, settings, lead_inst, [], role="melody")
    assert [i for i in lead_report.hard_issues if i.category == "lead_polyphony"] == []

    clamped_lead, lead_count = clamp_track_violations(
        lead_track, settings, lead_inst, role="melody"
    )
    # Both cross-bar notes are preserved; only the overlapping lead tail is trimmed to min duration.
    assert lead_count == 1
    assert [(n.pitch, n.start_beat, n.duration_beats) for n in clamped_lead.notes] == [
        ("C5", 0.0, 1.0),
        ("G5", 3.97, 0.0625),
        ("Eb5", 4.0, 1.0),
        ("G5", 8.0, 1.0),
        ("C5", 12.0, 1.0),
    ]


def test_lead_monophony_tail_trimming_only_trims_overlapping_tails() -> None:
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, chords=["Cm"] * 4)
    lead_track = _track(
        [
            # Overlaps next note at 1.25 -> trimmed from 2.0 to 1.25.
            _note("C5", 0.0, 2.0),
            # Ends at 1.75 before next note at 2.0 -> untouched.
            _note("Eb5", 1.25, 0.5),
            _note("G5", 2.0, 0.5),
            # Already at MIN_DURATION_BEATS (0.0625) with 0.06 gap -> cannot trim shorter.
            _note("G5", 4.0, 0.0625),
            _note("C5", 4.06, 0.5),
            _note("Eb5", 8.0, 1.0),
            _note("G5", 12.0, 1.0),
        ],
        instrument_id="lead_2_sawtooth",
    )

    clamped, count = clamp_track_violations(lead_track, settings, lead_inst, role="melody")
    assert count == 1
    assert [(n.pitch, n.start_beat, n.duration_beats) for n in clamped.notes] == [
        ("C5", 0.0, 1.25),
        ("Eb5", 1.25, 0.5),
        ("G5", 2.0, 0.5),
        ("G5", 4.0, 0.0625),
        ("C5", 4.06, 0.5),
        ("Eb5", 8.0, 1.0),
        ("G5", 12.0, 1.0),
    ]
