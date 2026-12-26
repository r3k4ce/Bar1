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
export type ConfigStatus = "loading" | "ready" | "error";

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
  default_bpm: number;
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

export type MusicalRole = "chords" | "pad" | "bass" | "arp" | "melody" | "counter_melody";
export type SymbolicRole = "chords" | "pad" | "bass" | "arp";

export type ChordSpice = "classic" | "lush" | "adventurous";
export type ModeMatch = "exact" | "family" | "other";
export type ChordTransform =
  | "simplify_triads"
  | "add_extensions"
  | "make_spicier"
  | "add_turnaround"
  | "darker_color"
  | "brighter_color";
export type ChordAlternativeCategory = "color" | "substitute" | "borrowed" | "leading";
export type ResyncMode = "backing_only" | "all";

export interface TrackData {
  id: string;
  name: string;
  instrument_id: string;
  prompt: string;
  musical_summary: string;
  role?: MusicalRole | null;
  notes: NoteEvent[];
  bars: LoopBars;
  muted: boolean;
  solo: boolean;
  volume: number;
  pan?: number;
  reverb_send?: number;
  eq_low_db?: number;
  eq_high_db?: number;
  locked_bars?: number[];
  is_starter?: boolean;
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
  progression_id?: string | null;
  title?: string | null;
  feeling?: string | null;
  roman_numerals?: string[];
  spice?: ChordSpice;
}

export interface ChordProgressionItem {
  id: string;
  genre_id: string;
  title: string;
  feeling: string;
  mode: KeyMode;
  spice: ChordSpice;
  mode_match: ModeMatch;
  chords: string[];
  roman_numerals: string[];
}

export interface ChordLibraryResponse {
  genre_used: string;
  genre_inferred: boolean;
  progressions: ChordProgressionItem[];
}

export interface TransformChordsResponse {
  chords: string[];
  chord_tones: string[];
  genre_used: string;
  transform_applied: string;
}

export interface ChordAlternative {
  symbol: string;
  category: ChordAlternativeCategory;
  label: string;
}

export interface ChordAlternativesResponse {
  bar_index: number;
  current_symbol: string;
  alternatives: ChordAlternative[];
}

export interface ChordAssistResponse {
  chords: string[];
  chord_tones: string[];
  genre_used: string;
  title: string;
  feeling: string;
  roman_numerals: string[];
  progression_id: string | null;
  usage: UsageStats;
}

export interface DetectChordsResponse {
  chords: string[];
  chord_tones: string[];
  detected_count: number;
}

export interface ResyncTracksResponse {
  tracks: TrackData[];
  synced_track_ids: string[];
  skipped_track_ids: string[];
  failed_track_ids: string[];
  warnings: string[];
  usage: UsageStats;
}

export interface RegenerateUnlockedResponse {
  tracks: TrackData[];
  regenerated_track_ids: string[];
  skipped_track_ids: string[];
  failed_track_ids: string[];
  warnings: string[];
  usage: UsageStats;
}

export interface ActiveChordMeta {
  title: string | null;
  feeling: string | null;
  progressionId: string | null;
  romanNumerals: string[];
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

export interface StarterGrooveResponse {
  genre_id: string;
  chords: string[];
  chord_title?: string | null;
  chord_feeling?: string | null;
  progression_id?: string | null;
  roman_numerals?: string[];
  tracks: TrackData[];
  drum_variation: DrumVariation;
  starter_label: string;
  usage: UsageStats;
}

export interface ImportMidiResponse {
  filename: string;
  tracks: TrackData[];
  bpm: number;
  bpm_detected: boolean;
  key_root: string;
  key_mode: KeyMode;
  bars: LoopBars;
  chords: string[];
  warnings: string[];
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
  master_volume?: number;
  metronome_enabled?: boolean;
}
