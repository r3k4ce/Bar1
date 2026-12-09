# Bar1 Bundled Drum Sample Licenses & Provenance

All drum one-shot samples in `frontend/public/drums/` are mono 44.1 kHz 16-bit PCM WAV files, trimmed and peak-normalized by `scripts/build_drum_kits.py`.

## Per-Kit Provenance

### `tr909`
- **Source:** `oramics/sampled` TR-909 Detroit (`https://github.com/oramics/sampled/tree/master/DM/TR-909/Detroit`), hardware Roland TR-909 recorded via API & Neve.
- **Voices:** `kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `ride`, `crash`, `rim`.
- **License:** Public Domain / Open Sample Collection (per `oramics/sampled` repository README).

### `tr808`
- **Source:** Michael Fischer (Technopolis) TR-808 Sample Set (`https://github.com/tidalcycles/sounds-tr808-fischer`).
- **Voices:** `kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `rim`, `cowbell`, `perc`.
- **License:** CC0 1.0 Universal (Public Domain).

### `linndrum`
- **Source:** `oramics/sampled` LinnDrum LM-2 (`https://github.com/oramics/sampled/tree/master/DM/LM-2`), mirrored from `http://machines.hyperreal.org/manufacturers/Linn/LinnDrum/`.
- **Voices:** `kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `tom_hi`, `tom_lo`, `crash`, `tambourine`.
- **License:** Public Domain (as stated in `DM/LM-2/README.md`).

### `acoustic_studio`
- **Source:** Virtuosity Drums (`https://github.com/sfzinstruments/virtuosity_drums`) by Versilian Studios & Karoryfer Lecolds.
- **Voices:** `kick`, `snare`, `rim`, `closed_hat`, `open_hat`, `pedal_hat`, `ride`, `crash`, `tom_hi`, `tom_lo`.
- **License:** CC0 1.0 Universal (Public Domain).

### `jazz_brush`
- **Source:**
  - Virtuosity Drums (`https://github.com/sfzinstruments/virtuosity_drums`): `kick`, `snare`, `rim`, `ride`, `ride_bell`, `pedal_hat`, `closed_hat` (CC0 1.0).
  - Swirly Drums by Karoryfer Samples (`https://github.com/sfzinstruments/karoryfer.swirly-drums`): `brush_tap`, `brush_swish` (CC0 1.0).
- **License:** CC0 1.0 Universal.

### `world_cinematic`
- **Source:**
  - Virtuosity Drums (`https://github.com/sfzinstruments/virtuosity_drums`): `kick`, `snare`, `rim`, `conga_hi`, `conga_lo`, `closed_hat` (CC0 1.0).
  - Versilian Community Sample Library (`https://github.com/sgossner/VCSL`): `shaker`, `orch_boom`, `cymbal_swell` (CC0 1.0).
  - Original Bar1 DSP synthesis in `scripts/build_drum_kits.py`: `log_drum` (CC0 1.0).
- **License:** CC0 1.0 Universal.
