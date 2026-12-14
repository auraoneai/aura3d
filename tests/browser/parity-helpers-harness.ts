import { camera, createAuraApp, defineModelAssets, geometry, helpers, lights, material, model, primitives, scene } from "@aura3d/engine";
import { createAuraTextGeometry, parseTypeface } from "@aura3d/engine/geometry-tools";
import { Quaternion, Vector3 } from "@aura3d/math/three";
import { boxLineGeometry, createColorMap, curvePresets, heightfieldGeometry, parametricSurface, surfacePresets, sweepGeometry } from "@aura3d/engine/procedural";
import type { AuraActorAnimationApi, AuraApp, AuraLiveHelper, AuraRuntimeNodeHandle } from "@aura3d/engine";

/**
 * three.js r187 parity, helpers: renders the live helpers (`helpers.boxOf`, `lightOf`, `cameraOf`, `skeletonOf`,
 * `live`) and the static additions on a requested backend, and returns the frames as raw RGBA together with the
 * measurements the spec asserts on (helper positions, live GPU buffer counts). Frames are 160 x 160, tone mapping off.
 */
type Backend = "webgl2" | "webgpu";
interface Frame { readonly rgba: string; readonly png: string }
interface CaseResult {
  readonly backend: string;
  readonly frames: Readonly<Record<string, Frame>>;
  readonly measurements: Readonly<Record<string, unknown>>;
  readonly errors: readonly string[];
}

interface GizmoKeyboardResult {
  readonly axes: readonly { readonly dot: number; readonly radiusError: number }[];
  readonly plain: number;
  readonly composited: number;
  readonly hidden: number;
  readonly removed: boolean;
}
interface GizmoStart {
  /** Viewport position of the gizmo's +X disc, to click. */
  readonly click: readonly [number, number];
  readonly gizmoRect: readonly [number, number, number, number];
  readonly canvasRect: readonly [number, number, number, number];
  readonly before: Frame;
}
declare global {
  interface Window {
    __S07B_HELPERS__?: {
      readonly cases: readonly string[];
      run(id: string, backend: Backend): Promise<CaseResult>;
      /** View gizmo, in two steps so the spec can click it with a real pointer in between. */
      gizmoStart(backend: Backend): Promise<GizmoStart>;
      /** Render the 30 frames after the click; the page still shows the app, for a screenshot. */
      gizmoSettle(): Promise<void>;
      gizmoFinish(): Promise<CaseResult>;
      gizmoKeyboardCapture(backend: Backend): Promise<GizmoKeyboardResult>;
    };
  }
}

const SIZE = 160;
const SOLDIER_URL = "/fixtures/threejs-parity/assets/character/soldier.glb";
type Builder = ReturnType<typeof scene>;

async function mount(backend: Backend, builder: Builder, physicalLights = false): Promise<{ app: AuraApp; canvas: HTMLCanvasElement }> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  canvas.style.cssText = `width:${SIZE}px;height:${SIZE}px;display:block`;
  document.body.append(canvas);
  const app = createAuraApp(canvas, {
    autoStart: false, resize: false, pixelRatio: 1, strict: true,
    renderer: { qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw" },
    output: { toneMapping: "none", dither: false },
    ...(physicalLights ? { qualityRebuild: { flags: { A3D_QR_COMPILER: true, A3D_QR_LIGHTING: true }, allowUrlFlags: false } } : {}),
    scene: builder
  } as never);
  await app.ready();
  if (app.backend !== backend) throw new Error(`BACKEND_MISMATCH:${backend}:${String(app.backend)}`);
  return { app, canvas };
}

async function capture(app: AuraApp, steps = 3, dt = 1 / 60): Promise<Frame> {
  for (let i = 0; i < steps; i += 1) await app.stepAsync!(dt);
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
  return { rgba: btoa(binary), png };
}

/** Live GPU buffers on the app's device (`app.info.memory.geometries` is the device's live buffer count). */
const buffers = (app: AuraApp): number => app.info?.memory.geometries ?? -1;
const errorsOf = (app: AuraApp): string[] => (app.diagnostics().errors ?? []).map(String);
const round = (value: number): number => Math.round(value * 1000) / 1000;
const box = (helper: AuraLiveHelper) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of helper.positions) for (let i = 0; i < 3; i += 1) { min[i] = Math.min(min[i]!, p[i]!); max[i] = Math.max(max[i]!, p[i]!); }
  return { min: min.map(round), max: max.map(round) };
};

const baseScene = (): Builder => scene().background("#000000")
  .camera(camera.perspective({ position: [0, 0, 8], target: [0, 0, 0], fov: 40, near: 0.1, far: 50 }));

const CASES: Record<string, (backend: Backend) => Promise<Omit<CaseResult, "backend">>> = {
  async streamEShadedProbes(backend) {
    const coefficients = Array.from({ length: 8 }, (_, i) => {
      const sh = Array<number>(27).fill(0);
      sh[0] = 0.5; sh[1] = 0.4; sh[2] = 0.35;
      sh[9] = 0.015 * (i + 1);
      sh[4] = -0.08 + 0.02 * i;
      sh[8] = 0.01 * i;
      return sh;
    });
    const grid = helpers.probeGridShaded({
      min: [-1, -1, -1], max: [1, 1, 1], divisions: [2, 2, 2], coefficients, size: 0.35,
      rotation: [0.36, 0.45, 0.28]
    }).runtime({ id: "sh-grid" });
    const single = helpers.probeShaded({ coefficients: coefficients[0]!.map((v, i) => i === 9 ? 0.2 : i < 3 ? v : 0),
      size: 0.8 }).runtime({ id: "sh-single" });
    const { app, canvas } = await mount(backend, scene().background("#000000")
      .camera(camera.orthographic({ position: [0, 0, 8], target: [0, 0, 0], orthographicSize: 2.4 }))
      .add(grid).add(single));
    const frames: Record<string, Frame> = {};
    const pixels: Record<string, Array<[number, number]>> = {};
    const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
    try {
      const rotation = new Quaternion().fromArray(app.nodes.require("sh-grid").getWorldQuaternion());
      const centers = grid.toJSON().instances!.map(({ position }) => {
        const p = new Vector3(...position!).applyQuaternion(rotation);
        return [p.x, p.y, p.z] as const;
      });
      for (const mode of ["grid", "single"] as const) {
        app.nodes.require("sh-grid").setVisible(mode === "grid");
        app.nodes.require("sh-single").setVisible(mode === "single");
        for (const [i, [x, y, z]] of axes.entries()) {
          if (mode === "single" && i > 1) break;
          const key = `${mode}-${i}`;
          app.camera.setPose({ position: [8 * x, 8 * y, 8 * z], target: [0, 0, 0], up: y ? [0, 0, -1] : [0, 1, 0] }, { cut: true });
          frames[key] = await capture(app);
          const m = app.camera.evidence().viewProjection;
          pixels[key] = (mode === "grid" ? centers : [[0, 0, 0]] as const).map(([px, py, pz]) => {
            const w = m[3]! * px + m[7]! * py + m[11]! * pz + m[15]!;
            return [Math.floor(80 + 80 * (m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!) / w),
              Math.floor(80 - 80 * (m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!) / w)];
          });
        }
      }
      return { frames, measurements: { coefficients, pixels }, errors: errorsOf(app) };
    } finally { app.dispose(); canvas.remove(); }
  },
  async streamEWireSphere(backend) {
    const { app, canvas } = await mount(backend, baseScene()
      .add(primitives.box({ size: 0.1, position: [0, -2, 0], material: material.basic({ color: "#ffffff" }) }))
      .add(lights.point({ position: [-1, 0, 0], color: "#00ff00" }).runtime({ id: "bulb" })));
    try {
      const bulb = app.nodes.require("bulb");
      const helper = helpers.lightOf(app, bulb, { size: 1, pointShape: "wire-sphere", depthTest: false });
      const first = await capture(app);
      bulb.setPosition(0, 0, 1);
      const quarter = await capture(app);
      bulb.setPosition(1, 0, 0);
      const moved = await capture(app);
      bulb.setVisible(false);
      const hidden = await capture(app);
      const hiddenSegments = helper.segmentCount;
      helper.dispose();
      return { frames: { first, quarter, moved, hidden }, measurements: { hiddenSegments }, errors: errorsOf(app) };
    } finally { app.dispose(); canvas.remove(); }
  },

  async streamEUnlimitedSpot(backend) {
    const angle = 0.002;
    const { app, canvas } = await mount(backend, baseScene()
      .add(primitives.box({ size: 0.1, position: [0, -2, 0], material: material.basic({ color: "#ffffff" }) }))
      .add(lights.spot({ position: [-1, 1, 0], target: [-1, 0, 0], angle, color: "#ff0000", distance: 0 }).runtime({ id: "torch" })), true);
    try {
      const torch = app.nodes.require("torch");
      const helper = helpers.lightOf(app, torch, { unlimitedSpotLength: "three", depthTest: false });
      const first = await capture(app);
      const apex = helper.positions[72];
      const axisEnd = helper.positions[73];
      const rim = helper.positions[0]!;
      const radius = Math.hypot(rim[0] - axisEnd![0], rim[1] - axisEnd![1], rim[2] - axisEnd![2]);
      torch.setLight?.({ position: [1, 1, 0], direction: [1, 0, 0], distance: 1, angle: 0.15 }, { transitionSeconds: 0.5 });
      const moved = await capture(app, 33);
      const movedApex = helper.positions[72];
      const movedAxisEnd = helper.positions[73];
      const movedRim = helper.positions[0]!;
      const movedRadius = Math.hypot(movedRim[0] - movedAxisEnd![0], movedRim[1] - movedAxisEnd![1], movedRim[2] - movedAxisEnd![2]);
      helper.dispose();
      return { frames: { first, moved }, measurements: { apex, axisEnd, radius, movedApex, movedAxisEnd, movedRadius }, errors: errorsOf(app) };
    } finally { app.dispose(); canvas.remove(); }
  },

  async streamERectBasis(backend) {
    const { app, canvas } = await mount(backend, baseScene()
      .add(primitives.box({ size: 0.1, position: [0, -2, 0], material: material.basic({ color: "#ffffff" }) }))
      .add(lights.rect({ width: 4, height: 1, color: "#00ff00" }).runtime({ id: "panel" })), true);
    try {
      const panel = app.nodes.require("panel");
      const helper = helpers.lightOf(app, panel, { depthTest: false });
      const frames: Record<string, Frame> = {};
      for (const y of [0.94, 0.96, 0.998, 0.9995]) {
        panel.setLight?.({ position: [0, 0, 0], direction: [0, y, Math.sqrt(1 - y * y)] });
        frames[String(y)] = await capture(app);
      }
      helper.dispose();
      return { frames, measurements: {}, errors: errorsOf(app) };
    } finally { app.dispose(); canvas.remove(); }
  },

  /** A bounding-box helper follows a moving box; the GPU buffer count does not grow and returns on dispose. */
  async boxFollows(backend) {
    const { app, canvas } = await mount(backend, baseScene()
      .add(lights.directional({ position: [0, 0, 6], target: [0, 0, 0], intensity: 1 }))
      .add(primitives.box({ name: "crate", size: [1, 1, 1], position: [-1.5, 0, 0], material: material.basic({ color: "#0000ff" }) }).runtime({ id: "crate" })));
    try {
      await capture(app);
      const before = buffers(app);
      const outline = helpers.boxOf(app, "crate", { color: "#ffff00" });
      const left = await capture(app);
      const mounted = buffers(app);
      const leftBox = box(outline);
      const during: number[] = [];
      for (let i = 1; i <= 30; i += 1) {
        app.nodes.require("crate").setPosition(-1.5 + (3 * i) / 30, 0, 0);
        await app.stepAsync!(1 / 60);
        during.push(buffers(app));
      }
      const right = await capture(app);
      const rightBox = box(outline);
      outline.dispose();
      const gone = await capture(app);
      return {
        frames: { left, right, gone },
        measurements: { before, mounted, duringMin: Math.min(...during), duringMax: Math.max(...during), after: buffers(app), leftBox, rightBox, stillRegistered: app.nodes.has(outline.id) },
        errors: errorsOf(app)
      };
    } finally { app.dispose(); canvas.remove(); }
  },

  /** Light, camera and generic live helpers, plus the static glyphs, each in its own colour and screen region. */
  async glyphs(backend) {
    let angle = 0;
    const { app, canvas } = await mount(backend, baseScene()
      .add(lights.spot({ name: "lamp", position: [-2, 2, 0], target: [-2, 0, 0], angle: 0.4, distance: 2, color: "#ff0000" }).runtime({ id: "lamp" }))
      .add(lights.point({ name: "bulb", position: [2, 2, 0], color: "#00ff00" }).runtime({ id: "bulb" }))
      .add(helpers.plane({ normal: [0, 0, 1], constant: 0, size: 1, color: "#00ffff", position: [-2, -2, 0] }))
      .add(helpers.hemisphereLight({ size: 0.5, skyColor: "#ffffff", groundColor: "#ff00ff", position: [0, -2, 0] }))
      .add(helpers.positionalAudio({ origin: [2, -2, 0], direction: [0, 1, 0], up: [0, 0, 1], innerAngle: 60, outerAngle: 120, range: 0.8 }))
      .add(helpers.arrowMesh({ origin: [0, 1.4, 0], dir: [0, 1, 0], length: 1.2, headLength: 0.5, headWidth: 0.5, color: "#ff8800" }).runtime({ id: "arrow" })));
    try {
      const lamp = helpers.lightOf(app, "lamp");
      const bulb = helpers.lightOf(app, "bulb", { size: 0.5 });
      const frustum = helpers.cameraOf(app, {
        camera: () => ({ position: [Math.sin(angle) * 0.6, 0, 1.5], target: [Math.sin(angle) * 0.6, 0, 0], fov: 40, aspect: 1, near: 0.5, far: 1.5 }),
        color: "#ffff00", coneColor: "#ffff00", upColor: "#ffff00", targetColor: "#ffff00", crossColor: "#ffff00"
      });
      const first = await capture(app);
      const mounted = buffers(app);
      const lampBefore = box(lamp);
      app.nodes.require("lamp").setPosition(-2, 2.6, 0);
      app.nodes.require("bulb").setVisible(false);
      // Re-aim the arrow through its group handle: a quarter turn about Z takes +Y to +X.
      app.nodes.require("arrow").setRotation(0, 0, -Math.PI / 2);
      angle = Math.PI / 2;
      const second = await capture(app);
      const partial = { mounted, moved: buffers(app), lampBefore, lampAfter: box(lamp), bulbSegments: bulb.segmentCount, frustum: box(frustum) };
      // The cone's length is the light's range: shorten it from 2 to 1 over one second and sample halfway and at the end.
      app.nodes.require("lamp").setLight?.({ distance: 1 }, { transitionSeconds: 1 });
      for (let i = 0; i < 31; i += 1) await app.stepAsync!(1 / 60);
      const lampHalfway = box(lamp);
      for (let i = 0; i < 45; i += 1) await app.stepAsync!(1 / 60);
      const lampShort = box(lamp);
      // An explicit direction: the cone now points along +X.
      app.nodes.require("lamp").setLight?.({ direction: [1, 0, 0] });
      for (let i = 0; i < 2; i += 1) await app.stepAsync!(1 / 60);
      const result = {
        frames: { first, second },
        measurements: { ...partial, lampHalfway, lampShort, lampTurned: box(lamp), movedAfterLightEdits: buffers(app) },
        errors: errorsOf(app)
      };
      lamp.dispose(); bulb.dispose(); frustum.dispose();
      await app.stepAsync!(1 / 60);
      return { ...result, measurements: { ...result.measurements, after: buffers(app) } };
    } finally { app.dispose(); canvas.remove(); }
  },

  /** Directional, hemisphere and rect light helpers bound to their lights, each drawn in the light's own colour. */
  async lights(backend) {
    // A scene needs something to draw for the 3D renderer to mount: a small unlit marker under the hemisphere light.
    const { app, canvas } = await mount(backend, baseScene()
      .add(primitives.box({ name: "marker", size: [0.3, 0.3, 0.3], position: [0, -2.4, 0], material: material.basic({ color: "#ffff00" }) }))
      .add(lights.directional({ name: "sun", position: [-2, 1.5, 0], target: [-2, -1.5, 0], color: "#0000ff", intensity: 1 }).runtime({ id: "sun" }))
      .add(lights.hemisphere({ name: "sky", position: [0, 0.5, 0], skyColor: "#ffffff", groundColor: "#ff00ff", intensity: 1 }).runtime({ id: "sky" }))
      .add(lights.rect({ name: "panel", position: [2, 0, 0], target: [2, 0, 4], width: 1.5, height: 1, color: "#00ff00" }).runtime({ id: "panel" })));
    try {
      const sun = helpers.lightOf(app, "sun", { size: 1 });
      const sky = helpers.lightOf(app, "sky", { size: 0.7 });
      const panel = helpers.lightOf(app, "panel");
      const first = await capture(app);
      const mounted = buffers(app);
      const sunBefore = box(sun);
      const counts = { sunSegments: sun.segmentCount, skySegments: sky.segmentCount, panelSegments: panel.segmentCount };
      app.nodes.require("sun").setPosition(-2, 2.2, 0);
      // A runtime colour change on the light: the helper is drawn in the colour the light now has.
      app.nodes.require("sun").setLight?.({ color: "#ff0000" });
      app.nodes.require("panel").setVisible(false);
      const second = await capture(app);
      return {
        frames: { first, second },
        measurements: { mounted, moved: buffers(app), ...counts, panelSegmentsHidden: panel.segmentCount, sunBefore, sunAfter: box(sun), sky: box(sky) },
        errors: errorsOf(app)
      };
    } finally { app.dispose(); canvas.remove(); }
  },

  /** Procedural presets: a box drawn as line loops, a swept trefoil knot, a Mobius strip and a colour-mapped height field. */
  async presets(backend) {
    const elevation = createColorMap([[0, 0x0000ff], [1, 0xff0000]], { min: -1, max: 1, steps: 64 });
    const terrain = heightfieldGeometry({ size: 2, segments: 16, heightAt: (x) => x, colorAt: (_x, _z, height) => elevation.color(height) });
    const { app, canvas } = await mount(backend, baseScene()
      .add(lights.hemisphere({ skyColor: "#ffffff", groundColor: "#ffffff", intensity: 3 }))
      .add(geometry.custom(boxLineGeometry({ width: 1.6, height: 1.6, depth: 1.6, widthSegments: 4, heightSegments: 4, depthSegments: 4 }), { name: "room", position: [-1.6, 1.3, 0], material: { color: "#00ffff", unlit: true } }))
      .add(geometry.custom(sweepGeometry({ path: curvePresets.trefoilKnot(0.28), steps: 120, radius: 0.09, radialSegments: 8 }), { name: "knot", position: [1.6, 1.3, 0], material: material.basic({ color: "#ff0000" }) }))
      .add(geometry.custom(parametricSurface({ fn: surfacePresets.mobius(0.7, 0.45), uSegments: 6, vSegments: 64 }), { name: "strip", position: [-1.6, -1.4, 0], material: material.basic({ color: "#00ff00", side: "double" }) }))
      .add(geometry.custom(terrain, { name: "terrain", position: [1.6, -1.4, 0], rotation: [Math.PI / 2, 0, 0], material: material.pbr({ color: "#ffffff", roughness: 1, side: "double" }) })));
    try {
      const frame = await capture(app);
      return { frames: { frame }, measurements: { roomVertices: (boxLineGeometry({ widthSegments: 4, heightSegments: 4, depthSegments: 4 }).positions as Float32Array).length / 3 }, errors: errorsOf(app) };
    } finally { app.dispose(); canvas.remove(); }
  },

  /**
   * Extruded text from a typeface.json font authored here (1000 units per em): "I" is a bar, "O" a ring with a hole.
   * Front and back faces are red, sides blue, both unlit.
   */
  async text(backend) {
    const font = parseTypeface({
      resolution: 1000,
      boundingBox: { yMin: -200, yMax: 1000 },
      glyphs: {
        I: { ha: 400, o: "m 100 0 l 300 0 l 300 700 l 100 700 l 100 0" },
        O: { ha: 800, o: "m 350 0 q 700 350 700 0 q 350 700 700 700 q 0 350 0 700 q 350 0 0 0 m 350 150 q 150 350 150 150 q 350 550 150 550 q 550 350 550 550 q 350 150 550 150" }
      }
    });
    const built = createAuraTextGeometry("IO", font, { size: 2, depth: 0.5, curveSegments: 8, align: "center" });
    const titleScene = (rotation: readonly [number, number, number]) => baseScene().add(
      geometry.multiMaterial(built.geometry, [material.basic({ color: "#ff0000" }), material.basic({ color: "#0000ff" })], { name: "title", position: [0, -0.7, 0], rotation })
    );
    const measurements = { shapeCount: built.shapeCount, width: round(built.width), triangles: (built.geometry.positions as Float32Array).length / 9, groups: built.geometry.groups };
    const first = await mount(backend, titleScene([0, 0, 0]));
    let front: Frame;
    let errors: string[];
    try { front = await capture(first.app); errors = errorsOf(first.app); }
    finally { first.app.dispose(); first.canvas.remove(); }
    const second = await mount(backend, titleScene([0, 0.7, 0]));
    try {
      const turned = await capture(second.app);
      return { frames: { front, turned }, measurements, errors: [...errors, ...errorsOf(second.app)] };
    } finally { second.app.dispose(); second.canvas.remove(); }
  },

  /** A skeleton helper bound to a skinned, animated glTF model: bones track the rendered pose and the model's transform. */
  async skeleton(backend) {
    const response = await fetch(SOLDIER_URL);
    if (!response.ok) throw new Error(`fixture ${SOLDIER_URL} -> HTTP ${response.status}`);
    const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
    const sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const refs = defineModelAssets({ soldier: { url: SOLDIER_URL, sha256, animations: ["Idle", "Run", "TPose", "Walk"] } }, { license: "three.js examples (Soldier.glb)" }).refs;
    const { app, canvas } = await mount(backend, scene().background("#000000")
      .camera(camera.perspective({ position: [0, 1, 4.2], target: [0, 0.9, 0], fov: 40, near: 0.1, far: 50 }))
      .add(lights.hemisphere({ skyColor: "#ffffff", groundColor: "#404040", intensity: 0.4 }))
      .add(model(refs.soldier, { name: "hero", targetHeight: 1.8 }).runtime({ id: "hero" })));
    try {
      type Hero = AuraRuntimeNodeHandle & { readonly animation: AuraActorAnimationApi };
      const hero = app.nodes.require("hero") as Hero;
      const bones = helpers.skeletonOf(app, "hero");
      const emptyBeforeLoad = bones.segmentCount;
      hero.play("Run", { loop: true });
      let warmed = false;
      for (let attempt = 0; attempt < 400 && !warmed; attempt += 1) {
        await app.stepAsync!(1 / 30);
        warmed = bones.segmentCount > 0;
        if (!warmed) await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (!warmed) throw new Error(`soldier never animated or the skeleton helper stayed empty: state=${JSON.stringify(hero.animation.animationState() ?? null)} segments=${bones.segmentCount} evidence=${JSON.stringify(hero.importedAssetEvidence()?.skeleton?.boneCount ?? null)} errors=${JSON.stringify(errorsOf(app))}`);
      // An independent read of the same bone: the model part handle composes model matrix x bone world matrix.
      const handPart = hero.part?.("mixamorig:RightHand");
      if (!handPart) throw new Error("soldier has no mixamorig:RightHand part handle");
      const handAt = (): number[] => [...handPart.getWorldPosition()];
      const nearest = (): number => {
        const hand = handAt();
        let best = Infinity;
        for (const p of bones.positions) best = Math.min(best, Math.hypot(p[0] - hand[0]!, p[1] - hand[1]!, p[2] - hand[2]!));
        return best;
      };
      await app.stepAsync!(1 / 30);
      const mounted = buffers(app);
      const during: number[] = [];
      const handError: number[] = [];
      const handPath: number[][] = [];
      for (let i = 0; i < 30; i += 1) {
        await app.stepAsync!(1 / 30);
        during.push(buffers(app));
        handError.push(nearest());
        handPath.push(handAt());
      }
      const spread = Math.max(...[0, 1, 2].map((axis) => Math.max(...handPath.map((p) => p[axis]!)) - Math.min(...handPath.map((p) => p[axis]!))));
      const running = await capture(app, 1, 1 / 30);
      const centred = box(bones);
      hero.setPosition(0.9, 0, 0);
      const shifted = await capture(app, 1, 1 / 30);
      const moved = box(bones);
      const handErrorAfterMove = nearest();
      const segments = bones.segmentCount;
      hero.animation.crossFadeTo("Walk", 0.4);
      const removeIk = hero.animation.ik.add({
        kind: "two-bone",
        root: "mixamorig:RightArm",
        mid: "mixamorig:RightForeArm",
        tip: "mixamorig:RightHand",
        target: [1.2, 1.1, 0.25],
        pole: "auto"
      });
      let crossFadeIkError = 0;
      for (let i = 0; i < 8; i += 1) {
        await app.stepAsync!(1 / 30);
        crossFadeIkError = Math.max(crossFadeIkError, nearest());
      }
      removeIk();
      hero.visible = false;
      await app.stepAsync!(0);
      const hiddenModelSegments = bones.segmentCount;
      hero.visible = true;
      // Without the helper the same frame has no bone colours.
      bones.setVisible(false);
      const hidden = await capture(app, 1, 0);
      bones.dispose();
      await app.stepAsync!(0);
      return {
        frames: { running, shifted, hidden },
        measurements: {
          emptyBeforeLoad, segments, mounted, duringMin: Math.min(...during), duringMax: Math.max(...during),
          after: buffers(app), state: hero.animation.animationState() ?? null, handErrorMax: Math.max(...handError), handErrorAfterMove, handSpread: spread, centred, moved,
          crossFadeIkError, hiddenModelSegments
        },
        errors: errorsOf(app)
      };
    } finally { app.dispose(); canvas.remove(); }
  }
};

/** RGBA of the gizmo's own 2D canvas at a point in CSS pixels. */
function gizmoPixel(element: HTMLCanvasElement, x: number, y: number): number[] {
  const ratio = element.width / 128;
  return [...element.getContext("2d")!.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data];
}

let gizmoSession: { app: AuraApp; canvas: HTMLCanvasElement; gizmo: ReturnType<typeof helpers.viewGizmo>; backend: Backend; start: Record<string, unknown>; after?: Frame; animatingAfterClick?: boolean } | undefined;

async function gizmoStart(backend: Backend): Promise<GizmoStart> {
  // A body margin and a scrolled-in offset: the gizmo must still land on the canvas corner.
  document.body.style.margin = "24px";
  const { app, canvas } = await mount(backend, baseScene()
    .add(primitives.box({ name: "marker", size: [1, 1, 1], position: [2, 0, 0], material: material.basic({ color: "#ff0000" }) })));
  const gizmo = helpers.viewGizmo(app, { duration: 0.2 });
  const before = await capture(app);
  const points = gizmo.axes(128);
  const at = (axis: string) => points.find((point) => point.axis === axis)!;
  const rect = gizmo.element.getBoundingClientRect();
  const host = canvas.getBoundingClientRect();
  gizmoSession = {
    app, canvas, gizmo, backend,
    start: {
      xDisc: gizmoPixel(gizmo.element, at("+x").x + 6, at("+x").y - 6),
      yDisc: gizmoPixel(gizmo.element, at("+y").x + 6, at("+y").y - 6),
      zDisc: gizmoPixel(gizmo.element, at("+z").x + 6, at("+z").y - 6),
      corner: gizmoPixel(gizmo.element, 3, 3),
      xAt: [round(at("+x").x), round(at("+x").y)],
      cameraBefore: [...app.camera!.presented().position].map(round)
    }
  };
  return {
    click: [rect.left + at("+x").x, rect.top + at("+x").y],
    gizmoRect: [rect.left, rect.top, rect.width, rect.height],
    canvasRect: [host.left, host.top, host.width, host.height],
    before
  };
}

async function gizmoSettle(): Promise<void> {
  const session = gizmoSession;
  if (!session) throw new Error("gizmoStart was not called");
  session.animatingAfterClick = session.gizmo.animating;
  session.after = await capture(session.app, 30, 1 / 60);
}

async function gizmoFinish(): Promise<CaseResult> {
  const session = gizmoSession;
  if (!session?.after) throw new Error("gizmoStart and gizmoSettle were not called");
  const { app, canvas, gizmo, after, animatingAfterClick } = session;
  try {
    const points = gizmo.axes(128);
    const at = (axis: string) => points.find((point) => point.axis === axis)!;
    const measurements = {
      ...session.start,
      animatingAfterClick,
      animatingAtEnd: gizmo.animating,
      cameraAfter: [...app.camera!.presented().position].map(round),
      xAtAfter: [round(at("+x").x), round(at("+x").y)],
      zAtAfter: [round(at("+z").x), round(at("+z").y)],
      xDiscAfter: gizmoPixel(gizmo.element, at("+x").x + 6, at("+x").y - 6),
      zDiscAfter: gizmoPixel(gizmo.element, at("+z").x + 6, at("+z").y - 6)
    };
    gizmo.dispose();
    return {
      backend: session.backend,
      frames: { after },
      measurements: { ...measurements, removedFromDocument: !gizmo.element.isConnected },
      errors: errorsOf(app)
    };
  } finally { app.dispose(); canvas.remove(); gizmoSession = undefined; }
}

async function gizmoKeyboardCapture(backend: Backend): Promise<GizmoKeyboardResult> {
  const { app, canvas } = await mount(backend, baseScene());
  const gizmo = helpers.viewGizmo(app, { duration: 0 });
  try {
    const initial = app.camera!.presented();
    const radius = Math.hypot(...initial.position.map((value, i) => value - initial.target[i]!));
    const axes = [];
    for (const [index, key] of ["x", "y", "z"].entries()) for (const shiftKey of [false, true]) {
      gizmo.element.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true }));
      await app.stepAsync!(1 / 60);
      const { position, target } = app.camera!.presented();
      const offset = position.map((value, i) => value - target[i]!);
      axes.push({ dot: (shiftKey ? -1 : 1) * offset[index]! / Math.hypot(...offset), radiusError: Math.abs(Math.hypot(...offset) - radius) });
    }
    const countColored = async (blob: Blob) => {
      const bitmap = await createImageBitmap(blob);
      const surface = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = surface.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pixels = ctx.getImageData(0, 0, surface.width, surface.height).data;
      let colored = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (Math.max(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) - Math.min(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) > 40) colored++;
      }
      return colored;
    };
    const plain = await countColored(await app.capture!({ type: "png-blob" }) as Blob);
    const composited = await countColored(await gizmo.capture());
    gizmo.setVisible(false);
    const hidden = await countColored(await gizmo.capture());
    gizmo.dispose();
    return { axes, plain, composited, hidden, removed: !gizmo.element.isConnected };
  } finally { gizmo.dispose(); app.dispose(); canvas.remove(); }
}

window.__S07B_HELPERS__ = {
  gizmoStart,
  gizmoSettle,
  gizmoFinish,
  gizmoKeyboardCapture,
  cases: Object.keys(CASES),
  async run(id, backend) {
    const run = CASES[id];
    if (!run) throw new Error(`unknown case ${id}`);
    return { backend, ...(await run(backend)) };
  }
};
