#!/usr/bin/env python3
"""Build trimmed, normalized 44.1 kHz 16-bit mono WAV drum kits for Bar1.

Usage:
    python3 scripts/build_drum_kits.py --download
        Fetch verified CC0/PD upstream samples to /tmp cache
    python3 scripts/build_drum_kits.py --build
        Process + synthesize all 6 kits into frontend/public/drums/
"""

from __future__ import annotations

import argparse
import math
import shutil
import struct
import subprocess
import urllib.parse
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = ROOT / "frontend" / "public" / "drums"
CACHE_DIR = Path("/tmp/bar1_drum_cache")
SAMPLE_RATE = 44100

VIRTUOSITY_RAW = "https://raw.githubusercontent.com/sfzinstruments/virtuosity_drums/master/"
VCSL_RAW = "https://raw.githubusercontent.com/sgossner/VCSL/master/"
ORAMICS_RAW = "https://raw.githubusercontent.com/oramics/sampled/master/"
TR808_FISCHER_RAW = "https://raw.githubusercontent.com/tidalcycles/sounds-tr808-fischer/master/"
SWIRLY_RAW = "https://raw.githubusercontent.com/sfzinstruments/karoryfer.swirly-drums/master/"

# (kit_id, voice) -> (source_repo, remote_path, duration_s, peak_db, extra_filters)
DOWNLOAD_MAP: dict[tuple[str, str], tuple[str, str, float, float, str]] = {
    # Roland TR-909 Detroit (Public Domain / Open Web Sample Collection via oramics/sampled)
    ("tr909", "kick"): ("oramics", "DM/TR-909/Detroit/samples/kick.wav", 0.55, -1.5, ""),
    ("tr909", "snare"): (
        "oramics",
        "DM/TR-909/Detroit/samples/snare.wav",
        0.45,
        -1.5,
        "highpass=f=85",
    ),
    ("tr909", "clap"): (
        "oramics",
        "DM/TR-909/Detroit/samples/clap-1.wav",
        0.45,
        -1.8,
        "highpass=f=180",
    ),
    ("tr909", "closed_hat"): (
        "oramics",
        "DM/TR-909/Detroit/samples/hihat-closed.wav",
        0.24,
        -3.0,
        "highpass=f=300",
    ),
    ("tr909", "open_hat"): (
        "oramics",
        "DM/TR-909/Detroit/samples/hihat-open-1.wav",
        0.95,
        -3.2,
        "highpass=f=280",
    ),
    ("tr909", "ride"): (
        "oramics",
        "DM/TR-909/Detroit/samples/ride.wav",
        1.20,
        -3.5,
        "highpass=f=250",
    ),
    ("tr909", "crash"): (
        "oramics",
        "DM/TR-909/Detroit/samples/cymbal.wav",
        1.40,
        -3.5,
        "highpass=f=220",
    ),
    ("tr909", "rim"): (
        "oramics",
        "DM/TR-909/Detroit/samples/rim.wav",
        0.22,
        -2.5,
        "highpass=f=180",
    ),
    # Roland TR-808 (CC0 1.0 Michael Fischer set via tidalcycles/sounds-tr808-fischer)
    ("tr808", "kick"): ("tr808_fischer", "bd8/BD2575.WAV", 0.85, -1.5, ""),
    ("tr808", "snare"): ("tr808_fischer", "sd8/SD2550.WAV", 0.38, -1.5, "highpass=f=80"),
    ("tr808", "clap"): ("tr808_fischer", "cp8/CP.WAV", 0.42, -1.8, "highpass=f=180"),
    ("tr808", "closed_hat"): ("tr808_fischer", "ch8/CH.WAV", 0.22, -3.0, "highpass=f=350"),
    ("tr808", "open_hat"): ("tr808_fischer", "oh8/OH50.WAV", 0.90, -3.2, "highpass=f=300"),
    ("tr808", "rim"): ("tr808_fischer", "rs8/RS.WAV", 0.20, -2.5, "highpass=f=200"),
    ("tr808", "cowbell"): ("tr808_fischer", "cb8/CB.WAV", 0.36, -2.5, "highpass=f=220"),
    ("tr808", "perc"): ("tr808_fischer", "mc8/MC25.WAV", 0.40, -2.0, "highpass=f=80"),
    # LinnDrum LM-2 (Public Domain via oramics/sampled)
    ("linndrum", "kick"): ("oramics", "DM/LM-2/samples/kick.wav", 0.55, -1.0, ""),
    ("linndrum", "snare"): ("oramics", "DM/LM-2/samples/snare-m.wav", 0.55, -1.0, ""),
    ("linndrum", "clap"): ("oramics", "DM/LM-2/samples/clap.wav", 0.55, -1.5, ""),
    ("linndrum", "closed_hat"): ("oramics", "DM/LM-2/samples/hihat-closed.wav", 0.28, -3.0, ""),
    ("linndrum", "open_hat"): ("oramics", "DM/LM-2/samples/hihat-open.wav", 1.10, -3.2, ""),
    ("linndrum", "tom_hi"): ("oramics", "DM/LM-2/samples/tom-h.wav", 0.65, -2.0, ""),
    ("linndrum", "tom_lo"): ("oramics", "DM/LM-2/samples/tom-l.wav", 0.70, -2.0, ""),
    ("linndrum", "crash"): ("oramics", "DM/LM-2/samples/crash.wav", 1.45, -3.5, ""),
    ("linndrum", "tambourine"): ("oramics", "DM/LM-2/samples/tamb.wav", 0.35, -3.2, ""),
    # Acoustic Studio (CC0 1.0 via sfzinstruments/virtuosity_drums)
    ("acoustic_studio", "kick"): (
        "virtuosity",
        "Samples/kickmic/kick/kickmic_kick_snon_vl3_rr1.flac",
        0.55,
        -1.0,
        "lowpass=f=4500",
    ),
    ("acoustic_studio", "snare"): (
        "virtuosity",
        "Samples/snaremic/snare/snaremic_snare_center_vl12.flac",
        0.60,
        -1.0,
        "highpass=f=85",
    ),
    ("acoustic_studio", "rim"): (
        "virtuosity",
        "Samples/snaremic/snare/snaremic_snare_crossstick_vl10.flac",
        0.35,
        -2.5,
        "highpass=f=120",
    ),
    ("acoustic_studio", "closed_hat"): (
        "virtuosity",
        "Samples/oh/hh/oh_hh_closed_vl3_rr1.flac",
        0.28,
        -3.0,
        "highpass=f=300",
    ),
    ("acoustic_studio", "open_hat"): (
        "virtuosity",
        "Samples/oh/hh/oh_hh_open_vl3_rr1.flac",
        1.15,
        -3.2,
        "highpass=f=280",
    ),
    ("acoustic_studio", "pedal_hat"): (
        "virtuosity",
        "Samples/oh/hh/oh_hh_pedal_vl3_rr1.flac",
        0.28,
        -3.0,
        "highpass=f=280",
    ),
    ("acoustic_studio", "ride"): (
        "virtuosity",
        "Samples/oh/ride/oh_ride_ride_vl3_rr1.flac",
        1.25,
        -3.5,
        "highpass=f=250",
    ),
    ("acoustic_studio", "crash"): (
        "virtuosity",
        "Samples/oh/crash/oh_crash_crash_vl3_rr1.flac",
        1.45,
        -3.5,
        "highpass=f=220",
    ),
    ("acoustic_studio", "tom_hi"): (
        "virtuosity",
        "Samples/oh/htom/oh_htom_center_vl10.flac",
        0.65,
        -2.0,
        "highpass=f=70",
    ),
    ("acoustic_studio", "tom_lo"): (
        "virtuosity",
        "Samples/oh/ltom/oh_ltom_center_vl10.flac",
        0.70,
        -2.0,
        "highpass=f=55",
    ),
    # Jazz Brush & Bossa (CC0 1.0 via virtuosity_drums + blended brush voices)
    ("jazz_brush", "kick"): (
        "virtuosity",
        "Samples/oh/kick/oh_kick_snoff_vl2_rr1.flac",
        0.55,
        -1.5,
        "lowpass=f=2800",
    ),
    ("jazz_brush", "snare"): (
        "virtuosity",
        "Samples/oh/snare/oh_snare_offcenter_vl10.flac",
        0.55,
        -1.5,
        "highpass=f=100",
    ),
    ("jazz_brush", "rim"): (
        "virtuosity",
        "Samples/oh/snare/oh_snare_crossstick_vl3.flac",
        0.35,
        -2.8,
        "highpass=f=140",
    ),
    ("jazz_brush", "ride"): (
        "virtuosity",
        "Samples/oh/flatride/oh_flatride_ride_vl2_rr1.flac",
        1.25,
        -3.5,
        "highpass=f=260",
    ),
    ("jazz_brush", "ride_bell"): (
        "virtuosity",
        "Samples/oh/ride/oh_ride_bell_vl2_rr1.flac",
        1.15,
        -3.5,
        "highpass=f=300",
    ),
    ("jazz_brush", "pedal_hat"): (
        "virtuosity",
        "Samples/oh/hh/oh_hh_pedal_vl2_rr1.flac",
        0.28,
        -3.2,
        "highpass=f=300",
    ),
    ("jazz_brush", "closed_hat"): (
        "virtuosity",
        "Samples/oh/hh/oh_hh_closed_vl2_rr1.flac",
        0.28,
        -3.2,
        "highpass=f=300",
    ),
    ("jazz_brush", "brush_tap"): (
        "swirly",
        "Samples/snare_main/snare_hit_vl8_rr1_top.wav",
        0.30,
        -2.8,
        "highpass=f=140",
    ),
    ("jazz_brush", "brush_swish"): (
        "swirly",
        "Samples/snare_flutter/flutter_rr1.wav",
        0.55,
        -3.0,
        "highpass=f=160",
    ),
    # World & Cinematic (CC0 1.0 via virtuosity_drums & VCSL)
    ("world_cinematic", "kick"): (
        "virtuosity",
        "Samples/kickmic/kick/kickmic_kick_snon_vl4_rr1.flac",
        0.55,
        -1.0,
        "",
    ),
    ("world_cinematic", "snare"): (
        "virtuosity",
        "Samples/snaremic/snare/snaremic_snare_center_vl10.flac",
        0.55,
        -1.0,
        "highpass=f=90",
    ),
    ("world_cinematic", "rim"): (
        "virtuosity",
        "Samples/snaremic/snare/snaremic_snare_crossstick_vl12.flac",
        0.35,
        -2.5,
        "highpass=f=140",
    ),
    ("world_cinematic", "shaker"): (
        "vcsl",
        "Idiophones/Struck Idiophones/Shaker, Small/Mid_ShakerHighFaster_Down_rr1.wav",
        0.30,
        -3.2,
        "highpass=f=500",
    ),
    ("world_cinematic", "conga_hi"): (
        "virtuosity",
        "Samples/perc/oh/conga/Conga_17_HitHM1_71_127_rr1_Overhead.wav",
        0.50,
        -2.0,
        "highpass=f=90",
    ),
    ("world_cinematic", "conga_lo"): (
        "virtuosity",
        "Samples/perc/oh/conga/Conga_22_HitN_51_100_rr1_Overhead.wav",
        0.55,
        -2.0,
        "highpass=f=70",
    ),
    ("world_cinematic", "closed_hat"): (
        "virtuosity",
        "Samples/oh/hh/oh_hh_closed_vl2_rr1.flac",
        0.28,
        -3.2,
        "highpass=f=300",
    ),
    ("world_cinematic", "orch_boom"): (
        "vcsl",
        "Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v5_rr1_Sum.wav",
        1.35,
        -1.5,
        "",
    ),
    ("world_cinematic", "cymbal_swell"): (
        "vcsl",
        "Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_roll_f1_nloop.wav",
        1.60,
        -3.5,
        "highpass=f=220",
    ),
}


def _repo_base_url(repo: str) -> str:
    return {
        "virtuosity": VIRTUOSITY_RAW,
        "vcsl": VCSL_RAW,
        "oramics": ORAMICS_RAW,
        "tr808_fischer": TR808_FISCHER_RAW,
        "swirly": SWIRLY_RAW,
    }[repo]


def download_all() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    for (kit_id, voice), (repo, rel_path, *_rest) in DOWNLOAD_MAP.items():
        ext = Path(rel_path).suffix
        target = CACHE_DIR / f"{kit_id}__{voice}{ext}"
        if target.exists() and target.stat().st_size > 200:
            continue
        encoded_path = "/".join(urllib.parse.quote(seg) for seg in rel_path.split("/"))
        url = _repo_base_url(repo) + encoded_path
        req = urllib.request.Request(url, headers={"User-Agent": "BarOne-KitBuilder/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = resp.read()
        target.write_bytes(data)
        print(f"Downloaded {kit_id}/{voice} ({len(data)} bytes)")


def _write_wav(path: Path, samples: list[float], peak_db: float = -1.0) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    max_abs = max((abs(s) for s in samples), default=1.0) or 1.0
    target_amp = 10 ** (peak_db / 20.0)
    scale = target_amp / max_abs
    pcm = bytearray()
    for s in samples:
        val = max(-1.0, min(1.0, s * scale))
        pcm.extend(struct.pack("<h", round(val * 32767.0)))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(bytes(pcm))


class _OnePoleLP:
    def __init__(self, cutoff_hz: float) -> None:
        rc = 1.0 / (2.0 * math.pi * cutoff_hz)
        dt = 1.0 / SAMPLE_RATE
        self.alpha = dt / (rc + dt)
        self.prev_y = 0.0

    def process(self, x: float) -> float:
        y = self.prev_y + self.alpha * (x - self.prev_y)
        self.prev_y = y
        return y


def _synth_dsp_voices() -> dict[tuple[str, str], tuple[list[float], float]]:
    """Deterministic FM synthesis for the Amapiano Log Drum."""
    out: dict[tuple[str, str], tuple[list[float], float]] = {}
    sr = SAMPLE_RATE

    def n_samples(dur: float) -> int:
        return round(dur * sr)

    # --- World / Amapiano Log Drum (FM wooden knock + warm 110 Hz body) ---
    log_drum: list[float] = []
    lp_ld = _OnePoleLP(2200)
    ns_ld = n_samples(0.45)
    for i in range(ns_ld):
        t = i / sr
        f0 = 110.0 + 38.0 * math.exp(-t / 0.009)
        mod = 2.6 * math.exp(-t / 0.018) * math.sin(2 * math.pi * 220.0 * t)
        body = math.sin(2 * math.pi * f0 * t + mod) * math.exp(-t / 0.14)
        sub = 0.45 * math.sin(2 * math.pi * 55.0 * t) * math.exp(-t / 0.18)
        fade = min(1.0, (ns_ld - i) / 440.0)
        log_drum.append(lp_ld.process(math.tanh(1.15 * (body + sub))) * fade)
    out[("world_cinematic", "log_drum")] = (log_drum, -1.5)

    return out


def _ffmpeg_process(
    src: Path,
    dst: Path,
    duration_s: float,
    peak_db: float,
    extra_filters: str,
    fade_in_s: float = 0.0004,
) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".tmp.wav")
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(src)]
    if extra_filters:
        cmd.extend(["-af", extra_filters])
    cmd.extend(["-ar", str(SAMPLE_RATE), "-ac", "1", "-c:a", "pcm_s16le", str(tmp)])
    subprocess.run(cmd, check=True)

    with wave.open(str(tmp), "rb") as wf:
        raw = wf.readframes(wf.getnframes())
    tmp.unlink()

    samples = [val / 32768.0 for (val,) in struct.iter_unpack("<h", raw)]
    peak = max((abs(s) for s in samples), default=0.0)
    if peak <= 1e-6:
        raise RuntimeError(f"Decoded sample {src} is completely silent.")

    # Trim leading silence relative to this sample's own peak so soft jazz overheads
    # are preserved cleanly.
    threshold = peak * 0.03
    onset_idx = next((idx for idx, s in enumerate(samples) if abs(s) >= threshold), 0)
    pre_roll = int(0.0005 * SAMPLE_RATE)  # <1ms transient pre-roll
    start_idx = max(0, onset_idx - pre_roll)
    max_frames = round(duration_s * SAMPLE_RATE)
    trimmed = samples[start_idx : start_idx + max_frames]

    fade_in_frames = max(1, round(fade_in_s * SAMPLE_RATE))
    fade_out_frames = max(1, min(len(trimmed) // 2, round(0.04 * SAMPLE_RATE)))
    for idx in range(min(fade_in_frames, len(trimmed))):
        trimmed[idx] *= idx / fade_in_frames
    for offset in range(fade_out_frames):
        trimmed[len(trimmed) - 1 - offset] *= offset / fade_out_frames

    _write_wav(dst, trimmed, peak_db=peak_db)


def build_all() -> None:
    if OUTPUT_DIR.exists():
        shutil.rmtree(OUTPUT_DIR)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Process downloaded CC0 / PD samples via ffmpeg
    for (kit_id, voice), (_repo, rel_path, dur, pk, extra) in DOWNLOAD_MAP.items():
        ext = Path(rel_path).suffix
        src = CACHE_DIR / f"{kit_id}__{voice}{ext}"
        if not src.exists():
            raise FileNotFoundError(
                f"Missing cached download {src}; "
                "run `python3 scripts/build_drum_kits.py --download` first."
            )
        dst = OUTPUT_DIR / kit_id / f"{voice}.wav"
        fade_in_s = 0.50 if voice == "cymbal_swell" else 0.0005
        _ffmpeg_process(src, dst, dur, pk, extra, fade_in_s=fade_in_s)

    # 2. Write deterministic DSP-synthesized voices
    for (kit_id, voice), (samples, pk) in _synth_dsp_voices().items():
        _write_wav(OUTPUT_DIR / kit_id / f"{voice}.wav", samples, peak_db=pk)

    # 3. Write transparent LICENSES.md
    licenses_md = (
        "# Bar1 Bundled Drum Sample Licenses & Provenance\n"
        "\n"
        "All drum one-shot samples in `frontend/public/drums/` are mono 44.1 kHz 16-bit PCM WAV "
        "files, trimmed and peak-normalized by `scripts/build_drum_kits.py`.\n"
        "\n"
        "## Per-Kit Provenance\n"
        "\n"
        "### `tr909`\n"
        "- **Source:** `oramics/sampled` TR-909 Detroit "
        "(`https://github.com/oramics/sampled/tree/master/DM/TR-909/Detroit`), "
        "hardware Roland TR-909 recorded via API & Neve.\n"
        "- **Voices:** `kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `ride`, `crash`, "
        "`rim`.\n"
        "- **License:** Public Domain / Open Sample Collection "
        "(per `oramics/sampled` repository README).\n"
        "\n"
        "### `tr808`\n"
        "- **Source:** Michael Fischer (Technopolis) TR-808 Sample Set "
        "(`https://github.com/tidalcycles/sounds-tr808-fischer`).\n"
        "- **Voices:** `kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `rim`, `cowbell`, "
        "`perc`.\n"
        "- **License:** CC0 1.0 Universal (Public Domain).\n"
        "\n"
        "### `linndrum`\n"
        "- **Source:** `oramics/sampled` LinnDrum LM-2 "
        "(`https://github.com/oramics/sampled/tree/master/DM/LM-2`), "
        "mirrored from `http://machines.hyperreal.org/manufacturers/Linn/LinnDrum/`.\n"
        "- **Voices:** `kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `tom_hi`, `tom_lo`, "
        "`crash`, `tambourine`.\n"
        "- **License:** Public Domain (as stated in `DM/LM-2/README.md`).\n"
        "\n"
        "### `acoustic_studio`\n"
        "- **Source:** Virtuosity Drums "
        "(`https://github.com/sfzinstruments/virtuosity_drums`) "
        "by Versilian Studios & Karoryfer Lecolds.\n"
        "- **Voices:** `kick`, `snare`, `rim`, `closed_hat`, `open_hat`, `pedal_hat`, `ride`, "
        "`crash`, `tom_hi`, `tom_lo`.\n"
        "- **License:** CC0 1.0 Universal (Public Domain).\n"
        "\n"
        "### `jazz_brush`\n"
        "- **Source:**\n"
        "  - Virtuosity Drums (`https://github.com/sfzinstruments/virtuosity_drums`): "
        "`kick`, `snare`, `rim`, `ride`, `ride_bell`, `pedal_hat`, `closed_hat` (CC0 1.0).\n"
        "  - Swirly Drums by Karoryfer Samples "
        "(`https://github.com/sfzinstruments/karoryfer.swirly-drums`): "
        "`brush_tap`, `brush_swish` (CC0 1.0).\n"
        "- **License:** CC0 1.0 Universal.\n"
        "\n"
        "### `world_cinematic`\n"
        "- **Source:**\n"
        "  - Virtuosity Drums (`https://github.com/sfzinstruments/virtuosity_drums`): "
        "`kick`, `snare`, `rim`, `conga_hi`, `conga_lo`, `closed_hat` (CC0 1.0).\n"
        "  - Versilian Community Sample Library (`https://github.com/sgossner/VCSL`): "
        "`shaker`, `orch_boom`, `cymbal_swell` (CC0 1.0).\n"
        "  - Original Bar1 DSP synthesis in `scripts/build_drum_kits.py`: `log_drum` (CC0 1.0).\n"
        "- **License:** CC0 1.0 Universal.\n"
    )
    (OUTPUT_DIR / "LICENSES.md").write_text(licenses_md, encoding="utf-8")

    total_bytes = sum(p.stat().st_size for p in OUTPUT_DIR.rglob("*.wav"))
    wav_count = len(list(OUTPUT_DIR.rglob("*.wav")))
    total_mb = total_bytes / (1024 * 1024)
    print(f"Built drum kits cleanly: {wav_count} WAVs, {total_mb:.2f} MB")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--download", action="store_true", help="Download upstream CC0/PD samples to cache"
    )
    parser.add_argument(
        "--build",
        action="store_true",
        help="Process & synthesize WAV kits into frontend/public/drums",
    )
    args = parser.parse_args()
    if args.download:
        download_all()
    if args.build or not args.download:
        build_all()


if __name__ == "__main__":
    main()
