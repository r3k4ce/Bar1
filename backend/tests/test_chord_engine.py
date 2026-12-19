import re

import pytest

from bar1_backend.catalog import GENRE_IDS, KEY_MODES, KEY_ROOTS, mode_family_for_key_mode
from bar1_backend.chord_engine import (
    CHORD_PROGRESSIONS,
    CHORD_PROGRESSIONS_BY_ID,
    _score_alternative,
    apply_spice_level,
    compute_bar_alternatives,
    infer_genre_from_settings,
    list_progressions,
    shortlist_auto_genre_presets,
    suggest_progression,
    transform_chords,
    transpose_bar_chord,
    validate_chord_bar,
)
from bar1_backend.genres import describe_chord_tones, suggest_chord_progression
from bar1_backend.theory import root_semitone

_ROMAN_ROOT_RE = re.compile(r"^([#b]?)(iii|ii|iv|vii|vi|i|v|III|II|IV|VII|VI|I|V)")
_DEGREE_SEMITONES: dict[str, int] = {
    "I": 0,
    "II": 2,
    "III": 4,
    "IV": 5,
    "V": 7,
    "VI": 9,
    "VII": 11,
}
_CHORD_ROOT_RE = re.compile(r"^([A-G][#b]?)")


def _roman_root_pc(token: str) -> int | None:
    match = _ROMAN_ROOT_RE.match(token)
    if match is None:
        return None
    accidental, numeral = match.groups()
    pc = _DEGREE_SEMITONES[numeral.upper()]
    if accidental == "#":
        pc = (pc + 1) % 12
    elif accidental == "b":
        pc = (pc - 1) % 12
    return pc


def test_catalog_has_six_valid_progressions_per_genre_across_all_keys() -> None:
    assert len(CHORD_PROGRESSIONS) == len(GENRE_IDS) * 6
    assert len(CHORD_PROGRESSIONS_BY_ID) == len(CHORD_PROGRESSIONS)
    ids = [p.id for p in CHORD_PROGRESSIONS]
    assert len(ids) == len(set(ids))

    for genre_id in GENRE_IDS:
        genre_presets = [p for p in CHORD_PROGRESSIONS if p.genre_id == genre_id]
        assert len(genre_presets) == 6
        spices = {p.spice for p in genre_presets}
        assert {"classic", "lush", "adventurous"}.issubset(spices)
        families = {mode_family_for_key_mode(p.mode) for p in genre_presets}
        assert families == {"major", "minor"}, f"{genre_id} missing major/minor family coverage"
        for preset in genre_presets:
            assert CHORD_PROGRESSIONS_BY_ID[preset.id] == preset
            assert 2 <= len(preset.title.split()) <= 5
            assert len(preset.feeling.strip()) >= 8
            assert len(preset.chords_c_4) == 4
            assert len(preset.chords_c_8) == 8
            assert len(preset.roman_numerals_4) == 4
            assert len(preset.roman_numerals_8) == 8
            for bar_symbol in (*preset.chords_c_4, *preset.chords_c_8):
                assert validate_chord_bar(bar_symbol), f"{preset.id}: {bar_symbol}"
            for ch_bar, rn_bar in zip(
                (*preset.chords_c_4, *preset.chords_c_8),
                (*preset.roman_numerals_4, *preset.roman_numerals_8),
                strict=True,
            ):
                ch_segs = [seg.strip() for seg in ch_bar.split("|")]
                rn_segs = [seg.strip() for seg in rn_bar.split("|")]
                assert len(ch_segs) == len(rn_segs), f"{preset.id}: {ch_bar} vs {rn_bar}"
                for ch_seg, rn_seg in zip(ch_segs, rn_segs, strict=True):
                    for part in rn_seg.split("/"):
                        assert _ROMAN_ROOT_RE.match(part.strip()), (
                            f"{preset.id}: invalid Roman numeral {rn_seg!r}"
                        )
                    chord_match = _CHORD_ROOT_RE.match(ch_seg)
                    assert chord_match is not None
                    chord_pc = root_semitone(chord_match.group(1)) % 12
                    roman_pc = _roman_root_pc(rn_seg.split("/")[0].strip())
                    assert roman_pc == chord_pc, f"{preset.id}: {ch_seg} vs {rn_seg}"

    for root in KEY_ROOTS:
        for genre_id in GENRE_IDS:
            items, used, inferred = list_progressions(genre_id, root, "minor", bars=4)
            assert used == genre_id
            assert inferred is False
            assert len(items) == 6
            for item in items:
                assert len(item.chords) == 4
                assert len(item.roman_numerals) == 4
                assert all(validate_chord_bar(ch) for ch in item.chords)
                assert all("(" in desc for desc in describe_chord_tones(item.chords, bars=4))

            items_8, _, _ = list_progressions(genre_id, root, "major", bars=8)
            assert len(items_8) == 6
            for item in items_8:
                assert len(item.chords) == 8
                assert len(item.roman_numerals) == 8
                assert all(validate_chord_bar(ch) for ch in item.chords)


def test_list_progressions_ranks_exact_then_family_then_other() -> None:
    major_items, _, _ = list_progressions("lofi_neosoul", "G", "major", bars=4)
    assert major_items[0].mode_match == "exact"
    assert major_items[0].mode == "major"
    ranks = [{"exact": 0, "family": 1, "other": 2}[i.mode_match] for i in major_items]
    assert ranks == sorted(ranks)

    pent_items, _, _ = list_progressions("funk", "A", "pentatonic_minor", bars=4)
    assert pent_items[0].mode_match in {"exact", "family"}


def test_transpose_bar_chord_handles_slash_and_half_bar_splits() -> None:
    assert transpose_bar_chord("Dm7 | G7", 2) == "Em7 | A7"
    assert transpose_bar_chord("G/B", 5) == "C/E"
    assert transpose_bar_chord("Cm9", 0) == "Cm9"
    assert transpose_bar_chord("", 2) == ""


def test_validate_chord_bar_accepts_valid_and_rejects_invalid_symbols() -> None:
    assert validate_chord_bar("Cm9") is True
    assert validate_chord_bar("Dm7b5 | G7#9") is True
    assert validate_chord_bar("G/B") is True
    assert validate_chord_bar("Cmaj7#11") is True
    assert validate_chord_bar("Bdim7") is True
    assert validate_chord_bar("C69") is True
    assert validate_chord_bar("Cmmaj7") is True

    assert validate_chord_bar("") is False
    assert validate_chord_bar("   ") is False
    assert validate_chord_bar("H7") is False
    assert validate_chord_bar("G7alt") is False
    assert validate_chord_bar("EbMaj7") is False
    assert validate_chord_bar("C6/9") is False
    assert validate_chord_bar("Cmaj(foo)") is False
    assert validate_chord_bar("Cmmaj") is False
    assert validate_chord_bar("Cm5") is False
    assert validate_chord_bar("Cmalt") is False
    assert validate_chord_bar("Cm | ") is False
    assert validate_chord_bar("Cm | Dm | Em") is False


def test_infer_genre_from_settings_and_auto_listing() -> None:
    assert infer_genre_from_settings(138, "minor") == "classic_trance"
    assert infer_genre_from_settings(122, "dorian") == "deep_house"
    assert infer_genre_from_settings(80, "lydian") == "cinematic_ambient"
    assert infer_genre_from_settings(78, "major") == "reggae_dub"
    assert infer_genre_from_settings(130, "minor") == "uk_garage"
    assert infer_genre_from_settings(130, "phrygian") == "techno_acid"
    assert infer_genre_from_settings(150, "phrygian") == "trap_dark_rnb"
    assert infer_genre_from_settings(150, "major") == "jazz_swing"
    for bpm in (68, 82, 100, 112, 122, 130, 138, 150):
        for mode in KEY_MODES:
            assert infer_genre_from_settings(bpm, mode) in GENRE_IDS

    items, used, inferred = list_progressions("auto", "A", "minor", bars=4, bpm=138)
    assert used == "classic_trance"
    assert inferred is True
    assert len(items) == 6

    fallback_items, fallback_used, fallback_inferred = list_progressions(
        "unknown_genre", "C", "minor", bars=4
    )
    assert fallback_used == "lofi_neosoul"
    assert fallback_inferred is False
    assert len(fallback_items) == 6

    with pytest.raises(ValueError, match="Unsupported loop bars"):
        list_progressions("lofi_neosoul", "C", "minor", bars=6)  # type: ignore[arg-type]


def test_genres_suggest_chord_progression_remains_backward_compatible() -> None:
    chords_4, used = suggest_chord_progression("jazz_swing", "F", "major", variation=0, bars=4)
    assert used == "jazz_swing"
    assert len(chords_4) == 4
    chords_8, _ = suggest_chord_progression("jazz_swing", "F", "major", variation=0, bars=8)
    assert len(chords_8) == 8


def test_apply_spice_level_respects_locked_bars_and_validates() -> None:
    base = ["Am", "F", "Dm", "E"]
    lush = apply_spice_level(base, "A", "minor", "lush", locked_bars=[0], bars=4)
    assert lush[0] == "Am"
    assert lush != base
    assert all(validate_chord_bar(c) for c in lush)

    classic = apply_spice_level(
        ["Am9", "Fmaj9", "Dm11", "E7#9"], "A", "minor", "classic", locked_bars=[3], bars=4
    )
    assert classic[3] == "E7#9"
    assert classic[0] in {"Am", "Am7"}
    assert all(validate_chord_bar(c) for c in classic)


def test_transform_chords_all_six_transforms_preserve_locks() -> None:
    start = ["Am9", "Fmaj7", "Dm9", "E7"]
    for tx in (
        "simplify_triads",
        "add_extensions",
        "make_spicier",
        "add_turnaround",
        "darker_color",
        "brighter_color",
    ):
        out = transform_chords(start, "A", "minor", tx, locked_bars=[1], bars=4)
        assert len(out) == 4
        assert out[1] == "Fmaj7"
        assert all(validate_chord_bar(c) for c in out)


def test_suggest_progression_preserves_locked_bars_and_handles_all_locked() -> None:
    current = ["Am9", "Fmaj7", "Dm9", "E7#9"]
    partial = suggest_progression(
        "lofi_neosoul",
        "A",
        "minor",
        bars=4,
        variation=1,
        current_chords=current,
        locked_bars=[0, 2],
    )
    assert partial.chords[0] == "Am9"
    assert partial.chords[2] == "Dm9"
    assert all(validate_chord_bar(c) for c in partial.chords)

    # Review Focus #1: all bars locked returns untouched without error
    all_locked = suggest_progression(
        "lofi_neosoul",
        "A",
        "minor",
        bars=4,
        variation=2,
        current_chords=current,
        locked_bars=[0, 1, 2, 3, 7],  # out-of-range lock ignored
    )
    assert all_locked.chords == current


def test_compute_bar_alternatives_returns_ranked_valid_unique_swaps() -> None:
    alts = compute_bar_alternatives(
        ["Am9", "Fmaj7", "Dm9", "E7"],
        bar_index=3,
        key_root="A",
        key_mode="minor",
        genre_id="lofi_neosoul",
        spice="lush",
        bars=4,
    )
    assert 4 <= len(alts) <= 6
    symbols = [a.symbol for a in alts]
    assert len(symbols) == len(set(symbols))
    assert "E7" not in symbols
    assert all(validate_chord_bar(s) for s in symbols)
    assert any(a.category == "leading" for a in alts)

    # Review Focus #3: blank or unparseable bar still returns valid diatonic/modal alternatives
    for bad in ("", "Xyz?"):
        recovered = compute_bar_alternatives(
            ["Am9", bad, "Dm9", "E7"],
            bar_index=1,
            key_root="A",
            key_mode="minor",
            genre_id="lofi_neosoul",
            spice="classic",
            bars=4,
        )
        assert 4 <= len(recovered) <= 6
        assert all(validate_chord_bar(a.symbol) for a in recovered)


def test_apply_spice_level_handles_splits_slash_and_8_bars() -> None:
    split_and_slash = ["Cmaj7", "G/B", "Dm7 | G7", ""]
    adventurous = apply_spice_level(
        split_and_slash, "C", "major", "adventurous", locked_bars=None, bars=8
    )
    assert len(adventurous) == 8
    assert "|" in adventurous[2]
    assert validate_chord_bar(adventurous[2])
    assert validate_chord_bar(adventurous[1])
    assert adventurous[3] == ""
    assert adventurous[4] == adventurous[0]


def test_transform_chords_semantic_behaviors_and_turnaround_lock() -> None:
    triads = transform_chords(
        ["Cmaj9", "Am9", "Dm11", "G7#9"], "C", "major", "simplify_triads", bars=4
    )
    assert triads == ["C", "Am", "Dm", "G"]

    extended = transform_chords(["C", "Am", "Dm", "G"], "C", "major", "add_extensions", bars=4)
    assert extended[0] == "Cmaj9"
    assert extended[1] == "Am9"

    spicier = transform_chords(["Cmaj7", "Am7", "Dm7", "G7"], "C", "major", "make_spicier", bars=4)
    assert spicier != ["Cmaj7", "Am7", "Dm7", "G7"]
    assert all(validate_chord_bar(c) for c in spicier)

    turnaround = transform_chords(["Am9", "Fmaj7", "Dm9", "E7"], "A", "minor", "add_turnaround")
    assert "|" in turnaround[3]
    assert validate_chord_bar(turnaround[3])

    turnaround_locked = transform_chords(
        ["Am9", "Fmaj7", "Dm9", "E7"], "A", "minor", "add_turnaround", locked_bars=[3]
    )
    assert turnaround_locked[3] == "E7"

    darker_maj = transform_chords(["C", "Am", "F", "G"], "C", "major", "darker_color", bars=4)
    assert darker_maj != ["C", "Am", "F", "G"]
    assert all(validate_chord_bar(c) for c in darker_maj)

    brighter_min = transform_chords(["Am", "F", "Dm", "E7"], "A", "minor", "brighter_color", bars=4)
    assert brighter_min != ["Am", "F", "Dm", "E7"]
    assert all(validate_chord_bar(c) for c in brighter_min)


def test_suggest_progression_spice_override_and_duplicate_avoidance() -> None:
    classic = suggest_progression(
        "lofi_neosoul", "C", "major", bars=4, variation=0, spice="classic"
    )
    assert classic.spice == "classic"
    assert classic.progression_id is not None
    assert classic.title is not None
    assert len(classic.chords) == 4
    assert all(validate_chord_bar(c) for c in classic.chords)

    # Pinning bar 0 to the same chord that candidate variation=0 puts in bar 1 triggers replacement
    base_0 = suggest_progression("lofi_neosoul", "A", "minor", bars=4, variation=0)
    colliding_current = [base_0.chords[1], "X", "Y", "Z"]
    deduped = suggest_progression(
        "lofi_neosoul",
        "A",
        "minor",
        bars=4,
        variation=0,
        current_chords=colliding_current,
        locked_bars=[0],
    )
    assert deduped.chords[0] == base_0.chords[1]
    assert deduped.chords[1] != deduped.chords[0]
    assert all(validate_chord_bar(c) for c in deduped.chords)


def test_compute_bar_alternatives_across_modes_genres_and_errors() -> None:
    major_alts = compute_bar_alternatives(
        ["Cmaj9", "Am9", "Dm9", "G13", "Cmaj9", "Fmaj7", "Dm7 | G7", "Cmaj9"],
        bar_index=7,
        key_root="C",
        key_mode="major",
        genre_id="jazz_swing",
        spice="adventurous",
        bars=8,
    )
    assert 4 <= len(major_alts) <= 6
    assert "Cmaj9" not in {a.symbol for a in major_alts}
    assert any(a.category == "leading" for a in major_alts)

    sus_alts = compute_bar_alternatives(
        ["C5", "Csus2", "Eb5", "Gsus4"],
        bar_index=3,
        key_root="C",
        key_mode="minor",
        genre_id="techno_acid",
        spice="lush",
        bars=4,
    )
    assert 4 <= len(sus_alts) <= 6
    assert all(validate_chord_bar(a.symbol) for a in sus_alts)

    with pytest.raises(ValueError, match="bar_index"):
        compute_bar_alternatives(["Cm", "Fm", "Ab", "G"], 4, "C", "minor", "lofi_neosoul", bars=4)

    with pytest.raises(ValueError, match="Unsupported loop bars"):
        compute_bar_alternatives(
            ["Cm", "Fm", "Ab", "G"],
            0,
            "C",
            "minor",
            "lofi_neosoul",
            bars=6,  # type: ignore[arg-type]
        )


def test_score_alternative_does_not_misclassify_root_accidentals_as_alterations() -> None:
    for spice in ("classic", "lush", "adventurous"):
        for genre in ("lofi_neosoul", "trap_dark_rnb"):
            assert _score_alternative("Bb9", "borrowed", spice, genre, 3.6) == _score_alternative(
                "C9", "borrowed", spice, genre, 3.6
            )
            assert _score_alternative("F#11", "color", spice, genre, 3.6) == _score_alternative(
                "G11", "color", spice, genre, 3.6
            )
            assert _score_alternative("Bb13", "color", spice, genre, 3.6) == _score_alternative(
                "C13", "color", spice, genre, 3.6
            )
            assert _score_alternative("F#5", "color", spice, genre, 3.6) == _score_alternative(
                "G5", "color", spice, genre, 3.6
            )

    # True altered tensions on flat/sharp roots are still detected
    assert _score_alternative(
        "Bb7b9", "leading", "classic", "lofi_neosoul", 3.6
    ) < _score_alternative("Bb9", "leading", "classic", "lofi_neosoul", 3.6)
    assert _score_alternative(
        "Bb7b9", "leading", "adventurous", "trap_dark_rnb", 3.6
    ) > _score_alternative("Bb9", "leading", "adventurous", "trap_dark_rnb", 3.6)


def test_shortlist_auto_genre_presets_bounds_determinism_and_scoring() -> None:
    first = shortlist_auto_genre_presets(
        bpm=122,
        key_mode="dorian",
        spice="lush",
        prompt="warm soulful club groove",
    )
    second = shortlist_auto_genre_presets(
        bpm=122,
        key_mode="dorian",
        spice="lush",
        prompt="warm soulful club groove",
    )
    assert [p.id for p in first] == [p.id for p in second]
    assert 12 <= len(first) <= 18
    assert len({p.id for p in first}) == len(first)
    assert first[0].genre_id == "deep_house"

    # Limit is clamped to [12, 18]
    assert (
        len(shortlist_auto_genre_presets(bpm=84, key_mode="minor", spice="classic", limit=4)) == 12
    )
    assert (
        len(shortlist_auto_genre_presets(bpm=84, key_mode="minor", spice="classic", limit=40)) == 18
    )

    # Prompt keyword overlap against genre labels boosts matching genre even across tempo
    bossa = shortlist_auto_genre_presets(
        bpm=84,
        key_mode="major",
        spice="classic",
        prompt="smooth bossa nova guitar chords",
    )
    assert bossa[0].genre_id == "bossa_nova"

    # Hyphenated compound tokens like "lo-fi" and "neo-soul" match lofi_neosoul
    lofi = shortlist_auto_genre_presets(
        bpm=120,
        key_mode="minor",
        spice="lush",
        prompt="dusty lo-fi neo-soul Rhodes",
    )
    assert any(p.genre_id == "lofi_neosoul" for p in lofi[:4])
