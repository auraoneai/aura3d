import { afterEach, describe, expect, it } from "vitest";
import { createPostChain, createPostChainHandle, lowerPostPassMask, validatedPostChainFields } from "../../../packages/engine/src/agent-api/post/postChain";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite.js";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import { Prd03PostSurface } from "../../../packages/engine/src/agent-api/postBridge";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import type { AuraCustomPostPass } from "../../../packages/engine/src/contracts/post";
import { postPassReadNames, postPassSaveNames, postPassTargetSize, resolvePostPassReads, savedPostBuffers } from "../../../packages/rendering/src/post/PostChainBuffers";
import { acquirePostPassOutputTarget, declaredExtraOutputs, disposePostPassOutputTargets, postPassOutputs, trimPostPassOutputTargets } from "../../../packages/rendering/src/post/CustomPassOutputs";
import { PostScratchScope } from "../../../packages/rendering/src/post/PostScratchScope";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";
import { mergedCustomPasses, sortCustomPassesAtAnchor } from "../../../packages/rendering/src/post/v2Stages";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { WebGPUDevice } from "../../../packages/rendering/src/WebGPUDevice";
import { registerPostPass, type PostPassDescriptor } from "../../../packages/rendering/src/contracts/post";
import { postSkippedReasons, resetPostSkipped } from "../../../packages/rendering/src/renderer/postSkipped";
import type { RenderTarget } from "../../../packages/rendering/src/RenderDevice";
import type { PostTargetLease, PostResources } from "../../../packages/rendering/src/post/PostResources";
import { referenceVibranceBytes, vibranceSwatches } from "../../browser/r187-vibrance-reference";
import { referenceRcas } from "../../browser/r187-sharpen-reference";

/*
 * three.js r187 parity (s10): the composable post chain (`effects.chain`, `app.post.addChain`) and the ready-made
 * passes (`effects.pass.*`). Pixels on both back ends are checked in tests/browser/parity-post*.spec.ts; these tests
 * cover the chain's structure, the handle, the saved-buffer plumbing and the generated WGSL of every library pass.
 */

const releases: Array<() => void> = [];
afterEach(() => {
  while (releases.length) releases.pop()!();
  setRendererQrFlags({ on: () => false, any: () => false } as never);
  resetPostSkipped();
});

const COPY = "void main() { outColor = texture(u_color, v_uv); }";
const simple = (name: string, extra: Partial<AuraCustomPostPass> = {}): AuraCustomPostPass => effects.shaderPass({ name, glsl: COPY, ...extra });

/** A stand-in for `app.post.addPostPass`: records what is registered, in registration order. */
function recorder() {
  const live: AuraCustomPostPass[] = [];
  let registrations = 0;
  const add = (pass: AuraCustomPostPass): (() => void) => {
    registrations += 1;
    live.push(pass);
    return () => { live.splice(live.indexOf(pass), 1); };
  };
  return { live, add, registrations: () => registrations, names: () => [...live].sort((a, b) => (a.order as number) - (b.order as number)).map((pass) => pass.name) };
}

describe("effects.chain", () => {
  it("flattens pass groups, keeps list order and defaults to the display anchor", () => {
    const chain = effects.chain({ name: "fx", passes: [simple("a"), effects.pass.blur({ radius: 2 }), simple("b")] });
    expect(chain).toMatchObject({ kind: "aura-post-chain", name: "fx", insertAt: "after-tonemap", enabled: true });
    expect(chain.passes.map((pass) => pass.name)).toEqual(["a", "blur-h", "blur-v", "b"]);
    expect(effects.chain({ passes: [simple("a")], insertAt: "before-tonemap", enabled: false })).toMatchObject({ insertAt: "before-tonemap", enabled: false });
  });

  it("rejects a bad name, anchor, order, entry and duplicate pass names", () => {
    expect(() => effects.chain({ name: "has space", passes: [] })).toThrowError(/name/);
    expect(() => effects.chain({ passes: [], insertAt: "nowhere" as never })).toThrowError(/not a post anchor/);
    expect(() => effects.chain({ passes: [], order: Number.NaN })).toThrowError(/order/);
    expect(() => effects.chain({ passes: [{ name: "x" } as never] })).toThrowError(/chain entry/);
    expect(() => effects.chain({ passes: "no" as never })).toThrowError(/passes/);
    expect(() => effects.chain({ name: "fx", passes: [simple("a"), simple("a")] })).toThrowError(/two passes named "a"/);
  });

  it("runs custom tone mapping before the output stage in a chain without an explicit anchor", () => {
    const toneMap = effects.pass.toneMap({ glsl: "vec3 toneMap(vec3 color) { return color; }" });
    const { live, add } = recorder();
    const chain = effects.chain({ passes: [simple("prepare"), toneMap, effects.pass.copy()] });
    createPostChainHandle(chain, add);
    expect(chain.insertAt).toBe("before-tonemap");
    expect(live.map(pass => pass.insertAt)).toEqual(["before-tonemap", "before-tonemap", "before-tonemap"]);
  });

  it("rejects conflicting pass anchors at creation and preserves a registered chain on a conflicting insert", () => {
    const pass = simple("early", { insertAt: "after-depth" });
    const { live, add, registrations } = recorder();
    expect(effects.chain({ name: "fx", passes: [pass] }).insertAt).toBe("after-depth");
    expect(() => effects.chain({ name: "fx", insertAt: "after-tonemap", passes: [pass] })).toThrow(/early.*after-depth.*after-tonemap/);
    expect(() => effects.chain({ name: "fx", passes: [pass, simple("late", { insertAt: "after-tonemap" })] })).toThrow(/late.*after-tonemap.*after-depth/);
    const handle = createPostChainHandle(effects.chain({ name: "fx", passes: [simple("a")] }), add);
    expect(() => handle.insert(pass)).toThrow(/early.*after-depth.*after-tonemap/);
    expect(handle.passes()).toEqual(["a"]);
    expect(live.map(registered => registered.name)).toEqual(["fx.a"]);
    expect(registrations()).toBe(1);
  });
});

describe("chain handle", () => {
  it("registers every pass at the chain's anchor with ascending order keys and chain-scoped names", () => {
    const { live, add, names } = recorder();
    createPostChainHandle(createPostChain({ name: "fx", insertAt: "before-tonemap", order: 500, passes: [simple("a"), simple("b"), simple("c")] }), add);
    expect(names()).toEqual(["fx.a", "fx.b", "fx.c"]);
    expect(live.map((pass) => pass.order)).toEqual([500, 501, 502]);
    expect(live.every((pass) => pass.insertAt === "before-tonemap")).toBe(true);
  });

  it("orders two chains by creation and keeps their passes apart", () => {
    const { live, add, names } = recorder();
    createPostChainHandle(createPostChain({ name: "one", passes: [simple("a"), simple("b")] }), add);
    createPostChainHandle(createPostChain({ name: "two", passes: [simple("a")] }), add);
    expect(names()).toEqual(["one.a", "one.b", "two.a"]);
    // Above the named order slots (10 to 40), so chain passes run after slot-ordered passes of the same anchor.
    expect(Math.min(...live.map((pass) => pass.order as number))).toBeGreaterThan(40);
  });

  it("switches a pass or the whole chain through the live enabled flag, with no re-registration", () => {
    const { live, add, registrations } = recorder();
    const chain = createPostChainHandle(createPostChain({ name: "fx", passes: [simple("a"), simple("b", { enabled: false })] }), add);
    const enabled = () => live.map((pass) => pass.enabled);
    expect(enabled()).toEqual([true, false]);
    chain.setEnabled("b", true);
    chain.setEnabled("a", false);
    expect(enabled()).toEqual([false, true]);
    expect([chain.isEnabled("a"), chain.isEnabled("b"), chain.isEnabled("missing")]).toEqual([false, true, false]);
    chain.setChainEnabled(false);
    expect(enabled()).toEqual([false, false]);
    expect(chain.isEnabled("b")).toBe(false);
    chain.setChainEnabled(true);
    expect(enabled()).toEqual([false, true]);
    expect(registrations()).toBe(2);
    expect(() => chain.setEnabled("missing", true)).toThrowError(/no pass named "missing"/);
  });

  it("changes uniforms and textures in place", () => {
    const { live, add, registrations } = recorder();
    const first = texture.data({ width: 1, height: 1, data: new Uint8Array(4) }), second = texture.data({ width: 1, height: 1, data: new Uint8Array(4) });
    const chain = createPostChainHandle(createPostChain({ name: "fx", passes: [simple("a", { uniforms: { u_k: 1 }, textures: { u_t: first } })] }), add);
    chain.setUniform("a", "u_k", [1, 2, 3]);
    chain.setUniform("a", "u_new", 4);
    chain.setTexture("a", "u_t", second);
    expect(live[0]!.uniforms).toEqual({ u_k: [1, 2, 3], u_new: 4 });
    expect(live[0]!.textures).toEqual({ u_t: second });
    chain.setTexture("a", "u_t", null);
    expect(live[0]!.textures).toEqual({});
    expect(registrations()).toBe(1);
    expect(() => chain.setUniform("a", "u_k", Number.NaN)).toThrowError(/finite/);
    expect(() => chain.setTexture("a", "u_t", {} as never)).toThrowError(/live texture handle/);
  });

  it("inserts before, after and at an index, removes and moves, keeping per-pass state", () => {
    const { add, names, live } = recorder();
    const chain = createPostChainHandle(createPostChain({ name: "fx", passes: [simple("a"), simple("c")] }), add);
    chain.insert(simple("b"), { before: "c" });
    chain.insert(effects.pass.blur({ radius: 2, name: "soft" }), { after: "a" });
    chain.insert(simple("z"));
    chain.insert(simple("first"), { index: 0 });
    expect(chain.passes()).toEqual(["first", "a", "soft-h", "soft-v", "b", "c", "z"]);
    expect(names()).toEqual(["fx.first", "fx.a", "fx.soft-h", "fx.soft-v", "fx.b", "fx.c", "fx.z"]);
    chain.setEnabled("b", false);
    chain.setUniform("b", "u_k", 7);
    chain.move("b", { index: 0 });
    chain.remove("first");
    chain.remove("soft-h");
    expect(names()).toEqual(["fx.b", "fx.a", "fx.soft-v", "fx.c", "fx.z"]);
    const moved = live.find((pass) => pass.name === "fx.b")!;
    expect([moved.enabled, moved.uniforms]).toEqual([false, { u_k: 7 }]);
  });

  it("rejects a duplicate insert, an unknown anchor pass and an ambiguous position, leaving the chain as it was", () => {
    const { add, names } = recorder();
    const chain = createPostChainHandle(createPostChain({ name: "fx", passes: [simple("a"), simple("b")] }), add);
    expect(() => chain.insert(simple("a"))).toThrowError(/two passes named "a"/);
    expect(() => chain.insert(simple("c"), { before: "missing" })).toThrowError(/no pass named "missing"/);
    expect(() => chain.insert(simple("c"), { before: "a", index: 0 })).toThrowError(/exactly one of/);
    expect(() => chain.move("a", { index: 9 })).toThrowError(/out of range/);
    expect(names()).toEqual(["fx.a", "fx.b"]);
    expect(chain.passes()).toEqual(["a", "b"]);
  });

  it("scopes saved-output names to the chain so two chains cannot read each other's buffers", () => {
    const { live, add } = recorder();
    createPostChainHandle(createPostChain({ name: "fx", passes: [
      effects.pass.save({ as: "scene" }), simple("side", { saveAs: ["x", "y"], source: "scene", swap: false }),
      effects.pass.blend({ buffer: "scene" }), simple("masked", { mask: { buffer: "x" } })
    ] }), add);
    expect(live[0]).toMatchObject({ saveAs: ["fx:scene"], swap: false });
    expect(live[1]).toMatchObject({ saveAs: ["fx:x", "fx:y"], source: "fx:scene" });
    expect(live[2]!.reads).toEqual({ u_other: "fx:scene" });
    expect(live[3]!.reads).toEqual({ a3d_passMask: "fx:x" });
  });

  it("refuses a chain whose last pass is not full size", () => {
    const { add, live } = recorder();
    expect(() => createPostChainHandle(createPostChain({ name: "fx", passes: [simple("small", { scale: 0.5 })] }), add)).toThrowError(/must render at full size/);
    expect(live).toEqual([]);
    // A scaled side buffer is fine: it never becomes the chain's colour.
    createPostChainHandle(createPostChain({ name: "ok", passes: [simple("a"), simple("side", { scale: 0.5, saveAs: "s", swap: false })] }), add);
    expect(live).toHaveLength(2);
  });

  it("dispose removes every pass and later edits are rejected", () => {
    const { live, add } = recorder();
    const chain = createPostChainHandle(createPostChain({ name: "fx", passes: [simple("a"), simple("b")] }), add);
    chain.dispose();
    chain.dispose();
    expect(live).toEqual([]);
    expect(() => chain.setEnabled("a", true)).toThrowError(/disposed/);
    expect(chain.isEnabled("a")).toBe(false);
  });

  it("app.post.addChain registers the chain's passes in order at the anchor", () => {
    setRendererQrFlags({ on: (name: string) => name === "A3D_QR_POST", any: () => false } as never);
    const surface = new Prd03PostSurface(resolveQrFlags({ options: ["post"] }));
    const chain = surface.addChain(effects.chain({ name: "s10chain", passes: [simple("b"), simple("a"), simple("side", { saveAs: "s", swap: false, scale: 0.5 })] }));
    releases.push(() => chain.dispose());
    const pipeline = { antiAliasing: "off", depthRange: { near: 0.1, far: 100, projection: "perspective" }, exposure: 1, toneMapping: "aces", dither: false } as const;
    const ordered = sortCustomPassesAtAnchor(mergedCustomPasses(pipeline), "after-tonemap").filter((pass) => pass.id.includes("s10chain"));
    expect(ordered.map((pass) => pass.id)).toEqual(["prd03.custom.s10chain.b", "prd03.custom.s10chain.a", "prd03.custom.s10chain.side"]);
    expect(ordered[2]).toMatchObject({ saveAs: ["s10chain:s"], swap: false, scale: 0.5, space: "display" });
    chain.setEnabled("b", false);
    expect(ordered.map((pass) => pass.enabled?.({} as never))).toEqual([false, true, true]);
    chain.dispose();
    expect(mergedCustomPasses(pipeline).filter((pass) => pass.id.includes("s10chain"))).toEqual([]);
  });
});

describe("pass chain fields and mask", () => {
  it("validates saveAs, source, reads, swap, scale and mask", () => {
    expect(validatedPostChainFields({ saveAs: "a", source: "b", reads: { u_x: "c" }, swap: false, scale: 0.25 })).toEqual({ saveAs: "a", source: "b", reads: { u_x: "c" }, swap: false, scale: 0.25 });
    expect(validatedPostChainFields({})).toEqual({});
    expect(() => validatedPostChainFields({ saveAs: "" })).toThrowError(/saveAs/);
    expect(() => validatedPostChainFields({ saveAs: [] })).toThrowError(/saveAs/);
    expect(() => validatedPostChainFields({ source: 3 as never })).toThrowError(/source/);
    expect(() => validatedPostChainFields({ reads: { "bad name": "a" } })).toThrowError(/reads entry/);
    expect(() => validatedPostChainFields({ swap: "no" as never })).toThrowError(/swap/);
    expect(() => validatedPostChainFields({ scale: 2 })).toThrowError(/scale/);
    expect(() => validatedPostChainFields({ scale: 0.01 })).toThrowError(/scale/);
    expect(() => validatedPostChainFields({ mask: {} })).toThrowError(/exactly one of texture or buffer/);
    expect(() => validatedPostChainFields({ mask: { buffer: "a", opacity: 2 } })).toThrowError(/opacity/);
    expect(() => validatedPostChainFields({ mask: { texture: {} as never } })).toThrowError(/live texture handle/);
  });

  it("lowers a mask into shader code that blends the pass output over its input", () => {
    const maskTexture = texture.data({ width: 1, height: 1, data: new Uint8Array(4) });
    const lowered = lowerPostPassMask(simple("m", { mask: { texture: maskTexture, invert: true, opacity: 0.5 }, uniforms: { u_k: 1 } }));
    expect(lowered.mask).toBeUndefined();
    expect(lowered.uniforms).toEqual({ u_k: 1, a3d_passMaskParams: [1, 0.5] });
    expect(lowered.textures).toEqual({ a3d_passMask: maskTexture });
    expect(lowered.fragment.glsl).toContain("void a3d_maskedMain()");
    expect(lowered.fragment.glsl).toContain("outColor = mix(texture(u_color, v_uv), outColor, clamp(a3d_m * a3d_passMaskParams.y, 0.0, 1.0));");
    // The lowered source is still one GLSL body that the WGSL generator accepts.
    expect(translatePostFragmentToWgsl(lowered.fragment.glsl).textures.map((entry) => entry.name)).toEqual(["u_color", "a3d_passMask"]);
    expect(lowerPostPassMask(simple("buffer", { mask: { buffer: "near" } })).reads).toEqual({ a3d_passMask: "near" });
    const plain = simple("plain");
    expect(lowerPostPassMask(plain)).toBe(plain);
    expect(() => lowerPostPassMask({ ...simple("w", { mask: { buffer: "a" } }), fragment: { glsl: COPY, wgsl: "@fragment fn f() {}" } })).toThrowError(/authored wgsl/);
  });
});

describe("saved buffers, target sizes and scratch retention", () => {
  it("resolves reads and source against the outputs saved so far, and names the first missing one", () => {
    const saved = new Map([["scene", 1], ["glow", 2]]);
    expect(resolvePostPassReads({ reads: { u_a: "scene", u_b: "glow" } }, saved)).toEqual({ buffers: [["u_a", 1], ["u_b", 2]] });
    expect(resolvePostPassReads({ source: "glow", reads: { u_a: "scene" } }, saved)).toEqual({ buffers: [["u_a", 1]], source: 2 });
    expect(resolvePostPassReads({ reads: { u_a: "scene", u_b: "nope" } }, saved)).toEqual({ missing: "nope" });
    expect(resolvePostPassReads({ source: "nope" }, saved)).toEqual({ missing: "nope" });
    expect(resolvePostPassReads({}, saved)).toEqual({ buffers: [] });
    expect(postPassSaveNames({ saveAs: "a" })).toEqual(["a"]);
    expect(postPassSaveNames({ saveAs: ["a", "b"] })).toEqual(["a", "b"]);
    expect(postPassSaveNames({})).toEqual([]);
    expect(postPassReadNames({ source: "s", reads: { u: "r" } })).toEqual(["s", "r"]);
  });

  it("keeps saved outputs per owner", () => {
    const a = {}, b = {};
    savedPostBuffers<number>(a).set("x", 1);
    expect(savedPostBuffers<number>(a).get("x")).toBe(1);
    expect(savedPostBuffers<number>(b).size).toBe(0);
  });

  it("sizes a pass from the frame size of its chain, not from a smaller input", () => {
    const owner = {};
    expect(postPassTargetSize(owner, 640, 360, undefined)).toEqual({ width: 640, height: 360 });
    expect(postPassTargetSize(owner, 640, 360, 0.5)).toEqual({ width: 320, height: 180 });
    // The next pass reads the half-size output and has no scale: it returns to the frame size.
    expect(postPassTargetSize(owner, 320, 180, undefined)).toEqual({ width: 640, height: 360 });
    expect(postPassTargetSize(owner, 320, 180, 0.001)).toEqual({ width: 40, height: 23 });
    expect(postPassTargetSize({}, 3, 3, 0.0625)).toEqual({ width: 1, height: 1 });
  });

  it("a retained scratch lease survives release and releaseExcept and is freed when the scope closes", () => {
    const released: string[] = [];
    const lease = (id: string): PostTargetLease => ({ target: { id } as unknown as RenderTarget, release: () => { released.push(id); } });
    const queue = [lease("saved"), lease("temp"), lease("again")];
    const scope = new PostScratchScope({ acquireLease: () => queue.shift()! } as unknown as PostResources);
    const saved = scope.acquire({ width: 1, height: 1, format: "rgba8", samples: 1, depth: false });
    const temp = scope.acquire({ width: 1, height: 1, format: "rgba8", samples: 1, depth: false });
    scope.retain(saved);
    scope.release(saved);
    scope.releaseExcept([]);
    expect(released).toEqual(["temp"]);
    expect(temp).toBeDefined();
    const again = scope.acquire({ width: 1, height: 1, format: "rgba8", samples: 1, depth: false });
    scope.retain(again);
    scope.unretain(again);
    scope.release(again);
    expect(released).toEqual(["temp", "again"]);
    scope.releaseAll();
    expect(released).toEqual(["temp", "again", "saved"]);
  });
});

/* The WebGPU custom-pass seam with a stand-in `this`, as in custom-pass-textures.test.ts. */
interface Seams {
  executeWebGPUCustomPass(this: unknown, pass: PostPassDescriptor, source: RenderTarget, token: undefined, frame: object): RenderTarget | null;
}
const seams = WebGPUDevice.prototype as unknown as Seams;
function standIn() {
  const draws: Array<{ label: string; views: readonly unknown[]; target: { id: string; width: number; height: number }; uniforms: Float32Array }> = [];
  const kept: unknown[] = [];
  const self = {
    device: { createShaderModule: () => ({}) },
    requireRenderTarget: (target: RenderTarget) => target,
    flushNativeRenderTargetClear: () => undefined,
    createRenderTarget: (options: { label: string; width: number; height: number; colorAttachments?: readonly { format: string }[] }) =>
      ({ id: options.label, width: options.width, height: options.height, nativeView: { view: options.label }, dispose: () => undefined,
        formats: options.colorAttachments?.map((entry) => entry.format),
        nativeExtraColors: (options.colorAttachments ?? []).slice(1).map((_entry, index) => ({ view: { attachment: index + 1 }, sampledView: { sampled: index + 1 } })) }) as unknown as RenderTarget,
    getNativeEffectTexture: () => ({ createView: () => ({}) }),
    runWebGPUFullscreenPass: (args: never) => { draws.push(args); }
  };
  const frame = { timeSeconds: 0, frameIndex: 0, blackboard: new Map(), keepTarget: (target: unknown) => { kept.push(target); } };
  return { self, draws, frame, kept };
}
const frameSource = () => ({ id: "frame", label: "frame", width: 64, height: 32, nativeView: { view: "frame" }, dispose: () => undefined }) as unknown as RenderTarget;
function descriptor(id: string, overrides: Partial<PostPassDescriptor>): PostPassDescriptor {
  const pass = { id: `test.chain.${id}`, owner: "prd03", flag: "A3D_QR_POST", space: "display", insertAt: "after-tonemap", inputs: ["color"], fragment: { glsl: COPY }, gpuOnly: true, ...overrides } as PostPassDescriptor;
  releases.push(registerPostPass(pass));
  return pass;
}

describe("WebGPU chain passes: saved buffers, side buffers, source and scale", () => {
  it("a swap:false pass draws into a kept side buffer and hands nothing on; a later pass samples it", () => {
    const { self, draws, frame, kept } = standIn();
    const side = descriptor("side", { saveAs: "side", swap: false });
    expect(seams.executeWebGPUCustomPass.call(self, side, frameSource(), undefined, frame)).toBeNull();
    expect(draws).toHaveLength(1);
    expect(kept).toEqual([draws[0]!.target]);
    const reader = descriptor("reader", { reads: { u_side: "side" }, fragment: { glsl: "uniform sampler2D u_side; void main() { outColor = texture(u_side, v_uv) + texture(u_color, v_uv); }" } });
    const out = seams.executeWebGPUCustomPass.call(self, reader, frameSource(), undefined, frame);
    expect(out).not.toBeNull();
    expect(draws[1]!.views).toEqual([{ view: "frame" }, { view: "a3d-webgpu-custom-test.chain.side" }]);
    // The saved output is a render target: its bit of the flip mask is set (uniform slot 0, lane 3).
    expect(draws[1]!.uniforms[3]).toBe(1);
  });

  it("source replaces the colour input with a saved output", () => {
    const { self, draws, frame } = standIn();
    seams.executeWebGPUCustomPass.call(self, descriptor("keep", { saveAs: ["a", "b"], swap: false }), frameSource(), undefined, frame);
    seams.executeWebGPUCustomPass.call(self, descriptor("from-b", { source: "b" }), frameSource(), undefined, frame);
    expect(draws[1]!.views).toEqual([{ view: "a3d-webgpu-custom-test.chain.keep" }]);
  });

  it("skips a pass that reads a buffer nothing saved this frame, and names the buffer", () => {
    const { self, draws, frame } = standIn();
    expect(seams.executeWebGPUCustomPass.call(self, descriptor("lost", { reads: { u_x: "nothing" } }), frameSource(), undefined, frame)).toBeNull();
    expect(seams.executeWebGPUCustomPass.call(self, descriptor("lost-source", { source: "nothing" }), frameSource(), undefined, frame)).toBeNull();
    expect(draws).toHaveLength(0);
    expect(postSkippedReasons()).toEqual([
      "POSTPROCESS_INPUT_UNAVAILABLE:test.chain.lost:buffer:nothing", "POSTPROCESS_INPUT_UNAVAILABLE:test.chain.lost-source:buffer:nothing"
    ]);
  });

  it("renders a scaled pass into a smaller target and tells the shader both sizes", () => {
    const { self, draws, frame } = standIn();
    const half = seams.executeWebGPUCustomPass.call(self, descriptor("half", { scale: 0.5 }), frameSource(), undefined, frame)!;
    expect([half.width, half.height]).toEqual([32, 16]);
    // Slot 0: 1 / input size. Slot 1: output size, which gl_FragCoord is measured against.
    expect(Array.from(draws[0]!.uniforms.slice(0, 2))).toEqual([1 / 64, 1 / 32]);
    expect(Array.from(draws[0]!.uniforms.slice(4, 6))).toEqual([32, 16]);
    const full = seams.executeWebGPUCustomPass.call(self, descriptor("full", {}), half, undefined, frame)!;
    expect([full.width, full.height]).toEqual([64, 32]);
  });
});

describe("passes with several colour outputs", () => {
  const MRT_GLSL = "layout(location = 1) out vec4 outB; layout(location = 2) out vec4 outC; void main() { outColor = vec4(1.0); outB = vec4(0.5); outC = vec4(0.25); }";

  it("resolves output formats from the pass's space unless an output names its own", () => {
    expect(postPassOutputs({ outputs: ["b", { name: "c", format: "rgba8" }, { name: "d" }] }, "rgba16f")).toEqual([
      { name: "b", format: "rgba16f" }, { name: "c", format: "rgba8" }, { name: "d", format: "rgba16f" }
    ]);
    expect(postPassOutputs({}, "rgba8")).toEqual([]);
  });

  it("counts the extra outputs a fragment declares, ignoring location 0 and comments", () => {
    expect(declaredExtraOutputs(MRT_GLSL)).toBe(2);
    expect(declaredExtraOutputs("layout(location = 0) out vec4 x; // layout(location = 1) out vec4 y;\n/* layout(location=2) out vec4 z; */ void main() {}")).toBe(0);
    expect(declaredExtraOutputs("layout( location=1 )out vec4 a; void main() {}")).toBe(1);
  });

  it("keeps one multi-attachment target per pass, replaces it when its size or formats change, and drops idle ones", () => {
    const created: Array<{ label: string; key: string; disposed: boolean }> = [];
    const device = { createRenderTarget: (descriptor: { label?: string; width: number; height: number; colorAttachments?: readonly { format: string }[] }) => {
      const target = { label: descriptor.label ?? "", key: `${descriptor.width}x${descriptor.height}:${descriptor.colorAttachments?.map((entry) => entry.format).join(",")}`, disposed: false, dispose() { this.disposed = true; } };
      created.push(target);
      return target as unknown as RenderTarget;
    } };
    const owner = {};
    const first = acquirePostPassOutputTarget(owner, device, "p", 64, 32, ["rgba8", "rgba16f"]);
    expect(acquirePostPassOutputTarget(owner, device, "p", 64, 32, ["rgba8", "rgba16f"])).toBe(first);
    expect(created.map((target) => target.key)).toEqual(["64x32:rgba8,rgba16f"]);
    const resized = acquirePostPassOutputTarget(owner, device, "p", 96, 48, ["rgba8", "rgba16f"]);
    expect(resized).not.toBe(first);
    expect(created[0]!.disposed).toBe(true);
    const reformatted = acquirePostPassOutputTarget(owner, device, "p", 96, 48, ["rgba8", "rgba8"]);
    expect(reformatted).not.toBe(resized);
    expect(created.map((target) => target.disposed)).toEqual([true, true, false]);
    // Another pass has its own target; one that stops running is dropped after the idle window.
    acquirePostPassOutputTarget(owner, device, "q", 8, 8, ["rgba8", "rgba8"]);
    for (let stage = 0; stage < 30; stage += 1) { trimPostPassOutputTargets(owner, 24); acquirePostPassOutputTarget(owner, device, "p", 96, 48, ["rgba8", "rgba8"]); }
    expect(created.map((target) => target.disposed)).toEqual([true, true, false, true]);
    disposePostPassOutputTargets(owner);
    expect(created.every((target) => target.disposed)).toBe(true);
  });

  it("WebGPU: draws every attachment in one pass, saves each output under its name and leaves the chain's colour alone", () => {
    const { self, draws, frame, kept } = standIn();
    const split = descriptor("mrt-split", { saveAs: "a", outputs: ["b", { name: "c", format: "rgba16f" }], fragment: { glsl: MRT_GLSL } });
    expect(seams.executeWebGPUCustomPass.call(self, split, frameSource(), undefined, frame)).toBeNull();
    expect(draws).toHaveLength(1);
    expect((draws[0] as unknown as { multipleOutputs?: boolean }).multipleOutputs).toBe(true);
    expect((draws[0]!.target as unknown as { formats: string[] }).formats).toEqual(["rgba8", "rgba8", "rgba16f"]);
    expect(String((draws[0] as unknown as { fragment: string }).fragment)).toContain("return A3dPassOutput(a3d_out0, a3d_out1, a3d_out2);");
    expect(kept).toEqual([draws[0]!.target]);
    const join = descriptor("mrt-join", { reads: { u_a: "a", u_b: "b", u_c: "c" },
      fragment: { glsl: "uniform sampler2D u_a; uniform sampler2D u_b; uniform sampler2D u_c; void main() { outColor = texture(u_a, v_uv) + texture(u_b, v_uv) + texture(u_c, v_uv); }" } });
    expect(seams.executeWebGPUCustomPass.call(self, join, frameSource(), undefined, frame)).not.toBeNull();
    // u_color is the untouched frame; then output 0 (the target's own view) and the two extra attachments.
    expect(draws[1]!.views).toEqual([{ view: "frame" }, { view: draws[0]!.target.id }, { sampled: 1 }, { sampled: 2 }]);
  });

  it("WebGPU: skips a pass whose fragment declares a different number of outputs than it lists", () => {
    const { self, draws, frame } = standIn();
    const bad = descriptor("mrt-bad", { saveAs: "a", outputs: ["b", "c", "d"], fragment: { glsl: MRT_GLSL } });
    expect(seams.executeWebGPUCustomPass.call(self, bad, frameSource(), undefined, frame)).toBeNull();
    expect(draws).toHaveLength(0);
    expect(postSkippedReasons()).toEqual(["POSTPROCESS_OUTPUTS_MISMATCH:test.chain.mrt-bad"]);
  });

  it("effects.shaderPass validates outputs, and a chain scopes their names", () => {
    expect(simple("m", { outputs: ["b", { name: "c", format: "rgba8" }] }).outputs).toEqual(["b", { name: "c", format: "rgba8" }]);
    expect(() => validatedPostChainFields({ outputs: [] })).toThrowError(/1 to 3/);
    expect(() => validatedPostChainFields({ outputs: ["a", "b", "c", "d"] })).toThrowError(/1 to 3/);
    expect(() => validatedPostChainFields({ outputs: ["a", "a"] })).toThrowError(/distinct names/);
    expect(() => validatedPostChainFields({ outputs: [{ name: "a", format: "rgba32f" as never }] })).toThrowError(/format/);
    expect(() => validatedPostChainFields({ outputs: ["a"], mask: { buffer: "m" } })).toThrowError(/cannot also have a mask/);
    const { live, add } = recorder();
    createPostChainHandle(createPostChain({ name: "fx", passes: [simple("split", { saveAs: "a", outputs: ["b", { name: "c", format: "rgba8" }] })] }), add);
    expect(live[0]).toMatchObject({ saveAs: ["fx:a"], outputs: ["fx:b", { name: "fx:c", format: "rgba8" }] });
  });

  it("a chain may end with a scaled multi-output pass: it never becomes the chain's colour", () => {
    const { live, add } = recorder();
    createPostChainHandle(createPostChain({ name: "fx", passes: [simple("a"), simple("split", { scale: 0.5, saveAs: "s", outputs: ["t"] })] }), add);
    expect(live).toHaveLength(2);
  });
});

describe("effects.pass library", () => {
  const image = () => texture.data({ width: 1, height: 1, data: new Uint8Array(4) });
  const every = (): AuraCustomPostPass[] => [
    effects.pass.copy(), effects.pass.save({ as: "s" }), effects.pass.texture({ texture: image() }), effects.pass.blend({ buffer: "s" }),
    effects.pass.blend({ texture: image(), mode: "screen" }), ...effects.pass.blur(), ...effects.pass.blur({ scale: 0.5, kernel: "triangle" }), effects.pass.hashBlur(),
    effects.pass.radialBlur(), effects.pass.sobel(), effects.pass.freiChen({ overlay: true }), effects.pass.rgbShift(), effects.pass.chromaticAberration(), effects.pass.sharpen(), effects.pass.greyscale(),
    effects.pass.sepia(), effects.pass.technicolor(), effects.pass.bleachBypass(), effects.pass.colorify({ color: "#33ff66" }), effects.pass.colorCorrection(),
    effects.pass.film(), effects.pass.mirror(), effects.pass.kaleidoscope(), effects.pass.crt(), effects.pass.lut({ texture: image() }),
    effects.pass.lut({ texture: image(), layout: "strip", size: 16 }), effects.pass.toneMap({ glsl: "vec3 toneMap(vec3 color) { return color / (1.0 + color); }" }),
    ...effects.pass.bloom({ levels: 3 }), ...effects.pass.convolutionBloom(), effects.pass.lensDirt({ texture: image(), light: "bloom.level0" }),
    effects.pass.normalFromHeight({ texture: image() }), effects.pass.sharpen({ mode: "adaptive" })
  ];

  it("every pass is GLSL the WGSL generator accepts, and declares each uniform it is given", () => {
    for (const pass of every()) {
      const translation = translatePostFragmentToWgsl(pass.fragment.glsl);
      const declared = new Set(translation.uniforms.map((uniform) => uniform.name));
      for (const key of Object.keys(pass.uniforms ?? {})) expect(declared.has(key), `${pass.name}: uniform ${key} is declared`).toBe(true);
      const samplers = new Set(translation.textures.map((entry) => entry.name));
      for (const key of [...Object.keys(pass.textures ?? {}), ...Object.keys(pass.reads ?? {})]) expect(samplers.has(key), `${pass.name}: sampler ${key} is read`).toBe(true);
      expect(pass.fragment.wgsl, `${pass.name}: one source for both back ends`).toBeUndefined();
    }
  });

  it("colour passes default to the display anchor and a custom tone map to linear HDR", () => {
    expect(effects.pass.sepia().insertAt).toBe("after-tonemap");
    expect(effects.pass.toneMap({ glsl: "vec3 toneMap(vec3 color) { return color; }" }).insertAt).toBe("before-tonemap");
    expect(() => effects.pass.toneMap({ glsl: "void main() {}" })).toThrowError(/toneMap/);
  });

  it("binds lens dirt to an explicit RGB light texture or named bloom resource (665)", () => {
    const dirt = image();
    const light = image();
    try {
      expect(effects.pass.lensDirt({ texture: dirt, light, intensity: 0.25 })).toMatchObject({
        textures: { u_dirt: dirt, u_light: light }, uniforms: { u_intensity: 0.25 }
      });
      const { live, add } = recorder();
      const passes = [...effects.pass.bloom({ levels: 1 }), effects.pass.lensDirt({ texture: dirt, light: "bloom.level0" })];
      createPostChainHandle(createPostChain({ name: "fx", passes }), add);
      expect(live.at(-1)?.reads).toEqual({ u_light: "fx:bloom.level0" });
      expect(() => effects.pass.lensDirt({ texture: dirt, light: "" })).toThrowError(/reads entry/);
    } finally {
      dirt.dispose();
      light.dispose();
    }
  });

  it("maps options onto uniforms", () => {
    expect(effects.pass.sepia({ amount: 0.4 }).uniforms).toMatchObject({ u_filter: 1, u_amount: 0.4 });
    expect(effects.pass.colorify({ color: [0.2, 1, 0.4] }).uniforms).toMatchObject({ u_filter: 4, u_tint: [0.2, 1, 0.4] });
    expect(effects.pass.freiChen({ overlay: true, color: "#ff0000", strength: 3 }).uniforms).toMatchObject({ u_operator: 1, u_overlay: 1, u_edgeColor: [1, 0, 0], u_strength: 3 });
    expect(effects.pass.colorCorrection({ slope: [1.5, 1, 0.5], hue: 1, contrast: 0.2 }).uniforms).toMatchObject({ u_slope: [1.5, 1, 0.5], u_offset: [0, 0, 0], u_hue: 1, u_contrast: 0.2, u_saturation: 1 });
    expect(effects.pass.blend({ buffer: "b", mode: "difference", amount: 0.5, opacity: 0.25 })).toMatchObject({ uniforms: { u_mode: 4, u_amount: 0.5, u_opacity: 0.25 }, reads: { u_other: "b" } });
    expect(effects.pass.chromaticAberration({ strength: 0.02, center: [0.25, 0.75], scale: 1.1 }).uniforms).toEqual({ u_center: [0.25, 0.75], u_strength: 0.02, u_scale: 1.1 });
    expect(effects.pass.radialBlur({ decay: 0.9, exposure: 1.5 }).uniforms).toMatchObject({ u_decay: 0.9, u_exposure: 1.5, u_samples: 16 });
    expect(effects.pass.mirror({ side: "bottom" }).uniforms).toEqual({ u_side: 3 });
    expect(effects.pass.film({ grayscale: true, animate: false }).uniforms).toMatchObject({ u_grayscale: 1, u_animate: 0 });
  });

  it("binds the source and validates normal-from-height sampling options", () => {
    const height = image();
    try {
      expect(effects.pass.normalFromHeight({ texture: height })).toMatchObject({
        textures: { u_height: height }, uniforms: { u_step: [0, 0], u_scale: [20, 20], u_ySign: 1, u_repeat: 0 }
      });
      expect(effects.pass.normalFromHeight({
        texture: height, scale: [2, 3], texelSize: [0.25, 0.5], handedness: "y-down", border: "repeat"
      }).uniforms).toEqual({ u_step: [0.25, 0.5], u_scale: [2, 3], u_ySign: -1, u_repeat: 1 });
      expect(() => effects.pass.normalFromHeight({ texture: height, texelSize: [0, 1] })).toThrowError(/texelSize/);
      expect(() => effects.pass.normalFromHeight({ texture: height, scale: Infinity })).toThrowError(/scale/);
    } finally { height.dispose(); }
  });

  it("keeps unsharp and adaptive sharpening independent", () => {
    expect(effects.pass.sharpen().uniforms).toEqual({ u_strength: 0.5 });
    expect(effects.pass.sharpen({ mode: "adaptive" }).uniforms).toEqual({ u_sharpness: 0.2 });
    expect(() => effects.pass.sharpen({ mode: "adaptive", sharpness: 2.01 })).toThrowError(/sharpness/);
    const center = [76, 76, 76, 255];
    const ring = [[68, 68, 68, 255], [90, 90, 90, 255], center, center];
    expect(referenceRcas(center, ring, 0.2).rgb[0]).toBeCloseTo(73.178, 2);
    expect(referenceRcas(center, ring, 2)).toEqual({ rgb: [76, 76, 76], lobe: 0 });
    expect(referenceRcas(center, Array.from({ length: 4 }, () => [255, 0, 255, 0]), 0).rgb).toEqual([76, 76, 76]);
  });

  it("opts in to three.js r187 linear vibrance without changing the default display anchor (668)", () => {
    expect(effects.pass.colorCorrection().uniforms).toHaveProperty("u_vibrance", 0);
    expect(effects.pass.colorCorrection().insertAt).toBe("after-tonemap");
    expect(effects.pass.colorCorrection({ vibrance: 0.75 })).toMatchObject({
      insertAt: "before-tonemap", uniforms: { u_vibrance: 0.75 }
    });
    expect(() => effects.pass.colorCorrection({ vibrance: 1.01 })).toThrowError(/vibrance/);
    const wholeBytes = (amount: number) => vibranceSwatches.map(swatch => referenceVibranceBytes(swatch, amount).map(Math.round));
    expect(wholeBytes(0)).toEqual(vibranceSwatches);
    expect(wholeBytes(0.5)).toEqual([[128, 128, 128], [153, 125, 125], [230, 0, 0]]);
    expect(wholeBytes(1)).toEqual([[128, 128, 128], [153, 122, 122], [230, 0, 0]]);
  });

  it("selects blend alpha handling without changing the default", () => {
    expect(effects.pass.blend({ buffer: "b" }).uniforms?.u_alphaMode).toBe(0);
    expect(effects.pass.blend({ buffer: "b", alphaMode: "straight-rgba" }).uniforms?.u_alphaMode).toBe(1);
    expect(effects.pass.blend({ texture: image(), alphaMode: "associated-alpha" }).uniforms?.u_alphaMode).toBe(2);
  });

  it("blur is a horizontal then a vertical step, plus a full-size copy when scaled", () => {
    const [h, v] = effects.pass.blur({ radius: 5, kernel: "box", name: "soft" });
    expect([h!.name, v!.name]).toEqual(["soft-h", "soft-v"]);
    expect([h!.uniforms, v!.uniforms]).toEqual([{ u_direction: [1, 0], u_radius: 5, u_kernel: 1 }, { u_direction: [0, 1], u_radius: 5, u_kernel: 1 }]);
    const scaled = effects.pass.blur({ scale: 0.25 });
    expect(scaled.map((pass) => [pass.name, pass.scale])).toEqual([["blur-h", 0.25], ["blur-v", 0.25], ["blur-up", undefined]]);
  });

  it("bloom is bright extract, two blur steps per level in side buffers, then a composite reading every level", () => {
    const passes = effects.pass.bloom({ levels: 2, radius: 4, intensity: 1.5, name: "glow" });
    expect(passes.map((pass) => pass.name)).toEqual(["glow-bright", "glow-h0", "glow-v0", "glow-h1", "glow-v1", "glow-composite"]);
    expect(passes.slice(0, 5).map((pass) => [pass.swap, pass.scale])).toEqual([[false, 0.5], [false, 0.5], [false, 0.5], [false, 0.25], [false, 0.25]]);
    expect(passes.map((pass) => pass.source)).toEqual([undefined, "glow.bright", "glow.h0", "glow.level0", "glow.h1", undefined]);
    expect(passes[5]).toMatchObject({ reads: { u_bloom0: "glow.level0", u_bloom1: "glow.level1" }, uniforms: { u_intensity: 1.5 } });
    expect(passes[5]!.swap).toBeUndefined();
  });

  it("rejects out-of-range and malformed options", () => {
    expect(() => effects.pass.blur({ radius: 99 })).toThrowError(/blur radius/);
    expect(() => effects.pass.blur({ kernel: "cubic" as never })).toThrowError(/kernel/);
    expect(() => effects.pass.blend({})).toThrowError(/exactly one of texture or buffer/);
    expect(() => effects.pass.blend({ buffer: "a", mode: "burn" as never })).toThrowError(/mode/);
    expect(() => effects.pass.texture({ texture: "x.png" as never })).toThrowError(/live texture handle/);
    expect(() => effects.pass.lut({ texture: image(), layout: "strip", size: 2.5 })).toThrowError(/integer/);
    expect(() => effects.pass.bloom({ levels: 5 })).toThrowError(/levels/);
    expect(() => effects.pass.colorify({ color: 5 as never })).toThrowError(/color/);
    expect(() => effects.pass.mirror({ side: "middle" as never })).toThrowError(/side/);
    expect(() => effects.pass.save({ as: "has space" })).toThrowError(/saveAs/);
  });

  it("convolution bloom uses two Gaussian draws and one full-size additive combine (663)", () => {
    const passes = effects.pass.convolutionBloom({ radius: 3, sigma: 1.25, scale: 0.5, intensity: 2 });
    expect(passes).toHaveLength(3);
    expect(passes[0]).toMatchObject({ scale: 0.5, swap: false, saveAs: "convolution-bloom.h", uniforms: { u_direction: [2, 0], u_radius: 3, u_sigma: 1.25 } });
    expect(passes[1]).toMatchObject({ scale: 0.5, swap: false, source: "convolution-bloom.h", saveAs: "convolution-bloom.v", uniforms: { u_direction: [0, 1], u_radius: 3, u_sigma: 1.25 } });
    expect(passes[2]).toMatchObject({ reads: { u_bloom0: "convolution-bloom.v" }, uniforms: { u_intensity: 2 } });
    expect(passes[2]!.scale).toBeUndefined();
    expect(() => effects.pass.convolutionBloom({ sigma: 0 })).toThrowError(/sigma/);
    expect(() => effects.pass.convolutionBloom({ radius: 1.5 })).toThrowError(/integer/);
  });
});
