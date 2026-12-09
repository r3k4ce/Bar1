import type { InstrumentOption, MusicalRole, TrackData } from "../types/music";

const SYMBOLIC_ROLES: ReadonlySet<MusicalRole> = new Set([
  "chords",
  "pad",
  "bass",
  "arp",
]);

const COMPANION_CLAUSE_RE =
  /(?<!-)\b(?:over(?!-|\s+the\s+top\b|\s+(?:the\s+loop\b|bars?\b|(?:\d+|two|four|eight)[- ]bars?\b))|under(?!-)|above(?!-|\s+[A-G][#b]?[0-9]\b)|below(?!-|\s+[A-G][#b]?[0-9]\b)|behind(?!-)|around(?!-|\s+(?:with\b|\d+\s*bpm\b|bar\s+\d))|against(?!-)|beneath(?!-)|underneath(?!-)|alongside(?!-)|supporting(?!-)|complementing(?!-)|(?:inter)?lock(?:ing|ed)?(?:\s+\w+)?\s+(?:with|to)\b|(?:(?:leaving|making|giving)\s+)?(?:space|room)\s+(?:for|to)\b)/i;
const LEADING_ADJECTIVE_COMPANION_RE =
  /^(?:supporting|complementing)\b(?!\s+(?:the|a|an|this|that|my|our|their|existing|other)\b)/i;
const CLAUSE_SEPARATOR_RE = /[,:;]/;

const ROLE_PROMPT_PATTERNS: ReadonlyArray<readonly [MusicalRole, RegExp]> = [
  [
    "arp",
    /\b(?:arps?|arpeggios?|arpeggiat(?:e|ed|ing|ions?|ors?)|broken[- ]chords?|chord[- ]arps?|chord[- ]arpeggios?)\b/i,
  ],
  ["pad", /\b(?:pads?|chord[- ]beds?|chord[- ]pads?|swells?|drones?)\b/i],
  [
    "counter_melody",
    /\b(?:counter[-_ ]?melod(?:y|ies)|countermelod(?:y|ies)|counter[-_ ]?lines?|harmony[-_ ]?lines?)\b/i,
  ],
  ["bass", /\b(?:sub[- ]?bass(?:es)?|bass(?:es|lines?)?|808s?|log[- ]?drums?)\b/i],
  ["melody", /\b(?:melod(?:y|ies)|top[- ]?lines?|toplines?|lead[- ]?lines?|leads?|hooks?)\b/i],
  ["chords", /\b(?:chords?|comping|voicings?|stabs?|skanks?|triads?)\b/i],
];
const MELODIC_ADJECTIVE_RE = /\bmelodic\b/i;

function extractSubjectClause(cleanPrompt: string): string {
  const firstWord = cleanPrompt.split(/\s+/, 1)[0] ?? "";
  const searchStart = LEADING_ADJECTIVE_COMPANION_RE.test(cleanPrompt) ? firstWord.length : 0;
  const tail = cleanPrompt.slice(searchStart);
  const relMatch = COMPANION_CLAUSE_RE.exec(tail);
  if (!relMatch) {
    return cleanPrompt;
  }
  const matchIndex = searchStart + relMatch.index;
  if (matchIndex === 0) {
    const afterMatch = cleanPrompt.slice(relMatch[0].length);
    const sepMatch = CLAUSE_SEPARATOR_RE.exec(afterMatch);
    if (!sepMatch) {
      return "";
    }
    const remainder = afterMatch.slice(sepMatch.index + sepMatch[0].length).trimStart();
    const trailing = COMPANION_CLAUSE_RE.exec(remainder);
    return trailing ? remainder.slice(0, trailing.index) : remainder;
  }
  return cleanPrompt.slice(0, matchIndex);
}

function matchRoleInClause(clause: string): MusicalRole | null {
  let best: { index: number; priority: number; role: MusicalRole } | null = null;
  for (let priority = 0; priority < ROLE_PROMPT_PATTERNS.length; priority += 1) {
    const [role, pattern] = ROLE_PROMPT_PATTERNS[priority]!;
    const match = pattern.exec(clause);
    if (!match) {
      continue;
    }
    if (
      !best ||
      match.index < best.index ||
      (match.index === best.index && priority < best.priority)
    ) {
      best = { index: match.index, priority, role };
    }
  }
  if (best) {
    return best.role;
  }
  if (MELODIC_ADJECTIVE_RE.test(clause)) {
    return "melody";
  }
  return null;
}

/** Mirror backend `resolve_musical_role` + `/api/tracks/resync` backing vs. AI split. */
export function isSymbolicBackingTrack(
  track: TrackData,
  instrument: InstrumentOption | undefined,
): boolean {
  if (track.role) {
    return SYMBOLIC_ROLES.has(track.role);
  }
  const cleanPrompt = track.prompt.trim();
  if (cleanPrompt) {
    const subject = extractSubjectClause(cleanPrompt);
    if (subject.trim()) {
      const matched = matchRoleInClause(subject);
      if (matched) {
        return SYMBOLIC_ROLES.has(matched);
      }
    }
  }
  if (instrument) {
    if (instrument.category === "Bass") {
      return true;
    }
    if (instrument.id === "pad_2_warm") {
      return true;
    }
    if (instrument.id === "lead_2_sawtooth") {
      return false;
    }
  }
  return false;
}

export type TrackBusyMode = "refine" | "regenerate" | "extend";

/** Format accessible status text for an in-flight track operation. */
export function getTrackBusyLabel(
  busyMode: TrackBusyMode | undefined,
  trackName: string,
): string {
  if (busyMode === "extend") {
    return `Extending ${trackName}`;
  }
  if (busyMode === "regenerate") {
    return `Regenerating ${trackName}`;
  }
  if (busyMode === "refine") {
    return `Refining ${trackName}`;
  }
  return `Updating ${trackName}`;
}
