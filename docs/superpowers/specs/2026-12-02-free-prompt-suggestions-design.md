# MIDI_Comp — Dynamic Next-Layer Prompt Suggestions (`openrouter/free`)

Date: 2026-12-02
Status: Approved (Option A — Auto-refresh on track changes + manual refresh)

## Intent and Why

Replace the static `QUICK_IDEAS` chips in `ComposerDock` with context-aware next-layer prompt suggestions generated via OpenRouter's zero-cost `openrouter/free` router based on the current key, mode, BPM, genre, chord chart, and existing tracks.

## Goals, Non-Goals, and Anti-Goals

- **Goals:**
  - Add a backend `POST /api/suggestions` endpoint that calls OpenRouter using `OPENROUTER_SUGGESTIONS_MODEL` (default `"openrouter/free"`) to generate 4 complementary `{ label, instrument_id, prompt }` ideas tailored to `settings` and `existing_tracks`.
  - Auto-refresh chips in `ComposerDock` whenever tracks are added, deleted, or an arrangement is loaded (`tracks.length > 0` and `api_key_configured`), plus a manual refresh button next to the chips (which also works when the rack is empty to generate key/genre-tailored starter ideas).
  - Fail open silently: if `OPENROUTER_API_KEY` is missing, `openrouter/free` hits a `429`/timeout, or the JSON fails validation, fall back seamlessly to the existing 4 static `QUICK_IDEAS` presets without disrupting the user with an error banner.
- **Non-Goals:** No changes to track generation/refinement routing, Jev, `useLoopStore` persistence, or the main `Model` selector (suggestions always use the backend's configured suggestions model, `openrouter/free` by default).
- **Anti-Goals:** Do not block or disable `Part Prompt` / `Generate Part` while suggestions are loading; do not allow stale in-flight suggestion responses to overwrite newer track state or an empty/reset rack; do not emit invalid `instrument_id` values not in `INSTRUMENTS_BY_ID`.

## Approaches

- **Option A — Auto-refresh on track-list changes + manual refresh button (Chosen):** Automatically fetches 4 complementary ideas when tracks change (`tracks.length > 0`), resets immediately to instant static `QUICK_IDEAS` when the rack is cleared (`tracks.length === 0`), and provides a subtle refresh icon button to request fresh ideas anytime (passing current chip labels to avoid repeats).
- **Option B — Manual-only refresh button (Rejected):** Avoids background requests, but leaves stale starter chips visible after adding layers unless the user remembers to click refresh.

## Design Details & Calls Made

- **Backend (`catalog.py`, `schemas.py`, `prompts.py`, `openrouter.py`, `main.py`):**
  - `DEFAULT_SUGGESTIONS_MODEL = "openrouter/free"` in `catalog.py`; `OpenRouterConfig.suggestions_model` reads `OPENROUTER_SUGGESTIONS_MODEL`.
  - `SuggestIdeasRequest` (`settings: LoopSettings`, `existing_tracks: list[TrackData]`, `exclude_labels: list[str] = []`) and `SuggestIdeasResponse` (`ideas: list[QuickIdea]`, `model_used: str | None`, `fallback_used: bool`).
  - `QuickIdea` (`label: str`, `instrument_id: str`, `prompt: str`). Any item whose `instrument_id` is not in `INSTRUMENTS_BY_ID` is dropped or mapped safely, and if fewer than 1 valid idea parses, backend fails open (or returns `fallback_used: true` with curated fallback).
  - `_post_completion` supports graceful fallback if a free model host rejects `reasoning` or `response_format` with HTTP 400.
- **Frontend (`types/music.ts`, `api/client.ts`, `App.tsx`, `ComposerDock.tsx`):**
  - Track a monotonic request ID (plus `AbortController`) in `App.tsx` keyed off track IDs/count changes (`tracks.map(t => t.id).join(",")`) so stale responses are ignored and resetting the loop restores `QUICK_IDEAS` immediately.
  - In `ComposerDock.tsx`, render the 4 chips (always clickable except while `isGenerating`) plus a small `RefreshCw` button (`aria-label="Refresh prompt ideas"`) showing a subtle spinner while `isSuggestingIdeas` is true.
