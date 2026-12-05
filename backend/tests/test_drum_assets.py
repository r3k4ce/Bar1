import re
import struct
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DRUMS_DIR = ROOT / "frontend" / "public" / "drums"
KITS_TS = ROOT / "frontend" / "src" / "audio" / "drums" / "kits.ts"
MAX_TOTAL_BYTES = 5 * 1024 * 1024

EXPECTED_KITS: dict[str, tuple[str, ...]] = {
    "tr909": ("kick", "snare", "clap", "closed_hat", "open_hat", "ride", "crash", "rim"),
    "tr808": ("kick", "snare", "clap", "closed_hat", "open_hat", "rim", "cowbell", "perc"),
    "linndrum": (
        "kick",
        "snare",
        "clap",
        "closed_hat",
        "open_hat",
        "tom_hi",
        "tom_lo",
        "crash",
        "tambourine",
    ),
    "acoustic_studio": (
        "kick",
        "snare",
        "rim",
        "closed_hat",
        "open_hat",
        "pedal_hat",
        "ride",
        "crash",
        "tom_hi",
        "tom_lo",
    ),
    "jazz_brush": (
        "kick",
        "snare",
        "brush_tap",
        "brush_swish",
        "rim",
        "ride",
        "ride_bell",
        "pedal_hat",
        "closed_hat",
    ),
    "world_cinematic": (
        "kick",
        "snare",
        "rim",
        "shaker",
        "conga_hi",
        "conga_lo",
        "log_drum",
        "closed_hat",
        "orch_boom",
        "cymbal_swell",
    ),
}


def test_bundled_drum_wav_assets_and_licenses() -> None:
    assert DRUMS_DIR.is_dir()
    kits_source = KITS_TS.read_text(encoding="utf-8")

    total_bytes = 0
    for kit_id, voices in EXPECTED_KITS.items():
        assert re.search(rf"\b{re.escape(kit_id)}\s*:", kits_source), f"{kit_id} missing in kits.ts"
        for voice in voices:
            assert f'"{voice}"' in kits_source, f"{voice} missing in kits.ts"
            wav_path = DRUMS_DIR / kit_id / f"{voice}.wav"
            assert wav_path.is_file(), f"Missing sample: {wav_path}"
            total_bytes += wav_path.stat().st_size
            assert wav_path.stat().st_size > 500, f"Sample too small: {wav_path}"

            with wave.open(str(wav_path), "rb") as wf:
                assert wf.getnchannels() == 1
                assert wf.getsampwidth() == 2
                assert wf.getframerate() == 44100
                frames = wf.readframes(min(wf.getnframes(), 4096))
                peak = max(abs(val) for (val,) in struct.iter_unpack("<h", frames))
                assert peak > 100, f"Sample has near-zero energy: {wav_path}"

    assert total_bytes <= MAX_TOTAL_BYTES

    licenses_md = DRUMS_DIR / "LICENSES.md"
    assert licenses_md.is_file()
    license_text = licenses_md.read_text(encoding="utf-8")
    for kit_id in EXPECTED_KITS:
        assert kit_id in license_text
