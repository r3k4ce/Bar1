"""Tests for shared symbolic schemas and pure-Python symbolic composition engines."""

from __future__ import annotations

from itertools import pairwise

import pytest

from bar1_backend.arrangement import ArrangementContext
from bar1_backend.catalog import SYMBOLIC_ROLES, InstrumentSpec, SymbolicRole, get_instrument
from bar1_backend.critic import critique_track
from bar1_backend.genres import GENRES, get_genre, suggest_chord_progression
from bar1_backend.schemas import (
    ComposeTrackRequest,
    ComposeTrackResponse,
    LoopSettings,
    TrackData,
    UsageStats,
)
from bar1_backend.symbolic import (
    GENRE_SYMBOLIC_PRESETS,
    GenreSymbolicPreset,
    SymbolicDirective,
    _turnaround_top_shift,
    compile_symbolic_directive,
    compose_arp,
    compose_bass,
    compose_chords,
    compose_symbolic_track,
    parse_symbolic_directive,
    resolve_effective_bars_chords,
)
from bar1_backend.theory import (
    MIN_DURATION_BEATS,
    chord_pitch_classes,
    parse_octave_range,
    scale_pitch_classes,
)


def _group_bar_pitches(notes: list, bars: int) -> list[list[int]]:
    grouped: list[list[int]] = []
    for bar_idx in range(bars):
        start = bar_idx * 4.0
        end = start + 4.0
        bar_midis = sorted({n.midi for n in notes if start <= n.start_beat < end})
        grouped.append(bar_midis)
    return grouped


def test_voice_led_chords_minimize_semitone_jump_between_bars() -> None:
    ep = get_instrument("electric_piano_1")
    chords = ["Am7", "Dm7", "G7", "Cmaj7"]
    notes = compose_chords(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=ep,
        voicing="close",
        rhythm="sustained",
        turnaround=False,
    )
    assert len(notes) >= 12
    assert len({n.velocity for n in notes}) > 1
    assert all(48 <= n.midi <= 76 for n in notes)  # C3-E5

    bar_voicings = _group_bar_pitches(notes, bars=4)
    assert all(len(v) >= 3 for v in bar_voicings)
    assert all(v == sorted(v) for v in bar_voicings)

    # Naive root-position stacking in C3-E5:
    # Am7 [57, 60, 64, 67] -> Dm7 [50, 53, 57, 60] -> G7 [55, 59, 62, 65] -> Cmaj7 [48, 52, 55, 59]
    naive_root = [
        [57, 60, 64, 67],
        [50, 53, 57, 60],
        [55, 59, 62, 65],
        [48, 52, 55, 59],
    ]
    naive_sum_move = sum(
        sum(abs(a - b) for a, b in zip(prev, curr, strict=True))
        for prev, curr in pairwise(naive_root)
    )
    naive_centroid_move = sum(
        abs(sum(curr) / len(curr) - sum(prev) / len(prev)) for prev, curr in pairwise(naive_root)
    )

    voice_led_sum_move = sum(
        sum(abs(a - b) for a, b in zip(prev, curr, strict=True))
        for prev, curr in pairwise(bar_voicings)
    )
    voice_led_centroid_move = sum(
        abs(sum(curr) / len(curr) - sum(prev) / len(prev)) for prev, curr in pairwise(bar_voicings)
    )

    assert voice_led_sum_move < naive_sum_move
    assert voice_led_sum_move <= 16
    assert voice_led_centroid_move < naive_centroid_move


def test_chord_resolution_handles_slash_bass_mirroring_and_invalid_symbol() -> None:
    raw = ["C", "G/B", "", "???"]
    resolved = resolve_effective_bars_chords(raw, "C", "major", 8)
    assert len(resolved) == 8
    assert resolved[4:] == resolved[:4]
    assert resolved[0] == "C"
    assert resolved[1] == "G/B"

    c_major_pcs = scale_pitch_classes("C", "major")
    for idx in (2, 3, 6, 7):
        root_pc, _, tone_pcs = chord_pitch_classes(resolved[idx])
        assert root_pc == 0
        assert len(tone_pcs) == 3
        assert tone_pcs <= c_major_pcs

    minor_resolved = resolve_effective_bars_chords(["", "???"], "A", "minor", 4)
    a_minor_pcs = scale_pitch_classes("A", "minor")
    for sym in minor_resolved:
        root_pc, _, tone_pcs = chord_pitch_classes(sym)
        assert root_pc == 9
        assert len(tone_pcs) == 3
        assert tone_pcs <= a_minor_pcs

    ep = get_instrument("electric_piano_1")
    chord_notes = compose_chords(
        raw,
        key_root="C",
        key_mode="major",
        loop_bars=8,
        instrument=ep,
        voicing="close",
        rhythm="sustained",
    )
    bar2_chords = [n for n in chord_notes if 4.0 <= n.start_beat < 8.0]
    bar6_chords = [n for n in chord_notes if 20.0 <= n.start_beat < 24.0]
    assert min(n.midi for n in bar2_chords) % 12 == 11
    assert min(n.midi for n in bar6_chords) % 12 == 11

    bass_inst = get_instrument("electric_bass_finger")
    bass_notes = compose_bass(
        raw,
        key_root="C",
        key_mode="major",
        loop_bars=8,
        instrument=bass_inst,
        pattern="pocket_sync",
    )
    bar2_bass = [n for n in bass_notes if 4.0 <= n.start_beat < 8.0]
    bar6_bass = [n for n in bass_notes if 20.0 <= n.start_beat < 24.0]
    assert bar2_bass[0].midi % 12 == 11
    assert bar6_bass[0].midi % 12 == 11


def test_reggae_skank_and_bass_avoid_downbeat_comply_with_genre_rules() -> None:
    reggae = get_genre("reggae_dub")
    reggae_chords_inst = get_instrument(reggae.role_recipes["chords"].preferred_instruments[0])
    reggae_chart, _ = suggest_chord_progression("reggae_dub", "C", "minor", bars=4)
    reggae_settings = LoopSettings(
        key_root="C", key_mode="minor", bars=4, genre="reggae_dub", chords=reggae_chart
    )

    skank_track = compose_symbolic_track(
        reggae_settings, "chords", reggae_chords_inst, reggae, reggae_chart, variation=0
    )
    assert skank_track.notes
    assert all(round(n.start_beat % 4.0, 4) in {0.5, 1.5, 2.5, 3.5} for n in skank_track.notes)

    coerced_skank = compile_symbolic_directive(
        parse_symbolic_directive({"engine": "chords", "rhythm": "sustained"}),
        reggae_settings,
        reggae_chords_inst,
        reggae,
        reggae_chart,
        4,
    )
    assert coerced_skank
    assert all(round(n.start_beat % 4.0, 4) in {0.5, 1.5, 2.5, 3.5} for n in coerced_skank)

    for genre_id in ("deep_house", "classic_trance"):
        genre = get_genre(genre_id)
        mode = genre.recommended_modes[0]
        chart, _ = suggest_chord_progression(genre_id, "A", mode, bars=4)
        bass_inst = get_instrument(genre.role_recipes["bass"].preferred_instruments[0])
        settings = LoopSettings(key_root="A", key_mode=mode, bars=4, genre=genre_id, chords=chart)

        for variation in (0, 1, 2):
            bass_track = compose_symbolic_track(
                settings, "bass", bass_inst, genre, chart, variation=variation
            )
            assert bass_track.notes
            assert all((n.start_beat % 4.0) > 0.05 for n in bass_track.notes)
            report = critique_track(
                bass_track,
                settings,
                bass_inst,
                [],
                genre=genre,
                role="bass",
                effective_chords=chart,
            )
            assert report.hard_issues == []

        directive = parse_symbolic_directive({"engine": "bass", "rhythm": "driving_8th"})
        coerced_notes = compile_symbolic_directive(directive, settings, bass_inst, genre, chart, 4)
        assert coerced_notes
        assert all((n.start_beat % 4.0) > 0.05 for n in coerced_notes)


def test_bass_is_strictly_monophonic_and_handles_approach_notes() -> None:
    bass_inst = get_instrument("electric_bass_finger")
    chords = ["Am7", "Dm7", "G7", "Cmaj7"]
    patterns = (
        "rolling_16th",
        "offbeat_pump",
        "driving_8th",
        "pocket_sync",
        "walking_quarter",
        "bossa_root_fifth",
        "one_drop",
        "sub_808",
        "acid_16th",
    )

    for bars in (4, 8):
        for pattern in patterns:
            notes = compose_bass(
                chords=chords,
                key_root="C",
                key_mode="major",
                loop_bars=bars,
                instrument=bass_inst,
                pattern=pattern,
                turnaround=True,
            )
            assert notes
            assert notes == sorted(notes, key=lambda n: (n.start_beat, n.midi))
            for n in notes:
                assert 0.0 <= n.start_beat < bars * 4.0
                assert n.duration_beats >= MIN_DURATION_BEATS
                assert n.start_beat + n.duration_beats <= bars * 4.0 + 1e-6
            for prev, curr in pairwise(notes):
                assert curr.start_beat - prev.start_beat > 0.05
                assert prev.start_beat + prev.duration_beats <= curr.start_beat + 1e-6

    c_major_pcs = scale_pitch_classes("C", "major")
    for pattern in ("pocket_sync", "walking_quarter", "bossa_root_fifth"):
        notes = compose_bass(
            chords=chords,
            key_root="C",
            key_mode="major",
            loop_bars=4,
            instrument=bass_inst,
            pattern=pattern,
            turnaround=True,
        )
        turnaround_notes = [n for n in notes if (n.start_beat % 4.0) >= 3.0]
        assert turnaround_notes
        assert all((n.midi % 12) in c_major_pcs for n in turnaround_notes)


def test_arp_respects_rate_octaves_gate_and_narrow_instrument_clamping() -> None:
    pad_inst = get_instrument("pad_2_warm")  # C3-C5 -> 48..72
    pad_low, pad_high = parse_octave_range(pad_inst.octave_range)
    chords = ["Am7", "Dm7", "G7", "Cmaj7"]
    settings = LoopSettings(key_root="C", key_mode="major", bars=4, chords=chords)

    arp_notes = compose_arp(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=pad_inst,
        pattern="up",
        rate="16th",
        octaves=2,
        gate=0.5,
        turnaround=False,
    )
    assert len(arp_notes) == 64  # 4 bars x 16 steps
    for idx, note in enumerate(arp_notes):
        assert note.start_beat == pytest.approx(idx * 0.25)
        assert note.duration_beats == pytest.approx(0.125)
        assert pad_low <= note.midi <= pad_high
    assert len({n.velocity for n in arp_notes}) > 1

    arp_track = TrackData(
        id="arp-pad",
        name="Warm Pad Arp",
        instrument_id=pad_inst.id,
        notes=arp_notes,
        bars=4,
    )
    arp_report = critique_track(
        arp_track, settings, pad_inst, [], role="arp", effective_chords=chords
    )
    assert arp_report.hard_issues == []

    lead_inst = get_instrument("lead_2_sawtooth")  # C4-C6 -> 60..84
    lead_low, lead_high = parse_octave_range(lead_inst.octave_range)
    lead_bass_notes = compose_bass(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=lead_inst,
        pattern="pocket_sync",
    )
    assert lead_bass_notes
    assert all(lead_low <= n.midi <= lead_high for n in lead_bass_notes)
    lead_bass_track = TrackData(
        id="lead-bass",
        name="Lead Bass",
        instrument_id=lead_inst.id,
        notes=lead_bass_notes,
        bars=4,
    )
    lead_report = critique_track(
        lead_bass_track, settings, lead_inst, [], role="bass", effective_chords=chords
    )
    assert lead_report.hard_issues == []


def test_symbolic_directive_coerces_unknown_subfields_and_rejects_bad_engine() -> None:
    directive = parse_symbolic_directive(
        {
            "engine": "chords",
            "voicing": "lush_11th",
            "rhythm": "galactic_shuffle",
            "arp_pattern": "spiral",
            "arp_rate": "32nd",
            "octaves": 9,
            "octave_shift": 9,
            "gate": 5.0,
            "velocity": 300,
            "variation": -2,
        }
    )
    assert isinstance(directive, SymbolicDirective)
    assert directive.engine == "chords"
    assert directive.voicing is None
    assert directive.rhythm is None
    assert directive.arp_pattern is None
    assert directive.arp_rate is None
    assert directive.octaves is None
    assert directive.octave_shift is None
    assert directive.gate is None
    assert directive.velocity is None
    assert directive.turnaround is None
    assert directive.variation == 0

    assert parse_symbolic_directive({"engine": "pad", "turnaround": "yes"}).turnaround is None
    blank_chords = parse_symbolic_directive({"engine": "chords", "chords": ["", "  "]})
    assert blank_chords.chords is None
    mixed_chords = parse_symbolic_directive({"engine": "chords", "chords": ["Am", "", "C", "G"]})
    assert mixed_chords.chords == ["Am", "", "C", "G"]

    with pytest.raises(ValueError, match="Unsupported symbolic engine"):
        parse_symbolic_directive({"engine": "drums"})

    with pytest.raises(ValueError, match="missing a valid 'engine'"):
        parse_symbolic_directive({})

    with pytest.raises(ValueError, match="JSON object"):
        parse_symbolic_directive("not-a-dict")  # type: ignore[arg-type]

    with_chords = parse_symbolic_directive(
        {
            "engine": "arp",
            "arp_pattern": "down_up",
            "arp_rate": "8th",
            "octaves": 2,
            "gate": 0.65,
            "turnaround": False,
            "variation": 2,
            "chords": ["Am", "G", "F", "E"],
        }
    )
    assert with_chords.chords == ["Am", "G", "F", "E"]
    assert with_chords.arp_rate == "8th"
    assert with_chords.octaves == 2
    assert with_chords.gate == 0.65
    assert with_chords.turnaround is False
    assert with_chords.variation == 2


def test_variation_cycling_produces_distinct_patterns() -> None:
    trance = get_genre("classic_trance")
    mode = trance.recommended_modes[0]
    chords, _ = suggest_chord_progression("classic_trance", "A", mode, bars=4)
    settings = LoopSettings(
        key_root="A", key_mode=mode, bars=4, genre="classic_trance", chords=chords
    )

    for role in SYMBOLIC_ROLES:
        inst = get_instrument(trance.role_recipes[role].preferred_instruments[0])
        signatures = set()
        for variation in (0, 1, 2):
            track = compose_symbolic_track(
                settings, role, inst, trance, chords, variation=variation
            )
            sig = tuple((n.midi, n.start_beat, n.duration_beats) for n in track.notes)
            signatures.add(sig)
        assert len(signatures) == 3, f"Expected 3 distinct variations for classic_trance/{role}"

    for genre in GENRES:
        g_mode = genre.recommended_modes[0]
        g_chords, _ = suggest_chord_progression(genre.id, "A", g_mode, bars=4)
        g_settings = LoopSettings(
            key_root="A", key_mode=g_mode, bars=4, genre=genre.id, chords=g_chords
        )
        for role in SYMBOLIC_ROLES:
            inst = get_instrument(genre.role_recipes[role].preferred_instruments[0])
            sigs = {
                tuple(
                    (n.midi, n.start_beat, n.duration_beats)
                    for n in compose_symbolic_track(
                        g_settings, role, inst, genre, g_chords, variation=var
                    ).notes
                )
                for var in (0, 1, 2)
            }
            assert len(sigs) == 3, f"Expected 3 distinct variations for {genre.id}/{role}"


def test_directive_compilation_and_edge_cases() -> None:
    ep = get_instrument("electric_piano_1")
    narrow = InstrumentSpec(
        id="narrow_synth",
        label="Narrow Synth",
        category="Synth",
        gm_program=80,
        soundfont_name="lead_1_square",
        octave_range="C4-C5",
        role_hint="Narrow 1-octave test range",
    )
    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, genre="lofi_neosoul")
    chords = ["Cm", "Cxyz", "Fm7", "G7"]

    for role_payload in (
        {"engine": "pad", "voicing": "pad_swell", "rhythm": "pad_breathe"},
        {"engine": "arp", "arp_pattern": "down_up", "arp_rate": "8th", "octaves": 2},
        {"engine": "arp", "arp_pattern": "chord_pulse", "arp_rate": "16th", "octaves": 1},
        {"engine": "arp", "arp_pattern": "trance_rolling", "variation": 2},
    ):
        notes = compile_symbolic_directive(
            parse_symbolic_directive(role_payload),
            settings,
            narrow,
            None,
            chords,
            4,
        )
        assert notes
        assert all(60 <= n.midi <= 72 for n in notes)

    for voicing in ("close", "spread", "shell", "rootless", "stab", "pad_swell", "power_triad"):
        v_notes = compose_chords(
            chords=chords,
            key_root="C",
            key_mode="minor",
            loop_bars=4,
            instrument=ep,
            voicing=voicing,
            rhythm="bossa_clave",
        )
        assert v_notes

    with pytest.raises(ValueError, match="Unsupported key_mode"):
        resolve_effective_bars_chords(["Cm"], "C", "locrian", 4)  # type: ignore[arg-type]


def test_reggae_dub_arp_cycles_full_pattern_without_skipping_entries() -> None:
    reggae = get_genre("reggae_dub")
    guitar = get_instrument("electric_guitar_clean")
    triad_chords = ["Dm", "G", "E", "Am"]
    settings_triad = LoopSettings(
        key_root="A", key_mode="minor", bars=4, genre="reggae_dub", chords=triad_chords
    )

    var0_track = compose_symbolic_track(
        settings_triad, "arp", guitar, reggae, triad_chords, variation=0
    )
    bar1_var0 = [n for n in var0_track.notes if 0.0 <= n.start_beat < 4.0]
    assert [round(n.start_beat, 4) for n in bar1_var0] == [0.5, 1.5, 2.5, 3.5]
    assert {n.midi % 12 for n in bar1_var0} == {2, 5, 9}  # D, F, A — not collapsed to single pitch

    pulse_chords = ["Am", "Dm", "G", "C"]
    settings_pulse = LoopSettings(
        key_root="A", key_mode="minor", bars=4, genre="reggae_dub", chords=pulse_chords
    )
    var2_track = compose_symbolic_track(
        settings_pulse, "arp", guitar, reggae, pulse_chords, variation=2
    )
    bar1_var2 = [n for n in var2_track.notes if 0.0 <= n.start_beat < 4.0]
    assert [round(n.start_beat, 4) for n in bar1_var2] == [0.5, 1.5, 2.5, 3.5]
    # chord_pulse alternates [root, p1, root, p2, ...], so emitted steps 0 and 2 hit the pool root.
    assert bar1_var2[0].midi == bar1_var2[2].midi
    assert bar1_var2[0].midi < bar1_var2[1].midi
    assert bar1_var2[1].midi != bar1_var2[3].midi


def test_narrow_and_high_register_slash_chords_preserve_chord_pitch_classes() -> None:
    narrow_c4_c5 = InstrumentSpec(
        id="narrow_c4_c5",
        label="Narrow C4-C5",
        category="Synth",
        gm_program=80,
        soundfont_name="lead_1_square",
        octave_range="C4-C5",
        role_hint="Narrow 1-octave test range",
    )
    gb_chords = ["C", "G/B", "Am", "F"]
    gb_notes = compose_chords(
        chords=gb_chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=narrow_c4_c5,
        voicing="close",
        rhythm="sustained",
    )
    bar2_gb = [n for n in gb_notes if 4.0 <= n.start_beat < 8.0]
    assert bar2_gb
    assert {n.midi % 12 for n in bar2_gb} <= {2, 7, 11}
    assert all(60 <= n.midi <= 72 for n in gb_notes)
    gb_report = critique_track(
        TrackData(id="gb", name="G/B", instrument_id=narrow_c4_c5.id, notes=gb_notes, bars=4),
        LoopSettings(key_root="C", key_mode="major", bars=4, chords=gb_chords),
        narrow_c4_c5,
        [],
        role="chords",
        effective_chords=gb_chords,
    )
    assert gb_report.hard_issues == []

    pad_inst = get_instrument("pad_2_warm")  # C3-C5 -> 48..72
    fsharp_chords = ["A", "F#m7/E", "D", "E"]
    stab_notes = compose_chords(
        chords=fsharp_chords,
        key_root="A",
        key_mode="major",
        loop_bars=4,
        instrument=pad_inst,
        voicing="stab",
        rhythm="sustained",
    )
    bar2_fsharp = [n for n in stab_notes if 4.0 <= n.start_beat < 8.0]
    assert bar2_fsharp
    assert {n.midi % 12 for n in bar2_fsharp} <= {1, 4, 6, 9}
    assert 1 in {n.midi % 12 for n in bar2_fsharp}  # C# preserved, no synthesized G# (8)
    fsharp_report = critique_track(
        TrackData(id="fs", name="F#m7/E", instrument_id=pad_inst.id, notes=stab_notes, bars=4),
        LoopSettings(key_root="A", key_mode="major", bars=4, chords=fsharp_chords),
        pad_inst,
        [],
        role="chords",
        effective_chords=fsharp_chords,
    )
    assert fsharp_report.hard_issues == []


def test_shared_schemas_and_auto_genre_fallback() -> None:
    assert SYMBOLIC_ROLES == ("chords", "pad", "bass", "arp")
    role: SymbolicRole = "arp"
    usage = UsageStats(
        model="bar1-symbolic",
        routed_via="symbolic_engine",
        symbolic_engine=role,
    )
    assert usage.routed_via == "symbolic_engine"
    assert usage.symbolic_engine == "arp"

    settings = LoopSettings(key_root="C", key_mode="minor", bars=4, genre="auto")
    req = ComposeTrackRequest(settings=settings, role="chords")
    assert req.variation == 0
    track = TrackData(id="t1", name="Test", instrument_id="electric_piano_1", notes=[])
    resp = ComposeTrackResponse(
        track=track,
        usage=usage,
        chords_used=["Cm", "Ab", "Eb", "Bb"],
        chords_auto_generated=True,
    )
    assert resp.chords_auto_generated is True

    auto_notes = compile_symbolic_directive(
        parse_symbolic_directive({"engine": "chords"}),
        settings,
        get_instrument("electric_piano_1"),
        None,
        ["Cm", "Ab", "Eb", "Bb"],
        4,
    )
    assert auto_notes


def test_all_13_genres_x_4_roles_x_bars_and_variations_pass_critic_with_zero_hard_issues() -> None:
    assert len(GENRES) == 13
    assert set(GENRE_SYMBOLIC_PRESETS.keys()) == {genre.id for genre in GENRES}

    for genre in GENRES:
        key_mode = genre.recommended_modes[0]
        for role in SYMBOLIC_ROLES:
            assert len(GENRE_SYMBOLIC_PRESETS[genre.id][role]) >= 3
            assert all(
                isinstance(preset, GenreSymbolicPreset)
                for preset in GENRE_SYMBOLIC_PRESETS[genre.id][role]
            )
            inst = get_instrument(genre.role_recipes[role].preferred_instruments[0])
            for bars in (4, 8):
                chords, _ = suggest_chord_progression(genre.id, "A", key_mode, bars=bars)
                settings = LoopSettings(
                    key_root="A",
                    key_mode=key_mode,
                    bars=bars,
                    genre=genre.id,
                    chords=chords,
                )
                for variation in (0, 1, 2):
                    track = compose_symbolic_track(
                        settings, role, inst, genre, chords, variation=variation
                    )
                    assert track.notes
                    assert track.bars == bars
                    assert track.notes == sorted(track.notes, key=lambda n: (n.start_beat, n.midi))
                    has_default_roll = role == "chords" and genre.id in (
                        "lofi_neosoul",
                        "bossa_nova",
                    )
                    assert all(
                        0.0 <= n.start_beat < bars * 4.0
                        and n.duration_beats >= MIN_DURATION_BEATS
                        and n.start_beat + n.duration_beats <= bars * 4.0 + 1e-6
                        and 45 <= n.velocity <= 120
                        and (
                            (n.start_beat % 0.25) <= 0.08 + 1e-6
                            if has_default_roll
                            else abs(n.start_beat * 4.0 - round(n.start_beat * 4.0)) < 1e-6
                        )
                        for n in track.notes
                    )
                    assert len({n.velocity for n in track.notes}) > 1

                    report = critique_track(
                        track,
                        settings,
                        inst,
                        existing_tracks=[],
                        genre=genre,
                        role=role,
                        effective_chords=chords,
                    )
                    assert report.hard_issues == [], (
                        f"{genre.id}/{role} bars={bars} var={variation} failed critic: "
                        f"{report.hard_issues}"
                    )


def test_minimal_parsed_directive_inherits_genre_preset_defaults() -> None:
    cases: list[tuple[str, dict[str, object]]] = [
        ("cinematic_ambient", {"engine": "pad"}),
        ("trap_dark_rnb", {"engine": "bass"}),
        ("reggae_dub", {"engine": "chords", "variation": 1}),
        ("reggae_dub", {"engine": "chords", "variation": 2}),
        ("deep_house", {"engine": "chords", "variation": 2}),
        ("deep_house", {"engine": "bass", "variation": 2}),
    ]
    for genre_id, raw_directive in cases:
        genre = get_genre(genre_id)
        key_mode = genre.recommended_modes[0]
        chords, _ = suggest_chord_progression(genre_id, "A", key_mode, bars=4)
        settings = LoopSettings(
            key_root="A",
            key_mode=key_mode,
            bars=4,
            genre=genre_id,
            chords=chords,
        )
        directive = parse_symbolic_directive(raw_directive)
        assert directive.octave_shift is None
        assert directive.velocity is None
        assert directive.turnaround is None

        inst = get_instrument(genre.role_recipes[directive.engine].preferred_instruments[0])
        compiled_notes = compile_symbolic_directive(
            directive=directive,
            settings=settings,
            instrument=inst,
            genre=genre,
            effective_chords=chords,
            loop_bars=4,
        )
        expected_track = compose_symbolic_track(
            settings=settings,
            role=directive.engine,
            instrument=inst,
            genre=genre,
            effective_chords=chords,
            variation=directive.variation,
        )
        assert compiled_notes == expected_track.notes


def test_turnaround_top_shift_preserves_single_note_voicing() -> None:
    assert _turnaround_top_shift([60], {0, 2, 4, 5, 7, 9, 11}, 48, 72) == [60]


def test_symbolic_chords_custom_bar_patterns_with_anticipation_and_roll() -> None:
    ep = get_instrument("electric_piano_1")
    chords = ["Dm7", "G7", "Cmaj7", "Am7"]
    settings = LoopSettings(key_root="C", key_mode="major", bars=4, genre="funk", chords=chords)
    directive = SymbolicDirective(
        engine="chords",
        voicing="rootless",
        strum_roll=0.03,
        bar_patterns={
            "1": [[0.0, 2.0, "normal"], [3.5, 0.5, "accent", True]],
            "2": [[1.5, 1.5, "soft"]],
        },
    )
    notes = compile_symbolic_directive(
        directive=directive,
        settings=settings,
        instrument=ep,
        genre=get_genre("funk"),
        effective_chords=chords,
        loop_bars=4,
    )
    assert notes

    # Bar 1 beat 0.0: staggered roll onsets (+0.03 per voice)
    bar1_hit1 = sorted(
        [n for n in notes if 0.0 <= n.start_beat < 0.5], key=lambda n: (n.start_beat, n.midi)
    )
    assert len(bar1_hit1) >= 3
    for idx, note in enumerate(bar1_hit1):
        assert note.start_beat == pytest.approx(idx * 0.03, abs=1e-4)

    # Bar 1 beat 3.5 anticipation slot uses bar 2's chord (G7: G=7, B=11, D=2, F=5)
    bar1_antic = [n for n in notes if 3.5 <= n.start_beat < 4.0]
    assert len(bar1_antic) >= 3
    _, _, g7_pcs = chord_pitch_classes("G7")
    assert {n.midi % 12 for n in bar1_antic} <= g7_pcs
    assert 11 in {n.midi % 12 for n in bar1_antic}  # B natural distinguishes G7 from Dm7

    # Bar 2 uses pattern "2" at beat 1.5 (global beat 5.5)
    bar2_notes = [n for n in notes if 4.0 <= n.start_beat < 8.0]
    assert bar2_notes
    assert min(n.start_beat for n in bar2_notes) == pytest.approx(5.5, abs=1e-4)

    # 2-bar pattern tiles cleanly across bars 3 and 4
    bar3_hit1 = [n for n in notes if 8.0 <= n.start_beat < 8.5]
    bar3_antic = [n for n in notes if 11.5 <= n.start_beat < 12.0]
    bar4_notes = [n for n in notes if 12.0 <= n.start_beat < 16.0]
    assert len(bar3_hit1) >= 3
    assert len(bar3_antic) >= 3
    assert min(n.start_beat for n in bar4_notes) == pytest.approx(13.5, abs=1e-4)
    _, _, am7_pcs = chord_pitch_classes("Am7")
    assert {n.midi % 12 for n in bar3_antic} <= am7_pcs


def test_symbolic_bass_custom_bar_patterns_with_tone_tokens() -> None:
    bass_inst = get_instrument("electric_bass_finger")
    chords = ["Dm7", "G7", "Cmaj7", "Am7"]
    settings = LoopSettings(
        key_root="C", key_mode="major", bars=4, genre="deep_house", chords=chords
    )
    directive = SymbolicDirective(
        engine="bass",
        bar_patterns={
            "1": [
                [0.75, 0.5, "root", "accent"],
                [2.5, 0.5, "fifth", "normal"],
                [3.5, 0.5, "approach", "soft"],
            ]
        },
    )
    notes = compile_symbolic_directive(
        directive=directive,
        settings=settings,
        instrument=bass_inst,
        genre=get_genre("deep_house"),
        effective_chords=chords,
        loop_bars=4,
    )
    assert len(notes) == 12  # 3 notes/bar x 4 bars
    assert all((n.start_beat % 4.0) > 0.05 for n in notes)
    for prev, curr in pairwise(notes):
        assert curr.start_beat - prev.start_beat > 0.05
        assert prev.start_beat + prev.duration_beats <= curr.start_beat + 1e-6

    # Bar 1: Dm7 root=D(2), fifth=A(9), approach into G7(7) within 1..3 semitones in C major
    bar1 = [n for n in notes if 0.0 <= n.start_beat < 4.0]
    assert [n.start_beat for n in bar1] == pytest.approx([0.75, 2.5, 3.5])
    assert bar1[0].midi % 12 == 2  # D
    assert bar1[1].midi % 12 == 9  # A
    bar2_root = next(n for n in notes if 4.0 <= n.start_beat < 8.0)
    assert bar2_root.midi % 12 == 7  # G
    assert 1 <= abs(bar1[2].midi - bar2_root.midi) <= 3
    assert (bar1[2].midi % 12) in scale_pitch_classes("C", "major")
    assert bar1[0].velocity > bar1[1].velocity > bar1[2].velocity


def test_symbolic_arp_custom_steps_with_rests() -> None:
    ep = get_instrument("electric_piano_1")
    chords = ["Dm7", "G7", "Cmaj7", "Am7"]
    settings = LoopSettings(key_root="C", key_mode="major", bars=4, genre="funk", chords=chords)
    directive = SymbolicDirective(
        engine="arp",
        arp_rate="16th",
        arp_steps=[0, ".", 2, 1, ".", 3],
    )
    notes = compile_symbolic_directive(
        directive=directive,
        settings=settings,
        instrument=ep,
        genre=get_genre("funk"),
        effective_chords=chords,
        loop_bars=4,
    )
    bar1 = [n for n in notes if 0.0 <= n.start_beat < 4.0]
    # 16 steps with indices 1, 4, 7, 10, 13 being "." rests -> 11 active steps
    expected_beats = [
        step_idx * 0.25 for step_idx in range(16) if [0, ".", 2, 1, ".", 3][step_idx % 6] != "."
    ]
    assert [round(n.start_beat, 4) for n in bar1] == pytest.approx(expected_beats)
    _, _, dm7_pcs = chord_pitch_classes("Dm7")
    assert {n.midi % 12 for n in bar1} <= dm7_pcs


def test_symbolic_half_bar_chord_split_changes_voicing_at_beat_2() -> None:
    ep = get_instrument("electric_piano_1")
    bass_inst = get_instrument("electric_bass_finger")
    chords = ["Dm7 | G7", "Cmaj7", "Am7", "Fmaj7"]

    chord_notes = compose_chords(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=ep,
        voicing="close",
        rhythm="sustained",
        turnaround=False,
    )
    _, _, dm7_pcs = chord_pitch_classes("Dm7")
    _, _, g7_pcs = chord_pitch_classes("G7")
    first_half = [n for n in chord_notes if 0.0 <= n.start_beat < 2.0]
    second_half = [n for n in chord_notes if 2.0 <= n.start_beat < 4.0]
    assert first_half
    assert second_half
    assert {n.midi % 12 for n in first_half} <= dm7_pcs
    assert {n.midi % 12 for n in second_half} <= g7_pcs
    assert 11 in {n.midi % 12 for n in second_half}  # B natural from G7
    assert all(n.start_beat + n.duration_beats <= 2.0 + 1e-6 for n in first_half)

    bass_notes = compose_bass(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=bass_inst,
        pattern="walking_quarter",
        turnaround=False,
    )
    bass_beat0 = [n for n in bass_notes if abs(n.start_beat - 0.0) < 1e-4]
    bass_beat2 = [n for n in bass_notes if abs(n.start_beat - 2.0) < 1e-4]
    assert bass_beat0
    assert bass_beat0[0].midi % 12 == 2  # D
    assert bass_beat2
    assert bass_beat2[0].midi % 12 == 7  # G

    arp_notes = compose_arp(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=ep,
        pattern="up",
        rate="8th",
        turnaround=False,
    )
    arp_first = [n for n in arp_notes if 0.0 <= n.start_beat < 2.0]
    arp_second = [n for n in arp_notes if 2.0 <= n.start_beat < 4.0]
    assert arp_first
    assert {n.midi % 12 for n in arp_first} <= dm7_pcs
    assert arp_second
    assert {n.midi % 12 for n in arp_second} <= g7_pcs


def test_symbolic_chords_respect_arrangement_register_window() -> None:
    ep = get_instrument("electric_piano_1")
    chords = ["Dm7", "G7", "Cmaj7", "Am7"]
    settings = LoopSettings(key_root="C", key_mode="major", bars=4, genre="funk", chords=chords)
    arrangement = ArrangementContext(
        loop_bars=4,
        track_occupancies=(),
        occupied_non_bass_range=(48, 63),
        open_pockets=(0.5, 2.5),
        target_low_midi=64,
        target_high_midi=81,
        bar_active_pcs={},
    )
    directive = SymbolicDirective(engine="chords", voicing="close", rhythm="half_bar_pulse")
    notes = compile_symbolic_directive(
        directive=directive,
        settings=settings,
        instrument=ep,
        genre=get_genre("funk"),
        effective_chords=chords,
        loop_bars=4,
        arrangement=arrangement,
    )
    assert notes
    assert all(64 <= n.midi <= 81 for n in notes)

    arp_notes = compile_symbolic_directive(
        directive=SymbolicDirective(engine="arp", arp_pattern="up", arp_rate="8th"),
        settings=settings,
        instrument=ep,
        genre=get_genre("funk"),
        effective_chords=chords,
        loop_bars=4,
        arrangement=arrangement,
    )
    assert arp_notes
    assert all(64 <= n.midi <= 81 for n in arp_notes)


def test_parse_symbolic_directive_programmable_fields_resilience() -> None:
    parsed = parse_symbolic_directive(
        {
            "engine": "chords",
            "strum_roll": 0.04,
            "bar_patterns": {
                "1": [[0.0, 1.5, "accent"], ["bad", 1.0], [5.0, 0.5]],
                "9": [[0.0, 1.0]],
                "bad": "nope",
            },
            "arp_steps": [0, ".", 2, "rest", 99, True, "bad", "3"],
        }
    )
    assert parsed.strum_roll == 0.04
    assert parsed.bar_patterns == {"1": [[0.0, 1.5, "accent"]]}
    assert parsed.arp_steps == [0, ".", 2, ".", 3]

    invalid = parse_symbolic_directive(
        {
            "engine": "arp",
            "strum_roll": 0.5,
            "bar_patterns": "not-a-dict",
            "arp_steps": [".", "."],
        }
    )
    assert invalid.strum_roll is None
    assert invalid.bar_patterns is None
    assert invalid.arp_steps is None


def test_default_strum_roll_and_passing_bass_tokens_and_track_arrangement() -> None:
    ep = get_instrument("electric_piano_1")
    bass_inst = get_instrument("electric_bass_finger")
    chords = ["Dm7", "G7", "Cmaj7", "Am7"]

    lofi_chords = compose_chords(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=ep,
        role="chords",
        rhythm="sustained",
        genre=get_genre("lofi_neosoul"),
    )
    first_hit = sorted([n for n in lofi_chords if n.start_beat < 0.2], key=lambda n: n.start_beat)
    assert len(first_hit) >= 3
    for idx, note in enumerate(first_hit):
        assert note.start_beat == pytest.approx(idx * 0.02, abs=1e-4)

    lofi_pad = compose_chords(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=ep,
        role="pad",
        rhythm="sustained",
        genre=get_genre("lofi_neosoul"),
    )
    pad_hit = [n for n in lofi_pad if n.start_beat < 0.2]
    assert all(n.start_beat == pytest.approx(0.0, abs=1e-4) for n in pad_hit)

    bass_notes = compose_bass(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=bass_inst,
        bar_patterns={
            "1": [
                [0.0, 0.5, "root", "accent"],
                [1.0, 0.5, "third", 0],
                [2.0, 0.5, "seventh", "normal"],
                [2.5, 0.4, "octave", "normal"],
                [3.5, 0.4, "passing", "ghost"],
            ]
        },
    )
    bar1 = [n for n in bass_notes if 0.0 <= n.start_beat < 4.0]
    assert len(bar1) == 5
    assert bar1[0].midi % 12 == 2  # D
    assert bar1[1].midi % 12 == 5  # F (minor 3rd of Dm7)
    assert bar1[2].midi % 12 == 0  # C (b7 of Dm7)
    assert bar1[3].midi % 12 == 2  # D octave
    assert (bar1[4].midi % 12) in scale_pitch_classes("C", "major")

    arrangement = ArrangementContext(
        loop_bars=4,
        track_occupancies=(),
        occupied_non_bass_range=(48, 63),
        open_pockets=(0.5, 2.5),
        target_low_midi=64,
        target_high_midi=81,
        bar_active_pcs={},
    )
    settings = LoopSettings(key_root="C", key_mode="major", bars=4, genre="funk", chords=chords)
    track = compose_symbolic_track(
        settings=settings,
        role="chords",
        instrument=ep,
        genre=get_genre("funk"),
        effective_chords=chords,
        variation=0,
        arrangement=arrangement,
    )
    assert track.notes
    assert all(64 <= n.midi <= 81 for n in track.notes)


def test_symbolic_bass_bar_patterns_accept_numeric_degree_aliases() -> None:
    bass_inst = get_instrument("electric_bass_finger")
    chords = ["Dm7", "G7", "Cmaj7", "Am7"]
    notes = compose_bass(
        chords=chords,
        key_root="C",
        key_mode="major",
        loop_bars=4,
        instrument=bass_inst,
        bar_patterns={
            "1": [
                [0.0, 0.5, "1", "accent"],
                [0.75, 0.5, "3", "normal"],
                [1.5, 0.5, "5", "normal"],
                [2.25, 0.5, "7", "soft"],
                [3.0, 0.5, "8", "normal"],
            ]
        },
    )
    bar1 = [n for n in notes if 0.0 <= n.start_beat < 4.0]
    assert len(bar1) == 5
    # Dm7: root=D(2), 3rd=F(5), 5th=A(9), 7th=C(0), octave=D(2) +12 semitones above root
    assert bar1[0].midi % 12 == 2
    assert bar1[1].midi % 12 == 5
    assert bar1[2].midi % 12 == 9
    assert bar1[3].midi % 12 == 0
    assert bar1[4].midi == bar1[0].midi + 12
