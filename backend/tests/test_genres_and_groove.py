import io
import statistics

import mido
import pytest
from pydantic import ValidationError

from bar1_backend.catalog import (
    GENRE_IDS,
    INSTRUMENTS_BY_ID,
    KEY_ROOTS,
    MUSICAL_ROLES,
    KeyMode,
    infer_role_from_instrument,
    mode_family_for_key_mode,
)
from bar1_backend.critic import (
    critique_track,
)
from bar1_backend.critic import (
    infer_role_from_instrument as critic_infer_role_from_instrument,
)
from bar1_backend.genres import (
    GENRES,
    GenreMetricsProfile,
    GenrePack,
    RoleRecipe,
    describe_chord_tones,
    format_chord_chart_for_prompt,
    format_few_shot_example,
    get_genre,
    get_genre_metrics_profile,
    resolve_musical_role,
    suggest_chord_progression,
    transpose_bars_from_c,
)
from bar1_backend.groove import apply_groove, apply_swing_to_beat
from bar1_backend.midi_compiler import compile_loop_midi
from bar1_backend.prompts import build_generate_user_prompt
from bar1_backend.reference_starters import STARTER_SPECS
from bar1_backend.schemas import LoopSettings, NoteEvent, ReferenceClipMeta, TrackData
from bar1_backend.theory import parse_octave_range, pitch_to_midi


def test_all_13_genre_packs_and_transposition() -> None:
    expected_default_bpms = {
        "lofi_neosoul": 84,
        "deep_house": 122,
        "synthwave": 108,
        "jazz_swing": 130,
        "funk": 108,
        "bossa_nova": 124,
        "trap_dark_rnb": 140,
        "uk_garage": 130,
        "reggae_dub": 80,
        "afrobeat": 112,
        "cinematic_ambient": 80,
        "techno_acid": 135,
        "classic_trance": 138,
    }
    assert len(GENRES) == 13
    assert tuple(genre.id for genre in GENRES) == GENRE_IDS
    for genre in GENRES:
        pack = get_genre(genre.id)
        assert pack.bpm_range[0] <= pack.default_bpm <= pack.bpm_range[1]
        assert pack.default_bpm == expected_default_bpms[pack.id]
        assert len(pack.chord_templates) >= 2
        chords_4, used = suggest_chord_progression(pack.id, "D", "dorian", variation=0)
        assert used == pack.id
        assert len(chords_4) == 4
        chords_8, used_8 = suggest_chord_progression(pack.id, "D", "dorian", variation=0, bars=8)
        assert used_8 == pack.id
        assert len(chords_8) == 8
        tones = describe_chord_tones(chords_8)
        assert len(tones) == 8
        anchor = format_few_shot_example(pack, target_key_root="Eb", role="bass")
        assert anchor.startswith("{")

    transposed = transpose_bars_from_c({"1": [["C4", 0.0, 1.0, 80]]}, "D")
    assert transposed["1"][0][0] == "D4"

    chart_prompt = format_chord_chart_for_prompt(["Am9", "Fmaj7", ""])
    assert "Bar 1: Am9 (A, C, E, G, B)" in chart_prompt
    assert "Bar 3: (free)" in chart_prompt
    assert format_chord_chart_for_prompt([]) == ""

    with pytest.raises(ValueError, match="Unknown genre"):
        get_genre("polka_wave")


def test_genre_pack_validates_default_bpm_within_bpm_range() -> None:
    base = get_genre("lofi_neosoul").model_dump()
    with pytest.raises(ValidationError, match="default_bpm"):
        GenrePack(**{**base, "default_bpm": 140})
    with pytest.raises(ValidationError, match="default_bpm"):
        GenrePack(**{**base, "default_bpm": 60})


def test_classic_trance_genre_pack_and_prompt() -> None:
    pack = get_genre("classic_trance")
    assert pack.label == "Classic Trance (Dutch)"
    assert pack.bpm_range == (134, 140)
    assert pack.default_bpm == 138
    assert pack.recommended_modes == ("minor", "dorian", "phrygian", "harmonic_minor")
    assert pack.default_swing == 0.0
    assert pack.default_swing_grid == "16th"
    assert pack.default_humanize == 0.004
    assert pack.default_pocket_beats == 0.0

    for root in KEY_ROOTS:
        for variation in range(4):
            chords_4, _ = suggest_chord_progression(
                "classic_trance", root, "minor", variation=variation, bars=4
            )
            assert len(chords_4) == 4
            assert all("(" in desc for desc in describe_chord_tones(chords_4, bars=4))
        for variation in range(2):
            chords_8, _ = suggest_chord_progression(
                "classic_trance", root, "minor", variation=variation, bars=8
            )
            assert len(chords_8) == 8
            assert all("(" in desc for desc in describe_chord_tones(chords_8, bars=8))

    for role in ("chords", "bass", "melody"):
        bars = pack.few_shot_c_bars[role]
        assert set(bars.keys()) == {"1", "2"}
        for items in bars.values():
            assert len(items) > 0
            for pitch, beat, dur, vel in items:
                assert isinstance(pitch, str)
                assert 0.0 <= float(beat) < 4.0
                assert float(dur) > 0.0
                assert 1 <= int(vel) <= 127

    settings = LoopSettings(key_root="D", key_mode="minor", bpm=138, genre="classic_trance")
    prompt = build_generate_user_prompt(
        settings=settings,
        prompt="Rolling 16th bassline",
        instrument=None,
        existing_tracks=[],
        jev_role="bass",
        genre=pack,
    )
    assert "Genre Style Pack (Classic Trance (Dutch))" in prompt


def test_swing_and_deterministic_groove() -> None:
    assert apply_swing_to_beat(0.25, 0.0, "16th") == 0.25
    assert apply_swing_to_beat(0.25, 1.0, "16th") == pytest.approx(0.25 + 1.0 / 12.0)
    assert apply_swing_to_beat(0.5, 1.0, "8th") == pytest.approx(0.5 + 1.0 / 6.0)

    notes = [
        NoteEvent(midi=60, pitch="C4", start_beat=0.0, duration_beats=0.5, velocity=80),
        NoteEvent(midi=64, pitch="E4", start_beat=0.25, duration_beats=0.5, velocity=84),
        NoteEvent(midi=67, pitch="G4", start_beat=31.75, duration_beats=0.25, velocity=90),
    ]
    g1 = apply_groove(
        notes,
        swing_amount=0.5,
        swing_grid="16th",
        humanize=0.015,
        pocket_offset_beats=0.02,
        track_seed="t1",
    )
    g2 = apply_groove(
        notes,
        swing_amount=0.5,
        swing_grid="16th",
        humanize=0.015,
        pocket_offset_beats=0.02,
        track_seed="t1",
    )
    assert g1 == g2
    assert g1[1].start_beat > 0.25
    assert all(0.0 <= n.start_beat < 32.0 for n in g1)
    assert all(n.start_beat + n.duration_beats <= 32.0 + 1e-6 for n in g1)

    g_4bar = apply_groove(notes, swing_amount=0.5, track_seed="t1", loop_bars=4)
    assert len(g_4bar) == 2
    assert all(0.0 <= n.start_beat < 16.0 for n in g_4bar)


def test_grooved_midi_export_shifts_swung_notes() -> None:
    track = TrackData(
        id="t1",
        name="EP",
        instrument_id="electric_piano_1",
        notes=[NoteEvent(midi=60, pitch="C4", start_beat=0.25, duration_beats=0.5, velocity=80)],
    )
    straight_bytes = compile_loop_midi(
        LoopSettings(key_root="C", key_mode="dorian", bpm=120, swing=0.0),
        [track],
    )
    swung_bytes = compile_loop_midi(
        LoopSettings(key_root="C", key_mode="dorian", bpm=120, swing=0.75, swing_grid="16th"),
        [track],
    )
    straight_mid = mido.MidiFile(file=io.BytesIO(straight_bytes))
    swung_mid = mido.MidiFile(file=io.BytesIO(swung_bytes))

    def first_note_tick(mid: mido.MidiFile) -> int:
        total = 0
        for msg in mid.tracks[1]:
            total += msg.time
            if msg.type == "note_on" and msg.velocity > 0:
                return total
        return 0

    assert first_note_tick(swung_mid) > first_note_tick(straight_mid)


def test_format_chord_chart_mirrors_4_bar_chords_into_empty_bars_5_to_8() -> None:
    chart = format_chord_chart_for_prompt(["Am9", "Fmaj7", "Dm9", "E7"], bars=8)
    assert "Bar 1: Am9" in chart
    assert "Bar 5: Am9" in chart
    assert "Bar 8: E7" in chart

    explicit_8 = format_chord_chart_for_prompt(
        ["Am9", "Fmaj7", "Dm9", "E7", "Cmaj7", "", "", ""], bars=8
    )
    assert "Bar 5: Cmaj7" in explicit_8
    assert "Bar 6: Fmaj7" in explicit_8


def test_genre_packs_critic_metadata() -> None:
    for genre in GENRES:
        assert genre.chromatic_tolerance in {"strict", "moderate", "chromatic"}

    assert {g.id for g in GENRES if g.chromatic_tolerance == "strict"} == {
        "classic_trance",
        "techno_acid",
        "synthwave",
        "reggae_dub",
        "cinematic_ambient",
        "afrobeat",
        "trap_dark_rnb",
    }
    assert {g.id for g in GENRES if g.chromatic_tolerance == "moderate"} == {
        "deep_house",
        "uk_garage",
        "funk",
    }
    assert {g.id for g in GENRES if g.chromatic_tolerance == "chromatic"} == {
        "jazz_swing",
        "lofi_neosoul",
        "bossa_nova",
    }
    assert {g.id for g in GENRES if g.bass_avoid_downbeat} == {
        "classic_trance",
        "deep_house",
    }
    assert {g.id for g in GENRES if g.offbeat_chords_only} == {"reggae_dub"}


def _tile_two_bar_fixture(
    bars_dict: dict[str, list[list[str | float | int]]],
    instrument_id: str,
    name: str,
) -> TrackData:
    notes: list[NoteEvent] = []
    for cycle in range(2):
        bar_offset = cycle * 8.0
        for bar_key, tuples in bars_dict.items():
            bar_idx = int(bar_key) - 1
            for raw_pitch, beat_in_bar, dur, vel in tuples:
                pitch = str(raw_pitch)
                notes.append(
                    NoteEvent(
                        midi=pitch_to_midi(pitch),
                        pitch=pitch,
                        start_beat=round(bar_offset + bar_idx * 4.0 + float(beat_in_bar), 4),
                        duration_beats=float(dur),
                        velocity=int(vel),
                    )
                )
    notes.sort(key=lambda item: (item.start_beat, item.midi))
    return TrackData(
        id="fixture",
        name=name,
        instrument_id=instrument_id,
        notes=notes,
        bars=4,
    )


def test_mode_family_and_infer_role_from_instrument() -> None:
    assert MUSICAL_ROLES == ("chords", "pad", "bass", "arp", "melody", "counter_melody")
    for minor_mode in ("minor", "dorian", "phrygian", "harmonic_minor", "pentatonic_minor"):
        assert mode_family_for_key_mode(minor_mode) == "minor"
    for major_mode in ("major", "lydian", "mixolydian"):
        assert mode_family_for_key_mode(major_mode) == "major"
    with pytest.raises(ValueError, match="Unsupported key_mode"):
        mode_family_for_key_mode("locrian")  # type: ignore[arg-type]

    assert critic_infer_role_from_instrument is infer_role_from_instrument
    assert infer_role_from_instrument(INSTRUMENTS_BY_ID["electric_bass_finger"]) == "bass"
    assert infer_role_from_instrument(INSTRUMENTS_BY_ID["synth_bass_1"]) == "bass"
    assert infer_role_from_instrument(INSTRUMENTS_BY_ID["pad_2_warm"]) == "pad"
    assert infer_role_from_instrument(INSTRUMENTS_BY_ID["lead_2_sawtooth"]) == "melody"
    assert infer_role_from_instrument(INSTRUMENTS_BY_ID["electric_piano_1"]) is None


def test_reference_clip_meta_role_and_mode_family_defaults() -> None:
    legacy = ReferenceClipMeta(
        id="upload-1",
        name="Legacy",
        genre_id="funk",
        key_root="C",
        note_count=12,
        source="upload",
    )
    assert legacy.role is None
    assert legacy.mode_family is None

    tagged = ReferenceClipMeta(
        id="builtin-classic-trance-arp",
        name="Trance Arp",
        genre_id="classic_trance",
        key_root="C",
        note_count=32,
        source="builtin",
        role="arp",
        mode_family="minor",
    )
    assert tagged.role == "arp"
    assert tagged.mode_family == "minor"


def test_all_13_genres_have_blueprints_recipes_and_5_few_shot_buckets() -> None:
    assert len(GENRES) == 13
    expected_few_shot_keys = {"chords", "pad", "bass", "arp", "melody"}

    for genre in GENRES:
        assert genre.avoid_rules.strip(), f"{genre.id} missing avoid_rules"
        assert set(genre.role_recipes.keys()) == set(MUSICAL_ROLES)

        for role in MUSICAL_ROLES:
            recipe = genre.role_recipes[role]
            assert isinstance(recipe, RoleRecipe)
            assert len(recipe.preferred_instruments) >= 1
            assert recipe.register_hint.strip()
            hint_min, hint_max = parse_octave_range(recipe.register_hint)
            for inst_id in recipe.preferred_instruments:
                assert inst_id in INSTRUMENTS_BY_ID, (
                    f"{genre.id}.{role} references unknown instrument {inst_id!r}"
                )
                inst_min, inst_max = parse_octave_range(INSTRUMENTS_BY_ID[inst_id].octave_range)
                assert inst_min <= hint_min, (
                    f"{genre.id}.{role} instrument {inst_id} range "
                    f"{INSTRUMENTS_BY_ID[inst_id].octave_range} starts above "
                    f"register_hint {recipe.register_hint}"
                )
                assert hint_max <= inst_max, (
                    f"{genre.id}.{role} instrument {inst_id} range "
                    f"{INSTRUMENTS_BY_ID[inst_id].octave_range} ends below "
                    f"register_hint {recipe.register_hint}"
                )
            assert recipe.rhythm_recipe.strip()
            assert recipe.voicing_or_contour.strip()

        assert expected_few_shot_keys.issubset(genre.few_shot_c_bars.keys())
        for bucket in expected_few_shot_keys:
            bars = genre.few_shot_c_bars[bucket]
            assert set(bars.keys()) == {"1", "2"}, f"{genre.id}.{bucket} must have bars 1 and 2"
            for bar_notes in bars.values():
                assert len(bar_notes) > 0
                for pitch, beat, dur, vel in bar_notes:
                    assert isinstance(pitch, str)
                    assert 0.0 <= float(beat) < 4.0
                    assert float(dur) > 0.0
                    assert 1 <= int(vel) <= 127


def test_format_few_shot_example_uses_dedicated_arp_and_pad_and_melody_fallback() -> None:
    for pack in GENRES:
        arp_json = format_few_shot_example(pack, "C", "arp")
        pad_json = format_few_shot_example(pack, "C", "pad")
        chords_json = format_few_shot_example(pack, "C", "chords")
        melody_json = format_few_shot_example(pack, "C", "melody")
        counter_json = format_few_shot_example(pack, "C", "counter_melody")

        assert arp_json != chords_json, f"{pack.id}: arp should not collapse into chords"
        assert arp_json != pad_json, f"{pack.id}: arp should differ from pad"
        assert pad_json != chords_json, f"{pack.id}: pad should differ from chords"
        assert counter_json == melody_json, f"{pack.id}: counter_melody should fall back to melody"


def test_resolve_musical_role_priority_keywords_and_instrument_fallback() -> None:
    bass_inst = INSTRUMENTS_BY_ID["electric_bass_finger"]
    pad_inst = INSTRUMENTS_BY_ID["pad_2_warm"]
    lead_inst = INSTRUMENTS_BY_ID["lead_2_sawtooth"]
    rhodes_inst = INSTRUMENTS_BY_ID["electric_piano_1"]

    # 1. Valid jev_role takes highest priority (including case/whitespace normalization).
    assert resolve_musical_role("arp", "Warm chords", bass_inst) == "arp"
    assert resolve_musical_role(" ARP ", "Warm chords", bass_inst) == "arp"
    assert resolve_musical_role(" Chords ", "Rolling bassline", None) == "chords"
    assert resolve_musical_role("counter_melody", "Grooving bassline", None) == "counter_melody"

    # Invalid/blank jev_role falls through to prompt keywords.
    assert resolve_musical_role("not_a_role", "Rolling 16th bassline", None) == "bass"

    # 2. Prompt keyword inference when jev_role is None.
    assert resolve_musical_role(None, "Driving 16th arp sequence", rhodes_inst) == "arp"
    assert resolve_musical_role(None, "Gentle bell arpeggio turnaround", None) == "arp"
    assert resolve_musical_role(None, "Warm sustained synth pad chords", rhodes_inst) == "pad"
    assert resolve_musical_role(None, "Atmospheric string swell", None) == "pad"
    assert resolve_musical_role(None, "Pocket bassline locking to chord roots", None) == "bass"
    assert resolve_musical_role(None, "Deep 808 sub bass", None) == "bass"
    assert (
        resolve_musical_role(None, "Deep sub-bass drone", INSTRUMENTS_BY_ID["synth_bass_1"])
        == "bass"
    )
    assert resolve_musical_role(None, "808 swell", None) == "bass"
    assert resolve_musical_role(None, "Playful counter-melody above the lead", None) == (
        "counter_melody"
    )
    assert resolve_musical_role(None, "Subtle counter melody line", None) == "counter_melody"
    assert resolve_musical_role(None, "Soaring anthem lead melody hook", None) == "melody"
    assert resolve_musical_role(None, "Warm lush 9th chords", rhodes_inst) == "chords"
    assert resolve_musical_role(None, "Tight syncopated organ stabs", rhodes_inst) == "chords"

    # 3. Instrument fallback when prompt gives no role clue.
    assert resolve_musical_role(None, "Warm nocturnal texture", pad_inst) == "pad"
    assert resolve_musical_role(None, "Deep pocket", bass_inst) == "bass"
    assert resolve_musical_role(None, "Nocturnal phrase", lead_inst) == "melody"
    assert resolve_musical_role(None, "Gentle accompaniment", rhodes_inst) is None
    assert resolve_musical_role(None, "Gentle accompaniment", None) is None
    assert resolve_musical_role(None, "   ", pad_inst) == "pad"
    assert resolve_musical_role(None, "", None) is None


def test_resolve_musical_role_subject_position_and_companion_clauses() -> None:
    rhodes_inst = INSTRUMENTS_BY_ID["electric_piano_1"]

    # Trailing companion/spacing clauses must not hijack the subject role.
    assert (
        resolve_musical_role(None, "Warm Rhodes chords leaving room for the bass", rhodes_inst)
        == "chords"
    )
    assert resolve_musical_role(None, "Lead melody over 808 bass", None) == "melody"
    assert resolve_musical_role(None, "Chords to sit above the bassline", rhodes_inst) == "chords"
    assert (
        resolve_musical_role(None, "Over the 808 bass, warm Rhodes chords", rhodes_inst) == "chords"
    )
    assert (
        resolve_musical_role(
            None,
            "Over the 808 bass, warm Rhodes chords leaving room for the lead",
            rhodes_inst,
        )
        == "chords"
    )
    assert resolve_musical_role(None, "Over the 808 bass", rhodes_inst) is None
    assert resolve_musical_role(None, "Warm Rhodes leaving room for the bass", rhodes_inst) is None
    assert resolve_musical_role(None, "make it sparser leaving room for the bass", None) is None

    # Earliest position and tie-breaking within the subject clause.
    assert resolve_musical_role(None, "Classic trance arpeggiator", None) == "arp"
    assert resolve_musical_role(None, "synth pad chords", rhodes_inst) == "pad"
    assert resolve_musical_role(None, "warm chord pad", rhodes_inst) == "pad"
    assert resolve_musical_role(None, "arpeggiated chords", None) == "arp"
    assert resolve_musical_role(None, "chord arpeggio", None) == "arp"
    assert resolve_musical_role(None, "Supporting synth pad", None) == "pad"
    assert resolve_musical_role(None, "Melodic bassline", None) == "bass"
    assert resolve_musical_role(None, "Warm melodic Rhodes phrase", None) == "melody"
    assert resolve_musical_role(None, "Deep sub-bass drone", None) == "bass"
    assert resolve_musical_role(None, "808 swell", None) == "bass"


def test_all_65_role_few_shots_pass_critic_with_zero_hard_issues() -> None:
    mode_overrides: dict[str, KeyMode] = {"deep_house": "minor"}
    checked = 0

    for genre in GENRES:
        key_mode = mode_overrides.get(genre.id, genre.recommended_modes[0])
        assert key_mode in genre.recommended_modes
        settings = LoopSettings(key_root="C", key_mode=key_mode, bars=4, genre=genre.id)

        for role in ("chords", "pad", "bass", "arp", "melody"):
            for inst_id in genre.role_recipes[role].preferred_instruments:
                inst = INSTRUMENTS_BY_ID[inst_id]
                track = _tile_two_bar_fixture(
                    genre.few_shot_c_bars[role],
                    instrument_id=inst_id,
                    name=f"{genre.id}-{role}",
                )
                for eval_role in (role, None):
                    report = critique_track(
                        track,
                        settings,
                        inst,
                        existing_tracks=[],
                        genre=genre,
                        role=eval_role,
                    )
                    assert report.hard_issues == [], (
                        f"{genre.id}.{role} ({key_mode}, inst={inst_id}, eval_role={eval_role}) "
                        f"had hard issues: {report.hard_issues}"
                    )
            checked += 1

    assert checked == 65


def test_describe_chord_tones_supports_half_bar_splits() -> None:
    tones = describe_chord_tones(["Dm7 | G7", "Cmaj7", "   ", " | Fmaj7"], bars=4)
    assert "Dm7 (" in tones[0]
    assert "G7 (" in tones[0]
    assert " | " in tones[0]
    assert tones[1].startswith("Cmaj7 (")
    assert tones[2] == ""
    assert tones[3].startswith("Fmaj7 (")
    assert "|" not in tones[3]


def test_all_13_genres_have_valid_metrics_profiles_for_all_roles() -> None:
    for genre in GENRES:
        assert set(genre.metrics_profiles.keys()) == set(MUSICAL_ROLES)
        for role in MUSICAL_ROLES:
            profile = get_genre_metrics_profile(genre, role)
            assert profile is not None
            assert isinstance(profile, GenreMetricsProfile)
            lo_n, hi_n = profile.notes_per_bar_range
            assert 0.5 <= lo_n < hi_n
            lo_s, hi_s = profile.syncopation_range
            assert 0.0 <= lo_s <= hi_s <= 1.0
            lo_d, hi_d = profile.median_duration_range
            assert 0.1 <= lo_d <= hi_d <= 4.0
            low_m, high_m = parse_octave_range(profile.register_band)
            assert low_m < high_m
            assert profile.register_band == genre.role_recipes[role].register_hint


def test_get_genre_metrics_profile_handles_none_fallback_and_idiom_profiles() -> None:
    lofi = get_genre("lofi_neosoul")
    assert get_genre_metrics_profile(None, "bass") is None
    assert get_genre_metrics_profile(lofi, None) is None
    assert get_genre_metrics_profile(None, None) is None

    # Direct GenrePack without pre-populated metrics_profiles falls back cleanly.
    stripped = lofi.model_copy(update={"metrics_profiles": {}})
    fallback_profile = get_genre_metrics_profile(stripped, "chords")
    assert fallback_profile is not None
    assert fallback_profile.register_band == lofi.role_recipes["chords"].register_hint

    # Verify key genre idiom distinctions.
    reggae_chords = get_genre_metrics_profile(get_genre("reggae_dub"), "chords")
    assert reggae_chords is not None
    assert reggae_chords.syncopation_range[0] >= 0.75
    assert reggae_chords.median_duration_range[1] <= 0.5

    ambient_pad = get_genre_metrics_profile(get_genre("cinematic_ambient"), "pad")
    assert ambient_pad is not None
    assert ambient_pad.notes_per_bar_range[1] <= 6.0
    assert ambient_pad.median_duration_range[0] >= 1.5

    deep_house_bass = get_genre_metrics_profile(get_genre("deep_house"), "bass")
    assert deep_house_bass is not None
    assert deep_house_bass.syncopation_range[0] >= 0.50

    synthwave_bass = get_genre_metrics_profile(get_genre("synthwave"), "bass")
    assert synthwave_bass is not None
    assert synthwave_bass.notes_per_bar_range[0] >= 6.0
    assert synthwave_bass.syncopation_range[0] == 0.0

    trance_arp = get_genre_metrics_profile(get_genre("classic_trance"), "arp")
    assert trance_arp is not None
    assert trance_arp.notes_per_bar_range[1] >= 16.0


def _assert_events_fit_profile(
    label: str,
    events: list[tuple[float, float]],
    bars: int,
    profile: GenreMetricsProfile,
) -> None:
    ordered = sorted(events, key=lambda item: item[0])
    clusters: list[list[tuple[float, float]]] = []
    for item in ordered:
        if clusters and item[0] - clusters[-1][0][0] <= 0.05:
            clusters[-1].append(item)
        else:
            clusters.append([item])

    notes_per_bar = len(ordered) / float(bars)
    syncopation = sum(
        1 for cluster in clusters if min(cluster[0][0] % 1.0, 1.0 - (cluster[0][0] % 1.0)) > 0.08
    ) / len(clusters)
    median_duration = statistics.median(item[1] for item in ordered)

    lo_n, hi_n = profile.notes_per_bar_range
    lo_s, hi_s = profile.syncopation_range
    lo_d, hi_d = profile.median_duration_range
    assert lo_n <= notes_per_bar <= hi_n, f"{label}: notes_per_bar={notes_per_bar}"
    assert lo_s <= syncopation <= hi_s, f"{label}: syncopation={syncopation}"
    assert lo_d <= median_duration <= hi_d, f"{label}: median_duration={median_duration}"


def test_all_52_starter_clips_and_65_few_shots_fit_genre_metrics_profile_ranges() -> None:
    assert len(STARTER_SPECS) == 52
    for spec in STARTER_SPECS:
        genre = get_genre(spec.genre_id)
        profile = get_genre_metrics_profile(genre, spec.role)
        assert profile is not None
        _assert_events_fit_profile(
            spec.id,
            [(item[1], item[2]) for item in spec.notes],
            bars=2,
            profile=profile,
        )

    for genre in GENRES:
        for role in ("chords", "pad", "bass", "arp", "melody"):
            profile = get_genre_metrics_profile(genre, role)
            assert profile is not None
            bars_dict = genre.few_shot_c_bars[role]
            events = [
                ((int(bar_key) - 1) * 4.0 + float(beat), float(dur))
                for bar_key, tuples in bars_dict.items()
                for _, beat, dur, _ in tuples
            ]
            _assert_events_fit_profile(
                f"{genre.id}.{role}",
                events,
                bars=len(bars_dict),
                profile=profile,
            )
