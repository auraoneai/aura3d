/**
 * A short-lived point light (VFX flash) changes the forward light bucket keyed into every lit generated program.
 * While those new variants compile (async KHR_parallel_shader_compile / WebGPU pipelines, or beyond the T0-06
 * per-frame sync bound), the forward pass must keep drawing lit meshes with their last ready program instead of
 * skipping them (Duneglide turbo "empty world", Diamond one-frame black outfield, Hoops white flash).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DirectionalLight, PointLight, identityMat4 } from "@aura3d/scene";
import "../../../packages/rendering/src/lanes/prd01";
import { ForwardPass, type RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { applyMaterialOpacityState, setMaterialOpacityState } from "../../../packages/rendering/src/forward/OpacityState";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { Renderer, type RendererPostProcessOptions } from "../../../packages/rendering/src/Renderer";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { collectLight } from "../../../packages/rendering/src/LightCollector";
import { MockRenderDevice, type RenderShaderProgram, type ShaderSources } from "../../../packages/rendering/src/RenderDevice";
import type { DeviceProbe } from "../../../packages/rendering/src/contracts/device";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { rendererProgramCachePeek } from "../../../packages/rendering/src/renderer/qrSubFlags";
import { markPostV2Presented, markTaaHistoryWritten } from "../../../packages/rendering/src/renderer/postSkipped";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";

const V2 = resolveQrFlags({ env: { A3D_QR_CORE: "v2" } });
const DIRECT = resolveQrFlags({ env: { A3D_QR_CORE: "v2", A3D_QR_CORE_OUTPUT: "off" } });
const OFF = resolveQrFlags({ env: {} });

/** A device with parallel compile whose async compiles can be held open (like a slow driver). */
class ParallelCompileDevice extends MockRenderDevice {
  hold = false;
  private readonly held: (() => void)[] = [];
  readonly probe = { backend: "webgl2", parallelShaderCompile: true } as unknown as DeviceProbe;
  compileAsync(sources: ShaderSources): Promise<RenderShaderProgram> {
    if (!this.hold) return Promise.resolve(this.createShaderProgram(sources));
    return new Promise((resolve, reject) => {
      this.held.push(() => { try { resolve(this.createShaderProgram(sources)); } catch (error) { reject(error); } });
    });
  }
  release(): void { for (const done of this.held.splice(0)) done(); }
}

/** A change with no ready sibling program: unlike a light that arrives, fog needs its own variant before anything can draw. */
const FOG = { mode: "linear", color: [0.5, 0.6, 0.7], near: 1, far: 40, density: 0 } as const;

const flush = async (): Promise<void> => { for (let i = 0; i < 4; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0)); };

function frame(device: ParallelCompileDevice, items: readonly RenderItem[], lights: ReturnType<typeof collectLight>[]): number {
  rendererProgramCachePeek(device, V2)?.beginFrame?.();
  device.beginFrame(16, 16);
  const before = device.drawCommands.length;
  new ForwardPass({ items, lights, cameraPosition: [0, 2, 6] }).execute({ device, width: 16, height: 16 });
  const drawn = device.drawCommands.length - before;
  device.endFrame();
  return drawn;
}

afterEach(() => setRendererQrFlags(OFF));

describe("transient light program fallback", () => {
  const lit = (): { items: RenderItem[]; sun: ReturnType<typeof collectLight>; flash: ReturnType<typeof collectLight>; flash2: ReturnType<typeof collectLight> } => {
    const items: RenderItem[] = [
      { label: "ground", geometry: Geometry.box(), material: new PBRMaterial({ name: "ground", baseColor: [0.6, 0.5, 0.3, 1] }) },
      { label: "kart", geometry: Geometry.box(), material: new PBRMaterial({ name: "kart", baseColor: [0.8, 0.1, 0.1, 1], metallic: 0.4 }) }
    ];
    const sunLight = new DirectionalLight("sun");
    sunLight.transform.updateWorld(undefined, true);
    const point = (name: string) => {
      const light = new PointLight(name);
      light.range = 6;
      light.transform.updateWorld(undefined, true);
      return collectLight(light);
    };
    return { items, sun: collectLight(sunLight), flash: point("turbo-flash"), flash2: point("ring-flash") };
  };

  it("a light leaving keeps every lit mesh drawn with the ready larger-bound variant while the new one compiles", async () => {
    setRendererQrFlags(V2);
    const device = new ParallelCompileDevice();
    const { items, sun, flash } = lit();
    // Only the flash variant is warm (the scene started mid-flash).
    frame(device, items, [sun, flash]);
    await flush();
    const steady = frame(device, items, [sun, flash]);
    expect(steady).toBe(items.length);
    // The flash ends: the sun-only variants compile behind a held driver, the 2-light program stands in.
    device.hold = true;
    expect(frame(device, items, [sun])).toBe(steady);
    expect(rendererProgramCachePeek(device, V2)?.stats().pending ?? 0).toBeGreaterThan(0);
    device.hold = false;
    device.release();
    await flush();
    expect(frame(device, items, [sun])).toBe(steady);
    device.dispose();
  });

  it("a light arriving keeps every lit mesh drawn with the lights it had until its variant is ready", async () => {
    setRendererQrFlags(V2);
    const device = new ParallelCompileDevice();
    const { items, sun, flash, flash2 } = lit();
    frame(device, items, [sun]);
    await flush();
    const steady = frame(device, items, [sun]);
    expect(steady).toBe(items.length);
    // No ready variant can hold 2 lights (WebGPU rejects the packet), so the sun alone is packed. The flash comes first in
    // the light list: the light that is dropped must be the new one, not the last one.
    device.hold = true;
    for (let i = 0; i < 3; i += 1) {
      expect(frame(device, items, [flash, sun])).toBe(steady);
      for (const command of device.drawCommands.slice(-steady)) {
        expect(command.uniforms?.get("u_lightCount")).toBe(1);
        expect((command.uniforms?.get("u_lightData") as Float32Array)[11]).toBe(0); // directional
      }
    }
    device.hold = false;
    device.release();
    await flush();
    expect(frame(device, items, [flash, sun])).toBe(steady);
    expect(device.drawCommands.at(-1)?.uniforms?.get("u_lightCount")).toBe(2);
    // Warm a 3-light variant (what games do for VFX lights); dropping back to 2 lights while the 2-light variant is
    // evicted/pending borrows the warmed larger one.
    frame(device, items, [sun, flash, flash2]);
    await flush();
    expect(frame(device, items, [sun, flash, flash2])).toBe(steady);
    device.dispose();
  });

  it("a light arriving in an unlit-by-lights scene, or with a new light kind, keeps the meshes drawn", async () => {
    setRendererQrFlags(V2);
    const device = new ParallelCompileDevice();
    const { items, sun, flash } = lit();
    frame(device, items, []);
    await flush();
    expect(frame(device, items, [])).toBe(items.length);
    device.hold = true;
    expect(frame(device, items, [flash])).toBe(items.length);
    const area = { ...flash, kind: "rect-area" as const, width: 1, height: 1, areaShape: "disc" as const };
    expect(frame(device, items, [area])).toBe(items.length);
    expect(frame(device, items, [sun, area])).toBe(items.length);
    device.release();
    await flush();
    device.dispose();
  });

  it("a renderer frame with an arriving light is drawn and presented, and item hooks run once", async () => {
    const device = new ParallelCompileDevice();
    const renderer = new Renderer(device, {
      backend: "mock", width: 16, height: 16, qrFlags: DIRECT, shaderLibrary: createDefaultShaderLibrary()
    }, new TemporalHistory());
    const { items, sun, flash } = lit();
    const before = vi.fn(), after = vi.fn();
    const renderItems = items.map(item => ({ ...item, onBeforeRender: before, onAfterRender: after }));
    try {
      await renderer.precompile({ renderItems, collectedLights: [sun] });
      expect(renderer.render({ renderItems, collectedLights: [sun] }).drawCalls).toBe(2);
      device.hold = true;
      const arrival = renderer.render({ renderItems, collectedLights: [sun, flash] });
      expect(arrival.pendingProgramDraws).toBeUndefined();
      expect(arrival.drawCalls).toBe(2);
      expect(before).toHaveBeenCalledTimes(4);
      expect(after).toHaveBeenCalledTimes(4);
    } finally {
      device.release();
      renderer.dispose();
      for (const item of items) { item.geometry.dispose(); (item.material as PBRMaterial).dispose(); }
    }
  });

  it("a material that starts to fade keeps its opaque look until its blended program is ready", async () => {
    setRendererQrFlags(V2);
    const device = new ParallelCompileDevice();
    const { items, sun } = lit();
    const kart = items[1]!.material as PBRMaterial;
    setMaterialOpacityState(kart, (opacity) => ({ blend: opacity < 1, depthWrite: opacity >= 1 }));
    frame(device, items, [sun]);
    await flush();
    frame(device, items, [sun]);
    const kartState = () => device.drawCommands.at(-1)!.renderState!;
    device.hold = true;
    expect(applyMaterialOpacityState(kart, 0.5)).toBe(true);
    expect(applyMaterialOpacityState(kart, 0.4)).toBe(false);
    for (let i = 0; i < 2; i += 1) {
      expect(frame(device, items, [sun])).toBe(2);
      expect(kartState()).toMatchObject({ blend: false, depthWrite: true });
      expect(kart.renderState).toMatchObject({ blend: true, depthWrite: false });
    }
    device.hold = false;
    device.release();
    await flush();
    expect(frame(device, items, [sun])).toBe(2);
    expect(kartState()).toMatchObject({ blend: true, depthWrite: false });
    expect(applyMaterialOpacityState(kart, 1)).toBe(true);
    expect(frame(device, items, [sun])).toBe(2);
    expect(kartState()).toMatchObject({ blend: false, depthWrite: true });
    device.dispose();
  });

  it("reports the program and affected draws when an authored frame misses a light variant", async () => {
    const device = new ParallelCompileDevice();
    const renderer = new Renderer(device, {
      backend: "mock", width: 16, height: 16, qrFlags: V2, shaderLibrary: createDefaultShaderLibrary()
    }, new TemporalHistory());
    const { items, sun, flash } = lit();
    const renderItems = items.map(item => ({ ...item, diagnosticNodeId: `fixture-${item.label}` }));
    const steady = { renderItems, collectedLights: [sun] };
    const changed = { renderItems, collectedLights: [sun, flash], environmentFog: FOG };
    try {
      await renderer.precompile(steady);
      expect(renderer.render(steady).pendingProgramDraws).toBeUndefined();
      device.hold = true;
      const missed = renderer.render(changed).pendingProgramDraws;
      expect(missed).toMatchObject({
        count: 2,
        draws: [
          { programKey: expect.any(String), nodeId: "fixture-ground", pass: expect.any(String) },
          { programKey: expect.any(String), nodeId: "fixture-kart", pass: expect.any(String) }
        ]
      });
      device.hold = false;
      device.release();
      await flush();
      expect(renderer.render(changed).pendingProgramDraws).toBeUndefined();
      expect(missed?.count).toBe(2);
    } finally {
      device.release();
      renderer.dispose();
      for (const item of items) {
        item.geometry.dispose();
        (item.material as PBRMaterial).dispose();
      }
    }
  });

  it.each(["render", "renderAsync"] as const)("%s keeps the previous direct canvas until required programs are ready", async mode => {
    const device = new ParallelCompileDevice();
    const renderer = new Renderer(device, {
      backend: "mock", width: 16, height: 16, qrFlags: DIRECT, shaderLibrary: createDefaultShaderLibrary()
    }, new TemporalHistory());
    const { items, sun, flash } = lit();
    const beforeDraw = vi.fn();
    const renderItems = items.map(item => ({ ...item, onBeforeRender: beforeDraw, diagnosticNodeId: `fixture-${item.label}` }));
    const steady = { renderItems, collectedLights: [sun] };
    const changed = { renderItems, collectedLights: [sun, flash], environmentFog: FOG };
    const clear = vi.spyOn(device, "clear");
    const submitted = vi.spyOn(renderer as unknown as { markFrameSubmitted(): void }, "markFrameSubmitted");
    try {
      await renderer.precompile(steady);
      expect((await renderer[mode](steady)).drawCalls).toBe(2);
      expect(clear).toHaveBeenCalledTimes(1);
      expect(submitted).toHaveBeenCalledTimes(1);
      expect(beforeDraw).toHaveBeenCalledTimes(2);

      const warm = vi.spyOn(rendererProgramCachePeek(device, DIRECT)!, "precompile");
      device.hold = true;
      const held = await renderer[mode](changed);
      if (mode === "render") expect(warm).not.toHaveBeenCalled();
      expect(held.drawCalls).toBe(0);
      expect(held.pendingProgramDraws).toMatchObject({
        count: 2, presentationHeld: true,
        draws: [
          { programKey: expect.any(String), nodeId: "fixture-ground", viewId: "single" },
          { programKey: expect.any(String), nodeId: "fixture-kart", viewId: "single" }
        ]
      });
      expect(clear).toHaveBeenCalledTimes(1);
      expect(submitted).toHaveBeenCalledTimes(1);
      expect(beforeDraw).toHaveBeenCalledTimes(2);

      const empty = await renderer[mode]({ renderItems: [], collectedLights: [sun, flash] });
      expect(empty.pendingProgramDraws).toBeUndefined();
      expect(empty.drawCalls).toBe(0);
      expect(clear).toHaveBeenCalledTimes(2);
      expect(submitted).toHaveBeenCalledTimes(2);

      device.hold = false;
      device.release();
      await flush();
      const ready = await renderer[mode](changed);
      expect(ready.pendingProgramDraws).toBeUndefined();
      expect(ready.drawCalls).toBe(2);
      expect(clear).toHaveBeenCalledTimes(3);
      expect(submitted).toHaveBeenCalledTimes(3);
      expect(beforeDraw).toHaveBeenCalledTimes(4);
    } finally {
      device.release();
      renderer.dispose();
      for (const item of items) {
        item.geometry.dispose();
        (item.material as PBRMaterial).dispose();
      }
    }
  });

  it("leaves the previous multiview destination untouched until every view can draw", async () => {
    const device = new ParallelCompileDevice();
    const history = new TemporalHistory();
    const renderer = new Renderer(device, {
      backend: "mock", width: 16, height: 16, qrFlags: V2, shaderLibrary: createDefaultShaderLibrary()
    }, history);
    renderer.device.presentLdrPostprocess = () => undefined;
    const commit = vi.spyOn(history, "commit");
    const prepare = vi.spyOn(history, "prepare");
    const post = vi.spyOn(renderer as unknown as { executePostprocess(options: RendererPostProcessOptions): void },
      "executePostprocess").mockImplementation(options => {
      const frame = options.postFrameContext!;
      markTaaHistoryWritten(frame.scopeId, frame.viewId, frame.frameId);
      markPostV2Presented(frame.scopeId, frame.viewId, frame.frameId);
    });
    const { items, sun, flash } = lit();
    const target = device.createRenderTarget({ width: 16, height: 16 });
    const camera = { viewProjectionMatrix: identityMat4() };
    const views = [
      { id: "left", camera, viewport: { x: 0, y: 0, width: 8, height: 16 } },
      { id: "right", camera, viewport: { x: 8, y: 0, width: 8, height: 16 } }
    ];
    const clear = device.clear.bind(device);
    const destinationCleared = vi.fn();
    vi.spyOn(device, "clear").mockImplementation(color => {
      if (device.getRenderTarget() === target) destinationCleared();
      clear(color);
    });
    const postprocess: RendererPostProcessOptions = { execution: "auto", toneMapping: { operator: "linear" }, temporal: { sceneKey: "transient-lights" }, taa: { blend: .9 } };
    const steady = { target, views, source: { renderItems: items, collectedLights: [sun], postprocess } };
    const changed = { ...steady, source: { ...steady.source, collectedLights: [sun, flash], environmentFog: FOG } };
    try {
      await renderer.precompile(steady);
      expect(renderer.render(steady).pendingProgramDraws).toBeUndefined();
      expect(destinationCleared).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledTimes(2);
      expect(commit).toHaveBeenCalledTimes(2);
      device.hold = true;
      const result = renderer.render(changed);
      expect(result.pendingProgramDraws).toMatchObject({ count: 4, presentationHeld: true });
      expect(result.pendingProgramDraws?.draws.map(draw => draw.viewId)).toEqual(["left", "left", "right", "right"]);
      expect(destinationCleared).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledTimes(2);
      expect(commit).toHaveBeenCalledTimes(2);
      device.hold = false;
      device.release();
      await flush();
      expect(renderer.render(changed).pendingProgramDraws).toBeUndefined();
      expect(destinationCleared).toHaveBeenCalledTimes(2);
      expect(post).toHaveBeenCalledTimes(4);
      expect(commit).toHaveBeenCalledTimes(4);
      expect(prepare.mock.results.at(-1)?.value.history).toBe(prepare.mock.results[1]?.value.historyOutput);

      const { host } = renderer as unknown as { host: import("../../../packages/rendering/src/renderer/RendererHost").RendererHost };
      const historyWrite = { commit: vi.fn(), abort: vi.fn() };
      post.mockImplementation(() => { host.deferViewPostHistory?.(historyWrite); });
      const state = renderer as unknown as {
        readonly activeTemporalReportId: string;
        recordPendingProgramDraw(draw: import("../../../packages/rendering/src/RenderDevice").PendingProgramDraw): void;
      };
      const rightMiss = {
        ...steady,
        source: { ...steady.source, renderItems: items.map((item, index) => index === 0 ? {
          ...item,
          onBeforeRender: () => {
            if (state.activeTemporalReportId === "right") {
              state.recordPendingProgramDraw({ programKey: "right-program", pass: "forward", material: "right-material" });
            }
          }
        } : item)
        }
      };
      device.hold = true;
      expect(renderer.render(rightMiss).pendingProgramDraws).toMatchObject({
        count: 1, presentationHeld: true, draws: [{ viewId: "right" }]
      });
      expect(historyWrite.commit).not.toHaveBeenCalled();
      expect(historyWrite.abort).toHaveBeenCalledTimes(1);
      expect(destinationCleared).toHaveBeenCalledTimes(2);
    } finally {
      device.release();
      renderer.dispose();
      target.dispose();
      for (const item of items) {
        item.geometry.dispose();
        (item.material as PBRMaterial).dispose();
      }
    }
  });

  it("presents a complete pass to a separate target after a miss in the same authored frame", async () => {
    const device = new ParallelCompileDevice();
    const renderer = new Renderer(device, {
      backend: "mock", width: 16, height: 16, qrFlags: V2, shaderLibrary: createDefaultShaderLibrary()
    }, new TemporalHistory());
    const post = vi.spyOn(renderer as unknown as {
      executePostprocess(options: RendererPostProcessOptions, ownedTargets: unknown[], outputTarget: unknown): void;
    }, "executePostprocess").mockImplementation(() => {});
    const { items, sun, flash } = lit();
    const heldTarget = device.createRenderTarget({ width: 16, height: 16 });
    const readyTarget = device.createRenderTarget({ width: 16, height: 16 });
    const postprocess: RendererPostProcessOptions = { execution: "auto", toneMapping: { operator: "linear" } };
    const steady = { renderItems: items, collectedLights: [sun], postprocess };
    const changed = { ...steady, collectedLights: [sun, flash], environmentFog: FOG };
    try {
      await renderer.precompile(steady);
      device.hold = true;
      expect(renderer.render({ source: changed, target: heldTarget, frameId: 1 }).pendingProgramDraws)
        .toMatchObject({ count: 2, presentationHeld: true });
      expect(post).not.toHaveBeenCalled();
      renderer.render({ source: steady, target: readyTarget, frameId: 1 });
      expect(post).toHaveBeenCalledExactlyOnceWith(expect.any(Object), expect.any(Array), readyTarget);
      renderer.finishTemporalFrame(1);
    } finally {
      device.release();
      renderer.dispose();
      heldTarget.dispose();
      readyTarget.dispose();
      for (const item of items) {
        item.geometry.dispose();
        (item.material as PBRMaterial).dispose();
      }
    }
  });

  it("a material with no ready sibling still waits for its first program (no wrong-variant draw)", async () => {
    setRendererQrFlags(V2);
    const device = new ParallelCompileDevice();
    device.hold = true;
    const items: RenderItem[] = [{ label: "first", geometry: Geometry.box(), material: new PBRMaterial({ name: "first" }) }];
    const sunLight = new DirectionalLight("sun");
    sunLight.transform.updateWorld(undefined, true);
    const sun = collectLight(sunLight);
    expect(frame(device, items, [sun])).toBe(0);
    device.hold = false;
    device.release();
    await flush();
    expect(frame(device, items, [sun])).toBe(1);
    device.dispose();
  });

  it("keeps drawing when both point-light buckets compile for the full direct-light packet", async () => {
    setRendererQrFlags(V2);
    const device = new ParallelCompileDevice();
    const { items, sun } = lit();
    const points = Array.from({ length: 7 }, (_, i) => {
      const light = new PointLight(`flash-${i}`);
      light.transform.updateWorld(undefined, true);
      return collectLight(light);
    });
    const warmLights = [sun, ...points.slice(0, 4)];
    frame(device, items, warmLights);
    await flush();
    expect(frame(device, items, warmLights)).toBe(items.length);

    device.hold = true;
    expect(frame(device, items, [sun, ...points])).toBe(items.length);
    expect(rendererProgramCachePeek(device, V2)?.stats().pending ?? 0).toBeGreaterThan(0);
    device.release();
    await flush();
    expect(frame(device, items, [sun, ...points])).toBe(items.length);
    device.dispose();
  });
});
