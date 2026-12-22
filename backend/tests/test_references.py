import io
import json
from pathlib import Path

import mido
import pytest
from fastapi.testclient import TestClient
from helpers import make_test_midi

from bar1_backend.catalog import GENRE_IDS, INSTRUMENTS, KeyMode
from bar1_backend.critic import critique_track
from bar1_backend.genres import GENRES_BY_ID
from bar1_backend.reference_starters import LEGACY_STARTER_ALIASES, STARTER_SPECS
from bar1_backend.references import (
    ReferenceLibrary,
    _analyze_midi_reference_bytes,
    detect_midi_key_and_mode,
    parse_midi_reference_bytes,
)
from bar1_backend.schemas import LoopSettings, NoteEvent, TrackData
from bar1_backend.theory import (
    pitch_to_midi,
    root_semitone,
    tile_notes_to_bars,
    transpose_bar_notes,
)


def _make_poly_midi(
    key: str = "C",
    events: list[tuple[int, float, float]] | None = None,
    include_key_sig: bool = True,
) -> bytes:
    tpb = 480
    mid = mido.MidiFile(type=1, ticks_per_beat=tpb)
    if include_key_sig:
        meta = mido.MidiTrack()
        meta.append(mido.MetaMessage("key_signature", key=key, time=0))
        meta.append(mido.MetaMessage("end_of_track", time=0))
        mid.tracks.append(meta)

    tr = mido.MidiTrack()
    edges: list[tuple[int, int, int, int]] = []
    for pitch, start_beat, dur_beats in events or [(60, 0.0, 1.0)]:
        s_tick = round(start_beat * tpb)
        e_tick = max(s_tick + 60, round((start_beat + dur_beats) * tpb))
        edges.append((s_tick, 1, pitch, 84))
        edges.append((e_tick, 0, pitch, 0))
    edges.sort(key=lambda item: (item[0], item[1], item[2]))

    cursor = 0
    for tick, is_on, pitch, vel in edges:
        delta = tick - cursor
        cursor = tick
        tr.append(
            mido.Message(
                "note_on" if is_on else "note_off",
                note=pitch,
                velocity=vel,
                channel=0,
                time=delta,
            )
        )
    tr.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(tr)
    buf = io.BytesIO()
    mid.save(file=buf)
    return buf.getvalue()


def test_parse_midi_reference_bytes_and_errors() -> None:
    raw = make_test_midi(key="Dm", notes=[(62, 0, 240), (65, 240, 240)])
    bars, root, count = parse_midi_reference_bytes(raw)
    assert root == "D"
    assert count == 2
    assert "1" in bars

    with pytest.raises(ValueError, match="Could not parse"):
        parse_midi_reference_bytes(b"not-a-midi")

    empty_raw = make_test_midi(key="C", notes=[])
    with pytest.raises(ValueError, match="no pitched notes"):
        parse_midi_reference_bytes(empty_raw)


def test_reference_library_52_starters_and_protected_builtins(
    ref_library: ReferenceLibrary,
) -> None:
    lib = ref_library
    starters = [c for c in lib.list_references() if c.source == "builtin"]
    assert len(starters) == 52

    by_genre: dict[str, set[str]] = {}
    for clip in starters:
        assert clip.genre_id is not None
        assert clip.genre_id in GENRE_IDS
        assert clip.role in {"chords", "bass", "arp", "melody"}
        assert clip.mode_family in {"minor", "major"}
        by_genre.setdefault(clip.genre_id, set()).add(clip.role)
    assert set(by_genre.keys()) == set(GENRE_IDS)
    assert all(roles == {"chords", "bass", "arp", "melody"} for roles in by_genre.values())

    assert lib.delete_uploaded_reference("builtin-lofi-chords") is False
    assert lib.delete_uploaded_reference("builtin-classic-trance-arp") is False

    raw = make_test_midi(key="D", notes=[(62, 0, 480), (66, 480, 480)])
    uploaded = lib.save_uploaded_reference(
        "groove.mid", raw, genre_id="funk", custom_name="My Funk"
    )
    assert uploaded.source == "upload"
    assert uploaded.genre_id == "funk"

    # Auto-retrieve with role=None prefers user upload and transposes D -> F (+3 semitones)
    name, bars_json = lib.retrieve_reference_context(
        genre_id="funk",
        reference_id=None,
        target_key_root="F",
    )
    assert name == "My Funk"
    assert bars_json is not None
    assert "F4" in bars_json

    assert lib.retrieve_reference_context("funk", "none", "C") == (None, None)
    assert lib.delete_uploaded_reference(uploaded.id) is True

    with pytest.raises(ValueError, match="extension"):
        lib.save_uploaded_reference("bad.txt", raw)


def test_legacy_starter_aliases_retrieve_transposed_context(
    ref_library: ReferenceLibrary,
) -> None:
    lib = ref_library
    assert len(LEGACY_STARTER_ALIASES) == 7
    clips_by_id = {c.id: c for c in lib.list_references()}

    for legacy_id, target_id in LEGACY_STARTER_ALIASES.items():
        assert target_id in clips_by_id
        name, bars_json = lib.retrieve_reference_context(
            genre_id=None,
            reference_id=legacy_id,
            target_key_root="D",
        )
        assert name == clips_by_id[target_id].name
        assert bars_json is not None
        parsed = json.loads(bars_json)
        assert "1" in parsed
        assert len(parsed["1"]) > 0


def test_detect_midi_role_and_mode() -> None:
    bass_minor_raw = _make_poly_midi(
        key="Cm",
        events=[
            (36, 0.0, 0.5),
            (39, 0.75, 0.5),
            (43, 1.5, 0.5),
            (46, 2.5, 0.5),
            (36, 4.0, 0.5),
            (44, 5.0, 0.5),
        ],
    )
    assert _analyze_midi_reference_bytes(bass_minor_raw)[3:] == ("bass", "minor")

    # Driving 8th-note bass must still be detected as bass, never arp
    driving_bass_raw = _make_poly_midi(
        key="C",
        events=[(36 if step % 4 != 2 else 48, step * 0.5, 0.35) for step in range(8)]
        + [(32 if step % 4 != 2 else 44, 4.0 + step * 0.5, 0.35) for step in range(8)],
    )
    assert _analyze_midi_reference_bytes(driving_bass_raw)[3:] == ("bass", "minor")

    chords_major_raw = _make_poly_midi(
        key="C",
        events=[
            (60, 0.0, 0.75),
            (64, 0.0, 0.75),
            (67, 0.0, 0.75),
            (71, 0.0, 0.75),
            (65, 1.5, 0.75),
            (69, 1.5, 0.75),
            (72, 1.5, 0.75),
            (64, 4.0, 1.0),
            (67, 4.0, 1.0),
            (71, 4.0, 1.0),
        ],
    )
    assert _analyze_midi_reference_bytes(chords_major_raw)[3:] == ("chords", "major")

    pad_minor_raw = _make_poly_midi(
        key="C",
        include_key_sig=False,
        events=[
            (48, 0.0, 2.5),
            (55, 0.0, 2.5),
            (63, 0.0, 2.5),
            (56, 4.0, 2.5),
            (63, 4.0, 2.5),
            (67, 4.0, 2.5),
        ],
    )
    assert _analyze_midi_reference_bytes(pad_minor_raw)[3:] == ("pad", "minor")

    arp_pitches = [60, 63, 67, 70, 60, 63, 67, 70, 60, 63, 67, 70, 68, 67, 63, 60]
    arp_minor_raw = _make_poly_midi(
        key="C",
        events=[(pitch, idx * 0.25, 0.2) for idx, pitch in enumerate(arp_pitches)],
    )
    assert _analyze_midi_reference_bytes(arp_minor_raw)[3:] == ("arp", "minor")

    melody_major_raw = _make_poly_midi(
        key="C",
        events=[
            (64, 0.5, 0.75),
            (67, 1.5, 1.0),
            (69, 2.5, 1.25),
            (72, 4.0, 1.5),
            (71, 6.0, 1.0),
        ],
    )
    assert _analyze_midi_reference_bytes(melody_major_raw)[3:] == ("melody", "major")


def test_upload_auto_tags_role_and_honors_override_and_legacy_index(
    ref_library: ReferenceLibrary, tmp_path
) -> None:
    lib = ref_library

    legacy_raw = _make_poly_midi(key="C", events=[(60, 0.0, 1.0), (64, 0.0, 1.0), (67, 0.0, 1.0)])
    (tmp_path / "uploads").mkdir(parents=True, exist_ok=True)
    (tmp_path / "uploads" / "up-legacy123.mid").write_bytes(legacy_raw)
    (tmp_path / "uploads" / "index.json").write_text(
        json.dumps(
            [
                {
                    "id": "up-legacy123",
                    "name": "Legacy Entry",
                    "genre_id": "funk",
                    "key_root": "C",
                    "note_count": 3,
                    "source": "upload",
                }
            ]
        ),
        encoding="utf-8",
    )

    loaded = lib.list_references()
    legacy_clip = next((c for c in loaded if c.id == "up-legacy123"), None)
    assert legacy_clip is not None
    assert legacy_clip.role is None
    assert legacy_clip.mode_family is None

    bass_raw = _make_poly_midi(
        key="Cm",
        events=[(36, 0.75, 0.5), (39, 1.5, 0.5), (43, 2.5, 0.5), (46, 3.25, 0.5)],
    )
    auto_meta = lib.save_uploaded_reference(
        "sub.mid", bass_raw, genre_id="deep_house", custom_name="Sub Auto"
    )
    assert auto_meta.role == "bass"
    assert auto_meta.mode_family == "minor"

    override_meta = lib.save_uploaded_reference(
        "override.mid",
        bass_raw,
        genre_id="classic_trance",
        custom_name="Forced Arp",
        role="arp",
    )
    assert override_meta.role == "arp"
    assert override_meta.mode_family == "minor"

    with pytest.raises(ValueError, match="role"):
        lib.save_uploaded_reference("bad_role.mid", bass_raw, genre_id="funk", role="invalid")  # type: ignore[arg-type]


def test_role_safe_auto_retrieval_never_leaks_mismatched_role(
    ref_library: ReferenceLibrary,
) -> None:
    lib = ref_library

    bass_name, bass_json = lib.retrieve_reference_context(
        genre_id="classic_trance",
        reference_id="auto",
        target_key_root="D",
        role="bass",
        key_mode="minor",
    )
    assert bass_name == "Starter: Classic Trance Rolling Bass"
    assert bass_json is not None

    arp_name, arp_json = lib.retrieve_reference_context(
        genre_id="classic_trance",
        reference_id="auto",
        target_key_root="D",
        role="arp",
        key_mode="minor",
    )
    assert arp_name == "Starter: Classic Trance 16th Arp"
    assert arp_json is not None
    assert bass_json != arp_json

    # Uploading a chords clip for classic_trance must NOT override bass, MUST outrank builtin chords
    chords_raw = _make_poly_midi(
        key="Cm",
        events=[
            (60, 0.0, 1.0),
            (63, 0.0, 1.0),
            (67, 0.0, 1.0),
            (56, 4.0, 1.0),
            (60, 4.0, 1.0),
            (63, 4.0, 1.0),
        ],
    )
    uploaded_chords = lib.save_uploaded_reference(
        "trance_chords.mid",
        chords_raw,
        genre_id="classic_trance",
        custom_name="Custom Trance Chords",
    )
    assert uploaded_chords.role == "chords"

    bass_after_name, _ = lib.retrieve_reference_context(
        genre_id="classic_trance",
        reference_id="auto",
        target_key_root="D",
        role="bass",
        key_mode="minor",
    )
    assert bass_after_name == bass_name

    chords_after_name, _ = lib.retrieve_reference_context(
        genre_id="classic_trance",
        reference_id="auto",
        target_key_root="D",
        role="chords",
        key_mode="minor",
    )
    assert chords_after_name == "Custom Trance Chords"

    # Pad falls back cleanly to chords when no pad clip exists, but prefers exact pad upload
    pad_fallback_name, pad_fallback_json = lib.retrieve_reference_context(
        genre_id="lofi_neosoul",
        reference_id="auto",
        target_key_root="C",
        role="pad",
        key_mode="minor",
    )
    assert pad_fallback_name == "Starter: Neo-Soul Rhodes 9ths"
    assert pad_fallback_json is not None

    pad_raw = _make_poly_midi(
        key="Cm",
        events=[
            (48, 0.0, 3.75),
            (55, 0.0, 3.75),
            (63, 0.0, 3.75),
            (56, 4.0, 3.75),
            (63, 4.0, 3.75),
            (67, 4.0, 3.75),
        ],
    )
    lib.save_uploaded_reference(
        "lofi_pad.mid", pad_raw, genre_id="lofi_neosoul", custom_name="Warm Lofi Pad"
    )
    pad_exact_name, _ = lib.retrieve_reference_context(
        genre_id="lofi_neosoul",
        reference_id="auto",
        target_key_root="C",
        role="pad",
        key_mode="minor",
    )
    assert pad_exact_name == "Warm Lofi Pad"

    # counter_melody falls back cleanly to melody when no counter_melody clip exists
    counter_name, _ = lib.retrieve_reference_context(
        genre_id="lofi_neosoul",
        reference_id="auto",
        target_key_root="C",
        role="counter_melody",
        key_mode="minor",
    )
    assert counter_name == "Starter: Neo-Soul Lyrical Hook"

    # Mode family tie-breaking prefers matching minor/major upload when role matches
    major_melody_raw = _make_poly_midi(
        key="C",
        events=[(64, 0.5, 1.0), (67, 1.5, 1.0), (69, 2.5, 1.0), (72, 4.0, 1.5)],
    )
    minor_melody_raw = _make_poly_midi(
        key="Cm",
        events=[(63, 0.5, 1.0), (67, 1.5, 1.0), (68, 2.5, 1.0), (72, 4.0, 1.5)],
    )
    lib.save_uploaded_reference(
        "jazz_maj.mid", major_melody_raw, genre_id="jazz_swing", custom_name="Jazz Major Lead"
    )
    lib.save_uploaded_reference(
        "jazz_min.mid", minor_melody_raw, genre_id="jazz_swing", custom_name="Jazz Minor Lead"
    )
    min_pick, _ = lib.retrieve_reference_context(
        genre_id="jazz_swing",
        reference_id="auto",
        target_key_root="C",
        role="melody",
        key_mode="minor",
    )
    maj_pick, _ = lib.retrieve_reference_context(
        genre_id="jazz_swing",
        reference_id="auto",
        target_key_root="C",
        role="melody",
        key_mode="major",
    )
    assert min_pick == "Jazz Minor Lead"
    assert maj_pick == "Jazz Major Lead"

    # Unsupported genre or impossible compatible role returns (None, None)
    assert lib.retrieve_reference_context(
        genre_id="polka_wave",
        reference_id="auto",
        target_key_root="C",
        role="bass",
        key_mode="minor",
    ) == (None, None)
    assert lib.retrieve_reference_context(
        genre_id="classic_trance",
        reference_id="auto",
        target_key_root="C",
        role="unknown_role",  # type: ignore[arg-type]
        key_mode="minor",
    ) == (None, None)


def test_all_52_checked_in_starter_midis_pass_critic_with_zero_hard_issues() -> None:
    lib = ReferenceLibrary()
    builtins = [c for c in lib.list_references() if c.source == "builtin"]
    assert len(builtins) == 52
    assert len(STARTER_SPECS) == 52

    for legacy_id in LEGACY_STARTER_ALIASES:
        assert not (lib._builtin_dir / f"{legacy_id}.mid").exists(), (
            f"Legacy starter file should be deleted: {legacy_id}.mid"
        )

    program_to_inst = {inst.gm_program: inst for inst in INSTRUMENTS}
    specs_by_id = {spec.id: spec for spec in STARTER_SPECS}

    for clip in builtins:
        midi_path = lib._builtin_dir / f"{clip.id}.mid"
        assert midi_path.exists(), f"Missing checked-in starter MIDI: {midi_path}"
        raw_bytes = midi_path.read_bytes()
        bars, detected_root, _count = parse_midi_reference_bytes(raw_bytes)
        assert detected_root == clip.key_root

        spec = specs_by_id[clip.id]
        assert _analyze_midi_reference_bytes(raw_bytes)[3:] == (spec.role, spec.mode_family)

        inst = program_to_inst[spec.program]
        genre = GENRES_BY_ID[spec.genre_id]

        two_bar_notes: list[NoteEvent] = []
        for bar_key, items in bars.items():
            bar_idx = int(bar_key) - 1
            for pitch_str, beat_in_bar, dur, vel in items:
                pitch = str(pitch_str)
                two_bar_notes.append(
                    NoteEvent(
                        midi=pitch_to_midi(pitch),
                        pitch=pitch,
                        start_beat=round(bar_idx * 4.0 + float(beat_in_bar), 4),
                        duration_beats=float(dur),
                        velocity=int(vel),
                    )
                )
        four_bar_notes = tile_notes_to_bars(two_bar_notes, source_bars=2, target_bars=4)
        track = TrackData(
            id=clip.id,
            name=clip.name,
            instrument_id=inst.id,
            notes=four_bar_notes,
            bars=4,
        )

        modes_to_check: list[KeyMode] = [genre.recommended_modes[0]]
        if genre.id == "deep_house" and "minor" not in modes_to_check:
            modes_to_check.append("minor")

        for key_mode in modes_to_check:
            settings = LoopSettings(
                key_root=clip.key_root,
                key_mode=key_mode,
                bars=4,
                genre=genre.id,
            )
            for eval_role in (clip.role, None):
                report = critique_track(
                    track,
                    settings,
                    inst,
                    existing_tracks=[],
                    genre=genre,
                    role=eval_role,
                )
                assert report.hard_issues == [], (
                    f"{clip.id} ({key_mode}, inst={inst.id}, eval_role={eval_role}) "
                    f"had hard issues: {report.hard_issues}"
                )


def test_detect_midi_key_overrides_bogus_default_c_tag() -> None:
    # F# minor progression: F#m (54,57,61), D (50,54,57), Bm (47,50,54), C#m (49,52,56)
    f_sharp_minor_events = [
        (42, 0.0, 2.0),
        (54, 0.0, 2.0),
        (57, 0.0, 2.0),
        (61, 0.0, 2.0),
        (66, 0.5, 1.5),
        (38, 4.0, 2.0),
        (54, 4.0, 2.0),
        (57, 4.0, 2.0),
        (62, 4.0, 2.0),
        (47, 8.0, 2.0),
        (54, 8.0, 2.0),
        (59, 8.0, 2.0),
        (62, 8.0, 2.0),
        (49, 12.0, 2.0),
        (56, 12.0, 2.0),
        (61, 12.0, 2.0),
        (64, 12.0, 2.0),
        (42, 14.0, 2.0),
        (54, 14.0, 2.0),
        (61, 14.0, 2.0),
    ]
    bogus_c_raw = _make_poly_midi(key="C", events=f_sharp_minor_events, include_key_sig=True)
    no_tag_raw = _make_poly_midi(key="C", events=f_sharp_minor_events, include_key_sig=False)

    events_tuples = [(start, midi, dur, 84) for midi, start, dur in f_sharp_minor_events]
    assert detect_midi_key_and_mode(
        events_tuples, meta_root="C", has_key_sig=True, meta_is_minor=False
    ) == ("F#", "minor")
    assert detect_midi_key_and_mode(
        events_tuples, meta_root="C", has_key_sig=False, meta_is_minor=False
    ) == ("F#", "minor")

    _bars_c, root_c, _count_c = parse_midi_reference_bytes(bogus_c_raw)
    assert root_c == "F#"
    assert _analyze_midi_reference_bytes(bogus_c_raw)[4] == "minor"

    _bars_none, root_none, _count_none = parse_midi_reference_bytes(no_tag_raw)
    assert root_none == "F#"
    assert _analyze_midi_reference_bytes(no_tag_raw)[4] == "minor"


def test_extract_midi_notes_selects_primary_pitched_track_on_multitrack_upload() -> None:
    tpb = 480
    mid = mido.MidiFile(type=1, ticks_per_beat=tpb)

    # Track 0: sparse metadata track
    meta = mido.MidiTrack(
        [
            mido.MetaMessage("key_signature", key="Am", time=0),
            mido.MetaMessage("end_of_track", time=0),
        ]
    )
    mid.tracks.append(meta)

    # Track 1: drums on channel 9 (must be skipped)
    drums = mido.MidiTrack()
    for _step in range(16):
        drums.append(mido.Message("note_on", note=36, velocity=100, channel=9, time=0))
        drums.append(mido.Message("note_off", note=36, velocity=0, channel=9, time=240))
    drums.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(drums)

    # Track 2: 16-note primary chord track (4 chords x 4 notes)
    chords = mido.MidiTrack()
    for bar_idx, chord_notes in enumerate(
        [(57, 60, 64, 67), (53, 57, 60, 64), (50, 53, 57, 60), (52, 55, 59, 62)]
    ):
        for idx, pitch in enumerate(chord_notes):
            chords.append(
                mido.Message(
                    "note_on",
                    note=pitch,
                    velocity=84,
                    channel=0,
                    time=0 if idx > 0 or bar_idx == 0 else 480,
                )
            )
        for idx, pitch in enumerate(chord_notes):
            chords.append(
                mido.Message(
                    "note_off",
                    note=pitch,
                    velocity=0,
                    channel=0,
                    time=1440 if idx == 0 else 0,
                )
            )
    chords.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(chords)

    # Track 3: 4-note tag/watermark track in high register (must NOT be merged)
    tag = mido.MidiTrack()
    for pitch in (84, 86, 88, 91):
        tag.append(mido.Message("note_on", note=pitch, velocity=70, channel=1, time=0))
        tag.append(mido.Message("note_off", note=pitch, velocity=0, channel=1, time=480))
    tag.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(tag)

    buf = io.BytesIO()
    mid.save(file=buf)
    bars, root, count = parse_midi_reference_bytes(buf.getvalue())
    assert root == "A"
    assert count == 16
    all_pitches = [item[0] for bar_items in bars.values() for item in bar_items]
    assert all(pitch_to_midi(str(p)) < 80 for p in all_pitches)


def test_retrieve_reference_context_diversifies_across_multiple_matching_clips(
    ref_library: ReferenceLibrary,
) -> None:
    lib = ref_library

    sparse_chords = _make_poly_midi(
        key="Cm",
        events=[
            (60, 0.0, 2.0),
            (63, 0.0, 2.0),
            (67, 0.0, 2.0),
            (56, 4.0, 2.0),
            (60, 4.0, 2.0),
            (63, 4.0, 2.0),
        ],
    )
    dense_events: list[tuple[int, float, float]] = []
    for bar in range(4):
        for beat in (0.0, 1.0, 2.0, 3.0):
            base = bar * 4.0 + beat
            dense_events.extend([(60, base, 0.5), (63, base, 0.5), (67, base, 0.5)])
    dense_chords = _make_poly_midi(key="Cm", events=dense_events)

    lib.save_uploaded_reference(
        "sparse.mid",
        sparse_chords,
        genre_id="lofi_neosoul",
        custom_name="Sparse Rhodes",
        role="chords",
    )
    lib.save_uploaded_reference(
        "dense.mid",
        dense_chords,
        genre_id="lofi_neosoul",
        custom_name="Dense Rhodes",
        role="chords",
    )

    sparse_pick, _ = lib.retrieve_reference_context(
        genre_id="lofi_neosoul",
        reference_id="auto",
        target_key_root="A",
        role="chords",
        key_mode="minor",
        prompt="chill chords",
        density_label="Sparse",
    )
    dense_pick, _ = lib.retrieve_reference_context(
        genre_id="lofi_neosoul",
        reference_id="auto",
        target_key_root="A",
        role="chords",
        key_mode="minor",
        prompt="chill chords",
        density_label="Dense",
    )
    assert sparse_pick == "Sparse Rhodes"
    assert dense_pick == "Dense Rhodes"

    # Also verify hash tie-breaking rotates across equally-scored clips over distinct prompts
    lib.save_uploaded_reference(
        "sparse_alt.mid",
        sparse_chords,
        genre_id="funk",
        custom_name="Funk Chords A",
        role="chords",
    )
    lib.save_uploaded_reference(
        "sparse_alt2.mid",
        sparse_chords,
        genre_id="funk",
        custom_name="Funk Chords B",
        role="chords",
    )
    picks = {
        lib.retrieve_reference_context(
            genre_id="funk",
            reference_id="auto",
            target_key_root="E",
            role="chords",
            key_mode="minor",
            prompt=f"funk prompt variant {idx}",
        )[0]
        for idx in range(12)
    }
    assert picks == {"Funk Chords A", "Funk Chords B"}


def test_all_52_builtin_starters_match_disk_midi_transposition(
    builtin_ref_dir: Path,
    ref_library: ReferenceLibrary,
) -> None:
    assert len(STARTER_SPECS) == 52
    for spec in STARTER_SPECS:
        raw_bytes = (builtin_ref_dir / f"{spec.id}.mid").read_bytes()
        expected_bars, expected_root, _ = parse_midi_reference_bytes(raw_bytes)
        semitones = root_semitone("D") - root_semitone(expected_root)
        if semitones > 6:
            semitones -= 12
        elif semitones < -6:
            semitones += 12
        expected_json = json.dumps(
            transpose_bar_notes(expected_bars, semitones), separators=(",", ":")
        )
        name, actual_json = ref_library.retrieve_reference_context(
            genre_id=spec.genre_id,
            reference_id=spec.id,
            target_key_root="D",
            role=spec.role,
        )
        assert name == spec.name
        assert actual_json == expected_json


def test_reference_name_length_cap_and_legacy_index_truncation(
    ref_library: ReferenceLibrary,
    tmp_path: Path,
) -> None:
    from pydantic import ValidationError

    from bar1_backend.references import MAX_REFERENCE_NAME_LENGTH
    from bar1_backend.schemas import ReferenceClipMeta

    raw = make_test_midi(key="C", notes=[(60, 0, 480)])

    ok_meta = ref_library.save_uploaded_reference(
        "clip.mid",
        raw,
        custom_name="A" * MAX_REFERENCE_NAME_LENGTH,
    )
    assert len(ok_meta.name) == MAX_REFERENCE_NAME_LENGTH

    with pytest.raises(ValidationError):
        ReferenceClipMeta(
            id="up-bad",
            name="B" * (MAX_REFERENCE_NAME_LENGTH + 1),
            note_count=1,
            source="upload",
        )

    # Legacy index.json entries with >80-char names are safely truncated on read.
    uploads_dir = tmp_path / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    (uploads_dir / "up-legacy-long.mid").write_bytes(raw)
    index_path = uploads_dir / "index.json"
    entries = json.loads(index_path.read_text(encoding="utf-8"))
    entries.append(
        {
            "id": "up-legacy-long",
            "name": "L" * 250,
            "genre_id": "funk",
            "key_root": "C",
            "note_count": 1,
            "source": "upload",
        }
    )
    index_path.write_text(json.dumps(entries), encoding="utf-8")

    loaded = ref_library.list_references()
    legacy = next((c for c in loaded if c.id == "up-legacy-long"), None)
    assert legacy is not None
    assert legacy.name == "L" * MAX_REFERENCE_NAME_LENGTH


def test_save_uploaded_reference_sanitizes_and_bounds_name(
    ref_library: ReferenceLibrary,
) -> None:
    raw = make_test_midi(key="C", notes=[(60, 0, 480), (64, 480, 480)])

    long_and_dirty = "  My\r\nFunk\t\x00Clip\x1b " + ("X" * 120)
    uploaded = ref_library.save_uploaded_reference(
        "groove.mid", raw, genre_id="funk", custom_name=long_and_dirty
    )
    assert len(uploaded.name) == 80
    assert "\n" not in uploaded.name
    assert "\r" not in uploaded.name
    assert "\x00" not in uploaded.name
    assert "\x1b" not in uploaded.name
    assert uploaded.name.startswith("My Funk Clip X")

    persisted = json.loads((ref_library._uploads_dir / "index.json").read_text(encoding="utf-8"))
    assert persisted[0]["name"] == uploaded.name

    fallback = ref_library.save_uploaded_reference(
        "clean_stem.mid", raw, genre_id="funk", custom_name="\r\n\t\x00   "
    )
    assert fallback.name == "clean_stem"


@pytest.mark.parametrize(
    "headers",
    [
        {"Origin": "https://untrusted.example"},
        {"Origin": "null"},
        {"Sec-Fetch-Site": "cross-site"},
        {"Sec-Fetch-Site": "same-site"},
        {"Referer": "https://untrusted.example/csrf-test"},
        {
            "Origin": "https://untrusted.example",
            "Referer": "https://untrusted.example/csrf-test",
            "Sec-Fetch-Site": "cross-site",
            "Sec-Fetch-Mode": "no-cors",
        },
    ],
)
def test_upload_reference_rejects_cross_origin_and_cross_site_requests(
    monkeypatch: pytest.MonkeyPatch,
    api_client: TestClient,
    ref_library: ReferenceLibrary,
    headers: dict[str, str],
) -> None:
    monkeypatch.setattr("bar1_backend.main._get_reference_library", lambda: ref_library)
    raw = make_test_midi(key="C", notes=[(60, 0, 480), (64, 480, 480)])

    resp = api_client.post(
        "/api/references/upload",
        headers=headers,
        files={"file": ("csrf_test.mid", raw, "audio/midi")},
        data={"genre_id": "lofi_neosoul", "name": "csrf-marker-test"},
    )
    assert resp.status_code == 403
    assert not ref_library._uploads_dir.exists() or list(ref_library._uploads_dir.iterdir()) == []

    # DELETE and other state-changing routes are also blocked cross-origin/cross-site
    del_resp = api_client.delete("/api/references/up-nonexistent", headers=headers)
    assert del_resp.status_code == 403

    # Safe GET requests continue to succeed
    get_resp = api_client.get("/api/references", headers=headers)
    assert get_resp.status_code == 200


def test_upload_reference_allows_same_origin_local_env_and_non_browser_requests(
    monkeypatch: pytest.MonkeyPatch,
    api_client: TestClient,
    ref_library: ReferenceLibrary,
) -> None:
    monkeypatch.setattr("bar1_backend.main._get_reference_library", lambda: ref_library)
    raw = make_test_midi(key="C", notes=[(60, 0, 480), (64, 480, 480)])

    # Non-browser request without Origin / Referer / Sec-Fetch-Site
    resp_non_browser = api_client.post(
        "/api/references/upload",
        files={"file": ("non_browser.mid", raw, "audio/midi")},
        data={"genre_id": "lofi_neosoul", "name": "Non-Browser Upload"},
    )
    assert resp_non_browser.status_code == 200
    assert resp_non_browser.json()["name"] == "Non-Browser Upload"

    # Same-origin local Vite dev request
    resp_same_origin = api_client.post(
        "/api/references/upload",
        headers={
            "Origin": "http://localhost:5173",
            "Sec-Fetch-Site": "same-origin",
            "X-Bar1-Request": "1",
        },
        files={"file": ("vite.mid", raw, "audio/midi")},
        data={"genre_id": "lofi_neosoul", "name": "Same-Origin Upload"},
    )
    assert resp_same_origin.status_code == 200
    assert resp_same_origin.json()["name"] == "Same-Origin Upload"

    # Same-origin via Referer when Origin is absent
    resp_referer = api_client.post(
        "/api/references/upload",
        headers={"Referer": "http://127.0.0.1:5173/studio", "Sec-Fetch-Site": "none"},
        files={"file": ("referer.mid", raw, "audio/midi")},
        data={"genre_id": "lofi_neosoul", "name": "Referer Upload"},
    )
    assert resp_referer.status_code == 200

    # Custom origin allowed via BAR1_ALLOWED_ORIGINS
    monkeypatch.setenv("BAR1_ALLOWED_ORIGINS", "https://bar1.local:8443")
    resp_env = api_client.post(
        "/api/references/upload",
        headers={"Origin": "https://bar1.local:8443", "Sec-Fetch-Site": "same-origin"},
        files={"file": ("env.mid", raw, "audio/midi")},
        data={"genre_id": "lofi_neosoul", "name": "Env Origin Upload"},
    )
    assert resp_env.status_code == 200


def test_uploaded_clip_cache_hits_after_upload_and_cold_load(
    monkeypatch: pytest.MonkeyPatch,
    builtin_ref_dir: Path,
    tmp_path: Path,
) -> None:
    uploads_dir = tmp_path / "uploads"
    lib = ReferenceLibrary(builtin_dir=builtin_ref_dir, uploads_dir=uploads_dir)
    raw = make_test_midi(key="Dm", notes=[(62, 0, 480), (65, 480, 480), (69, 960, 480)])

    uploaded = lib.save_uploaded_reference(
        "warm_hit.mid",
        raw,
        genre_id="lofi_neosoul",
        custom_name="Warm Hit",
    )

    parse_calls = 0
    read_bytes_calls = 0
    orig_parse = parse_midi_reference_bytes
    orig_read_bytes = Path.read_bytes

    def spy_parse(data: bytes, max_bars: int = 4):
        nonlocal parse_calls
        parse_calls += 1
        return orig_parse(data, max_bars=max_bars)

    def spy_read_bytes(path_self: Path) -> bytes:
        nonlocal read_bytes_calls
        if path_self.parent == uploads_dir:
            read_bytes_calls += 1
        return orig_read_bytes(path_self)

    monkeypatch.setattr("bar1_backend.references.parse_midi_reference_bytes", spy_parse)
    monkeypatch.setattr(Path, "read_bytes", spy_read_bytes)

    # Immediately warm after save_uploaded_reference: zero disk reads and zero MIDI re-parses.
    first_name, first_json = lib.retrieve_reference_context(
        genre_id="lofi_neosoul",
        reference_id=uploaded.id,
        target_key_root="A",
    )
    second_name, second_json = lib.retrieve_reference_context(
        genre_id="lofi_neosoul",
        reference_id=uploaded.id,
        target_key_root="A",
    )
    assert first_name == "Warm Hit"
    assert first_json is not None
    assert (first_name, first_json) == (second_name, second_json)
    assert parse_calls == 0
    assert read_bytes_calls == 0

    # A fresh ReferenceLibrary loads from disk once, then serves subsequent calls from cache.
    cold_lib = ReferenceLibrary(builtin_dir=builtin_ref_dir, uploads_dir=uploads_dir)
    for _ in range(3):
        name, bars_json = cold_lib.retrieve_reference_context(
            genre_id="lofi_neosoul",
            reference_id=uploaded.id,
            target_key_root="A",
        )
        assert name == "Warm Hit"
        assert bars_json == first_json
    assert parse_calls == 1
    assert read_bytes_calls == 1


def test_upload_index_and_clip_caches_invalidate_on_external_disk_edits(
    monkeypatch: pytest.MonkeyPatch,
    ref_library: ReferenceLibrary,
) -> None:
    lib = ref_library
    raw_c = make_test_midi(key="C", notes=[(60, 0, 480), (64, 480, 480)])
    uploaded = lib.save_uploaded_reference(
        "disk_watch.mid",
        raw_c,
        genre_id="funk",
        custom_name="Disk Watch",
    )

    index_reads = 0
    orig_read_text = Path.read_text

    def spy_read_text(path_self: Path, *args, **kwargs) -> str:
        nonlocal index_reads
        if path_self == lib._index_path():
            index_reads += 1
        return orig_read_text(path_self, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", spy_read_text)

    # Warm index cache: repeated list_references() avoids reading index.json from disk.
    assert any(c.id == uploaded.id for c in lib.list_references())
    assert any(c.id == uploaded.id for c in lib.list_references())
    assert index_reads == 0

    # External edit to uploads/index.json (legacy entry) invalidates cache immediately.
    legacy_raw = make_test_midi(key="G", notes=[(67, 0, 480), (71, 480, 480)])
    (lib._uploads_dir / "up-external99.mid").write_bytes(legacy_raw)
    existing_entries = json.loads(orig_read_text(lib._index_path(), encoding="utf-8"))
    existing_entries.append(
        {
            "id": "up-external99",
            "name": "External Legacy Clip",
            "genre_id": "funk",
            "key_root": "G",
            "note_count": 2,
            "source": "upload",
        }
    )
    lib._index_path().write_text(json.dumps(existing_entries, indent=2), encoding="utf-8")

    refreshed = lib.list_references()
    assert any(c.id == "up-external99" for c in refreshed)
    assert index_reads == 1
    # Next call hits the refreshed cache.
    assert any(c.id == "up-external99" for c in lib.list_references())
    assert index_reads == 1

    # External edit to the uploaded .mid file invalidates the parsed clip cache.
    _, before_json = lib.retrieve_reference_context(
        genre_id="funk", reference_id=uploaded.id, target_key_root="C"
    )
    raw_d_more_notes = make_test_midi(
        key="C",
        notes=[(62, 0, 480), (66, 480, 480), (69, 960, 480)],
    )
    (lib._uploads_dir / f"{uploaded.id}.mid").write_bytes(raw_d_more_notes)
    _, after_json = lib.retrieve_reference_context(
        genre_id="funk", reference_id=uploaded.id, target_key_root="C"
    )
    assert before_json is not None
    assert after_json is not None
    assert after_json != before_json
    assert "D4" in after_json


def test_uploaded_clip_cache_lru_eviction_and_delete_eviction(
    builtin_ref_dir: Path,
    tmp_path: Path,
) -> None:
    lib = ReferenceLibrary(
        builtin_dir=builtin_ref_dir,
        uploads_dir=tmp_path / "uploads",
        max_cached_uploads=2,
    )
    raw = make_test_midi(key="C", notes=[(60, 0, 480), (64, 480, 480)])

    c1 = lib.save_uploaded_reference("c1.mid", raw, genre_id="funk", custom_name="Clip 1")
    c2 = lib.save_uploaded_reference("c2.mid", raw, genre_id="funk", custom_name="Clip 2")
    c3 = lib.save_uploaded_reference("c3.mid", raw, genre_id="funk", custom_name="Clip 3")

    assert list(lib._clip_cache.keys()) == [c2.id, c3.id]

    # Touch c2 so c3 becomes LRU, then load c1 -> evicts c3, retains c2 and c1.
    lib.retrieve_reference_context(genre_id="funk", reference_id=c2.id, target_key_root="C")
    lib.retrieve_reference_context(genre_id="funk", reference_id=c1.id, target_key_root="C")
    assert list(lib._clip_cache.keys()) == [c2.id, c1.id]

    # Deleting c1 evicts it from the clip cache and removes it from retrieval.
    assert lib.delete_uploaded_reference(c1.id) is True
    assert c1.id not in lib._clip_cache
    assert lib.retrieve_reference_context(
        genre_id="funk", reference_id=c1.id, target_key_root="C"
    ) == (
        None,
        None,
    )


def test_concurrent_save_and_delete_preserve_valid_upload_index(
    ref_library: ReferenceLibrary,
) -> None:
    from concurrent.futures import ThreadPoolExecutor

    lib = ref_library
    raw = make_test_midi(key="Am", notes=[(57, 0, 480), (60, 480, 480), (64, 960, 480)])

    def _upload_one(idx: int) -> str:
        meta = lib.save_uploaded_reference(
            f"concurrent_{idx}.mid",
            raw,
            genre_id="lofi_neosoul",
            custom_name=f"Concurrent {idx}",
        )
        return meta.id

    with ThreadPoolExecutor(max_workers=6) as pool:
        uploaded_ids = list(pool.map(_upload_one, range(12)))

    to_delete = set(uploaded_ids[:5])
    to_keep = set(uploaded_ids[5:])

    def _delete_or_read(idx: int) -> None:
        if idx < 5:
            assert lib.delete_uploaded_reference(uploaded_ids[idx]) is True
        else:
            lib.list_references()
            lib.retrieve_reference_context(
                genre_id="lofi_neosoul",
                reference_id=uploaded_ids[idx],
                target_key_root="C",
            )

    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(_delete_or_read, range(12)))

    persisted = json.loads(lib._index_path().read_text(encoding="utf-8"))
    persisted_ids = {item["id"] for item in persisted}
    assert persisted_ids == to_keep
    assert persisted_ids.isdisjoint(to_delete)
    assert not list(lib._uploads_dir.glob("*.tmp"))

    listed_upload_ids = {c.id for c in lib.list_references() if c.source == "upload"}
    assert listed_upload_ids == to_keep
