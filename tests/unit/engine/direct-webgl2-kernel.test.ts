import { describe, expect, it, vi } from "vitest";
import { camera } from "../../../packages/engine/src/agent-api/nodes/camera.js";
import { environments } from "../../../packages/engine/src/agent-api/nodes/environments.composite.js";
import { lights } from "../../../packages/engine/src/agent-api/nodes/lights.js";
import { material } from "../../../packages/engine/src/agent-api/nodes/material.js";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives.js";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene.js";
import {
  createDirectWebGL2Kernel,
  isMinimalDirectWebGL2Scene,
  normalizeMinimalSnapshot
} from "../../../packages/engine/src/agent-api/app/directWebGL2Kernel.js";
import { createAuraApp } from "../../../packages/engine/src/agent-api/app/createAuraApp.js";
import {
  defaultProbeLoader,
  getEmbeddedEnvironmentLoader,
  hasEmbeddedEnvironmentLoader,
  registerEmbeddedEnvironmentLoader,
  unregisterEmbeddedEnvironmentLoader
} from "../../../packages/rendering/src/environment/EnvironmentCache.js";
import { assertCubeDownloadGate, summarizeCubeDownload } from "../../../tools/packed-consumer-check/r187-esbuild.js";
import type { AuraCreateAppOptions, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types.js";

function createMockWebGL2Context() {
  const counts = {
    framebuffers: 0,
    renderbuffers: 0,
    programs: 0,
    shaders: 0,
    vertexShaders: 0,
    fragmentShaders: 0,
    vaos: 0,
    buffers: 0,
    draws: 0,
    deletedPrograms: 0,
    deletedShaders: 0,
    detachedShaders: 0,
    deletedVaos: 0,
    deletedBuffers: 0
  };
  const uniformMatrices: Float32Array[] = [];
  const uniformColors: [number, number, number, number][] = [];

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    TRIANGLES: 0x0004,
    DEPTH_TEST: 0x0b71,
    LEQUAL: 0x0203,
    CULL_FACE: 0x0b44,
    BACK: 0x0405,
    FRONT: 0x0404,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,

    createFramebuffer: vi.fn(() => { counts.framebuffers += 1; return { id: counts.framebuffers }; }),
    createRenderbuffer: vi.fn(() => { counts.renderbuffers += 1; return { id: counts.renderbuffers }; }),
    createProgram: vi.fn(() => { counts.programs += 1; return { id: counts.programs }; }),
    createShader: vi.fn((type: number) => {
      counts.shaders += 1;
      if (type === 0x8b31) counts.vertexShaders += 1;
      if (type === 0x8b30) counts.fragmentShaders += 1;
      return { type, id: counts.shaders };
    }),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ""),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ""),
    getUniformLocation: vi.fn((_prog: unknown, name: string) => ({ name })),
    createVertexArray: vi.fn(() => { counts.vaos += 1; return { id: counts.vaos }; }),
    bindVertexArray: vi.fn(),
    createBuffer: vi.fn(() => { counts.buffers += 1; return { id: counts.buffers }; }),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    viewport: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    depthFunc: vi.fn(),
    cullFace: vi.fn(),
    useProgram: vi.fn(),
    uniformMatrix4fv: vi.fn((_loc: unknown, _transpose: boolean, data: Float32Array) => {
      uniformMatrices.push(new Float32Array(data));
    }),
    uniform4f: vi.fn((_loc: unknown, r: number, g: number, b: number, a: number) => {
      uniformColors.push([r, g, b, a]);
    }),
    drawElements: vi.fn(() => { counts.draws += 1; }),
    deleteVertexArray: vi.fn(() => { counts.deletedVaos += 1; }),
    deleteBuffer: vi.fn(() => { counts.deletedBuffers += 1; }),
    detachShader: vi.fn(() => { counts.detachedShaders += 1; }),
    deleteShader: vi.fn(() => { counts.deletedShaders += 1; }),
    deleteProgram: vi.fn(() => { counts.deletedPrograms += 1; })
  };

  const listeners = new Map<string, Set<(e: Event) => void>>();
  const canvas = {
    width: 400,
    height: 300,
    style: {} as Record<string, string>,
    dataset: {} as Record<string, string>,
    getContext: vi.fn((kind: string) => (kind === "webgl2" ? gl : null)),
    addEventListener: vi.fn((event: string, fn: (e: Event) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(fn);
      listeners.set(event, set);
    }),
    removeEventListener: vi.fn((event: string, fn: (e: Event) => void) => {
      listeners.get(event)?.delete(fn);
    })
  } as unknown as HTMLCanvasElement;

  return { gl, canvas, counts, uniformMatrices, uniformColors, listeners };
}

function minimalCubeScene() {
  return scene()
    .background("#000000")
    .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0], fov: 45 }))
    .add(
      primitives
        .box({ name: "subject", castShadow: false, material: material.basic({ color: "#d86a3a" }) })
        .runtime({ id: "subject" })
    )
    .add(environments.none());
}

function minimalCubeOptions(world = minimalCubeScene()): AuraCreateAppOptions {
  return {
    scene: world,
    renderer: { backend: "webgl2", allowFallback: false },
    autoStart: false,
    effects: false,
    pixelRatio: 1
  };
}

describe("isMinimalDirectWebGL2Scene predicate", () => {
  it("returns true for the minimal WebGL2 cube profile", () => {
    const world = minimalCubeScene();
    const snapshot = normalizeMinimalSnapshot(world);
    expect(isMinimalDirectWebGL2Scene(snapshot, minimalCubeOptions(world))).toBe(true);
  });

  it("returns true for minimal sphere and plane basic primitives with environments.none()", () => {
    const world = scene()
      .background("#000000")
      .camera(camera.perspective({ position: [0, 2, 5], target: [0, 0, 0], fov: 45 }))
      .add(primitives.sphere({ castShadow: false, material: material.basic({ color: "#ffffff" }) }))
      .add(primitives.plane({ size: [4, 4], castShadow: false, material: material.basic({ color: "#333333" }) }))
      .add(environments.none());
    expect(isMinimalDirectWebGL2Scene(world.toJSON(), minimalCubeOptions(world))).toBe(true);
  });

  it("returns false when effects !== false", () => {
    const world = minimalCubeScene();
    const snapshot = world.toJSON();
    expect(isMinimalDirectWebGL2Scene(snapshot, { scene: world, renderer: { backend: "webgl2" }, autoStart: false })).toBe(false);
    expect(isMinimalDirectWebGL2Scene(snapshot, { scene: world, renderer: { backend: "webgl2" }, effects: { bloom: false } })).toBe(false);
  });

  it("returns false for PBR materials", () => {
    const world = scene()
      .background("#000000")
      .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0], fov: 45 }))
      .add(primitives.box({ castShadow: false, material: material.pbr({ color: "#d86a3a", roughness: 0.45, metalness: 0.3 }) }))
      .add(environments.none());
    expect(isMinimalDirectWebGL2Scene(world.toJSON(), minimalCubeOptions(world))).toBe(false);
  });

  it("returns false for lit classic materials (lambert/phong/toon)", () => {
    const world = scene()
      .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0] }))
      .add(primitives.box({ castShadow: false, material: material.lambert({ color: "#d86a3a" }) }))
      .add(environments.none());
    expect(isMinimalDirectWebGL2Scene(world.toJSON(), minimalCubeOptions(world))).toBe(false);
  });

  it("returns false for a basic material the kernel would draw differently (wireframe, depth state)", () => {
    for (const option of [{ wireframe: true }, { depthTest: false }, { depthWrite: false }]) {
      const world = scene()
        .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0] }))
        .add(primitives.box({ castShadow: false, material: material.basic({ color: "#d86a3a", ...option }) }))
        .add(environments.none());
      expect(isMinimalDirectWebGL2Scene(world.toJSON(), minimalCubeOptions(world)), JSON.stringify(option)).toBe(false);
    }
  });

  it("returns false for shadows (castShadow: true or shadowed directional light)", () => {
    const castWorld = scene()
      .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0] }))
      .add(primitives.box({ castShadow: true, material: material.basic({ color: "#d86a3a" }) }))
      .add(environments.none());
    expect(isMinimalDirectWebGL2Scene(castWorld.toJSON(), minimalCubeOptions(castWorld))).toBe(false);

    const lightWorld = minimalCubeScene().add(
      lights.directional({
        name: "sun",
        position: [5, 8, 4],
        intensity: 2,
        shadow: { mapSize: 1024, filter: "pcf" }
      })
    );
    expect(isMinimalDirectWebGL2Scene(lightWorld.toJSON(), minimalCubeOptions(lightWorld))).toBe(false);
  });

  it("returns false for HDRI or missing environments.none()", () => {
    const noEnv = scene()
      .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0] }))
      .add(primitives.box({ castShadow: false, material: material.basic({ color: "#d86a3a" }) }));
    expect(isMinimalDirectWebGL2Scene(noEnv.toJSON(), minimalCubeOptions(noEnv))).toBe(false);

    const hdriWorld = scene()
      .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0] }))
      .add(primitives.box({ castShadow: false, material: material.basic({ color: "#d86a3a" }) }))
      .add(environments.hdri({ url: "/hdri/studio_small_08_1k.hdr", intensity: 1, background: false }));
    expect(isMinimalDirectWebGL2Scene(hdriWorld.toJSON(), minimalCubeOptions(hdriWorld))).toBe(false);
  });

  it("returns false for post-processing effect nodes", () => {
    const snapshot = minimalCubeScene().toJSON();
    const withBloom: AuraSceneSnapshot = {
      ...snapshot,
      nodes: [
        ...snapshot.nodes,
        { kind: "effect", effect: "bloom", intensity: 0.35 } as never
      ]
    };
    expect(isMinimalDirectWebGL2Scene(withBloom, minimalCubeOptions())).toBe(false);
  });

  it("returns false for WebGPU backend", () => {
    const world = minimalCubeScene();
    expect(
      isMinimalDirectWebGL2Scene(world.toJSON(), {
        scene: world,
        renderer: { backend: "webgpu", allowFallback: false },
        autoStart: false,
        effects: false
      })
    ).toBe(false);
  });

  it("returns false for glTF model nodes", () => {
    const snapshot = minimalCubeScene().toJSON();
    const withModel: AuraSceneSnapshot = {
      ...snapshot,
      nodes: [
        ...snapshot.nodes,
        { kind: "model", name: "subject", asset: { kind: "aura-asset-ref", type: "model", url: "/mesh.glb" } } as never
      ]
    };
    expect(isMinimalDirectWebGL2Scene(withModel, minimalCubeOptions())).toBe(false);
  });
});

describe("createDirectWebGL2Kernel runtime & resource contract", () => {
  it("allocates strictly {framebuffers:0, renderbuffers:0, programs:1, shaders:2}, submits 1 draw, supports node mutation, and disposes cleanly", async () => {
    const { gl, canvas, counts, uniformMatrices, uniformColors, listeners } = createMockWebGL2Context();
    const world = minimalCubeScene();
    const app = createDirectWebGL2Kernel(canvas, world.toJSON(), minimalCubeOptions(world));

    expect(counts.framebuffers).toBe(0);
    expect(counts.renderbuffers).toBe(0);
    expect(counts.programs).toBe(1);
    expect(counts.shaders).toBe(2);
    expect(counts.vertexShaders).toBe(1);
    expect(counts.fragmentShaders).toBe(1);
    expect(gl.createFramebuffer).not.toHaveBeenCalled();
    expect(gl.createRenderbuffer).not.toHaveBeenCalled();

    expect(app.backend).toBe("webgl2");
    await app.ready();
    await app.stepAsync(1 / 60);

    expect(counts.draws).toBe(1);
    expect(uniformColors).toHaveLength(1);
    // Linear RGB of #d86a3a: R > G > B > 0
    const [r, g, b, a] = uniformColors[0]!;
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(0);
    expect(a).toBe(1);

    const firstMvp = uniformMatrices[0]!;
    expect(firstMvp).toHaveLength(16);
    expect([...firstMvp].every(Number.isFinite)).toBe(true);

    const diag = app.diagnostics() as unknown as {
      errors: string[];
      renderPath: { path: string };
      renderer: { drawCalls: number; triangles: number; resources: Record<string, number> };
    };
    expect(diag.errors).toEqual([]);
    expect(diag.renderPath.path).toBe("direct");
    expect(diag.renderer.drawCalls).toBe(1);
    expect(diag.renderer.triangles).toBe(12);
    expect(diag.renderer.resources).toEqual({ framebuffers: 0, renderbuffers: 0, programs: 1, shaders: 2 });

    // Transform mutation updates MVP without allocating any new GPU objects.
    const subject = app.nodes.require("subject");
    subject.setPosition(1, 2, 3);
    expect(subject.position).toEqual([1, 2, 3]);
    app.step(1 / 60);
    expect(counts.draws).toBe(2);
    expect(counts.programs).toBe(1);
    expect(counts.shaders).toBe(2);
    expect(counts.vaos).toBe(1);
    expect(counts.buffers).toBe(2);
    const secondMvp = uniformMatrices[1]!;
    expect(secondMvp[12]).not.toBe(firstMvp[12]);

    // Visibility toggle suppresses draw call.
    subject.setVisible(false);
    app.step(1 / 60);
    expect(counts.draws).toBe(2);
    subject.setVisible(true);
    app.step(1 / 60);
    expect(counts.draws).toBe(3);

    // Dispose frees every GPU resource and is idempotent.
    app.dispose();
    app.dispose();
    expect(counts.deletedVaos).toBe(1);
    expect(counts.deletedBuffers).toBe(2);
    expect(counts.detachedShaders).toBe(2);
    expect(counts.deletedShaders).toBe(2);
    expect(counts.deletedPrograms).toBe(1);
    expect(listeners.get("webglcontextlost")?.size ?? 0).toBe(0);

    // Post-dispose step() is a safe no-op; stepAsync() rejects cleanly.
    app.step(1 / 60);
    expect(counts.draws).toBe(3);
    await expect(app.stepAsync(1 / 60)).rejects.toThrow(/disposed/i);
  });

  it("createAuraApp dispatches minimal cube straight into directWebGL2Kernel synchronously", async () => {
    const { canvas, counts } = createMockWebGL2Context();
    const world = minimalCubeScene();
    const app = createAuraApp(canvas, minimalCubeOptions(world));
    expect(app.backend).toBe("webgl2");
    expect(counts).toMatchObject({ framebuffers: 0, renderbuffers: 0, programs: 1, shaders: 2 });
    await app.ready();
    await app.stepAsync(1 / 60);
    expect(counts.draws).toBe(1);
    expect(app.diagnostics().errors).toEqual([]);
    app.dispose();
  });
});

describe("EnvironmentCache embeddedRegistry decoupling", () => {
  it("invokes registered embedded preset loader without network fetch", async () => {
    const fakeProbe = { faceSize: 256, mipCount: 5, sh9: new Float32Array(27), source: "preset", dispose: vi.fn() } as never;
    const loaderSpy = vi.fn(async () => fakeProbe);
    const fetchSpy = vi.fn(() => Promise.reject(new Error("fetch must not run")));
    registerEmbeddedEnvironmentLoader("softbox", loaderSpy);
    try {
      expect(hasEmbeddedEnvironmentLoader("softbox")).toBe(true);
      expect(getEmbeddedEnvironmentLoader("softbox")).toBe(loaderSpy);
      const loader = defaultProbeLoader(() => ({}) as never, { fetchBytes: fetchSpy as never });
      const result = await loader({ preset: "softbox", tier: "high" });
      expect(result).toBe(fakeProbe);
      expect(loaderSpy).toHaveBeenCalledOnce();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      unregisterEmbeddedEnvironmentLoader("softbox");
      expect(hasEmbeddedEnvironmentLoader("softbox")).toBe(false);
    }
  });
});

describe("r187-esbuild summarizeCubeDownload & W3 gate", () => {
  it("passes W3 when startup and emitted gzip stay <= Three.js control with 0 WASM and <= 8 reqs", () => {
    const summary = summarizeCubeDownload(
      {
        startup: { outputs: ["dist/cube.js", "dist/shared.js"] },
        outputs: [
          { file: "dist/cube.js", bytes: 40_000, gzipBytes: 15_000, sha256: "a", optional: false },
          { file: "dist/shared.js", bytes: 100_000, gzipBytes: 40_000, sha256: "b", optional: false }
        ]
      },
      {
        outputs: [
          { file: "dist/control-cube.js", bytes: 500_000, gzipBytes: 132_183, sha256: "c", optional: false }
        ]
      }
    );
    expect(summary).not.toBeNull();
    expect(summary!.startup.total).toBe(55_000);
    expect(summary!.emitted.total).toBe(55_000);
    expect(summary!.startupRequests).toBe(3);
    expect(summary!.w3StartupPass).toBe(true);
    expect(summary!.w3EmittedPass).toBe(true);
    expect(() => assertCubeDownloadGate(summary!, { requireW3Emitted: true })).not.toThrow();
  });

  it("rejects excessive startup size or WASM presence", () => {
    const summary = summarizeCubeDownload(
      {
        startup: { outputs: ["dist/cube.js", "dist/rapier.wasm"] },
        outputs: [
          { file: "dist/cube.js", bytes: 600_000, gzipBytes: 200_000, sha256: "a", optional: false },
          { file: "dist/rapier.wasm", bytes: 100_000, gzipBytes: 50_000, sha256: "b", optional: true }
        ]
      },
      {
        outputs: [
          { file: "dist/control-cube.js", bytes: 500_000, gzipBytes: 132_183, sha256: "c", optional: false }
        ]
      }
    );
    expect(summary!.zeroWasmPass).toBe(false);
    expect(summary!.w3StartupPass).toBe(false);
    expect(() => assertCubeDownloadGate(summary!)).toThrow(/zero-WASM/i);
  });
});
