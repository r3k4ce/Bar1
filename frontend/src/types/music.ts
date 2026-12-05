export type KeyMode =
  | "major"
  | "minor"
  | "dorian"
  | "phrygian"
  | "lydian"
  | "mixolydian"
  | "harmonic_minor"
  | "pentatonic_minor";

export type SwingGrid = "8th" | "16th";
export type LoopBars = 4 | 8;

export type InstrumentCategory = "Keys" | "Guitar" | "Bass" | "Orchestral" | "Synth";

export interface InstrumentOption {
  id: string;
  label: string;
  category: InstrumentCategory;
  gm_program: number;
  soundfont_name: string;
  octave_range: string;
  role_hint: string;
}

export interface ModelOption {
  id: string;
  label: string;
  provider: string;
  pricing_hint: string;
  notes: string;
}

export interface GenreOption {
  id: string;
  label: string;
  description: string;
  bpm_range: [number, number];
  recommended_modes: KeyMode[];
  default_swing: number;
  default_swing_grid: SwingGrid;
  default_humanize: number;
}

export interface ReferenceClip {
  id: string;
  name: string;
  genre_id: string | null;
  key_root: string;
  note_count: number;
  source: string;
  role?: string | null;
  mode_family?: "minor" | "major" | null;
}

export interface NoteEvent {
  midi: number;
  pitch: string;
  start_beat: number;
  duration_beats: number;
  velocity: number;
}

export interface TrackData {
  id: string;
  name: string;
  instrument_id: string;
  prompt: string;
  musical_summary: string;
  notes: NoteEvent[];
  bars: LoopBars;
  muted: boolean;
  solo: boolean;
  volume: number;
}

export interface LoopSettings {
  key_root: string;
  key_mode: KeyMode;
  bpm: number;
  bars: LoopBars;
  genre: string;
  swing: number;
  swing_grid: SwingGrid;
  humanize: number;
  chords: string[];
}

export interface SuggestChordsResponse {
  chords: string[];
  chord_tones: string[];
  genre_used: string;
}

export interface QuickIdea {
  label: string;
  instrument_id: string;
  prompt: string;
}

export interface SuggestIdeasResponse {
  ideas: QuickIdea[];
  model_used: string | null;
  fallback_used: boolean;
}

export type SymbolicRole = "chords" | "pad" | "bass" | "arp";

export interface UsageStats {
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: number | null;
  routed_via: "llm" | "jev_assisted_llm" | "jev_deterministic" | "symbolic_engine";
  jev_action: string | null;
  symbolic_engine?: SymbolicRole | null;
  critic_repaired?: boolean;
  critic_clamped?: number;
  best_of_n?: number;
  reasoning_effort?: string | null;
}

export interface TrackGenerationResponse {
  track: TrackData;
  usage: UsageStats;
}

export interface ComposeTrackResponse extends TrackGenerationResponse {
  chords_used: string[];
  chords_auto_generated: boolean;
}

export interface AppConfig {
  instruments: InstrumentOption[];
  models: ModelOption[];
  default_model: string;
  jev_enabled: boolean;
  jev_model: string;
  key_roots: string[];
  key_modes: KeyMode[];
  mode_labels: Record<KeyMode, string>;
  genres: GenreOption[];
  references: ReferenceClip[];
  api_key_configured: boolean;
}

export interface SavedArrangementSummary {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  key_root: string;
  key_mode: KeyMode;
  bpm: number;
  bars: LoopBars;
  genre: string;
  track_count: number;
}

export type DrumVariation = "A" | "B";

export interface SavedArrangement {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  settings: LoopSettings;
  tracks: TrackData[];
  drums_enabled?: boolean;
  drum_variation?: DrumVariation;
  drum_volume?: number;
  metronome_enabled?: boolean;
}
