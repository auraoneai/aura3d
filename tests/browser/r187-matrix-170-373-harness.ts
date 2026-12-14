import { camera, createAuraApp, environments, geometry, lights, material, primitives, scene, shadows, sky, texture } from "@aura3d/engine";
import { FIXTURE } from "./r187-matrix-170-373-fixture";

/**
 * three.js r187 parity, matrix rows R187-170..373 (Stream E): renders each render-path builder on a requested backend
 * and returns raw RGBA frames plus counters. Frames are 256 x 256, tone mapping and dither off, production renderer,
 * no fallback. The spec `r187-matrix-170-373.spec.ts` asserts on the pixels.
 */
type Backend = "webgl2" | "webgpu";
interface Frame { readonly rgba: string; readonly png: string }
interface Shot { readonly frame: Frame; readonly metrics: Readonly<Record<string, number>> }
interface CaseResult { readonly backend: string; readonly frames: Readonly<Record<string, Frame>>; readonly metrics: Readonly<Record<string, Readonly<Record<string, number>>>>; readonly errors: readonly string[] }

declare global {
  interface Window { __R187_E__?: { readonly cases: readonly string[]; run(id: string, backend: Backend): Promise<CaseResult> } }
}

const SIZE = 256;
type App = ReturnType<typeof createAuraApp>;
type Vec3 = readonly [number, number, number];

async function render(backend: Backend, nodes: readonly unknown[], view: unknown, frames = 3): Promise<Shot> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.body.append(canvas);
  let builder = scene().background("#000000").camera(view as never);
  for (const node of nodes) builder = builder.add(node as never);
  const app: App = createAuraApp(canvas, {
    autoStart: false, resize: false, pixelRatio: 1, strict: true,
    renderer: { qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw" },
    output: { toneMapping: "none", dither: false },
    scene: builder
  } as never);
  try {
    await app.ready();
    if (app.backend !== backend) throw new Error(`BACKEND_MISMATCH:${backend}:${String(app.backend)}`);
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
    const png = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    const lighting = (app as { lighting?: { diagnostics(): { shadows: readonly unknown[] } } }).lighting?.diagnostics();
    return {
      frame: { rgba: btoa(binary), png },
      metrics: { drawCalls: diagnostics.drawCalls, errors: (diagnostics.errors ?? []).length, shadowRows: lighting?.shadows.length ?? -1 }
    };
  } finally {
    app.dispose();
    canvas.remove();
  }
}

const view = (position: Vec3, target: Vec3, extra: Record<string, unknown> = {}) => camera.perspective({ position, target, fov: 40, ...extra } as never);


/** Perforated caster: a 2 x 2 plate at y = 2 with a 0.6 x 0.6 hole, plus a quad over its +x/+z corner at y = 2.2. */
function perforatedCaster(): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  const indices: number[] = [];
  const quad = (x0: number, x1: number, z0: number, z1: number, y: number): void => {
    const base = positions.length / 3;
    positions.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };
  quad(-1, 1, 0.3, 1, 2);
  quad(-1, 1, -1, -0.3, 2);
  quad(-1, -0.3, -0.3, 0.3, 2);
  quad(0.3, 1, -0.3, 0.3, 2);
  quad(0.3, 1, 0.3, 1, 2.2);
  return { positions, indices };
}

function equirectWithLandmark(): ReturnType<typeof texture.data> {
  const width = 512, height = 256;
  const data = new Uint8Array(width * height * 4);
  const { height: h, landmark, landmarkDeg } = FIXTURE.grounded;
  const d = [landmark[0], landmark[1] - h, landmark[2]];
  const len = Math.hypot(d[0]!, d[1]!, d[2]!);
  const target = d.map((x) => x / len);
  const cosLimit = Math.cos((landmarkDeg * Math.PI) / 180);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) / width, v = (y + 0.5) / height;
      const theta = v * Math.PI, phi = (u - 0.5) * 2 * Math.PI;
      const dir = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
      const dot = dir[0]! * target[0]! + dir[1]! * target[1]! + dir[2]! * target[2]!;
      const rgba = dot >= cosLimit ? [255, 0, 0, 255] : v < 0.5 ? [90, 140, 230, 255] : [120, 110, 100, 255];
      data.set(rgba, (y * width + x) * 4);
    }
  }
  return texture.data({ width, height, format: "rgba8", data, colorSpace: "srgb" } as never);
}

function cornerTexture(): ReturnType<typeof texture.data> {
  // Row 0 (first in memory) holds red, green; row 1 holds blue, white.
  const data = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
  return texture.data({ width: 2, height: 2, format: "rgba8", data, colorSpace: "srgb" } as never);
}

const CASES: Record<string, (backend: Backend) => Promise<Record<string, Shot>>> = {
  /** R187-179: constant red and green environments on mirror-metal spheres of three roughnesses. */
  async colorEnvironment(backend) {
    const { roughness, x, camera: eye } = FIXTURE.colorSpheres;
    const spheres = () => roughness.map((value, index) => primitives.sphere({
      name: `probe ${index}`, material: material.pbr({ color: "#ffffff", metallic: 1, roughness: value })
    }).position(x[index]!, 0, 0).scale(1.2));
    const shot = (color: string, background: boolean) => render(backend, [environments.color({ color, background }), ...spheres()], view(eye, [0, 0, 0]));
    return { red: await shot("#ff0000", false), green: await shot("#00ff00", false), redBackground: await shot("#ff0000", true) };
  },
  /** R187-180: the six cardinal background views and a mirror sphere seen from +Z and after a 90 degree turn to +X. */
  async debugEnvironment(backend) {
    const env = () => environments.debug();
    const out: Record<string, Shot> = {};
    const views: Record<string, [Vec3, Vec3?]> = {
      px: [[1, 0, 0]], nx: [[-1, 0, 0]], py: [[0, 1, 0], [0, 0, -1]], ny: [[0, -1, 0], [0, 0, 1]], pz: [[0, 0, 1]], nz: [[0, 0, -1]]
    };
    for (const [name, [target, up]] of Object.entries(views)) out[name] = await render(backend, [env()], view([0, 0, 0], target, up ? { up } : {}));
    const mirror = () => primitives.sphere({ name: "mirror", material: material.pbr({ color: "#ffffff", metallic: 1, roughness: 0 }) });
    out.mirrorFront = await render(backend, [env(), mirror()], view([0, 0, 4], [0, 0, 0]));
    out.mirrorTurned = await render(backend, [env(), mirror()], view([4, 0, 0], [0, 0, 0]));
    return out;
  },
  /** R187-185: a grounded skybox with a red landmark on the floor, seen from two horizontally dollied cameras. */
  async groundedSkybox(backend) {
    const { height, radius, cameras, targets } = FIXTURE.grounded;
    const map = equirectWithLandmark();
    const out: Record<string, Shot> = {};
    for (let i = 0; i < cameras.length; i += 1) {
      out[`dolly${i}`] = await render(backend, [environments.grounded({ map, height, radius, resolution: 128 })], view(cameras[i]!, targets[i]!, { far: 500 }));
    }
    return out;
  },
  /** R187-188: a perforated caster's planar shadow on a tilted unlit plane, at two caster poses. */
  async planarShadow(backend) {
    const { tilt, light, poses, camera: eye } = FIXTURE.planar;
    const n: Vec3 = [0, Math.cos(tilt), Math.sin(tilt)];
    const v: Vec3 = [0, n[2], -n[1]];
    const corners = [[-5, -5], [5, -5], [5, 5], [-5, 5]].map(([a, b]) => [a!, b! * v[1], b! * v[2]]).flat();
    const receiver = () => geometry.custom({ kind: "aura-custom-geometry", positions: corners, indices: [0, 1, 2, 0, 2, 3] }, {
      name: "receiver", material: material.basic({ color: "#ffffff", side: "double" })
    });
    const out: Record<string, Shot> = {};
    out.lit = await render(backend, [receiver()], view(eye, [0, 0, 0]));
    for (let i = 0; i < poses.length; i += 1) {
      const [tx, ty, tz] = poses[i]!;
      out[`pose${i}`] = await render(backend, [receiver(), shadows.planar({
        caster: perforatedCaster(), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tx, ty, tz, 1],
        plane: { normal: n }, light: { position: light }, opacity: 0.5
      })], view(eye, [0, 0, 0]));
    }
    return out;
  },
  /** R187-184: one sun vector drives sky.preetham and lights.sun; the post's shadow points away from the sun. */
  async sunLight(backend) {
    const { hours, camera: eye } = FIXTURE.sun;
    const nodes = (sun: { elevationDeg: number; azimuthDeg: number }, shadow: boolean) => [
      sky.preetham({ sun }),
      lights.sun({ sun, intensity: 3, ...(shadow ? {} : { shadow: false }) }),
      primitives.plane({ name: "floor", size: [16, 1, 16], material: material.pbr({ color: "#ffffff", roughness: 1, metallic: 0 }), receiveShadow: true, castShadow: false }),
      primitives.box({ name: "post", size: [0.4, 2, 0.4], material: material.pbr({ color: "#ffffff", roughness: 1, metallic: 0 }), castShadow: true }).position(0, 1, 0)
    ];
    const out: Record<string, Shot> = {};
    for (const hour of hours) {
      const sun = lights.sunPosition(hour);
      const shadowed = await render(backend, nodes(sun, true), view(eye, [0, 0, 0]));
      out[`h${hour}`] = { ...shadowed, metrics: { ...shadowed.metrics, sunAzimuthDeg: sun.azimuthDeg, sunElevationDeg: sun.elevationDeg } };
      out[`h${hour}ref`] = await render(backend, nodes(sun, false), view(eye, [0, 0, 0]));
    }
    const dusk = { elevationDeg: -2, azimuthDeg: 270 };
    out.dusk = await render(backend, nodes(dusk, true), view(eye, [0, 0, 0]));
    out.duskRef = await render(backend, nodes(dusk, false), view(eye, [0, 0, 0]));
    return out;
  },
  /**
   * R187-184 diagnostics (reported, not asserted): the 8 h sun as `lights.directional` with the same position and the
   * sun's default shadow, the same light with a fixed shadow box (the parity-lights path), the 8 h scene from an oblique
   * camera, and unshadowed +X (red) and -Z (blue) markers from the overhead camera, to separate camera from shadow.
   */
  async sunDiagnostics(backend) {
    const { camera: eye, oblique } = FIXTURE.sun;
    const sun = lights.sunPosition(8);
    const d = [Math.cos(sun.elevationDeg * Math.PI / 180) * Math.sin(sun.azimuthDeg * Math.PI / 180), Math.sin(sun.elevationDeg * Math.PI / 180),
      Math.cos(sun.elevationDeg * Math.PI / 180) * Math.cos(sun.azimuthDeg * Math.PI / 180)];
    const position: Vec3 = [d[0]! * 100, d[1]! * 100, d[2]! * 100];
    const white = () => material.pbr({ color: "#ffffff", roughness: 1, metallic: 0 });
    const stage = (light: unknown) => [
      sky.preetham({ sun }), light,
      primitives.plane({ name: "floor", size: [16, 1, 16], material: white(), receiveShadow: true, castShadow: false }),
      primitives.box({ name: "post", size: [0.4, 2, 0.4], material: white(), castShadow: true }).position(0, 1, 0)
    ];
    const directional = (shadow: unknown) => lights.directional({ name: "key", position, target: [0, 0, 0], intensity: 3, shadow: shadow as never });
    const markers = [
      primitives.plane({ name: "floor", size: [16, 1, 16], material: material.basic({ color: "#404040" }) }),
      primitives.box({ name: "plusX", size: [0.8, 0.2, 0.8], material: material.basic({ color: "#ff0000" }) }).position(3, 0.1, 0),
      primitives.box({ name: "minusZ", size: [0.8, 0.2, 0.8], material: material.basic({ color: "#0000ff" }) }).position(0, 0.1, -3)
    ];
    return {
      directional: await render(backend, stage(directional({ cascades: 2, blend: 0.15, bias: 0.002 })), view(eye, [0, 0, 0])),
      directionalRef: await render(backend, stage(directional(false)), view(eye, [0, 0, 0])),
      fixed: await render(backend, stage(directional({ fit: { center: [0, 0, 0], extent: 8, depth: 30 }, mapSize: 1024 })), view(eye, [0, 0, 0])),
      oblique: await (async () => {
        const shot = await render(backend, stage(lights.sun({ sun, intensity: 3 })), view(oblique, [0, 0, 0]));
        return { ...shot, metrics: { ...shot.metrics, sunAzimuthDeg: sun.azimuthDeg, sunElevationDeg: sun.elevationDeg } };
      })(),
      obliqueRef: await render(backend, stage(lights.sun({ sun, intensity: 3, shadow: false })), view(oblique, [0, 0, 0])),
      markers: await render(backend, markers, view(eye, [0, 0, 0]))
    };
  },
  /** R187-353: a 2 x 3 x 4 box with and without six face groups and one material, from three orbit angles. */
  async boxGroups(backend) {
    const out: Record<string, Shot> = {};
    const box = (groups: boolean) => primitives.box({
      name: "box", size: [2, 3, 4], material: material.basic({ color: "#c08040" }),
      params: { widthSegments: 2, heightSegments: 3, depthSegments: 4, ...(groups ? { materialGroups: true } : {}) }
    });
    for (const [index, angle] of [0, 2.1, 4.2].entries()) {
      const eye: Vec3 = [9 * Math.sin(angle), 5, 9 * Math.cos(angle)];
      out[`plain${index}`] = await render(backend, [box(false)], view(eye, [0, 0, 0]));
      out[`grouped${index}`] = await render(backend, [box(true)], view(eye, [0, 0, 0]));
    }
    return out;
  },
  /** R187-365: labeled corners on the XY wall and the XZ ground, and a flat normal map lit from the viewer. */
  async planeLayout(backend) {
    const map = cornerTexture();
    const flat = texture.data({ width: 1, height: 1, format: "rgba8", data: new Uint8Array([128, 128, 255, 255]) } as never);
    return {
      wall: await render(backend, [primitives.plane({ name: "wall", size: [3, 3, 1], params: { layout: "xy" }, material: material.basic({ map }) })], view([0, 0, 6], [0, 0, 0])),
      ground: await render(backend, [primitives.plane({ name: "ground", size: [3, 1, 3], material: material.basic({ map }) })], view([0, 6, 0.001], [0, 0, 0])),
      wallLit: await render(backend, [
        lights.directional({ position: [0, 0, 10], target: [0, 0, 0], intensity: 2 }),
        primitives.plane({ name: "wall", size: [3, 3, 1], params: { layout: "xy" }, material: material.lambert({ color: "#ffffff", normalMap: flat }) })
      ], view([0, 0, 6], [0, 0, 0])),
      groundLit: await render(backend, [
        lights.directional({ position: [0, 10, 0.001], target: [0, 0, 0], intensity: 2 }),
        primitives.plane({ name: "ground", size: [3, 1, 3], material: material.lambert({ color: "#ffffff", normalMap: flat }) })
      ], view([0, 6, 0.001], [0, 0, 0]))
    };
  }
};

window.__R187_E__ = {
  cases: Object.keys(CASES),
  async run(id, backend) {
    const make = CASES[id];
    if (!make) return { backend: "none", frames: {}, metrics: {}, errors: [`unknown case ${id}`] };
    const shots = await make(backend);
    const frames: Record<string, Frame> = {};
    const metrics: Record<string, Readonly<Record<string, number>>> = {};
    for (const [name, shot] of Object.entries(shots)) { frames[name] = shot.frame; metrics[name] = shot.metrics; }
    return { backend, frames, metrics, errors: [] };
  }
};
