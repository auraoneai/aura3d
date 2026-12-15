/** ElevenLabs sample pack for this route; `{format}` is resolved by the sound engine's format probe. */
const packUrl = (id: string): string => `/packs/cross-hop/${id}.{format}`;

// Public, cookie-free samples can reuse the engine's decoded buffers. Otherwise
// every hop starts a new request, even on the last frame before disposal.
export const crossHopSound = {
  request: { credentials: "omit" },
  cues: {
    // ElevenLabs-made samples (audio/elevenlabs.spec.json, assets/packs/cross-hop). Hop and land fire on
    // every step, so they have numbered variants picked at random (see playCue()).
    hop: { id: "hop", asset: { url: packUrl("hop-1") }, volume: 0.36 },
    "hop-2": { id: "hop-2", asset: { url: packUrl("hop-2") }, volume: 0.36 },
    "hop-3": { id: "hop-3", asset: { url: packUrl("hop-3") }, volume: 0.36 },
    land: { id: "land", asset: { url: packUrl("land-1") }, volume: 0.28 },
    "land-2": { id: "land-2", asset: { url: packUrl("land-2") }, volume: 0.28 },
    coin: { id: "coin", asset: { url: packUrl("coin") }, volume: 0.55 },
    splat: { id: "splat", asset: { url: packUrl("splat") }, volume: 0.75 },
    splash: { id: "splash", asset: { url: packUrl("splash") }, volume: 0.7 },
    burn: { id: "burn", asset: { url: packUrl("burn") }, volume: 0.65 },
    hawk: { id: "hawk", asset: { url: packUrl("hawk") }, volume: 0.75 },
    horn: { id: "horn", asset: { url: packUrl("horn") }, volume: 0.55 },
    rescue: { id: "rescue", asset: { url: packUrl("rescue") }, volume: 0.75 },
    theme: { id: "theme", bus: "music", asset: { url: packUrl("theme") }, volume: 0.55 },
    "run-over": { id: "run-over", bus: "music", asset: { url: packUrl("sting-run-over") }, volume: 0.45 },
    music: { id: "music", bus: "music", loop: true, asset: { url: packUrl("music-bed") }, volume: 0.26 },
    ui: { id: "ui", asset: { url: packUrl("ui") }, volume: 0.4 }
  }
} as const;
