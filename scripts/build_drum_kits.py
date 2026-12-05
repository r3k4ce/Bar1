#!/usr/bin/env python3
"""Build trimmed, normalized 44.1 kHz 16-bit mono WAV drum kits for Bar1.

Usage:
    python3 scripts/build_drum_kits.py --download   # Fetch verified CC0/PD upstream samples to /tmp cache
    python3 scripts/build_drum_kits.py --build      # Process + synthesize all 6 kits into frontend/public/drums/
"""

from __future__ import annotations

import argparse
import math
import random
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

# (kit_id, voice) -> (source_repo, remote_path, duration_s, peak_db, extra_filters)
DOWNLOAD_MAP: dict[tuple[str, str], tuple[str, str, float, float, str]] = {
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
    ("acoustic_studio", "kick"): ("virtuosity", "Samples/kickmic/kick/kickmic_kick_snon_vl3_rr1.flac", 0.55, -1.0, "lowpass=f=4500"),
    ("acoustic_studio", "snare"): ("virtuosity", "Samples/snaremic/snare/snaremic_snare_center_vl12.flac", 0.60, -1.0, "highpass=f=85"),
    ("acoustic_studio", "rim"): ("virtuosity", "Samples/snaremic/snare/snaremic_snare_crossstick_vl10.flac", 0.35, -2.5, "highpass=f=120"),
    ("acoustic_studio", "closed_hat"): ("virtuosity", "Samples/oh/hh/oh_hh_closed_vl3_rr1.flac", 0.28, -3.0, "highpass=f=300"),
    ("acoustic_studio", "open_hat"): ("virtuosity", "Samples/oh/hh/oh_hh_open_vl3_rr1.flac", 1.15, -3.2, "highpass=f=280"),
    ("acoustic_studio", "pedal_hat"): ("virtuosity", "Samples/oh/hh/oh_hh_pedal_vl3_rr1.flac", 0.28, -3.0, "highpass=f=280"),
    ("acoustic_studio", "ride"): ("virtuosity", "Samples/oh/ride/oh_ride_ride_vl3_rr1.flac", 1.25, -3.5, "highpass=f=250"),
    ("acoustic_studio", "crash"): ("virtuosity", "Samples/oh/crash/oh_crash_crash_vl3_rr1.flac", 1.45, -3.5, "highpass=f=220"),
    ("acoustic_studio", "tom_hi"): ("virtuosity", "Samples/oh/htom/oh_htom_center_vl10.flac", 0.65, -2.0, "highpass=f=70"),
    ("acoustic_studio", "tom_lo"): ("virtuosity", "Samples/oh/ltom/oh_ltom_center_vl10.flac", 0.70, -2.0, "highpass=f=55"),
    # Jazz Brush & Bossa (CC0 1.0 via virtuosity_drums + blended brush voices)
    ("jazz_brush", "kick"): ("virtuosity", "Samples/oh/kick/oh_kick_snoff_vl2_rr1.flac", 0.55, -1.5, "lowpass=f=2800"),
    ("jazz_brush", "snare"): ("virtuosity", "Samples/oh/snare/oh_snare_offcenter_vl10.flac", 0.55, -1.5, "highpass=f=100"),
    ("jazz_brush", "rim"): ("virtuosity", "Samples/oh/snare/oh_snare_crossstick_vl3.flac", 0.35, -2.8, "highpass=f=140"),
    ("jazz_brush", "ride"): ("virtuosity", "Samples/oh/flatride/oh_flatride_ride_vl2_rr1.flac", 1.25, -3.5, "highpass=f=260"),
    ("jazz_brush", "ride_bell"): ("virtuosity", "Samples/oh/ride/oh_ride_bell_vl2_rr1.flac", 1.15, -3.5, "highpass=f=300"),
    ("jazz_brush", "pedal_hat"): ("virtuosity", "Samples/oh/hh/oh_hh_pedal_vl2_rr1.flac", 0.28, -3.2, "highpass=f=300"),
    ("jazz_brush", "closed_hat"): ("virtuosity", "Samples/oh/hh/oh_hh_closed_vl2_rr1.flac", 0.28, -3.2, "highpass=f=300"),
    # World & Cinematic (CC0 1.0 via virtuosity_drums & VCSL)
    ("world_cinematic", "kick"): ("virtuosity", "Samples/kickmic/kick/kickmic_kick_snon_vl4_rr1.flac", 0.55, -1.0, ""),
    ("world_cinematic", "snare"): ("virtuosity", "Samples/snaremic/snare/snaremic_snare_center_vl10.flac", 0.55, -1.0, "highpass=f=90"),
    ("world_cinematic", "rim"): ("virtuosity", "Samples/snaremic/snare/snaremic_snare_crossstick_vl12.flac", 0.35, -2.5, "highpass=f=140"),
    ("world_cinematic", "shaker"): ("vcsl", "Idiophones/Struck Idiophones/Shaker, Small/Mid_ShakerHighFaster_Down_rr1.wav", 0.30, -3.2, "highpass=f=500"),
    ("world_cinematic", "conga_hi"): ("virtuosity", "Samples/perc/oh/conga/Conga_17_HitHM1_71_127_rr1_Overhead.wav", 0.50, -2.0, "highpass=f=90"),
    ("world_cinematic", "conga_lo"): ("virtuosity", "Samples/perc/oh/conga/Conga_22_HitN_51_100_rr1_Overhead.wav", 0.55, -2.0, "highpass=f=70"),
    ("world_cinematic", "closed_hat"): ("virtuosity", "Samples/oh/hh/oh_hh_closed_vl2_rr1.flac", 0.28, -3.2, "highpass=f=300"),
    ("world_cinematic", "orch_boom"): ("vcsl", "Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v5_rr1_Sum.wav", 1.35, -1.5, ""),
    ("world_cinematic", "cymbal_swell"): ("vcsl", "Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_roll_f1_nloop.wav", 1.60, -3.5, "highpass=f=220"),
}


def _repo_base_url(repo: str) -> str:
    return {"virtuosity": VIRTUOSITY_RAW, "vcsl": VCSL_RAW, "oramics": ORAMICS_RAW}[repo]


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
        pcm.extend(struct.pack("<h", int(round(val * 32767.0))))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(bytes(pcm))


def _metallic_osc(t: float, freqs: tuple[float, ...]) -> float:
    return sum(1.0 if math.sin(2.0 * math.pi * f * t) >= 0.0 else -1.0 for f in freqs) / len(freqs)


class _OnePoleHP:
    def __init__(self, cutoff_hz: float) -> None:
        rc = 1.0 / (2.0 * math.pi * cutoff_hz)
        dt = 1.0 / SAMPLE_RATE
        self.alpha = rc / (rc + dt)
        self.prev_x = 0.0
        self.prev_y = 0.0

    def process(self, x: float) -> float:
        y = self.alpha * (self.prev_y + x - self.prev_x)
        self.prev_x = x
        self.prev_y = y
        return y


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
    """Deterministic analog/percussion synthesis for TR-909, TR-808, Jazz Brush & Amapiano Log Drum."""
    rng = random.Random(20261205)
    out: dict[tuple[str, str], tuple[list[float], float]] = {}
    sr = SAMPLE_RATE

    def n_samples(dur: float) -> int:
        return int(round(dur * sr))

    # --- TR-909 ---
    # Kick: fast punchy 190->51 Hz drop + transient click + warm soft-clip
    kick909: list[float] = []
    phase = 0.0
    lp = _OnePoleLP(2400)
    for i in range(n_samples(0.46)):
        t = i / sr
        f = 51.0 + 165.0 * math.exp(-t / 0.022) + 420.0 * math.exp(-t / 0.0028)
        phase += 2.0 * math.pi * f / sr
        body = math.sin(phase) * math.exp(-t / 0.145)
        click = (rng.uniform(-1, 1) * 0.45 + math.sin(2 * math.pi * 2100 * t) * 0.6) * math.exp(-t / 0.003)
        raw = math.tanh(1.6 * (body + click))
        fade = min(1.0, (n_samples(0.46) - i) / 440.0)
        kick909.append(lp.process(raw) * fade)
    out[("tr909", "kick")] = (kick909, -1.0)

    # 909 Snare: 185Hz + 340Hz bridged-T + crisp HP noise
    snare909: list[float] = []
    hp = _OnePoleHP(1600)
    for i in range(n_samples(0.36)):
        t = i / sr
        tone = (
            0.55 * math.sin(2 * math.pi * (182 + 90 * math.exp(-t / 0.012)) * t) * math.exp(-t / 0.065)
            + 0.42 * math.sin(2 * math.pi * 332 * t) * math.exp(-t / 0.045)
        )
        noise = hp.process(rng.uniform(-1, 1)) * math.exp(-t / 0.095) * 0.95
        snap = rng.uniform(-1, 1) * math.exp(-t / 0.005) * 0.4
        fade = min(1.0, (n_samples(0.36) - i) / 440.0)
        snare909.append(math.tanh(1.2 * (tone + noise + snap)) * fade)
    out[("tr909", "snare")] = (snare909, -1.0)

    # 909 Clap: 3 rapid bursts @ 0, 11ms, 22ms + bandpass reverb tail @ 32ms
    clap909: list[float] = []
    hp_c = _OnePoleHP(900)
    lp_c = _OnePoleLP(5200)
    for i in range(n_samples(0.42)):
        t = i / sr
        n = lp_c.process(hp_c.process(rng.uniform(-1, 1)))
        env = 0.0
        for d in (0.0, 0.011, 0.022):
            if t >= d:
                env += 0.75 * math.exp(-(t - d) / 0.0055)
        if t >= 0.030:
            env += 0.65 * math.exp(-(t - 0.030) / 0.095)
        fade = min(1.0, (n_samples(0.42) - i) / 440.0)
        clap909.append(math.tanh(1.3 * n * env) * fade)
    out[("tr909", "clap")] = (clap909, -1.5)

    # 909 Metallic hats, ride, crash
    metal_freqs = (205.3, 304.4, 369.6, 522.7, 540.0, 800.0)
    for voice, dur, decay, cutoff, noise_mix, pk in [
        ("closed_hat", 0.22, 0.032, 6200, 0.45, -3.0),
        ("open_hat", 0.85, 0.26, 5600, 0.40, -3.2),
        ("ride", 1.25, 0.44, 4200, 0.25, -3.5),
        ("crash", 1.45, 0.56, 3600, 0.55, -3.5),
    ]:
        buf: list[float] = []
        hp_m = _OnePoleHP(cutoff)
        hp_n = _OnePoleHP(cutoff * 0.7)
        ns = n_samples(dur)
        for i in range(ns):
            t = i / sr
            m = hp_m.process(_metallic_osc(t, metal_freqs))
            w = hp_n.process(rng.uniform(-1, 1))
            sig = ((1.0 - noise_mix) * m + noise_mix * w) * math.exp(-t / decay)
            fade = min(1.0, (ns - i) / 440.0)
            buf.append(sig * fade)
        out[("tr909", voice)] = (buf, pk)

    # 909 Rimshot
    rim909: list[float] = []
    hp_r = _OnePoleHP(350)
    for i in range(n_samples(0.20)):
        t = i / sr
        sig = hp_r.process(
            math.sin(2 * math.pi * 475 * t) * 0.7 * math.exp(-t / 0.012)
            + math.sin(2 * math.pi * 1680 * t) * 0.5 * math.exp(-t / 0.006)
        )
        rim909.append(sig * min(1.0, (n_samples(0.20) - i) / 220.0))
    out[("tr909", "rim")] = (rim909, -2.5)

    # --- TR-808 ---
    # 808 Kick: deep long-tail pitch drop settling on 49 Hz
    kick808: list[float] = []
    phase = 0.0
    lp8 = _OnePoleLP(1800)
    ns_k8 = n_samples(0.75)
    for i in range(ns_k8):
        t = i / sr
        f = 49.0 + 135.0 * math.exp(-t / 0.018)
        phase += 2.0 * math.pi * f / sr
        body = math.sin(phase) * math.exp(-t / 0.31)
        click = math.sin(2 * math.pi * 1400 * t) * math.exp(-t / 0.0025) * 0.32
        fade = min(1.0, (ns_k8 - i) / 600.0)
        kick808.append(lp8.process(math.tanh(1.25 * (body + click))) * fade)
    out[("tr808", "kick")] = (kick808, -1.0)

    # 808 Snare
    snare808: list[float] = []
    hp8 = _OnePoleHP(2200)
    for i in range(n_samples(0.32)):
        t = i / sr
        tone = (
            math.sin(2 * math.pi * 185 * t) * 0.65 * math.exp(-t / 0.052)
            + math.sin(2 * math.pi * 330 * t) * 0.45 * math.exp(-t / 0.038)
        )
        noise = hp8.process(rng.uniform(-1, 1)) * math.exp(-t / 0.080) * 0.90
        fade = min(1.0, (n_samples(0.32) - i) / 440.0)
        snare808.append(math.tanh(1.15 * (tone + noise)) * fade)
    out[("tr808", "snare")] = (snare808, -1.0)

    # 808 Clap
    clap808: list[float] = []
    hp_c8 = _OnePoleHP(1050)
    lp_c8 = _OnePoleLP(4400)
    for i in range(n_samples(0.40)):
        t = i / sr
        n = lp_c8.process(hp_c8.process(rng.uniform(-1, 1)))
        env = 0.0
        for d in (0.0, 0.010, 0.020, 0.030):
            if t >= d:
                env += 0.68 * math.exp(-(t - d) / 0.0045)
        if t >= 0.032:
            env += 0.58 * math.exp(-(t - 0.032) / 0.085)
        clap808.append(n * env * min(1.0, (n_samples(0.40) - i) / 440.0))
    out[("tr808", "clap")] = (clap808, -1.5)

    # 808 Hats
    for voice, dur, decay, cutoff, pk in [
        ("closed_hat", 0.20, 0.028, 7200, -3.0),
        ("open_hat", 0.85, 0.25, 6500, -3.2),
    ]:
        buf = []
        hp_h8 = _OnePoleHP(cutoff)
        ns = n_samples(dur)
        for i in range(ns):
            t = i / sr
            sig = hp_h8.process(_metallic_osc(t, metal_freqs)) * math.exp(-t / decay)
            buf.append(sig * min(1.0, (ns - i) / 440.0))
        out[("tr808", voice)] = (buf, pk)

    # 808 Cowbell (540 + 800 Hz square waves bandpassed)
    cow: list[float] = []
    lp_cw = _OnePoleLP(2600)
    hp_cw = _OnePoleHP(450)
    for i in range(n_samples(0.34)):
        t = i / sr
        sq = (1.0 if math.sin(2 * math.pi * 540 * t) >= 0 else -1.0) + (
            1.0 if math.sin(2 * math.pi * 800 * t) >= 0 else -1.0
        )
        env = 0.7 * math.exp(-t / 0.018) + 0.35 * math.exp(-t / 0.095)
        cow.append(lp_cw.process(hp_cw.process(sq * 0.5)) * env * min(1.0, (n_samples(0.34) - i) / 300.0))
    out[("tr808", "cowbell")] = (cow, -2.5)

    # 808 Rimshot / Clave
    rim808: list[float] = []
    for i in range(n_samples(0.20)):
        t = i / sr
        sig = (
            math.sin(2 * math.pi * 1690 * t) * 0.65 * math.exp(-t / 0.008)
            + math.sin(2 * math.pi * 515 * t) * 0.55 * math.exp(-t / 0.014)
        )
        rim808.append(sig * min(1.0, (n_samples(0.20) - i) / 220.0))
    out[("tr808", "rim")] = (rim808, -2.5)

    # 808 Perc (classic tuned 808 tom/conga)
    perc808: list[float] = []
    phase = 0.0
    for i in range(n_samples(0.36)):
        t = i / sr
        f = 155.0 + 95.0 * math.exp(-t / 0.014)
        phase += 2.0 * math.pi * f / sr
        sig = math.sin(phase) * math.exp(-t / 0.11)
        perc808.append(sig * min(1.0, (n_samples(0.36) - i) / 300.0))
    out[("tr808", "perc")] = (perc808, -2.0)

    # --- Jazz Brush Tap & Swish (filtered wire brush envelope synthesis) ---
    btap: list[float] = []
    hp_bt = _OnePoleHP(1800)
    lp_bt = _OnePoleLP(8500)
    for i in range(n_samples(0.24)):
        t = i / sr
        n = lp_bt.process(hp_bt.process(rng.uniform(-1, 1)))
        head = math.sin(2 * math.pi * 195 * t) * 0.18 * math.exp(-t / 0.022)
        btap.append((n * math.exp(-t / 0.042) + head) * min(1.0, (n_samples(0.24) - i) / 240.0))
    out[("jazz_brush", "brush_tap")] = (btap, -3.0)

    bswish: list[float] = []
    hp_bs = _OnePoleHP(2200)
    lp_bs = _OnePoleLP(7800)
    ns_sw = n_samples(0.38)
    for i in range(ns_sw):
        t = i / sr
        n = lp_bs.process(hp_bs.process(rng.uniform(-1, 1)))
        # Soft brush sweep: smooth attack cresting around 45ms then airy tail
        env = (1.0 - math.exp(-t / 0.025)) * math.exp(-max(0.0, t - 0.025) / 0.115)
        bswish.append(n * env * min(1.0, (ns_sw - i) / 400.0))
    out[("jazz_brush", "brush_swish")] = (bswish, -3.2)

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
    src: Path, dst: Path, duration_s: float, peak_db: float, extra_filters: str, fade_in_s: float = 0.0004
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

    # Trim leading silence relative to this sample's own peak so soft jazz overheads are preserved cleanly.
    threshold = peak * 0.03
    onset_idx = next((idx for idx, s in enumerate(samples) if abs(s) >= threshold), 0)
    pre_roll = int(0.0005 * SAMPLE_RATE)  # <1ms transient pre-roll
    start_idx = max(0, onset_idx - pre_roll)
    max_frames = int(round(duration_s * SAMPLE_RATE))
    trimmed = samples[start_idx : start_idx + max_frames]

    fade_in_frames = max(1, int(round(fade_in_s * SAMPLE_RATE)))
    fade_out_frames = max(1, min(len(trimmed) // 2, int(round(0.04 * SAMPLE_RATE))))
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
                f"Missing cached download {src}; run `python3 scripts/build_drum_kits.py --download` first."
            )
        dst = OUTPUT_DIR / kit_id / f"{voice}.wav"
        fade_in_s = 0.50 if voice == "cymbal_swell" else 0.0005
        _ffmpeg_process(src, dst, dur, pk, extra, fade_in_s=fade_in_s)

    # 2. Write deterministic DSP-synthesized voices
    for (kit_id, voice), (samples, pk) in _synth_dsp_voices().items():
        _write_wav(OUTPUT_DIR / kit_id / f"{voice}.wav", samples, peak_db=pk)

    # 3. Write transparent LICENSES.md
    licenses_md = """# Bar1 Bundled Drum Sample Licenses & Provenance

All drum one-shot samples in `frontend/public/drums/` are mono 44.1 kHz 16-bit PCM WAV files, trimmed and peak-normalized by `scripts/build_drum_kits.py`.

## Per-Kit Provenance

### `tr909`
- **Source:** Original deterministic analog-circuit DSP synthesis generated by `scripts/build_drum_kits.py`.
- **Voices:** `kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `ride`, `crash`, `rim`.
- **License:** CC0 1.0 Universal (Original Bar1 DSP assets).

### `tr808`
- **Source:** Original deterministic analog-circuit DSP synthesis generated by `scripts/build_drum_kits.py`.
- **Voices:** `kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `rim`, `cowbell`, `perc`.
- **License:** CC0 1.0 Universal (Original Bar1 DSP assets).

### `linndrum`
- **Source:** `oramics/sampled` LinnDrum LM-2 (`https://github.com/oramics/sampled/tree/master/DM/LM-2`), mirrored from `http://machines.hyperreal.org/manufacturers/Linn/LinnDrum/`.
- **Voices:** `kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `tom_hi`, `tom_lo`, `crash`, `tambourine`.
- **License:** Public Domain (as stated in `DM/LM-2/README.md`).

### `acoustic_studio`
- **Source:** Virtuosity Drums (`https://github.com/sfzinstruments/virtuosity_drums`) by Versilian Studios & Karoryfer Lecolds.
- **Voices:** `kick`, `snare`, `rim`, `closed_hat`, `open_hat`, `pedal_hat`, `ride`, `crash`, `tom_hi`, `tom_lo`.
- **License:** CC0 1.0 Universal (Public Domain).

### `jazz_brush`
- **Source:** Virtuosity Drums (`https://github.com/sfzinstruments/virtuosity_drums`) for `kick`, `snare`, `rim`, `ride`, `ride_bell`, `pedal_hat`, `closed_hat`; Original Bar1 CC0 DSP synthesis in `scripts/build_drum_kits.py` for `brush_tap` and `brush_swish`.
- **License:** CC0 1.0 Universal.

### `world_cinematic`
- **Source:**
  - Virtuosity Drums (`https://github.com/sfzinstruments/virtuosity_drums`): `kick`, `snare`, `rim`, `conga_hi`, `conga_lo`, `closed_hat` (CC0 1.0).
  - Versilian Community Sample Library (`https://github.com/sgossner/VCSL`): `shaker`, `orch_boom`, `cymbal_swell` (CC0 1.0).
  - Original Bar1 DSP synthesis in `scripts/build_drum_kits.py`: `log_drum` (CC0 1.0).
- **License:** CC0 1.0 Universal.
"""
    (OUTPUT_DIR / "LICENSES.md").write_text(licenses_md, encoding="utf-8")

    total_bytes = sum(p.stat().st_size for p in OUTPUT_DIR.rglob("*.wav"))
    print(f"Built drum kits cleanly: {len(list(OUTPUT_DIR.rglob('*.wav')))} WAVs, {total_bytes / (1024 * 1024):.2f} MB")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--download", action="store_true", help="Download upstream CC0/PD samples to cache")
    parser.add_argument("--build", action="store_true", help="Process & synthesize WAV kits into frontend/public/drums")
    args = parser.parse_args()
    if args.download:
        download_all()
    if args.build or not args.download:
        build_all()


if __name__ == "__main__":
    main()
