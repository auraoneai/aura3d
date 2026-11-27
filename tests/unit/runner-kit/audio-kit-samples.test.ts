import { describe, expect, it } from "vitest";
import type { CueSpec } from "../../../packages/audio/src/synth";
import { createGameSound } from "../../../examples/shared/runner-kit/audio-kit";
import { createSampleBank } from "../../../examples/shared/runner-kit/sample-bank";
import { createFakeContext } from "../audio-synth/mockContext";

type Cue = "hit" | "tick";
const CUES: Record<Cue, CueSpec> = {
  hit: { layers: [{ freq: 200, type: "square", dur: 0.2, gain: 0.1 }], duckMusic: 0.5 },
  tick: { layers: [{ freq: 800, type: "sine", dur: 0.05, gain: 0.05 }] }
};
const step = (_n: number, at: number, eighth: number, voice: (v: { type: OscillatorType; freq: number; at: number; dur: number; gain: number }) => void) =>
  voice({ type: "sine", freq: 220, at, dur: eighth, gain: 0.05 });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("runner-kit GameSound", () => {
  it("synth path (no samples): unlock starts the step sequencer and cues are oscillators", async () => {
    const f = createFakeContext("suspended");
    const sound = createGameSound<Cue>({ cues: CUES, bpm: 120, context: f.ctx, sequence: step });
    expect(sound.samples).toBeNull();
    await sound.unlock();
    expect(sound.sequencerRunning).toBe(true);
    const before = f.ofKind("osc").length;
    sound.play("hit");
    expect(f.ofKind("osc").length).toBe(before + 1);
    expect(f.ofKind("source")).toHaveLength(0);
    sound.dispose();
  });

  it("samples path: the bed loops instead of the sequencer, decoded samples replace synth cues, mute holds", async () => {
    const f = createFakeContext("suspended");
    const fetched: string[] = [];
    const sound = createGameSound<Cue>({
      cues: CUES,
      bpm: 120,
      context: f.ctx,
      sequence: step,
      samples: {
        base: "/packs/demo/",
        cues: { hit: { ids: ["hit-1", "hit-2"], gain: 0.8 } },
        music: { id: "music-main", gain: 0.9 },
        fetchBytes: async (url) => { fetched.push(url); return new ArrayBuffer(8); }
      }
    });
    await sound.unlock();
    await flush();
    await flush();
    expect(sound.sequencerRunning).toBe(false);
    expect(f.ofKind("osc")).toHaveLength(0);
    expect(sound.bedPlaying).toBe(true);
    const bed = f.ofKind("source").find((n) => n.loop);
    expect(bed?.started).toHaveLength(1);
    expect(fetched).toContain("/packs/demo/music-main.opus.webm");
    expect(fetched).toEqual(expect.arrayContaining(["/packs/demo/hit-1.opus.webm", "/packs/demo/hit-2.opus.webm"]));
    const sources = f.ofKind("source").length;
    sound.play("hit");
    expect(f.ofKind("source").length).toBe(sources + 1);
    expect(f.ofKind("osc")).toHaveLength(0);
    sound.play("tick"); // no sample for tick: synth cue
    expect(f.ofKind("osc")).toHaveLength(1);
    sound.setMuted(true);
    sound.play("hit");
    expect(f.ofKind("source").length).toBe(sources + 1);
    sound.dispose();
  });

  it("falls back to m4a, then to the sequencer when the bed cannot load", async () => {
    const f = createFakeContext("suspended");
    const sound = createGameSound<Cue>({
      cues: CUES,
      context: f.ctx,
      sequence: step,
      samples: {
        base: "/p/",
        cues: {},
        music: { id: "bed" },
        fetchBytes: async () => { throw new Error("404"); }
      }
    });
    await sound.unlock();
    for (let i = 0; i < 6; i++) await flush();
    expect(sound.bedPlaying).toBe(false);
    expect(sound.samples?.failed.has("bed")).toBe(true);
    expect(sound.sequencerRunning).toBe(true);
    sound.dispose();
  });

  it("ids as a function of level picks the sample per event and preloads the listed ids", async () => {
    const f = createFakeContext("suspended");
    const fetched: string[] = [];
    const sound = createGameSound<Cue>({
      cues: CUES,
      context: f.ctx,
      samples: {
        base: "/p/",
        cues: { hit: { ids: (level) => (level > 0 ? "break" : "up"), preload: ["up", "break"] } },
        // byte length tags the file: up = 3 bytes, break = 5 bytes (the fake decode echoes byteLength)
        fetchBytes: async (url) => { fetched.push(url); return new ArrayBuffer(url.includes("break") ? 5 : 3); }
      }
    });
    await sound.unlock();
    await flush();
    await flush();
    expect(fetched).toEqual(expect.arrayContaining(["/p/up.opus.webm", "/p/break.opus.webm"]));
    const before = f.ofKind("source").length;
    sound.play("hit", 1);
    sound.play("hit", 0);
    const played = f.ofKind("source").slice(before).map((n) => (n.buffer as { byteLength: number }).byteLength);
    expect(played).toEqual([5, 3]);
    expect(f.ofKind("osc")).toHaveLength(0);
    sound.dispose();
  });

  it("sample bank tries opus then m4a and picks variants deterministically", async () => {
    const f = createFakeContext();
    const urls: string[] = [];
    const bank = createSampleBank({ base: "/b/", formats: ["opus.webm", "m4a"], seed: 7, fetchBytes: async (u) => { urls.push(u); if (u.endsWith(".opus.webm")) throw new Error("no"); return new ArrayBuffer(4); } });
    bank.attach(f.ctx);
    expect(await bank.load("x")).not.toBeNull();
    expect(urls).toEqual(["/b/x.opus.webm", "/b/x.m4a"]);
    const again = createSampleBank({ base: "/b/", seed: 7 });
    const picks = [0, 1, 2, 3].map(() => bank.pick(["a", "b", "c"]));
    expect([0, 1, 2, 3].map(() => again.pick(["a", "b", "c"]))).toEqual(picks);
  });
});
