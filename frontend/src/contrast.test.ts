import { describe, expect, it } from "vitest";

type NodeFsModule = {
  readFileSync(path: string, encoding: "utf8"): string;
};

const fsModuleName = "node:fs";
const { readFileSync } = (await import(/* @vite-ignore */ fsModuleName)) as NodeFsModule;
const styleCss = readFileSync("src/style.css", "utf8");

const componentSources = import.meta.glob("./components/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const HEX_COLOR_RE = /^#([0-9a-f]{6})$/i;

function parseRootCustomProperties(css: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  const rootBlocks = css.matchAll(/:root\s*\{([^}]*)\}/g);
  for (const block of rootBlocks) {
    const declarations = block[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi);
    for (const match of declarations) {
      tokens[match[1].trim()] = match[2].trim().toLowerCase();
    }
  }
  return tokens;
}

function relativeLuminance(hex: string): number {
  const match = HEX_COLOR_RE.exec(hex.trim());
  if (!match) {
    throw new Error(`Expected 6-digit hex color, received "${hex}"`);
  }
  const value = match[1];
  const channels = [
    parseInt(value.slice(0, 2), 16) / 255,
    parseInt(value.slice(2, 4), 16) / 255,
    parseInt(value.slice(4, 6), 16) / 255,
  ].map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));

  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function getComponentSource(filename: string): string {
  const key = `./components/${filename}`;
  const source = componentSources[key];
  if (!source) {
    throw new Error(`Missing component source for ${key}`);
  }
  return source;
}

/**
 * Extracts opening JSX tags for interactive elements (<button ...>, <input ...>,
 * <select ...>, <textarea ...>), balancing `{...}` JSX expressions so `=>` inside
 * event handlers does not prematurely terminate the tag.
 */
function extractInteractiveOpeningTags(
  source: string,
): Array<{ tag: string; line: number; text: string }> {
  const results: Array<{ tag: string; line: number; text: string }> = [];
  const tagStartRe = /<(button|input|select|textarea)\b/g;

  for (const match of source.matchAll(tagStartRe)) {
    const startIndex = match.index ?? 0;
    const tag = match[1];
    const line = source.slice(0, startIndex).split("\n").length;

    let braceDepth = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let endIndex = -1;

    for (let i = startIndex + match[0].length; i < source.length; i += 1) {
      const ch = source[i];
      const prev = source[i - 1];

      if (inSingle) {
        if (ch === "'" && prev !== "\\") inSingle = false;
        continue;
      }
      if (inDouble) {
        if (ch === '"' && prev !== "\\") inDouble = false;
        continue;
      }
      if (inTemplate) {
        if (ch === "`" && prev !== "\\") inTemplate = false;
        continue;
      }

      if (ch === "'") {
        inSingle = true;
      } else if (ch === '"') {
        inDouble = true;
      } else if (ch === "`") {
        inTemplate = true;
      } else if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === ">" && braceDepth === 0) {
        endIndex = i + 1;
        break;
      }
    }

    if (endIndex !== -1) {
      results.push({ tag, line, text: source.slice(startIndex, endIndex) });
    }
  }

  return results;
}

describe("WCAG 2.2 semantic contrast tokens and regression guards", () => {
  const tokens = parseRootCustomProperties(styleCss);

  it("defines passing WCAG 2.2 SC 1.4.3 (>= 4.5:1) semantic text token pairs in style.css", () => {
    const resolve = (value: string) =>
      value.startsWith("--") ? tokens[value] : value;

    const textPairs: Array<[string, string, string]> = [
      ["--mc-text-muted", "--mc-panel", "muted text on panel"],
      ["--mc-text-muted", "--mc-lane", "muted text on lane"],
      ["--mc-text-muted", "--mc-shell", "muted text on shell"],
      ["--mc-text-muted", "--mc-header-sub", "muted text on header sub-bar"],
      ["--mc-text-muted", "--mc-header-well", "muted text on header well"],
      ["--mc-text-muted", "#16161a", "velocity axis labels on gutter"],
      ["--mc-text-muted", "#141418", "inactive shortcut kbd badge"],
      ["--mc-text-secondary", "--mc-panel", "secondary text on panel"],
      ["--mc-text-secondary", "--mc-lane", "secondary text on lane"],
      ["--mc-text-secondary", "--mc-header-control", "secondary text on header control"],
      ["--mc-text-secondary", "#232327", "caption bar button text"],
      ["--mc-text-on-caption", "--mc-caption-1", "caption text on caption-1"],
      ["--mc-text-on-caption", "--mc-caption-2", "caption text on caption-2"],
      ["--mc-text-placeholder", "--mc-lane", "placeholder text on lane"],
      ["--mc-text-placeholder", "--mc-header-control", "placeholder text on header control"],
      ["--mc-text-placeholder", "#1c1c21", "placeholder text on dialog input"],
    ];

    for (const [fgRef, bgRef, label] of textPairs) {
      const fg = resolve(fgRef);
      const bg = resolve(bgRef);
      expect(fg, `missing token ${fgRef}`).toBeDefined();
      expect(bg, `missing token ${bgRef}`).toBeDefined();
      const ratio = contrastRatio(fg, bg);
      expect(
        ratio,
        `${label} (${fgRef}=${fg} on ${bgRef}=${bg}) computed ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("defines passing WCAG 2.2 SC 1.4.11 (>= 3.0:1) semantic control-border token pairs in style.css", () => {
    const resolve = (value: string) =>
      value.startsWith("--") ? tokens[value] : value;

    const borderPairs: Array<[string, string, string]> = [
      ["--mc-control-border", "--mc-panel", "control border on panel"],
      ["--mc-control-border", "--mc-lane", "control border on lane"],
      ["--mc-control-border", "#232328", "control border on Starter Hub"],
      ["--mc-control-border", "#1c1c21", "control border on VolumeKnob popover"],
      ["--mc-control-border", "#121216", "control border on popover input fill"],
      ["--mc-control-border", "#222227", "control border on arrangement card"],
      ["--mc-control-border-header", "--mc-header-sub", "header control border on header sub-bar"],
      ["--mc-control-border-header", "--mc-header-well", "header control border on header well"],
      ["--mc-control-border-header", "--mc-header-control", "header control border on header control"],
      ["--mc-control-border-header", "#16161a", "header control border on Keys pill"],
      ["--mc-control-border-caption", "--mc-caption-1", "caption control border on caption-1"],
      ["--mc-control-border-caption", "--mc-caption-2", "caption control border on caption-2"],
      ["--mc-control-border-caption", "#232327", "caption control border on button fill"],
      ["--mc-control-border-focus", "--mc-panel", "focus border on panel"],
      ["--mc-control-border-focus", "--mc-lane", "focus border on lane"],
      ["--mc-control-border-focus", "--mc-header-sub", "focus border on header sub-bar"],
      ["--mc-control-border-focus", "--mc-caption-1", "focus border on caption-1"],
      ["--mc-control-border-focus", "--mc-caption-2", "focus border on caption-2"],
      ["--mc-knob-border", "#16161a", "knob border on toolbar pill"],
      ["--mc-knob-border", "--mc-row", "knob border on resting track row"],
      ["--mc-knob-border", "--mc-row-hover", "knob border on hovered track row"],
      ["--mc-knob-border", "--mc-row-selected", "knob border on selected track row"],
      ["--mc-knob-border", "#3e3e46", "knob border on hovered selected track row"],
    ];

    for (const [borderRef, surfaceRef, label] of borderPairs) {
      const border = resolve(borderRef);
      const surface = resolve(surfaceRef);
      expect(border, `missing token ${borderRef}`).toBeDefined();
      expect(surface, `missing token ${surfaceRef}`).toBeDefined();
      const ratio = contrastRatio(border, surface);
      expect(
        ratio,
        `${label} (${borderRef}=${border} on ${surfaceRef}=${surface}) computed ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("forbids regressions to failing hardcoded dark hex text classes on audited text surfaces", () => {
    const disallowedTextChecks: Array<{ file: string; forbidden: string[] }> = [
      { file: "PianoRoll.tsx", forbidden: ["text-[#6e6e78]"] },
      { file: "ErrorBoundary.tsx", forbidden: ["text-[#9a9aa3]"] },
      { file: "ComposerDock.tsx", forbidden: ["text-[#8b8b96]", "text-[#9a9aa6]"] },
      { file: "ShortcutsDialog.tsx", forbidden: ["text-[#71717a]"] },
    ];

    for (const { file, forbidden } of disallowedTextChecks) {
      const source = getComponentSource(file);
      for (const token of forbidden) {
        expect(source, `${file} must not regress to ${token}`).not.toContain(token);
      }
    }

    // Ensure ComposerDock renders the AI generate notice outside the opacity-55 form wrapper
    const composerDock = getComponentSource("ComposerDock.tsx");
    const noticeMatch = composerDock.match(
      /<\/form>\s*<span[^>]*text-\[var\(--mc-text-muted\)\][^>]*>\s*AI prompt generation requires an OpenRouter API key\./,
    );
    expect(
      noticeMatch,
      "ComposerDock.tsx must render the AI generate notice outside the opacity-55 <form> using text-[var(--mc-text-muted)]",
    ).not.toBeNull();
  });

  it("forbids low-contrast hardcoded dark border hex classes on interactive controls in audited components", () => {
    const auditedComponents = [
      "ArrangementsDialog.tsx",
      "ChannelPopover.tsx",
      "ChannelPopoverControls.tsx",
      "ChannelRack.tsx",
      "ComposerDock.tsx",
      "ErrorBoundary.tsx",
      "PanKnob.tsx",
      "PianoRoll.tsx",
      "RotaryKnob.tsx",
      "ShortcutsDialog.tsx",
      "Toolbar.tsx",
      "TrackFxPopover.tsx",
      "VolumeKnob.tsx",
    ];

    const disallowedDarkBorderHexes = new Set([
      "#232323",
      "#2a2a30",
      "#2c2c34",
      "#2e2e34",
      "#32323a",
      "#34343c",
      "#3a3a42",
    ]);

    const violations: string[] = [];
    // Matches resting `border-[#xxxxxx]` (not prefixed by hover:/focus:/active:/etc.)
    const restingBorderHexRe = /(?<![:\w-])border-\[(#[0-9a-f]{6})\]/gi;

    for (const file of auditedComponents) {
      const source = getComponentSource(file);
      for (const { tag, line, text } of extractInteractiveOpeningTags(source)) {
        for (const match of text.matchAll(restingBorderHexRe)) {
          const hex = match[1].toLowerCase();
          if (disallowedDarkBorderHexes.has(hex)) {
            violations.push(
              `${file}:${line} <${tag}> uses low-contrast hardcoded border-[${hex}] (use var(--mc-control-border*) instead)`,
            );
          }
        }
      }
    }

    // Also guard visual dial `<span aria-hidden="true">` elements in rotary knob components
    const knobComponents = ["VolumeKnob.tsx", "PanKnob.tsx", "RotaryKnob.tsx"];
    const dialSpanRe = /<span\b[^>]*aria-hidden="true"[^>]*>/g;
    for (const file of knobComponents) {
      const source = getComponentSource(file);
      for (const match of source.matchAll(dialSpanRe)) {
        const line = source.slice(0, match.index ?? 0).split("\n").length;
        for (const borderMatch of match[0].matchAll(restingBorderHexRe)) {
          const hex = borderMatch[1].toLowerCase();
          if (disallowedDarkBorderHexes.has(hex)) {
            violations.push(
              `${file}:${line} <span aria-hidden="true"> uses low-contrast hardcoded border-[${hex}] (use var(--mc-knob-border) instead)`,
            );
          }
        }
      }
      // Also guard any dynamic border class expression in knob component files
      for (const borderMatch of source.matchAll(restingBorderHexRe)) {
        const hex = borderMatch[1].toLowerCase();
        if (hex === "#232323") {
          const line = source.slice(0, borderMatch.index ?? 0).split("\n").length;
          violations.push(
            `${file}:${line} uses disallowed knob border-[${hex}] (use var(--mc-knob-border) instead)`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("uses surface-matched semantic border tokens on audited control containers in Toolbar.tsx and PianoRoll.tsx", () => {
    const toolbar = getComponentSource("Toolbar.tsx");
    expect(toolbar).not.toContain("border-[#2e2e34]");
    expect(toolbar).toMatch(
      /isRecordArmed[\s\S]{0,160}border-\[var\(--mc-control-border-header\)\]/,
    );
    expect(toolbar).toMatch(
      /onToggleMusicalTyping && \(\s*<div[^>]*border-\[var\(--mc-control-border-header\)\]/,
    );
    expect(toolbar).toMatch(
      /midiStatus === "ready" && onSelectMidiDevice && \(\s*<div[^>]*border-\[var\(--mc-control-border-header\)\]/,
    );

    const pianoRoll = getComponentSource("PianoRoll.tsx");
    expect(pianoRoll).not.toContain("border-[#2e2e34]");
    expect(pianoRoll).not.toContain("border-[#2f2f34]");
  });

  it("forbids suppressing focus outlines with outline-none on <input> controls without an explicit high-contrast focus ring", () => {
    const violations: string[] = [];

    const resolveInputClassText = (tagText: string, source: string): string => {
      let combined = tagText;
      const classExprMatch = /className\s*=\s*\{([\s\S]*?)\}/.exec(tagText);
      if (classExprMatch) {
        const identifiers = new Set(classExprMatch[1].match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? []);
        for (const ident of identifiers) {
          const declRe = new RegExp(`\\bconst\\s+${ident}\\b[\\s\\S]*?;`, "g");
          for (const declMatch of source.matchAll(declRe)) {
            combined += `\n${declMatch[0]}`;
          }
        }
      }
      return combined;
    };

    for (const [key, source] of Object.entries(componentSources)) {
      if (key.endsWith(".test.tsx")) {
        continue;
      }
      const file = key.replace("./components/", "");
      for (const { tag, line, text } of extractInteractiveOpeningTags(source)) {
        if (tag !== "input") {
          continue;
        }
        const resolved = resolveInputClassText(text, source);
        const suppressesOutline = /\boutline-none\b/.test(resolved);
        const hasHighContrastFocusRing =
          /\bmc-focus-ring\b/.test(resolved) || /\bfocus-visible:outline-2\b/.test(resolved);
        if (suppressesOutline && !hasHighContrastFocusRing) {
          violations.push(
            `${file}:${line} <input> uses outline-none without mc-focus-ring or focus-visible:outline-2`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
