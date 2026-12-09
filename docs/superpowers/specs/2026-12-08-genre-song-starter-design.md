# Genre Song-Starter (Auto-Groove) Design

## Intent
Give Bar1 instant creative momentum when picking a genre: selecting a curated genre automatically populates a harmonically locked chord chart, 2–3 genre-tailored starter tracks, and matching drums—acting as a zero-wait song starter you can browse or regenerate until a vibe clicks.

## Goals & Non-Goals
- **Goals:**
  - Sub-50ms deterministic generation via `POST /api/starter-groove` (pure Python, zero LLM latency or API cost, works without an API key).
  - Genre-tailored starter sets (2–3 layers per genre) using each genre's `role_recipes` preferred instruments and `ArrangementContext` register separation.
  - Persistent `Auto-Groove` toggle in the toolbar (default ON) plus a `↻` Regenerate button whenever a curated genre is selected.
  - Smart Browser Mode: switching genres replaces untouched starter tracks cleanly while never overwriting user-added, edited, refined, renamed, shifted, or bar-locked tracks.
- **Non-Goals:**
  - No LLM melody generation inside the starter.
  - No auto-starting audio playback if currently paused.
  - No auto-populating when selecting `"auto"` or when loading a saved arrangement.

## Approaches Considered
1. **Dedicated Symbolic Starter Endpoint (`POST /api/starter-groove`) (Chosen):** Single atomic request reusing `chord_engine.list_progressions`, `symbolic.compose_symbolic_track`, and `analyze_arrangement`; zero flicker, clean cancellation with `AbortController`, and single backend source of truth.
2. **Frontend Chaining Existing Endpoints:** Rejected because firing 3–4 sequential/parallel calls duplicates genre recipes on the frontend, flickers tracks in one by one, and creates race conditions during rapid genre switching.
3. **Hybrid Symbolic + LLM Starter:** Rejected because adding 2–5s latency and token cost per genre switch breaks rapid browsing and fails without an API key.

## Per-Genre Starter Recipes
| Genre ID | Starter Roles | Default Layers |
| :--- | :--- | :--- |
| `lofi_neosoul` | `chords`, `pad`, `bass` | Rhodes + Warm Pad + Electric Bass |
| `deep_house` | `chords`, `pad`, `bass` | Rhodes/Organ Stabs + Warm Pad + Synth Bass |
| `synthwave` | `chords`, `bass`, `arp` | Synth Chords + Octave Synth Bass + Arp |
| `classic_trance` | `chords`, `bass`, `arp` | Trance Pad/Chords + Rolling Bass + 16th Arp |
| `techno_acid` | `bass`, `arp`, `chords` | Acid Bass + 16th Arp + Sparse Stabs |
| `trap_dark_rnb` | `pad`, `bass`, `arp` | Dark Pad + Sub 808 Bass + Pluck Arp |
| `uk_garage` | `chords`, `pad`, `bass` | 2-Step Stabs + Warm Pad + Sub Bass |
| `funk` | `chords`, `bass` | Funk Keys/Chops + Syncopated Electric Bass |
| `reggae_dub` | `chords`, `pad`, `bass` | Off-Beat Skank + Organ/Pad + One-Drop Bass |
| `jazz_swing` | `chords`, `bass` | Piano Comp + Walking Bass |
| `bossa_nova` | `chords`, `bass` | Nylon Guitar/Piano Clave + Root-5th Bass |
| `afrobeat` | `chords`, `bass`, `arp` | Syncopated EP Chords + Log/Sub Bass + Marimba Arp |
| `cinematic_ambient` | `pad`, `chords`, `bass` | Lush Swell Pad + Open Chords + Sustained Bass |

## Smart Browser Mode & Ownership Rules
- Starter tracks carry `is_starter: true`; user creative modifications (Piano Roll edit, AI Refine, rename, octave shift, instrument change, bar lock, duplication) clear `is_starter` so the track becomes user-owned. Mute/solo/volume changes do not clear `is_starter`.
- Switching genres with `Auto-Groove` ON replaces untouched starter tracks and chords when no user-owned tracks exist; if user-owned tracks exist, tracks and chords remain untouched and a toast prompts the user to click `↻` if they want to add/refresh starter layers.
- Clicking `↻` Regenerate increments a per-genre variation counter (rotating across progressions, role variations, and drum A/B patterns), swaps only `is_starter` tracks, and preserves existing chords when user tracks and chords are present.
