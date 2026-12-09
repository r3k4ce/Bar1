import { midiToPitch } from "../music/pitch";
import type {
  AppConfig,
  GenreOption,
  InstrumentCategory,
  InstrumentOption,
  KeyMode,
  LoopSettings,
  NoteEvent,
  TrackData,
  TrackGenerationResponse,
} from "../types/music";

export function makeInstrument(
  id: string,
  label: string,
  category: InstrumentCategory,
): InstrumentOption {
  return {
    id,
    label,
    category,
    gm_program: 0,
    soundfont_name: "GeneralUser",
    octave_range: "2-6",
    role_hint: "",
  };
}

export const MODE_LABELS: Record<KeyMode, string> = {
  major: "Major",
  minor: "Minor",
  dorian: "Dorian",
  phrygian: "Phrygian",
  lydian: "Lydian",
  mixolydian: "Mixolydian",
  harmonic_minor: "Harmonic Minor",
  pentatonic_minor: "Minor Pentatonic",
};

export const MOCK_INSTRUMENTS: InstrumentOption[] = [
  {
    id: "electric_piano_1",
    label: "Electric Piano (Rhodes)",
    category: "Keys",
    gm_program: 4,
    soundfont_name: "electric_piano_1",
    octave_range: "C2-C6",
    role_hint: "Warm chords",
  },
  {
    id: "electric_bass_finger",
    label: "Electric Bass",
    category: "Bass",
    gm_program: 33,
    soundfont_name: "electric_bass_finger",
    octave_range: "E1-G3",
    role_hint: "Bassline",
  },
  {
    id: "pad_2_warm",
    label: "Warm Pad",
    category: "Synth",
    gm_program: 89,
    soundfont_name: "pad_2_warm",
    octave_range: "C2-C6",
    role_hint: "Sustained pad",
  },
  {
    id: "lead_2_sawtooth",
    label: "Sawtooth Lead",
    category: "Synth",
    gm_program: 81,
    soundfont_name: "lead_2_sawtooth",
    octave_range: "C3-C6",
    role_hint: "Lead melody",
  },
];

export const MOCK_INSTRUMENT_MAP: Record<string, InstrumentOption> = Object.fromEntries(
  MOCK_INSTRUMENTS.map((item) => [item.id, item]),
);

export const MOCK_GENRES: GenreOption[] = [
  {
    id: "lofi_neosoul",
    label: "Lo-Fi / Neo-Soul",
    description: "Warm 9ths",
    bpm_range: [72, 96],
    default_bpm: 84,
    recommended_modes: ["minor", "dorian"],
    default_swing: 0.35,
    default_swing_grid: "16th",
    default_humanize: 0.018,
  },
  {
    id: "jazz_swing",
    label: "Jazz / Swing",
    description: "Swing comping",
    bpm_range: [105, 165],
    default_bpm: 130,
    recommended_modes: ["major", "dorian"],
    default_swing: 0.85,
    default_swing_grid: "8th",
    default_humanize: 0.015,
  },
];

export const MOCK_CONFIG: AppConfig = {
  instruments: MOCK_INSTRUMENTS.slice(0, 2),
  models: [
    {
      id: "minimax/minimax-m3.1-flash",
      label: "MiniMax M3.1 Flash",
      provider: "MiniMax",
      pricing_hint: "~$0.15 / $0.60 per 1M",
      notes: "Default composition model.",
    },
  ],
  default_model: "minimax/minimax-m3.1-flash",
  jev_enabled: true,
  jev_model: "typesafe/jev-latest",
  key_roots: ["C", "D", "A"],
  key_modes: ["major", "minor", "dorian", "phrygian"],
  mode_labels: MODE_LABELS,
  genres: MOCK_GENRES,
  references: [
    {
      id: "builtin-lofi",
      name: "Starter: Neo-Soul Rhodes 9ths",
      genre_id: "lofi_neosoul",
      key_root: "C",
      note_count: 13,
      source: "builtin",
    },
  ],
  api_key_configured: false,
};

export const DEFAULT_USAGE: TrackGenerationResponse["usage"] = {
  model: "deepseek/deepseek-v4.1-flash",
  prompt_tokens: 900,
  completion_tokens: 210,
  total_tokens: 1110,
  cost_usd: 0.00025,
  routed_via: "jev_assisted_llm",
  jev_action: "electric_piano_1, chords",
};

export function makeNote(
  midi: number,
  startBeat: number,
  durationBeats = 0.5,
  velocity = 90,
): NoteEvent {
  return {
    midi,
    pitch: midiToPitch(midi),
    start_beat: startBeat,
    duration_beats: durationBeats,
    velocity,
  };
}

export function makeSettings(overrides: Partial<LoopSettings> = {}): LoopSettings {
  return {
    key_root: "A",
    key_mode: "minor",
    bpm: 110,
    bars: 4,
    genre: "auto",
    swing: 0,
    swing_grid: "16th",
    humanize: 0,
    chords: [],
    ...overrides,
  };
}

export function makeTrack(overrides: Partial<TrackData> = {}): TrackData {
  return {
    id: "track-1",
    name: "Warm Rhodes",
    instrument_id: "electric_piano_1",
    prompt: "lush chords",
    musical_summary: "Am9 to Fmaj7 progression",
    notes: [
      { midi: 57, pitch: "A3", start_beat: 0, duration_beats: 2, velocity: 82 },
      { midi: 60, pitch: "C4", start_beat: 2, duration_beats: 2, velocity: 78 },
    ],
    bars: 4,
    muted: false,
    solo: false,
    volume: 0.8,
    ...overrides,
  };
}
