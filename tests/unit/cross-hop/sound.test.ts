import { expect, it, vi } from "vitest";
import { crossHopSound } from "../../../apps/showcase-cross-hop/src/game/sound";
import { createGameSoundEngine } from "../../../packages/audio/src/game-sound/GameSoundEngine";
import { FakeContext, type FakeSource } from "../audio/fake-context";

it("plays repeated Cross Hop steps from warmed samples through the final frame", async () => {
  const context = new FakeContext();
  const fetch = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) => ({
    ok: true, status: 200, url: String(url), arrayBuffer: async () => new ArrayBuffer(64)
  } as Response));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("location", new URL("https://game.test/apps/showcase-cross-hop/"));
  const engine = createGameSoundEngine({
    context,
    request: crossHopSound.request,
    fetchProbe: async () => new ArrayBuffer(64),
    cues: {
      hop: { bus: "sfx", cooldownMs: 0, asset: crossHopSound.cues.hop.asset },
      land: { bus: "sfx", cooldownMs: 0, asset: crossHopSound.cues["land-2"].asset }
    }
  });
  try {
    for (const cue of ["hop", "land", "hop", "land"]) {
      const voice = engine.play(cue);
      expect(voice).not.toBeNull();
      if (voice?.started) expect(await voice.started).toBe(true);
    }
    expect(context.ofKind<FakeSource>("source").filter(source => source.started.length)).toHaveLength(4);
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [, init] of fetch.mock.calls) expect(init?.credentials).toBe("omit");
  } finally {
    engine.dispose();
    vi.unstubAllGlobals();
  }
});
