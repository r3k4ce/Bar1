# Model Routing & UI Abstraction Design

## Intent & Why
Bar1 should present a clean music studio workspace without exposing LLM model selection, token counts, dollar costs, `$0` badges, or internal routing names (`Jev`). At the same time, backend routing should lock the main composer to MiniMax M3.1 Flash (`minimax/minimax-m3.1-flash`), retain Jev (`typesafe/jev-latest`) and `openrouter/free` for quick-idea suggestions, and automatically fall back to DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash`) when `openrouter/free` fails before falling back to static curated ideas.

## Approaches Considered
1. **Backend Single Source of Truth + UI Abstraction (Chosen):** Remove model selection, usage/cost readouts, `$0` tags, and Jev mentions from the frontend UI and omit `model` from frontend API requests so backend `OPENROUTER_DEFAULT_MODEL` is authoritative, while preserving `UsageStats` and config fields in backend schemas for logging and API debugging.
2. **CSS/UI-Only Hiding (Rejected):** Hiding the dropdown without removing `selectedModel` from `localStorage` and API payloads would cause existing browsers to keep overriding the backend default with `deepseek/deepseek-v4.1-flash`.
3. **Full Backend Schema Stripping (Rejected):** Removing `UsageStats` and `model` fields from backend responses would unnecessarily discard observability for server logs and API inspection.

## Backend Model Routing & Fallback
- **Main Composer Default:** `minimax/minimax-m3.1-flash` (`DEFAULT_MODEL` in `catalog.py`, `.env`, `.env.example`). `MODEL_PRESETS` is trimmed to only `minimax/minimax-m3.1-flash`.
- **Router / Classifier (Jev):** `typesafe/jev-latest` remains active on `/api/alpha/decisions`.
- **Quick Ideas (`/api/suggestions`):** Primary `openrouter/free` (`DEFAULT_SUGGESTIONS_MODEL`), automatic LLM fallback `deepseek/deepseek-v4.1-flash` (`DEFAULT_SUGGESTIONS_FALLBACK_MODEL` / `OPENROUTER_SUGGESTIONS_FALLBACK_MODEL`), then static curated ideas (`_fallback_quick_ideas`). Missing `OPENROUTER_API_KEY` skips the fallback LLM call and returns curated ideas immediately.

## UI Copy & Abstraction Rules
- Remove the Model dropdown, custom model input, `selectedModel`/`customModel` store state, `lastUsage` pill, and `model` request parameters from the frontend.
- Replace `"Auto (Jev picks from prompt)"` and `"Auto (Jev detects)"` with `"Auto (from prompt)"`.
- Remove `($0)` from `"Instant"`, `"Re-sync Tracks"`, and `"Sync Backing"`.
- Soften inline missing-key copy in `ChordDrawer` and `ChannelRack` to generic `"AI is not configured — ..."`, while keeping the top local dev setup banner in `App.tsx` (shown only when `!config.api_key_configured`).
