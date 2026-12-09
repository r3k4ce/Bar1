# Bar1 — Narrated Trap Beat Tutorial Demo Design

Date: 2026-12-08
Status: Approved (Approach A — Narrated & Auto-Ducked Beat Tour · Voice: Ryan `en-GB-RyanNeural`)

## Intent and Why

Replace the Dec 3 silent-GIF + download-link demo with a narrated, easy-to-follow ~65–75s studio-tour tutorial recorded on the current version of Bar1, formatted under GitHub's `10 MB` limit so it plays inline with audio directly from `README.md`.

## Goals

- Build a 4-bar **Trap / Dark R&B** beat (`140 BPM`, `C Minor`) with three musical layers plus built-in drums:
  1. **Dark menacing trap keys** (`acoustic_grand_piano`)
  2. **Warm pad bed** (`pad_2_warm`)
  3. **808 bass** (`synth_bass_1` deep 808-style bassline)
  4. **TR-808 Bass Kit** enabled via the toolbar `Drums` toggle
- Tour the current studio workflow in 6 clear chapters (~68–74s total):
  1. **Set Genre & Chords (~10s):** Pick `Trap / Dark R&B` (auto-sets `140 BPM`), select `C Minor`, click `Suggest Chords`.
  2. **Dark Menacing Trap Keys (~11s):** Select `Acoustic Piano`, prompt dark menacing trap keys, generate (wait compressed), brief audition.
  3. **Warm Pad Bed & 808 Bass (~14s):** Layer `Warm Synth Pad` and `Synth Bass` (808 sub bassline) with LLM waits compressed.
  4. **Drop the Full Beat (~12s):** Toggle `Drums` on (`TR-808`), press `Play`, let the full 4-bar trap beat play cleanly at **1× real-time** with narration dropped out completely.
  5. **Piano Roll & Bar Locking (~16s):** Open the **Piano Roll** on the keys track, close it, lock **Bars 1–2** on the `LAYER BARS` strip, click **Regen Unlocked** to refresh Bars 3–4 while preserving Bars 1–2, and play a crisp 4-bar audition of the updated beat.
  6. **Export to DAW (~6s):** Highlight **Export Full MIDI** (and **Save**) on the finished studio view.
- Narrate with **Ryan (`en-GB-RyanNeural`)** via free `edge-tts` (`$0.00`), loudness-normalized (`-16 LUFS`) and auto-ducked so narration speaks cleanly during UI steps and drops out completely during music drops.
- Overlay subtle top-corner step pills (`Step 1/6 — ...`) and animated cursor click rings purely inside the recording script (leaving Bar1 app source code untouched).
- Replace `docs/assets/bar1-demo.mp4` (`< 10 MB`, 1280×800 H.264 + AAC stereo, `+faststart`) and refresh `docs/assets/bar1-studio.png` to match the current UI.
- Present a playable video preview right in chat so the user can watch and listen before uploading to GitHub's `README.md` editor (`user-attachments`).

## Non-Goals & Anti-Goals

- No edits to `frontend/` or `backend/` runtime code or project dependencies.
- No stray test arrangements left in `saved_arrangements/`.
- No burned-in full subtitle walls over the Composer Dock (rejected Approach B).
- Do not replace `README.md`'s embed link until the user approves the video and provides the GitHub `user-attachments` URL (removing the old GIF workaround at that point).

## Constraints

- Final `docs/assets/bar1-demo.mp4` strictly `< 10 MB` (target `5–8 MB`) for GitHub free-tier inline upload.
- Browser-universal codecs: H.264 (`yuv420p`) + AAC stereo (`48 kHz`).
- Headless Linux WebAudio capture via Playwright `addInitScript` PCM tap capturing both `smplr` SoundFonts and `DrumEngine` (`TR-808`).
- Free narration via `uvx --from edge-tts edge-tts` (`en-GB-RyanNeural`).

## Approaches Considered

- **Approach A — Narrated & Auto-Ducked Beat Tour *(Chosen)*:** Ryan (`en-GB-RyanNeural`) narration + top-corner step pills & cursor click rings + auto-ducked audio dropping narration during beat playback, leaving the bottom Composer Dock unobstructed.
- **Approach B — Voiceover + Full Burned-In Subtitles:** Same workflow plus lower-third subtitles mirroring spoken lines; rejected to avoid cluttering the bottom Composer Dock.

## Calls Made & What's Left to the Builder

- **Calls made:** Using `C Minor` at `140 BPM` (`Trap / Dark R&B` default) with `Acoustic Piano` for dark menacing trap keys, `Warm Synth Pad`, `Synth Bass` for the 808 bassline, and the built-in `TR-808` drum toggle; keeping `bar1-demo.gif` untouched until the user uploads the new `.mp4` to GitHub.
- **Left to builder:** Exact narration script wording per chapter, Playwright cursor/step-pill injection styling, `ffmpeg` audio-ducking & compression parameters, and the playable in-chat video preview artifact.
