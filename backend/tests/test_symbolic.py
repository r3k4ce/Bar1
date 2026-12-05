"""Tests for shared symbolic schemas and pure-Python symbolic composition engines."""

from __future__ import annotations

from itertools import pairwise

import pytest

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
                    assert all(
                        0.0 <= n.start_beat < bars * 4.0
                        and n.duration_beats >= MIN_DURATION_BEATS
                        and n.start_beat + n.duration_beats <= bars * 4.0 + 1e-6
                        and 45 <= n.velocity <= 120
                        and abs(n.start_beat * 4.0 - round(n.start_beat * 4.0)) < 1e-6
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
