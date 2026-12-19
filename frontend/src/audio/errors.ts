import { DRUM_KITS } from "./drums/kits";
import type { DrumKitId } from "./drums/types";

export type AudioLoadError =
  | {
      kind: "instrument";
      instrumentId: string;
      cause: unknown;
    }
  | {
      kind: "drumKit";
      kitId: DrumKitId;
      label: string;
      cause: unknown;
    };

export interface FailedAudioSources {
  instrumentIds: string[];
  drumKitIds: DrumKitId[];
}

export type AudioFailureContext = "playback" | "partial" | "preview" | "preload";

export class AudioLoadFailureError extends Error {
  readonly instrumentIds: string[];
  readonly drumKitIds: DrumKitId[];
  readonly context: AudioFailureContext;

  constructor(
    sources: FailedAudioSources,
    context: AudioFailureContext,
    message?: string,
  ) {
    super(message ?? formatAudioLoadErrorMessage(sources, { context }));
    this.name = "AudioLoadFailureError";
    this.instrumentIds = [...sources.instrumentIds];
    this.drumKitIds = [...sources.drumKitIds];
    this.context = context;
  }
}

export function formatInstrumentLabel(
  instrumentId: string,
  instrumentById?: (id: string) => { label: string } | undefined,
): string {
  const configured = instrumentById?.(instrumentId)?.label;
  if (configured) {
    return configured;
  }
  return instrumentId
    .split("_")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatDrumKitLabel(kitId: DrumKitId): string {
  return DRUM_KITS[kitId]?.label ?? kitId;
}

function joinSourceNames(names: readonly string[]): string {
  if (names.length === 0) {
    return "audio";
  }
  if (names.length === 1) {
    return names[0]!;
  }
  if (names.length === 2) {
    return `${names[0]} and ${names[1]}`;
  }
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

export function formatAudioLoadErrorMessage(
  sources: FailedAudioSources,
  options: {
    context?: AudioFailureContext;
    instrumentById?: (id: string) => { label: string } | undefined;
  } = {},
): string {
  const names: string[] = [];
  for (const instrumentId of sources.instrumentIds) {
    names.push(formatInstrumentLabel(instrumentId, options.instrumentById));
  }
  for (const kitId of sources.drumKitIds) {
    names.push(formatDrumKitLabel(kitId));
  }

  const label = joinSourceNames(names);
  switch (options.context) {
    case "preview":
      return `Couldn't load ${label} audio for note preview. Check your connection and try again.`;
    case "partial":
      return `Couldn't load ${label} audio. Other loaded tracks will keep playing.`;
    case "playback":
      return `Couldn't load ${label} audio to start playback. Check your connection and try again.`;
    default:
      return `Couldn't load ${label} audio. Check your connection and try again.`;
  }
}
