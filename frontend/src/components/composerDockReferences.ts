import type { GenreOption, ReferenceClip } from "../types/music";

const LEGACY_REFERENCE_ALIASES: Record<string, string> = {
  "builtin-lofi": "builtin-lofi-chords",
  "builtin-deep-house": "builtin-deep-house-chords",
  "builtin-jazz": "builtin-jazz-chords",
  "builtin-bossa": "builtin-bossa-chords",
  "builtin-funk": "builtin-funk-bass",
  "builtin-synthwave": "builtin-synthwave-bass",
  "builtin-classic-trance": "builtin-classic-trance-arp",
};

export interface ReferenceGroup {
  key: string;
  label: string;
  clips: ReferenceClip[];
}

export function resolveDisplayReferenceId(
  selectedReferenceId: string,
  references: ReferenceClip[],
): string {
  if (references.some((clip) => clip.id === selectedReferenceId)) {
    return selectedReferenceId;
  }
  const aliased = LEGACY_REFERENCE_ALIASES[selectedReferenceId];
  if (aliased && references.some((clip) => clip.id === aliased)) {
    return aliased;
  }
  return selectedReferenceId;
}

export function groupBuiltinReferences(
  builtinRefs: ReferenceClip[],
  genres: GenreOption[],
): ReferenceGroup[] {
  const clipsByGenre = new Map<string, ReferenceClip[]>();
  for (const clip of builtinRefs) {
    const key = clip.genre_id ?? "__other__";
    const bucket = clipsByGenre.get(key);
    if (bucket) {
      bucket.push(clip);
    } else {
      clipsByGenre.set(key, [clip]);
    }
  }

  const groups: ReferenceGroup[] = [];
  for (const genre of genres) {
    const clips = clipsByGenre.get(genre.id);
    if (clips && clips.length > 0) {
      groups.push({ key: genre.id, label: genre.label, clips });
      clipsByGenre.delete(genre.id);
    }
  }
  for (const [key, clips] of clipsByGenre) {
    groups.push({
      key,
      label: key === "__other__" ? "Other" : key,
      clips,
    });
  }
  return groups;
}
