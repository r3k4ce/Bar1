import type {
  AppConfig,
  ChordAlternativesResponse,
  ChordAssistResponse,
  ChordLibraryResponse,
  ChordSpice,
  ChordTransform,
  ComposeTrackResponse,
  DetectChordsResponse,
  DrumVariation,
  ImportMidiResponse,
  KeyMode,
  LoopBars,
  LoopSettings,
  ReferenceClip,
  RegenerateUnlockedResponse,
  ResyncMode,
  ResyncTracksResponse,
  SavedArrangement,
  SavedArrangementSummary,
  StarterGrooveResponse,
  SuggestChordsResponse,
  SuggestIdeasResponse,
  SymbolicRole,
  TrackData,
  TrackGenerationResponse,
  TransformChordsResponse,
} from "../types/music";

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const AI_REQUEST_TIMEOUT_MS = 90_000;

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export class RequestTimeoutError extends Error {
  constructor(message = "The request timed out. Please try again.") {
    super(message);
    this.name = "RequestTimeoutError";
  }
}

async function parseErrorDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    if (typeof body.detail === "string" && body.detail.trim()) {
      return body.detail;
    }
  } catch {
    // Fall through to status text.
  }
  return `Request failed with status ${response.status}`;
}

async function requestResponse(
  url: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const callerSignal = init?.signal ?? undefined;
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0 && Number.isFinite(timeoutMs)
      ? globalThis.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      throw new ApiError(await parseErrorDetail(response), response.status);
    }
    return response;
  } catch (err: unknown) {
    if (timedOut) {
      throw new RequestTimeoutError();
    }
    throw err;
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

async function requestJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<T> {
  const response = await requestResponse(url, init, timeoutMs);
  return (await response.json()) as T;
}

function requestJsonWithBody<T>(
  url: string,
  method: "POST" | "PUT" | "PATCH",
  body: unknown,
  signal?: AbortSignal,
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<T> {
  return requestJson<T>(
    url,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    },
    timeoutMs,
  );
}

function postJson<T>(
  url: string,
  body: unknown,
  signal?: AbortSignal,
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<T> {
  return requestJsonWithBody<T>(url, "POST", body, signal, timeoutMs);
}

async function downloadBlobPost(
  url: string,
  body: unknown,
  fallbackFilename: string,
): Promise<void> {
  const response = await requestResponse(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const blob = await response.blob();
  const filename = extractFilename(response.headers.get("Content-Disposition"), fallbackFilename);
  triggerBlobDownload(blob, filename);
}

export function extractFilename(header: string | null, fallback: string): string {
  if (!header) {
    return fallback;
  }
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match?.[1] ? match[1] : fallback;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function fetchConfig(): Promise<AppConfig> {
  return requestJson<AppConfig>("/api/config");
}

export function generateTrack(
  params: {
    settings: LoopSettings;
    prompt: string;
    instrument_id: string | null;
    existing_tracks: TrackData[];
    model?: string | null;
    reference_id?: string | null;
  },
  signal?: AbortSignal,
): Promise<TrackGenerationResponse> {
  return postJson<TrackGenerationResponse>(
    "/api/tracks/generate",
    params,
    signal,
    AI_REQUEST_TIMEOUT_MS,
  );
}

export function refineTrack(
  params: {
    settings: LoopSettings;
    target_track: TrackData;
    refinement_prompt: string;
    other_tracks: TrackData[];
    instrument_id?: string | null;
    model?: string | null;
    reference_id?: string | null;
  },
  signal?: AbortSignal,
): Promise<TrackGenerationResponse> {
  return postJson<TrackGenerationResponse>(
    "/api/tracks/refine",
    params,
    signal,
    AI_REQUEST_TIMEOUT_MS,
  );
}

export function extendTrack(
  params: {
    settings: LoopSettings;
    target_track: TrackData;
    other_tracks: TrackData[];
    model?: string | null;
    reference_id?: string | null;
  },
  signal?: AbortSignal,
): Promise<TrackGenerationResponse> {
  return postJson<TrackGenerationResponse>(
    "/api/tracks/extend",
    params,
    signal,
    AI_REQUEST_TIMEOUT_MS,
  );
}

export function composeTrack(params: {
  settings: LoopSettings;
  role: SymbolicRole;
  instrument_id: string | null;
  existing_tracks: TrackData[];
  variation: number;
}): Promise<ComposeTrackResponse> {
  return postJson<ComposeTrackResponse>("/api/tracks/compose", params);
}

export async function generateStarterGroove(
  params: {
    settings: LoopSettings;
    variation: number;
    keep_existing_chords?: boolean;
  },
  signal?: AbortSignal,
): Promise<StarterGrooveResponse> {
  return postJson<StarterGrooveResponse>("/api/starter-groove", params, signal);
}

export function downloadLoopMidi(settings: LoopSettings, tracks: TrackData[]): Promise<void> {
  return downloadBlobPost(
    "/api/export/midi",
    { settings, tracks, include_muted: false },
    `bar1-${settings.bpm}bpm.mid`,
  );
}

export function downloadTrackMidi(settings: LoopSettings, track: TrackData): Promise<void> {
  return downloadBlobPost(
    "/api/export/track-midi",
    { settings, track },
    `track-${settings.bpm}bpm.mid`,
  );
}

export async function fetchChordLibrary(
  params: {
    genre?: string;
    key_root?: string;
    key_mode?: KeyMode;
    bars?: LoopBars;
    bpm?: number;
  },
  signal?: AbortSignal,
): Promise<ChordLibraryResponse> {
  const search = new URLSearchParams();
  if (params.genre !== undefined) {
    search.set("genre", params.genre);
  }
  if (params.key_root !== undefined) {
    search.set("key_root", params.key_root);
  }
  if (params.key_mode !== undefined) {
    search.set("key_mode", params.key_mode);
  }
  if (params.bars !== undefined) {
    search.set("bars", String(params.bars));
  }
  if (params.bpm !== undefined) {
    search.set("bpm", String(params.bpm));
  }
  const query = search.toString();
  const url = query ? `/api/chords/library?${query}` : "/api/chords/library";
  return requestJson<ChordLibraryResponse>(url, signal ? { signal } : undefined);
}

export async function suggestChords(
  params: {
    genre: string;
    key_root: string;
    key_mode: KeyMode;
    bars: LoopBars;
    bpm?: number;
    variation: number;
    spice?: ChordSpice;
    current_chords?: string[];
    locked_bars?: number[];
  },
  signal?: AbortSignal,
): Promise<SuggestChordsResponse> {
  return postJson<SuggestChordsResponse>("/api/chords/suggest", params, signal);
}

export async function transformChords(params: {
  genre: string;
  key_root: string;
  key_mode: KeyMode;
  bars: LoopBars;
  bpm?: number;
  chords: string[];
  locked_bars?: number[];
  spice?: ChordSpice;
  transform?: ChordTransform;
}): Promise<TransformChordsResponse> {
  return postJson<TransformChordsResponse>("/api/chords/transform", params);
}

export async function fetchChordAlternatives(
  params: {
    genre: string;
    key_root: string;
    key_mode: KeyMode;
    bars: LoopBars;
    bpm?: number;
    spice: ChordSpice;
    chords: string[];
    bar_index: number;
  },
  signal?: AbortSignal,
): Promise<ChordAlternativesResponse> {
  return postJson<ChordAlternativesResponse>("/api/chords/alternatives", params, signal);
}

export async function assistChords(params: {
  settings: LoopSettings;
  prompt: string;
  spice: ChordSpice;
  locked_bars: number[];
  existing_tracks: TrackData[];
  model?: string | null;
  force_llm?: boolean;
}): Promise<ChordAssistResponse> {
  return postJson<ChordAssistResponse>(
    "/api/chords/assist",
    params,
    undefined,
    AI_REQUEST_TIMEOUT_MS,
  );
}

export async function detectChords(params: {
  settings: LoopSettings;
  existing_tracks: TrackData[];
}): Promise<DetectChordsResponse> {
  return postJson<DetectChordsResponse>("/api/chords/detect", params);
}

export async function resyncTracks(params: {
  settings: LoopSettings;
  tracks: TrackData[];
  mode: ResyncMode;
  model?: string | null;
  reference_id?: string | null;
}): Promise<ResyncTracksResponse> {
  return postJson<ResyncTracksResponse>(
    "/api/tracks/resync",
    params,
    undefined,
    AI_REQUEST_TIMEOUT_MS,
  );
}

export async function regenerateUnlockedTracks(
  params: {
    settings: LoopSettings;
    tracks: TrackData[];
    target_track_ids?: string[] | null;
    variation?: number;
    model?: string | null;
    reference_id?: string | null;
  },
  signal?: AbortSignal,
): Promise<RegenerateUnlockedResponse> {
  return postJson<RegenerateUnlockedResponse>(
    "/api/tracks/regenerate-unlocked",
    params,
    signal,
    AI_REQUEST_TIMEOUT_MS,
  );
}

export function suggestIdeas(
  params: {
    settings: LoopSettings;
    existing_tracks: TrackData[];
    exclude_labels?: string[];
  },
  signal?: AbortSignal,
): Promise<SuggestIdeasResponse> {
  return postJson<SuggestIdeasResponse>("/api/suggestions", params, signal);
}

export function uploadReferenceMidi(params: {
  file: File;
  genre_id: string | null;
  name?: string;
}): Promise<ReferenceClip> {
  const form = new FormData();
  form.append("file", params.file);
  if (params.genre_id && params.genre_id !== "auto") {
    form.append("genre_id", params.genre_id);
  }
  if (params.name?.trim()) {
    form.append("name", params.name.trim());
  }
  return requestJson<ReferenceClip>("/api/references/upload", {
    method: "POST",
    headers: { "X-Bar1-Request": "1" },
    body: form,
  });
}

export function importMidiFile(file: File): Promise<ImportMidiResponse> {
  const form = new FormData();
  form.append("file", file);
  return requestJson<ImportMidiResponse>("/api/import/midi", {
    method: "POST",
    headers: { "X-Bar1-Request": "1" },
    body: form,
  });
}

export async function deleteReferenceMidi(refId: string): Promise<void> {
  await requestResponse(`/api/references/${encodeURIComponent(refId)}`, {
    method: "DELETE",
    headers: { "X-Bar1-Request": "1" },
  });
}

export interface SaveArrangementPayload {
  name: string;
  settings: LoopSettings;
  tracks: TrackData[];
  drums_enabled: boolean;
  drum_variation: DrumVariation;
  drum_volume: number;
  master_volume?: number;
}

export function listArrangements(): Promise<SavedArrangementSummary[]> {
  return requestJson<SavedArrangementSummary[]>("/api/arrangements");
}

export function getArrangement(arrangementId: string): Promise<SavedArrangement> {
  return requestJson<SavedArrangement>(`/api/arrangements/${encodeURIComponent(arrangementId)}`);
}

export function createArrangement(payload: SaveArrangementPayload): Promise<SavedArrangement> {
  return postJson<SavedArrangement>("/api/arrangements", payload);
}

export function updateArrangement(
  arrangementId: string,
  payload: SaveArrangementPayload,
): Promise<SavedArrangement> {
  return requestJsonWithBody<SavedArrangement>(
    `/api/arrangements/${encodeURIComponent(arrangementId)}`,
    "PUT",
    payload,
  );
}

export function renameArrangement(
  arrangementId: string,
  name: string,
): Promise<SavedArrangementSummary> {
  return requestJsonWithBody<SavedArrangementSummary>(
    `/api/arrangements/${encodeURIComponent(arrangementId)}`,
    "PATCH",
    { name },
  );
}

export async function deleteArrangement(arrangementId: string): Promise<void> {
  await requestResponse(`/api/arrangements/${encodeURIComponent(arrangementId)}`, {
    method: "DELETE",
  });
}
