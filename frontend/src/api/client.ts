import type {
  AppConfig,
  KeyMode,
  LoopBars,
  LoopSettings,
  ReferenceClip,
  SuggestChordsResponse,
  TrackData,
  TrackGenerationResponse,
} from "../types/music";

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

export function extractFilename(header: string | null, fallback: string): string {
  if (!header) {
    return fallback;
  }
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match?.[1] ? match[1] : fallback;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export async function fetchConfig(): Promise<AppConfig> {
  const response = await fetch("/api/config");
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response));
  }
  return (await response.json()) as AppConfig;
}

export async function generateTrack(params: {
  settings: LoopSettings;
  prompt: string;
  instrument_id: string | null;
  existing_tracks: TrackData[];
  model: string;
  reference_id?: string | null;
}): Promise<TrackGenerationResponse> {
  const response = await fetch("/api/tracks/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response));
  }
  return (await response.json()) as TrackGenerationResponse;
}

export async function refineTrack(params: {
  settings: LoopSettings;
  target_track: TrackData;
  refinement_prompt: string;
  other_tracks: TrackData[];
  instrument_id?: string | null;
  model: string;
  reference_id?: string | null;
}): Promise<TrackGenerationResponse> {
  const response = await fetch("/api/tracks/refine", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response));
  }
  return (await response.json()) as TrackGenerationResponse;
}

export async function downloadLoopMidi(
  settings: LoopSettings,
  tracks: TrackData[],
): Promise<void> {
  const response = await fetch("/api/export/midi", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ settings, tracks, include_muted: false }),
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response));
  }
  const blob = await response.blob();
  const filename = extractFilename(
    response.headers.get("Content-Disposition"),
    `midi-comp-${settings.bpm}bpm.mid`,
  );
  triggerBlobDownload(blob, filename);
}

export async function downloadTrackMidi(
  settings: LoopSettings,
  track: TrackData,
): Promise<void> {
  const response = await fetch("/api/export/track-midi", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ settings, track }),
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response));
  }
  const blob = await response.blob();
  const filename = extractFilename(
    response.headers.get("Content-Disposition"),
    `track-${settings.bpm}bpm.mid`,
  );
  triggerBlobDownload(blob, filename);
}

export async function suggestChords(params: {
  genre: string;
  key_root: string;
  key_mode: KeyMode;
  bars: LoopBars;
  variation: number;
}): Promise<SuggestChordsResponse> {
  const response = await fetch("/api/chords/suggest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response));
  }
  return (await response.json()) as SuggestChordsResponse;
}

export async function uploadReferenceMidi(params: {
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
  const response = await fetch("/api/references/upload", {
    method: "POST",
    body: form,
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response));
  }
  return (await response.json()) as ReferenceClip;
}

export async function deleteReferenceMidi(refId: string): Promise<void> {
  const response = await fetch(`/api/references/${encodeURIComponent(refId)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response));
  }
}
