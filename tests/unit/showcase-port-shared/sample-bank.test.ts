import { afterEach, describe, expect, it, vi } from "vitest";
import { createSampleBank } from "../../../apps/showcase-port-shared/sample-bank";
import { createFakeContext } from "../audio-synth/mockContext";

/** The fake context's params lack the linear ramp and cancel calls the bank's music fades use; record them as no-ops. */
function fakeContext() {
  const f = createFakeContext("running");
  const create = f.ctx.createGain.bind(f.ctx);
  (f.ctx as unknown as { createGain: () => unknown }).createGain = () => {
    const g = create() as unknown as { gain: Record<string, unknown> };
    g.gain.linearRampToValueAtTime = () => g.gain;
    g.gain.cancelScheduledValues = () => g.gain;
    return g;
  };
  (f.ctx as unknown as { decodeAudioData: (b: ArrayBuffer) => Promise<unknown> }).decodeAudioData = async (b) => ({ duration: b.byteLength / 10, length: 10 });
  return f;
}

const serve = (missing: readonly string[] = []) => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    const id = url.split("/").pop()!.split(".")[0]!;
    return missing.includes(id) ? { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) } : { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(40) };
  });
  return urls;
};

afterEach(() => vi.unstubAllGlobals());

describe("port sample bank (ElevenLabs packs)", () => {
  it("loads /packs/<game>/<id>.opus.webm, falls back to .m4a, and records a file neither encoding serves", async () => {
    const urls = serve(["gone"]);
    const f = fakeContext();
    const bank = createSampleBank({ ctx: f.ctx as unknown as AudioContext, out: f.ctx.destination as unknown as AudioNode, game: "demo", ids: ["hit", "gone"] });
    await bank.ready;
    expect(urls).toContain("/packs/demo/hit.opus.webm");
    expect(urls).toEqual(expect.arrayContaining(["/packs/demo/gone.opus.webm", "/packs/demo/gone.m4a"]));
    expect(bank.loaded).toEqual(["hit"]);
    expect(bank.failed).toEqual(["gone"]);
    expect(bank.has("gone")).toBe(false);
    expect(bank.play("gone")).toBe(false);
    expect(bank.play("hit", { gain: 0.5, rate: 1.2 })).toBe(true);
    const src = f.ofKind("source").at(-1)!;
    expect(src.playbackRate.value).toBe(1.2);
    expect(src.loop).toBe(false);
  });

  it("plays numbered variants by their base name and never the same one twice in a row", async () => {
    serve();
    const f = fakeContext();
    const bank = createSampleBank({ ctx: f.ctx as unknown as AudioContext, out: f.ctx.destination as unknown as AudioNode, game: "demo", ids: ["step-1", "step-2", "step-3"] });
    await bank.ready;
    expect(bank.has("step")).toBe(true);
    const picked: unknown[] = [];
    for (let i = 0; i < 30; i++) { bank.play("step"); picked.push(f.ofKind("source").at(-1)!.buffer); }
    for (let i = 1; i < picked.length; i++) expect(picked[i]).not.toBe(picked[i - 1]);
    expect(new Set(picked).size).toBe(3);
  });

  it("loops into a given node (a state-driven bed gain) and starts a wanted music bed once it decodes", async () => {
    serve();
    const f = fakeContext();
    const bank = createSampleBank({ ctx: f.ctx as unknown as AudioContext, out: f.ctx.destination as unknown as AudioNode, game: "demo", ids: ["bed", "engine"], music: ["bed"] });
    expect(bank.setMusic("bed")).toBe(false);
    await bank.ready;
    expect(bank.currentMusic).toBe("bed");
    const bed = f.ofKind("source").find((s) => s.loop)!;
    expect(bed).toBeDefined();
    const target = f.ctx.createGain() as unknown as AudioNode;
    const loop = bank.loop("engine", target, 2)!;
    expect(loop.source.loop).toBe(true);
    expect(loop.trim.gain.value).toBe(2);
    expect((loop.trim as unknown as { connections: unknown[] }).connections).toContain(target);
    expect(bank.setMusic(null)).toBe(true);
    expect(bank.currentMusic).toBeNull();
    expect(bed.stopped.length).toBe(1);
  });
});
