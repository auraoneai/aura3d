import { camera, createAuraApp, effects, geometry, lights, material, primitives, scene, tsl } from "@aura3d/engine";
import { snapshotForAudit } from "@aura3d/game/art";

/**
 * three.js r187 parity, step 9: renders each lights-and-shadows capability on a requested backend and returns the
 * frames as raw RGBA plus the frame counters, so the spec asserts on pixels and on draw-call counts. Every frame is
 * 256 x 256, tone mapping and dither off.
 */
type Backend = "webgl2" | "webgpu";
interface Frame { readonly rgba: string; readonly png: string }
interface Shot { readonly frame: Frame; readonly metrics: Readonly<Record<string, number>> }
interface CaseResult { readonly backend: string; readonly frames: Readonly<Record<string, Frame>>; readonly metrics: Readonly<Record<string, Readonly<Record<string, number>>>>; readonly errors: readonly string[] }

declare global {
  interface Window { __S09_LIGHTS__?: { readonly cases: readonly string[]; run(id: string, backend: Backend): Promise<CaseResult> } }
}

const SIZE = 256;

type App = ReturnType<typeof createAuraApp>;
type Node = ReturnType<typeof primitives.box>;
interface Session {
  readonly app: App;
  /** Steps `frames` frames, then captures the canvas and the counters of the last frame. */
  shot(frames?: number): Promise<Shot>;
  dispose(): void;
}

async function mount(backend: Backend, nodes: readonly unknown[], options: { readonly camera?: unknown; readonly background?: string; readonly lighting?: unknown; readonly authoredFog?: true } = {}): Promise<Session> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.body.append(canvas);
  let builder = scene().background(options.background ?? "#000000")
    .camera((options.camera ?? camera.perspective({ position: [0, 9, 9], target: [0, 0, 0], fov: 40 })) as never);
  for (const node of nodes) builder = builder.add(node as never);
  const app = createAuraApp(canvas, {
    autoStart: false, resize: false, pixelRatio: 1, strict: true,
    renderer: { qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw" },
    output: { toneMapping: "none", dither: false },
    ...(options.authoredFog ? { qualityRebuild: { flags: { A3D_QR_VFX_FOG: true }, allowUrlFlags: false } } : {}),
    ...(options.lighting ? { lighting: options.lighting } : {}),
    scene: builder
  } as never);
  await app.ready();
  if (app.backend !== backend) {
    app.dispose();
    canvas.remove();
    throw new Error(`BACKEND_MISMATCH:${backend}:${String(app.backend)}`);
  }
  return {
    app,
    async shot(frames = 3) {
      for (let i = 0; i < frames; i += 1) await app.stepAsync!(1 / 60);
      if (app.backend !== backend) throw new Error(`BACKEND_MISMATCH:${backend}:${String(app.backend)}`);
      const diagnostics = app.diagnostics() as { drawCalls: number; errors?: readonly unknown[] };
      const blob = await app.capture?.({ type: "png-blob" });
      if (!(blob instanceof Blob)) throw new Error("CAPTURE_MISSING");
      const bitmap = await createImageBitmap(blob);
      const surface = new OffscreenCanvas(SIZE, SIZE);
      const context = surface.getContext("2d");
      if (!context) throw new Error("CAPTURE_2D_MISSING");
      context.drawImage(bitmap, 0, 0, SIZE, SIZE);
      bitmap.close();
      const pixels = context.getImageData(0, 0, SIZE, SIZE).data;
      let binary = "";
      for (let i = 0; i < pixels.length; i += 1) binary += String.fromCharCode(pixels[i]!);
      const reader = new FileReader();
      const png = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      const lighting = (app as { lighting?: { diagnostics(): { shadows: readonly { light: string; taps?: number; blockerTaps?: number }[]; localShadowLights: number; droppedFeatures: readonly string[] } } }).lighting?.diagnostics();
      return {
        frame: { rgba: btoa(binary), png },
        metrics: {
          drawCalls: diagnostics.drawCalls,
          errors: (diagnostics.errors ?? []).length,
          shadowRows: lighting?.shadows.length ?? -1,
          sunTaps: lighting?.shadows.find(row => row.light === "sun")?.taps ?? -1,
          sunBlockers: lighting?.shadows.find(row => row.light === "sun")?.blockerTaps ?? 0,
          localTaps: lighting?.shadows.find(row => row.light === "local-0")?.taps ?? -1,
          localShadowLights: lighting?.localShadowLights ?? -1,
          dropped: lighting?.droppedFeatures.length ?? -1,
          shadowRenders: (lighting as { shadowUpdates?: { renders: number } } | undefined)?.shadowUpdates?.renders ?? 0,
          shadowReuses: (lighting as { shadowUpdates?: { reuses: number } } | undefined)?.shadowUpdates?.reuses ?? 0
        }
      };
    },
    dispose() {
      app.dispose();
      canvas.remove();
    }
  };
}

// Prime the pipelines, then measure the first automatic frame after a
// freeze and the identical clean frame. Keep the clean capture for pixel
// checks so clearing an otherwise reused atlas cannot pass on draw counts.
async function localShadowPair(session: Session): Promise<Shot> {
  session.app.lighting!.setShadowAutoUpdate!(false);
  await session.app.stepAsync!(1 / 60);
  session.app.lighting!.setShadowAutoUpdate!(true);
  const dirty = await session.shot(1);
  const clean = await session.shot(1);
  return { ...clean, metrics: { ...clean.metrics, dirtyDrawCalls: dirty.metrics.drawCalls! } };
}

const white = () => material.pbr({ color: "#ffffff", roughness: 1, metalness: 0 });
const floor = (size = 16): Node => primitives.plane({ name: "floor", size: [size, 1, size], material: white(), receiveShadow: true, castShadow: false }).position(0, 0, 0) as Node;

const CASES: Record<string, (backend: Backend) => Promise<Record<string, Shot>>> = {
  /** Baseline: a directional light with a fixed shadow box casts the shadow of a box onto a floor. */
  async baseline(backend) {
    const run = async (shadow: unknown): Promise<Shot> => {
      const session = await mount(backend, [
        lights.directional({ name: "sun", position: [4, 8, 0], target: [0, 0, 0], intensity: 2, shadow: shadow as never }),
        floor(),
        primitives.box({ name: "blocker", size: [1, 4, 1], material: white(), castShadow: true }).position(0, 2, 0)
      ]);
      try { return await session.shot(); } finally { session.dispose(); }
    };
    return {
      shadowed: await run({ fit: { center: [0, 0, 0], extent: 8, depth: 30 }, mapSize: 1024 }),
      unshadowed: await run(false)
    };
  },
  /**
   * Two point lights on opposite sides of a post. With `lighting.maxShadowedLights` each casts its own shadow of it,
   * away from itself; `budget` renders the same scene with the default budget, where one point light fills the atlas.
   */
  async pointLights(backend) {
    const run = async (left: boolean, right: boolean, lighting?: unknown): Promise<Shot> => {
      const session = await mount(backend, [
        lights.point({ name: "left", position: [-3, 3, 0], intensity: 30, distance: 20, shadow: left }),
        lights.point({ name: "right", position: [3, 3, 0], intensity: 30, distance: 20, shadow: right }),
        floor(),
        primitives.box({ name: "post", size: [0.6, 2, 0.6], material: white(), castShadow: true }).position(0, 1, 0)
      ], { lighting });
      try {
        const shot = await localShadowPair(session);
        const snapshot = snapshotForAudit(session.app, { assets: {} });
        return { ...shot, metrics: { ...shot.metrics, auditDropped: snapshot.droppedLocalShadows?.length ?? 0 } };
      } finally {
        session.dispose();
      }
    };
    const perLight = { maxShadowedLights: 4 };
    return {
      both: await run(true, true, perLight),
      left: await run(true, false, perLight),
      right: await run(false, true, perLight),
      none: await run(false, false, perLight),
      budget: await run(true, true)
    };
  }
  ,
  /**
   * Shadow auto update off: the caster moves and its shadow stays, and the frames draw no shadow caster, until an
   * update is requested. `seeded` starts the same way from `lighting.shadowAutoUpdate: false`.
   */
  async autoUpdate(backend) {
    const nodes = () => [
      lights.directional({ name: "sun", position: [0, 8, 0.01], target: [0, 0, 0], intensity: 2, shadow: { fit: { center: [0, 0, 0], extent: 8, depth: 30 }, mapSize: 1024 } }),
      floor(),
      (primitives.box({ name: "blocker", size: [1.5, 0.5, 1.5], material: white(), castShadow: true }).position(-3, 2.5, 0) as Node).runtime({ id: "blocker" })
    ];
    type Lighting = { setShadowAutoUpdate(enabled: boolean): void; requestShadowUpdate(): void };
    const session = await mount(backend, nodes());
    const seeded = await mount(backend, nodes(), { lighting: { shadowAutoUpdate: false } });
    try {
      const lighting = (session.app as unknown as { lighting: Lighting }).lighting;
      const blocker = session.app.nodes.require("blocker");
      const live = await session.shot();
      lighting.setShadowAutoUpdate(false);
      const frozenStart = await session.shot();
      blocker.setPosition!(3, 2.5, 0);
      const frozenMoved = await session.shot();
      lighting.requestShadowUpdate();
      const requested = await session.shot(1);
      const afterRequest = await session.shot();
      lighting.setShadowAutoUpdate(true);
      blocker.setPosition!(0, 2.5, 3);
      const liveAgain = await session.shot();
      const seededStart = await seeded.shot();
      seeded.app.nodes.require("blocker").setPosition!(3, 2.5, 0);
      const seededMoved = await seeded.shot();
      // A point light's cube block is kept the same way.
      const lamp = await mount(backend, [
        lights.point({ name: "lamp", position: [-3, 3, 0], intensity: 30, distance: 20, shadow: true }),
        floor(),
        (primitives.box({ name: "post", size: [0.6, 2, 0.6], material: white(), castShadow: true }).position(0, 1, 0) as Node).runtime({ id: "post" })
      ], { lighting: { maxShadowedLights: 2 } });
      try {
        const lampLive = await localShadowPair(lamp);
        (lamp.app as unknown as { lighting: Lighting }).lighting.setShadowAutoUpdate(false);
        await lamp.shot();
        lamp.app.nodes.require("post").setPosition!(0, 1, 3);
        const lampFrozen = await lamp.shot();
        return { live, frozenStart, frozenMoved, requested, afterRequest, liveAgain, seededStart, seededMoved, lampLive, lampFrozen };
      } finally {
        lamp.dispose();
      }
    } finally {
      session.dispose();
      seeded.dispose();
    }
  }
  ,
  /**
   * `shadowSide`: a single-sided sheet above the floor under a light pointing straight down. `up` faces the light,
   * `down` faces away from it. Each is rendered with every `shadowSide` and without one.
   */
  async shadowSide(backend) {
    const sheet = (facing: "up" | "down", shadowSide?: "front" | "back" | "double", classic = false): Node => geometry.custom(geometry.dynamic({
      positions: new Float32Array([-1.5, 0, -1.5, -1.5, 0, 1.5, 1.5, 0, 1.5, 1.5, 0, -1.5]),
      normals: new Float32Array(facing === "up" ? [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0] : [0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]),
      indices: facing === "up" ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]
    }), { name: "sheet", castShadow: true, receiveShadow: false, material: classic
      ? material.lambert({ color: "#ffffff", ...(shadowSide ? { shadowSide } : {}) })
      : material.pbr({ color: "#ffffff", roughness: 1, ...(shadowSide ? { shadowSide } : {}) }) }).position(0, 3, 0) as Node;
    const run = async (node: Node | null): Promise<Shot> => {
      const session = await mount(backend, [
        lights.directional({ name: "sun", position: [0, 8, 0.01], target: [0, 0, 0], intensity: 2, shadow: { fit: { center: [0, 0, 0], extent: 8, depth: 30 }, mapSize: 1024 } }),
        floor(),
        ...(node ? [node] : [])
      ], { camera: camera.perspective({ position: [0, 6, 14], target: [0, 0, 0], fov: 40 }) });
      try { return await session.shot(); } finally { session.dispose(); }
    };
    return {
      none: await run(null),
      upDefault: await run(sheet("up")),
      upFront: await run(sheet("up", "front")),
      upBack: await run(sheet("up", "back")),
      upDouble: await run(sheet("up", "double")),
      downDefault: await run(sheet("down")),
      downFront: await run(sheet("down", "front")),
      downBack: await run(sheet("down", "back")),
      downDouble: await run(sheet("down", "double")),
      // The same option on a classic material, which casts through its own depth program.
      lambertUpDefault: await run(sheet("up", undefined, true)),
      lambertUpBack: await run(sheet("up", "back", true)),
      lambertDownDefault: await run(sheet("down", undefined, true)),
      lambertDownBack: await run(sheet("down", "back", true))
    };
  }
  ,
  // Match both lights at the origin: 16 world units across 256 texels,
  // with a top-down view of the same wall and two screen pixels per texel.
  async receiverRadius(backend) {
    const result: Record<string, Shot> = {};
    for (const kind of ["sun", "spot"] as const) {
      for (const softness of [0, 1, 2, 4, 8]) {
        const shadow = { mapSize: 256, filter: "pcf", filterQuality: "quality", softness } as const;
        const light = kind === "sun"
          ? lights.directional({ position: [-16, 16, 0], target: [0, 0, 0], intensity: 2,
              shadow: { ...shadow, mapSize: 512, fit: { center: [0, 0, 0], extent: 8, depth: 40 } } })
          : lights.spot({ position: [-16, 16, 0], target: [0, 0, 0], intensity: 1024, distance: 100,
              angle: Math.atan(8 / Math.hypot(16, 16)), penumbra: 0, shadow });
        const session = await mount(backend, [
          light, floor(),
          primitives.box({ name: "wall", size: [0.2, 6, 2.4], material: white(), castShadow: true, receiveShadow: false }).position(-3, 3, 0)
        ], { lighting: { maxShadowedLights: 2 },
          camera: camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 4 }) });
        try { result[kind + softness] = await session.shot(); } finally { session.dispose(); }
      }
    }
    return result;
  },
  /**
   * Contact hardening (PCSS): a tall thin wall lit from the side throws a long shadow across the floor. The shadow's
   * side edges come from occluder points near the floor close to the wall and from points high up far from it, so
   * the penumbra must widen with the distance from the wall. `fixed` is the same scene with the fixed kernel.
   */
  async contactHardening(backend) {
    const run = async (shadow: Record<string, unknown>): Promise<Shot> => {
      const session = await mount(backend, [
        lights.directional({ name: "sun", position: [-6, 6, 0], target: [0, 0, 0], intensity: 2, shadow: { fit: { center: [0, 0, 0], extent: 8, depth: 40 }, mapSize: 1024, ...shadow } as never }),
        floor(),
        primitives.box({ name: "wall", size: [0.2, 6, 2.4], material: white(), castShadow: true, receiveShadow: false }).position(-3, 3, 0)
      ], { camera: camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 4 }) });
      try { return await session.shot(); } finally { session.dispose(); }
    };
    // A light 10 degrees above the floor: the floor is steep in light space, the worst case for self-shadowing.
    const grazing = async (shadow: Record<string, unknown>): Promise<Shot> => {
      const session = await mount(backend, [
        lights.directional({ name: "sun", position: [-8, 1.5, 0], target: [0, 0, 0], intensity: 6, shadow: { fit: { center: [0, 0, 0], extent: 8, depth: 40 }, mapSize: 1024, ...shadow } as never }),
        floor(),
        primitives.box({ name: "post", size: [0.3, 0.6, 0.3], material: white(), castShadow: true, receiveShadow: false }).position(-3, 0.3, -3)
      ], { camera: camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 4 }) });
      try { return await session.shot(); } finally { session.dispose(); }
    };
    // Frame time of the wall scene with and without contact hardening: the median of 40 rendered frames, in
    // milliseconds, after 10 warm-up frames. A software rasteriser on a shared machine: a rough figure, not a limit.
    const frameMs = async (shadow: Record<string, unknown>): Promise<number> => {
      const session = await mount(backend, [
        lights.directional({ name: "sun", position: [-6, 6, 0], target: [0, 0, 0], intensity: 2, shadow: { fit: { center: [0, 0, 0], extent: 8, depth: 40 }, mapSize: 1024, ...shadow } as never }),
        floor(),
        primitives.box({ name: "wall", size: [0.2, 6, 2.4], material: white(), castShadow: true, receiveShadow: false }).position(-3, 3, 0)
      ], { camera: camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 4 }) });
      try {
        for (let i = 0; i < 10; i += 1) await session.app.stepAsync!(1 / 60);
        const samples: number[] = [];
        for (let i = 0; i < 40; i += 1) {
          const start = performance.now();
          await session.app.stepAsync!(1 / 60);
          await session.app.capture?.({ type: "png-blob" });
          samples.push(performance.now() - start);
        }
        samples.sort((x, y) => x - y);
        return samples[20]!;
      } finally { session.dispose(); }
    };
    const timed = await run({ filter: "pcss", lightSize: 0.12 });
    const pcssMs = await frameMs({ contactHardening: true, lightSize: 0.12 });
    const fixedMs = await frameMs({ filter: "pcf" });
    return {
      // The default sun: cascades fitted to the camera instead of a fixed box.
      cameraFit: await (async () => {
        const session = await mount(backend, [
          lights.directional({ name: "sun", position: [-6, 6, 0], target: [0, 0, 0], intensity: 2, shadow: { contactHardening: true, lightSize: 0.12, mapSize: 1024 } as never }),
          floor(),
          primitives.box({ name: "wall", size: [0.2, 6, 2.4], material: white(), castShadow: true, receiveShadow: false }).position(-3, 3, 0)
        ], { camera: camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 4 }) });
        try { return await session.shot(); } finally { session.dispose(); }
      })(),
      pcss: { frame: timed.frame, metrics: { ...timed.metrics, frameMsContactHardening: pcssMs, frameMsFixedKernel: fixedMs } },
      wide: await run({ contactHardening: true, lightSize: 0.24 }),
      economy: await run({ filter: "pcss", filterQuality: "economy", maxRadiusTexels: 8, lightSize: 0.12 }),
      fixed: await run({ filter: "pcf", lightSize: 0.12 }),
      grazing: await grazing({ contactHardening: true, lightSize: 0.12 }),
      grazingFixed: await grazing({ filter: "pcf" })
    };
  }
  ,
  /**
   * Per-light shadow cameras under `lighting.maxShadowedLights`: a spot light straight above two posts, one under the
   * centre of the cone and one near its rim, plus a point light. `far` ends the spot's shadow camera above the posts
   * and `focus` narrows it to the centre of the cone.
   */
  async localShadowCameras(backend) {
    const run = async (spotShadow: unknown, pointShadow: boolean, lighting: unknown = { maxShadowedLights: 4 }): Promise<Shot> => {
      const session = await mount(backend, [
        lights.spot({ name: "spot", position: [0, 8, 0], target: [0, 0, 0], angle: 0.5, penumbra: 0.1, distance: 30, intensity: 200, shadow: spotShadow as never }),
        lights.point({ name: "lamp", position: [-5, 2, 4], intensity: 20, distance: 20, shadow: pointShadow }),
        floor(),
        primitives.box({ name: "centre", size: [0.6, 1.2, 0.6], material: white(), castShadow: true, receiveShadow: false }).position(0.9, 1.6, 0),
        primitives.box({ name: "rim", size: [0.6, 1.2, 0.6], material: white(), castShadow: true, receiveShadow: false }).position(-2.6, 1.6, 0)
      ], { ...(lighting ? { lighting } : {}), camera: camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 5 }) });
      try { return await localShadowPair(session); } finally { session.dispose(); }
    };
    return {
      // Without the app option: a light that sets `shadow.camera` still gets its own shadow camera.
      ownNone: await run(false, false, null),
      ownFocus: await run({ camera: { focus: 0.5 } }, false, null),
      ownDefault: await run(true, false, null),
      none: await run(false, false),
      spot: await run(true, false),
      spotAndPoint: await run(true, true),
      far: await run({ camera: { far: 4 } }, false),
      near: await run({ camera: { near: 7.5 } }, false),
      focus: await run({ camera: { focus: 0.5 } }, false)
    };
  }
  ,
  /**
   * Point-light falloff: a light one unit above the floor, seen from straight above (32 px per world unit), so the
   * centre row shows the light at 0, 1, 2 and 3 world units from the point under it.
   */
  async pointFalloff(backend) {
    const run = async (light: Record<string, unknown>): Promise<Shot> => {
      const session = await mount(backend, [
        lights.point({ name: "lamp", position: [0, 1, 0], intensity: 2, ...light } as never),
        floor()
      ], { camera: camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 4 }) });
      try { return await session.shot(); } finally { session.dispose(); }
    };
    return {
      base: await run({}),
      distance: await run({ distance: 2 }),
      // 8 pi lumens is 2 candela for a point light; the authored intensity must lose to it.
      power: await run({ power: 8 * Math.PI, intensity: 99 })
    };
  }
  ,
  async punctualDecay(backend) {
    const darkLights = Array.from({ length: 16 }, (_, i) => lights.directional({ name: `dark-${i}`, intensity: 0 }));
    const run = async (kind: "point" | "spot", decay: number, clustered: boolean): Promise<Shot> => {
      const options = { position: [0, 1, 0] as const, intensity: 2, distance: 0, decay };
      const light = kind === "point" ? lights.point(options)
        : lights.spot({ ...options, target: [0, 0, 0], angle: 1.45, penumbra: 0.1 });
      const session = await mount(backend, [light, ...(clustered ? darkLights : []), floor()], {
        camera: camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 4 })
      });
      try { return await session.shot(); } finally { session.dispose(); }
    };
    const shots: Record<string, Shot> = {};
    for (const kind of ["point", "spot"] as const) {
      for (const clustered of [false, true]) {
        for (const decay of [0, 1, 2]) {
          shots[`${kind}-${clustered ? "clustered" : "direct"}-${decay}`] = await run(kind, decay, clustered);
        }
      }
    }
    return shots;
  }
  ,
  /**
   * Per-material fog opt-out (three.js `material.fog = false`): two lit boxes side by side in dense red fog, the
   * right one with `fog: false`, for `material.pbr` and for a classic material.
   */
  async materialFog(backend) {
    const run = async (kind: "pbr" | "lambert", fogged: boolean): Promise<Shot> => {
      const surface = (fog?: boolean) => kind === "pbr"
        ? material.pbr({ color: "#ffffff", roughness: 1, ...(fog === undefined ? {} : { fog }) })
        : material.lambert({ color: "#ffffff", ...(fog === undefined ? {} : { fog }) });
      const session = await mount(backend, [
        lights.directional({ name: "front", position: [0, 0, 10], target: [0, 0, 0], intensity: 2 }),
        ...(fogged ? [effects.fog({ density: 0.25, color: "#ff0000" })] : []),
        primitives.box({ name: "left", size: 2, material: surface(), castShadow: false }).position(-1.6, 0, 0),
        primitives.box({ name: "right", size: 2, material: surface(false), castShadow: false }).position(1.6, 0, 0)
      ], { camera: camera.perspective({ position: [0, 0, 8], target: [0, 0, 0], fov: 40 }) });
      try { return await session.shot(); } finally { session.dispose(); }
    };
    return {
      pbrClear: await run("pbr", false),
      pbrFog: await run("pbr", true),
      lambertClear: await run("lambert", false),
      lambertFog: await run("lambert", true)
    };
  },
  async fogViewDepth(backend) {
    const surfaces = {
      basic: material.basic({ color: "#ffffff" }),
      standard: material.pbr({ color: "#000000", emissive: "#ffffff", emissiveIntensity: 0.5 }),
      classic: material.lambert({ color: "#000000", emissive: "#ffffff", emissiveIntensity: 1 }),
      node: material.node({ colorNode: tsl.vec3(1, 1, 1), fog: true })
    };
    const frames: Record<string, Shot> = {};
    const view = camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 105 });
    for (const [name, surface] of Object.entries(surfaces)) {
      for (const mode of ["none", "linear", "exp", "exp2"] as const) {
        const wall = primitives.box({ size: [20, 20, 0.02], material: surface, castShadow: false }).position(0, 0, -0.01);
        const nodes = mode === "none"
          ? [wall]
          : [wall, effects.fog({ mode, near: 2, far: 10, density: 0.2, color: "#000000" })];
        const session = await mount(backend, nodes, { camera: view, authoredFog: true });
        try {
          frames[`${name}-${mode}`] = await session.shot();
        } finally {
          session.dispose();
        }
      }
    }
    return frames;
  },
  async hemisphere(backend) {
    const run = async (
      kind: "pbr" | "lambert",
      light: Parameters<typeof lights.hemisphere>[0] = {}
    ): Promise<Shot> => {
      const surface = kind === "pbr" ? material.pbr({ color: "#ffffff", roughness: 1, metalness: 0 }) : material.lambert({ color: "#ffffff" });
      const session = await mount(backend, [
        lights.hemisphere({ skyColor: "#0000ff", groundColor: "#ff0000", intensity: 1, ...light }),
        primitives.sphere({ name: "ball", size: 2, material: surface, castShadow: false })
      ], { camera: camera.perspective({ position: [0, 0, 6], target: [0, 0, 0], fov: 40 }) });
      try { return await session.shot(); } finally { session.dispose(); }
    };
    return {
      pbr: await run("pbr"),
      pbrHalf: await run("pbr", { intensity: 0.5 }),
      pbrFlipped: await run("pbr", { position: [0, -1, 0] }),
      lambert: await run("lambert")
    };
  }
};

window.__S09_LIGHTS__ = {
  cases: Object.keys(CASES),
  async run(id, backend) {
    if (backend === "webgpu") {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      if (!await gpu?.requestAdapter()) throw new Error("WEBGPU_ADAPTER_MISSING");
    }
    const shots = await CASES[id]!(backend);
    const frames: Record<string, Frame> = {};
    const metrics: Record<string, Readonly<Record<string, number>>> = {};
    const errors: string[] = [];
    for (const [name, shot] of Object.entries(shots)) {
      frames[name] = shot.frame;
      metrics[name] = shot.metrics;
      if (shot.metrics.errors) errors.push(`${name}: ${shot.metrics.errors} diagnostics error(s)`);
    }
    return { backend, frames, metrics, errors };
  }
};
