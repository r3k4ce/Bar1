import { afterEach, describe, expect, it, vi } from "vitest";
import { makeSettings, makeTrack } from "../test/fixtures";
import {
  AI_REQUEST_TIMEOUT_MS,
  ApiError,
  DEFAULT_REQUEST_TIMEOUT_MS,
  RequestTimeoutError,
  assistChords,
  composeTrack,
  createArrangement,
  deleteArrangement,
  deleteReferenceMidi,
  detectChords,
  downloadLoopMidi,
  downloadTrackMidi,
  extendTrack,
  extractFilename,
  fetchChordAlternatives,
  fetchChordLibrary,
  fetchConfig,
  generateStarterGroove,
  generateTrack,
  getArrangement,
  listArrangements,
  refineTrack,
  regenerateUnlockedTracks,
  renameArrangement,
  resyncTracks,
  suggestChords,
  suggestIdeas,
  transformChords,
  updateArrangement,
  uploadReferenceMidi,
} from "./client";

describe("api client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("extracts Content-Disposition filenames", () => {
    expect(extractFilename('attachment; filename="loop.mid"', "fallback.mid")).toBe("loop.mid");
    expect(extractFilename(null, "fallback.mid")).toBe("fallback.mid");
  });

  it("fetches config and posts generate/refine requests", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ default_model: "deepseek/deepseek-v4.1-flash" }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ track: { id: "t1" } }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "API key missing" }), { status: 503 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const cfg = await fetchConfig();
    expect(cfg.default_model).toBe("deepseek/deepseek-v4.1-flash");

    const settings = makeSettings();

    const gen = await generateTrack({
      settings,
      prompt: "chords",
      instrument_id: null,
      existing_tracks: [],
    });
    expect(gen.track.id).toBe("t1");
    const genBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(genBody).not.toHaveProperty("model");

    await expect(
      refineTrack({
        settings,
        target_track: makeTrack({ id: "t1", name: "Track", prompt: "chords", musical_summary: "", notes: [] }),
        refinement_prompt: "softer",
        other_tracks: [],
      }),
    ).rejects.toThrow("API key missing");
    const refineBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(refineBody).not.toHaveProperty("model");
  });

  it("downloads full loop and single-track MIDI blobs", async () => {
    const createObjectUrl = vi.fn(() => "blob:mock-url");
    const revokeObjectUrl = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: createObjectUrl,
      revokeObjectURL: revokeObjectUrl,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new Uint8Array([77, 84, 104, 100]), {
          status: 200,
          headers: { "Content-Disposition": 'attachment; filename="full.mid"' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([77, 84, 104, 100]), {
          status: 200,
          headers: { "Content-Disposition": 'attachment; filename="single.mid"' },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const settings = makeSettings({ key_root: "C", key_mode: "major", bpm: 120 });
    const track = makeTrack({
      id: "t1",
      name: "Piano",
      instrument_id: "acoustic_grand_piano",
      prompt: "chords",
      musical_summary: "",
      notes: [],
    });

    await downloadLoopMidi(settings, [track]);
    await downloadTrackMidi(settings, track);

    expect(clickSpy).toHaveBeenCalledTimes(2);
    expect(revokeObjectUrl).toHaveBeenCalledTimes(2);
  });

  it("falls back to bar1-<bpm>bpm.mid when Content-Disposition header is missing", async () => {
    const createObjectUrl = vi.fn(() => "blob:mock-url");
    const revokeObjectUrl = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: createObjectUrl,
      revokeObjectURL: revokeObjectUrl,
    });
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(new Uint8Array([77, 84, 104, 100]), { status: 200 }),
      ),
    );

    const settings = makeSettings({ key_root: "C", key_mode: "major", bpm: 120 });
    await downloadLoopMidi(settings, []);

    expect(downloads).toEqual(["bar1-120bpm.mid"]);
  });

  it("throws descriptive errors on failed requests and supports chords and references", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("not json", { status: 500 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Bad prompt" }), { status: 400 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "No tracks" }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 502 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ chords: ["Am9"], chord_tones: ["Am9 (A, C, E, G, B)"], genre_used: "lofi_neosoul" }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "up-1", name: "Clip", genre_id: "funk", key_root: "C", note_count: 4, source: "upload" }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "deleted" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const settings = makeSettings();

    await expect(fetchConfig()).rejects.toThrow("Request failed with status 500");
    await expect(
      generateTrack({
        settings,
        prompt: "x",
        instrument_id: null,
        existing_tracks: [],
        model: "m",
      }),
    ).rejects.toThrow("Bad prompt");

    const track = makeTrack({
      id: "t1",
      name: "Piano",
      instrument_id: "acoustic_grand_piano",
      prompt: "chords",
      musical_summary: "",
      notes: [],
    });
    await expect(downloadLoopMidi(settings, [track])).rejects.toThrow("No tracks");
    await expect(downloadTrackMidi(settings, track)).rejects.toThrow("Request failed with status 502");

    const suggested = await suggestChords({
      genre: "lofi_neosoul",
      key_root: "A",
      key_mode: "minor",
      bars: 4,
      variation: 0,
    });
    expect(suggested.chords).toEqual(["Am9"]);

    const file = new File([new Uint8Array([77, 84, 104, 100])], "clip.mid", { type: "audio/midi" });
    const uploaded = await uploadReferenceMidi({ file, genre_id: "funk", name: "Clip" });
    expect(uploaded.id).toBe("up-1");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/references/upload",
      expect.objectContaining({
        method: "POST",
        headers: { "X-Bar1-Request": "1" },
      }),
    );

    const errFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Bad chords" }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Bad MIDI" }), { status: 400 }));
    vi.stubGlobal("fetch", errFetch);

    await expect(
      suggestChords({ genre: "funk", key_root: "C", key_mode: "dorian", bars: 8, variation: 0 }),
    ).rejects.toThrow("Bad chords");
    await expect(uploadReferenceMidi({ file, genre_id: "auto" })).rejects.toThrow("Bad MIDI");
  });

  it("deletes uploaded reference MIDI clips via DELETE /api/references/{ref_id}", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "deleted", id: "up-1" }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Reference not found" }), { status: 404 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(deleteReferenceMidi("up-1")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/references/up-1",
      expect.objectContaining({
        method: "DELETE",
        headers: { "X-Bar1-Request": "1" },
      }),
    );

    await expect(deleteReferenceMidi("missing-ref")).rejects.toThrow("Reference not found");
  });

  it("posts extendTrack to /api/tracks/extend and surfaces error details", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ track: { id: "t1", bars: 8 }, usage: { total_tokens: 100 } }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Track is already 8 bars." }), { status: 400 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const settings = makeSettings();
    const track = makeTrack({
      id: "t1",
      name: "Rhodes",
      prompt: "chords",
      musical_summary: "Am9",
      notes: [],
    });

    const res = await extendTrack({
      settings,
      target_track: track,
      other_tracks: [],
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/tracks/extend",
      expect.objectContaining({ method: "POST" }),
    );
    const extendBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(extendBody).not.toHaveProperty("model");
    expect(res.track.bars).toBe(8);

    await expect(
      extendTrack({
        settings,
        target_track: { ...track, bars: 8 },
        other_tracks: [],
      }),
    ).rejects.toThrow("Track is already 8 bars.");
  });

  it("supports arrangement library CRUD and exposes HTTP status via ApiError", async () => {
    const settings = makeSettings();
    const track = makeTrack({
      id: "t1",
      name: "Rhodes",
      prompt: "chords",
      musical_summary: "Am9",
      notes: [],
    });
    const summary = {
      id: "arr-1",
      name: "Late Night",
      created_at: "2026-12-02T20:00:00Z",
      updated_at: "2026-12-02T20:00:00Z",
      key_root: "A",
      key_mode: "minor",
      bpm: 110,
      bars: 4,
      genre: "auto",
      track_count: 1,
    };
    const full = {
      id: "arr-1",
      name: "Late Night",
      created_at: "2026-12-02T20:00:00Z",
      updated_at: "2026-12-02T20:00:00Z",
      settings,
      tracks: [track],
      drums_enabled: true,
      drum_variation: "B" as const,
      drum_volume: 0.65,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([summary]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(full), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(full), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(full), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...summary, name: "Renamed" }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "deleted" }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Saved arrangement not found." }), { status: 404 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    expect(await listArrangements()).toEqual([summary]);
    expect(await getArrangement("arr-1")).toEqual(full);
    expect(
      await createArrangement({
        name: "Late Night",
        settings,
        tracks: [track],
        drums_enabled: true,
        drum_variation: "B",
        drum_volume: 0.65,
      }),
    ).toEqual(full);
    expect(
      await updateArrangement("arr-1", {
        name: "Late Night",
        settings,
        tracks: [track],
        drums_enabled: false,
        drum_variation: "A",
        drum_volume: 0.8,
      }),
    ).toEqual(full);
    expect((await renameArrangement("arr-1", "Renamed")).name).toBe("Renamed");
    await deleteArrangement("arr-1");

    try {
      await updateArrangement("arr-missing", {
        name: "Late Night",
        settings,
        tracks: [track],
        drums_enabled: false,
        drum_variation: "A",
        drum_volume: 0.75,
      });
      expect.unreachable("should throw ApiError");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(404);
      expect((err as ApiError).message).toBe("Saved arrangement not found.");
    }
  });

  it("posts suggestIdeas to /api/suggestions with AbortSignal and parses response", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ideas: [
              {
                label: "Funk guitar",
                instrument_id: "electric_guitar_clean",
                prompt: "Tight 16th-note skank on beats 2 and 4",
              },
            ],
            model_used: "openai/gpt-5.4-nano",
            fallback_used: false,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Bad request" }), { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);

    const settings = makeSettings();
    const track = makeTrack({
      id: "t1",
      name: "Rhodes",
      prompt: "chords",
      musical_summary: "Am9",
      notes: [],
    });

    const controller = new AbortController();
    const res = await suggestIdeas(
      {
        settings,
        existing_tracks: [track],
        exclude_labels: ["Pocket bass"],
      },
      controller.signal,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/suggestions",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings,
          existing_tracks: [track],
          exclude_labels: ["Pocket bass"],
        }),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(res).toEqual({
      ideas: [
        {
          label: "Funk guitar",
          instrument_id: "electric_guitar_clean",
          prompt: "Tight 16th-note skank on beats 2 and 4",
        },
      ],
      model_used: "openai/gpt-5.4-nano",
      fallback_used: false,
    });

    await expect(
      suggestIdeas({ settings, existing_tracks: [] }),
    ).rejects.toThrow("Bad request");
  });

  it("posts composeTrack to /api/tracks/compose and throws formatted error on failure", async () => {
    const settings = makeSettings({
      genre: "lofi_neosoul",
      swing: 0.35,
      humanize: 0.018,
    });
    const composed = {
      track: {
        id: "sym-1",
        name: "Rhodes Chords",
        instrument_id: "electric_piano_1",
        prompt: "Instant symbolic chords",
        musical_summary: "Am9 · Fmaj7 · Dm9 · E7alt",
        notes: [{ midi: 57, pitch: "A3", start_beat: 0, duration_beats: 4, velocity: 84 }],
        bars: 4 as const,
        muted: false,
        solo: false,
        volume: 0.8,
      },
      usage: {
        model: "bar1-symbolic",
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
        routed_via: "symbolic_engine" as const,
        jev_action: "chords",
        symbolic_engine: "chords" as const,
        critic_repaired: false,
        critic_clamped: 0,
      },
      chords_used: ["Am9", "Fmaj7", "Dm9", "E7alt"],
      chords_auto_generated: true,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(composed), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Unsupported instrument" }), { status: 400 }),
      )
      .mockResolvedValueOnce(new Response("server crash", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await composeTrack({
      settings,
      role: "chords",
      instrument_id: null,
      existing_tracks: [],
      variation: 0,
    });

    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/tracks/compose", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        settings,
        role: "chords",
        instrument_id: null,
        existing_tracks: [],
        variation: 0,
      }),
      signal: expect.any(AbortSignal),
    });
    expect(result).toEqual(composed);

    await expect(
      composeTrack({
        settings,
        role: "bass",
        instrument_id: "bad_inst",
        existing_tracks: [],
        variation: 1,
      }),
    ).rejects.toThrow("Unsupported instrument");

    await expect(
      composeTrack({
        settings,
        role: "arp",
        instrument_id: null,
        existing_tracks: [],
        variation: 0,
      }),
    ).rejects.toThrow("Request failed with status 500");
  });

  it("supports chord library, suggest, transform, alternatives, assist, detect, and resync endpoints", async () => {
    const settings = makeSettings({
      genre: "lofi_neosoul",
      swing: 0.35,
      humanize: 0.018,
      chords: ["Am9", "Fmaj7", "Dm9", "E7alt"],
    });
    const track = makeTrack({
      id: "t1",
      name: "Rhodes",
      prompt: "chords",
      musical_summary: "Am9",
      role: "chords",
      notes: [{ midi: 57, pitch: "A3", start_beat: 0, duration_beats: 4, velocity: 80 }],
    });
    const libraryPayload = {
      genre_used: "lofi_neosoul",
      genre_inferred: false,
      progressions: [
        {
          id: "lofi-1",
          genre_id: "lofi_neosoul",
          title: "Midnight Rhodes",
          feeling: "warm & dreamy",
          mode: "minor",
          spice: "lush",
          mode_match: "exact",
          chords: ["Am9", "Fmaj7", "Dm9", "E7alt"],
          roman_numerals: ["i9", "VImaj7", "iv9", "V7alt"],
        },
      ],
    };
    const suggestPayload = {
      chords: ["Am9", "Dm9", "G13", "Cmaj9"],
      chord_tones: ["Am9 (A, C, E, G, B)"],
      genre_used: "lofi_neosoul",
      progression_id: "lofi-2",
      title: "Velvet Walk",
      feeling: "laid back",
      roman_numerals: ["i9", "iv9", "VII13", "IIImaj9"],
      spice: "lush",
    };
    const transformPayload = {
      chords: ["Am", "F", "Dm", "E"],
      chord_tones: ["Am (A, C, E)"],
      genre_used: "lofi_neosoul",
      transform_applied: "simplify_triads",
    };
    const alternativesPayload = {
      bar_index: 1,
      current_symbol: "Fmaj7",
      alternatives: [{ symbol: "Dm9/F", category: "substitute", label: "Subdominant colour" }],
    };
    const usage = {
      model: "google/gemini-3.1-flash-lite-preview",
      prompt_tokens: 120,
      completion_tokens: 0,
      total_tokens: 120,
      cost_usd: 0.0001,
      routed_via: "jev_deterministic" as const,
      jev_action: "pick_curated:lofi-1",
    };
    const assistPayload = {
      chords: ["Am9", "Fmaj7", "Dm9", "E7b9"],
      chord_tones: ["Am9 (A, C, E, G, B)"],
      genre_used: "lofi_neosoul",
      title: "Nocturne",
      feeling: "moody",
      roman_numerals: ["i9", "VImaj7", "iv9", "V7b9"],
      progression_id: null,
      usage,
    };
    const detectPayload = {
      chords: ["Am", "Fmaj7", "Dm7", "E7"],
      chord_tones: ["Am (A, C, E)"],
      detected_count: 4,
    };
    const resyncPayload = {
      tracks: [track],
      synced_track_ids: ["t1"],
      skipped_track_ids: [],
      failed_track_ids: [],
      warnings: [],
      usage,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(libraryPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(suggestPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(transformPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(alternativesPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(assistPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(detectPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(resyncPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Bad library query" }), { status: 422 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Invalid transform" }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Invalid bar index" }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Assist failed" }), { status: 502 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Detect failed" }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Resync failed" }), { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const libraryController = new AbortController();
    const lib = await fetchChordLibrary(
      { genre: "lofi_neosoul", key_root: "F#", key_mode: "minor", bars: 4, bpm: 92 },
      libraryController.signal,
    );
    expect(lib).toEqual(libraryPayload);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/chords/library?genre=lofi_neosoul&key_root=F%23&key_mode=minor&bars=4&bpm=92",
      { signal: expect.any(AbortSignal) },
    );

    const suggested = await suggestChords({
      genre: "lofi_neosoul",
      key_root: "A",
      key_mode: "minor",
      bars: 4,
      bpm: 110,
      variation: 1,
      spice: "lush",
      current_chords: ["Am9", "", "", ""],
      locked_bars: [0],
    });
    expect(suggested).toEqual(suggestPayload);
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/chords/suggest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        genre: "lofi_neosoul",
        key_root: "A",
        key_mode: "minor",
        bars: 4,
        bpm: 110,
        variation: 1,
        spice: "lush",
        current_chords: ["Am9", "", "", ""],
        locked_bars: [0],
      }),
      signal: expect.any(AbortSignal),
    });

    const transformed = await transformChords({
      genre: "lofi_neosoul",
      key_root: "A",
      key_mode: "minor",
      bars: 4,
      bpm: 110,
      chords: settings.chords,
      locked_bars: [0],
      transform: "simplify_triads",
    });
    expect(transformed).toEqual(transformPayload);
    expect(fetchMock).toHaveBeenNthCalledWith(3, "/api/chords/transform", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        genre: "lofi_neosoul",
        key_root: "A",
        key_mode: "minor",
        bars: 4,
        bpm: 110,
        chords: settings.chords,
        locked_bars: [0],
        transform: "simplify_triads",
      }),
      signal: expect.any(AbortSignal),
    });

    const altController = new AbortController();
    const alternatives = await fetchChordAlternatives(
      {
        genre: "lofi_neosoul",
        key_root: "A",
        key_mode: "minor",
        bars: 4,
        bpm: 110,
        spice: "lush",
        chords: settings.chords,
        bar_index: 1,
      },
      altController.signal,
    );
    expect(alternatives).toEqual(alternativesPayload);
    expect(fetchMock).toHaveBeenNthCalledWith(4, "/api/chords/alternatives", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        genre: "lofi_neosoul",
        key_root: "A",
        key_mode: "minor",
        bars: 4,
        bpm: 110,
        spice: "lush",
        chords: settings.chords,
        bar_index: 1,
      }),
      signal: expect.any(AbortSignal),
    });

    const assisted = await assistChords({
      settings,
      prompt: "dark neo soul turnaround",
      spice: "adventurous",
      locked_bars: [0],
      existing_tracks: [track],
      force_llm: false,
    });
    expect(assisted).toEqual(assistPayload);
    expect(fetchMock).toHaveBeenNthCalledWith(5, "/api/chords/assist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        settings,
        prompt: "dark neo soul turnaround",
        spice: "adventurous",
        locked_bars: [0],
        existing_tracks: [track],
        force_llm: false,
      }),
      signal: expect.any(AbortSignal),
    });

    const detected = await detectChords({
      settings,
      existing_tracks: [track],
    });
    expect(detected).toEqual(detectPayload);
    expect(fetchMock).toHaveBeenNthCalledWith(6, "/api/chords/detect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings, existing_tracks: [track] }),
      signal: expect.any(AbortSignal),
    });

    const resynced = await resyncTracks({
      settings,
      tracks: [track],
      mode: "backing_only",
    });
    expect(resynced).toEqual(resyncPayload);
    expect(fetchMock).toHaveBeenNthCalledWith(7, "/api/tracks/resync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings, tracks: [track], mode: "backing_only" }),
      signal: expect.any(AbortSignal),
    });

    await expect(fetchChordLibrary({ key_root: "H" })).rejects.toThrow("Bad library query");
    await expect(
      transformChords({
        genre: "auto",
        key_root: "A",
        key_mode: "minor",
        bars: 4,
        chords: settings.chords,
      }),
    ).rejects.toThrow("Invalid transform");
    await expect(
      fetchChordAlternatives({
        genre: "auto",
        key_root: "A",
        key_mode: "minor",
        bars: 4,
        spice: "lush",
        chords: settings.chords,
        bar_index: 9,
      }),
    ).rejects.toThrow("Invalid bar index");
    await expect(
      assistChords({
        settings,
        prompt: "dreamy",
        spice: "lush",
        locked_bars: [],
        existing_tracks: [],
      }),
    ).rejects.toThrow("Assist failed");
    await expect(detectChords({ settings, existing_tracks: [] })).rejects.toThrow("Detect failed");
    await expect(
      resyncTracks({ settings, tracks: [track], mode: "all" }),
    ).rejects.toThrow("Resync failed");
  });

  it("posts generateStarterGroove to /api/starter-groove with AbortSignal", async () => {
    const starterPayload = {
      genre_id: "lofi_neosoul",
      chords: ["Am9", "Fmaj9", "Dm9", "E7alt"],
      chord_title: "Velvet Sway",
      chord_feeling: "Warm",
      progression_id: "lofi-1",
      roman_numerals: ["i9", "VI9", "iv9", "V7"],
      tracks: [
        {
          id: "starter-1",
          name: "Lo-Fi / Neo-Soul Chords",
          instrument_id: "electric_piano_1",
          prompt: "chords",
          musical_summary: "Chords",
          role: "chords",
          notes: [],
          bars: 4,
          muted: false,
          solo: false,
          volume: 0.8,
          is_starter: true,
        },
      ],
      drum_variation: "B" as const,
      starter_label: "Lo-Fi / Neo-Soul: Velvet Sway",
      usage: {
        model: "bar1-symbolic",
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
        routed_via: "symbolic_engine" as const,
        jev_action: null,
      },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(starterPayload), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const settings = makeSettings({
      bpm: 84,
      genre: "lofi_neosoul",
      swing: 0.35,
      humanize: 0.018,
    });
    const res = await generateStarterGroove(
      { settings, variation: 1, keep_existing_chords: false },
      controller.signal,
    );
    expect(res).toEqual(starterPayload);
    expect(fetchMock).toHaveBeenCalledWith("/api/starter-groove", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings, variation: 1, keep_existing_chords: false }),
      signal: expect.any(AbortSignal),
    });
  });

  it("rejects stalled requests with RequestTimeoutError using fast and AI timeout defaults", async () => {
    vi.useFakeTimers();
    try {
      const stalledFetch = vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      );
      vi.stubGlobal("fetch", stalledFetch);

      const configPromise = fetchConfig();
      const configExpectation = expect(configPromise).rejects.toThrow(RequestTimeoutError);
      await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS);
      await configExpectation;

      const aiPromise = generateTrack({
        settings: makeSettings(),
        prompt: "dreamy pad",
        instrument_id: null,
        existing_tracks: [],
      });
      let aiSettled = false;
      void aiPromise.catch(() => {
        aiSettled = true;
      });
      await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS + 1000);
      expect(aiSettled).toBe(false);

      const aiExpectation = expect(aiPromise).rejects.toThrow(
        "The request timed out. Please try again.",
      );
      await vi.advanceTimersByTimeAsync(AI_REQUEST_TIMEOUT_MS - DEFAULT_REQUEST_TIMEOUT_MS);
      await aiExpectation;
    } finally {
      vi.useRealTimers();
    }
  });

  it("propagates caller AbortSignal cancellation for AI track endpoints without wrapping as timeout", async () => {
    const fetchMock = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          if (init?.signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
          }
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const settings = makeSettings();
    const track = makeTrack();

    const genCtrl = new AbortController();
    const genPromise = generateTrack(
      { settings, prompt: "bass", instrument_id: null, existing_tracks: [] },
      genCtrl.signal,
    );
    genCtrl.abort();
    await expect(genPromise).rejects.toMatchObject({ name: "AbortError" });

    const refineCtrl = new AbortController();
    const refinePromise = refineTrack(
      { settings, target_track: track, refinement_prompt: "softer", other_tracks: [] },
      refineCtrl.signal,
    );
    refineCtrl.abort();
    await expect(refinePromise).rejects.toMatchObject({ name: "AbortError" });

    const extendCtrl = new AbortController();
    const extendPromise = extendTrack(
      { settings, target_track: track, other_tracks: [] },
      extendCtrl.signal,
    );
    extendCtrl.abort();
    await expect(extendPromise).rejects.toMatchObject({ name: "AbortError" });

    const regenCtrl = new AbortController();
    const regenPromise = regenerateUnlockedTracks(
      { settings, tracks: [track] },
      regenCtrl.signal,
    );
    regenCtrl.abort();
    await expect(regenPromise).rejects.toMatchObject({ name: "AbortError" });
  });
});
