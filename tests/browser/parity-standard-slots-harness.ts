import { camera, createAuraApp, defineAuraAssets, geometry, lights, material, model, primitives, scene, texture } from "@aura3d/engine";

/**
 * three.js r187 parity, step 8 (second pass): renders `material.pbr` with `displacementMap`, `alphaMap` and `lightMap`
 * on a requested backend, on a primitive and on an imported glTF model, and returns the frames as raw RGBA so the spec
 * asserts on pixels. Tone mapping and dither are off. Frames are 128 x 128 unless a case asks for another size.
 */
type Backend = "webgl2" | "webgpu";
interface Frame { readonly rgba: string; readonly png: string; readonly size: number }
interface CaseResult { readonly backend: string; readonly frames: Readonly<Record<string, Frame>>; readonly errors: readonly string[] }
/** Model fixtures the spec serves: url and SHA-256 per name. */
type Fixtures = Readonly<Record<string, { readonly url: string; readonly sha256: string }>>;

declare global {
  interface Window { __S08B_SLOTS__?: { readonly cases: readonly string[]; run(id: string, backend: Backend, fixtures: Fixtures): Promise<CaseResult> } }
}

function data(width: number, height: number, bytes: readonly number[]) {
  const handle = texture.data({ width, height, data: new Uint8Array(bytes), colorSpace: "linear" });
  handle.minFilter = "nearest";
  handle.magFilter = "nearest";
  handle.generateMipmaps = false;
  handle.wrapS = "clamp";
  handle.wrapT = "clamp";
  return handle;
}

/** A camera-facing quad, x and y in -1.2..1.2. `uv1s` mirror `uvs` left to right, so the two sets are told apart. */
function quad(normals: readonly number[]) {
  return geometry.dynamic({
    positions: new Float32Array([-1.2, -1.2, 0, 1.2, -1.2, 0, 1.2, 1.2, 0, -1.2, 1.2, 0]),
    normals: new Float32Array(normals),
    uvs: new Float32Array([0.25, 0.25, 0.75, 0.25, 0.75, 0.75, 0.25, 0.75]),
    uv1s: new Float32Array([0.75, 0.25, 0.25, 0.25, 0.25, 0.75, 0.75, 0.75]),
    indices: [0, 1, 2, 0, 2, 3]
  });
}

type Material = ReturnType<typeof material.pbr>;
type Node = ReturnType<typeof primitives.sphere>;
interface RenderOptions { readonly background?: string; readonly lights?: readonly unknown[]; readonly camera?: unknown; readonly size?: number }

async function render(backend: Backend, nodes: readonly unknown[], options: RenderOptions = {}): Promise<{ frame: Frame; errors: string[]; backend: string }> {
  const size = options.size ?? 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  document.body.append(canvas);
  let builder = scene().background(options.background ?? "#000000")
    .camera((options.camera ?? camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 42 })) as never);
  for (const light of options.lights ?? []) builder = builder.add(light as never);
  for (const node of nodes) builder = builder.add(node as never);
  const app = createAuraApp(canvas, {
    autoStart: false, resize: false, pixelRatio: 1, strict: true,
    renderer: { qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw" },
    output: { toneMapping: "none", dither: false },
    scene: builder
  } as never);
  try {
    await app.ready();
    if (app.backend !== backend) throw new Error(`BACKEND_MISMATCH:${backend}:${String(app.backend)}`);
    for (let i = 0; i < 3; i += 1) await app.stepAsync!(1 / 60);
    const blob = await app.capture?.({ type: "png-blob" });
    if (!(blob instanceof Blob)) throw new Error("CAPTURE_MISSING");
    const bitmap = await createImageBitmap(blob);
    const surface = new OffscreenCanvas(size, size);
    const context = surface.getContext("2d");
    if (!context) throw new Error("CAPTURE_2D_MISSING");
    context.drawImage(bitmap, 0, 0, size, size);
    bitmap.close();
    const pixels = context.getImageData(0, 0, size, size).data;
    let binary = "";
    for (let i = 0; i < pixels.length; i += 1) binary += String.fromCharCode(pixels[i]!);
    const reader = new FileReader();
    const png = await new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    const errors = (app.diagnostics().errors ?? []).map(String);
    return { frame: { rgba: btoa(binary), png, size }, errors, backend: String(app.backend) };
  } finally {
    app.dispose();
    canvas.remove();
  }
}

const FACING = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
const SIDEWAYS = [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0];
const quadNode = (surface: Material, normals: readonly number[] = FACING): Node => geometry.custom(quad(normals), { name: "q", material: surface }) as Node;
/** A surface that is white whatever the light does, so a silhouette is read without lighting. */
const glowing = (options: Parameters<typeof material.pbr>[0] = {}): Material => material.pbr({ color: "#000000", emissive: "#ffffff", emissiveIntensity: 1, ...options });
/** A matte white surface that shows only the light it receives. */
const matte = (options: Parameters<typeof material.pbr>[0] = {}): Material => material.pbr({ color: "#ffffff", roughness: 1, metalness: 0, ...options });
/** A matte mid-grey surface: the scene's ambient light leaves it well below white, so added light is measurable. */
const grey = (options: Parameters<typeof material.pbr>[0] = {}): Material => matte({ color: "#808080", ...options });
/** Left texel white, right texel black. */
const bake = () => data(2, 1, [255, 255, 255, 255, 0, 0, 0, 255]);
/** Green channel 255 on the left, 0 on the right. */
const mask = () => data(2, 1, [0, 255, 0, 255, 0, 0, 0, 255]);

function modelAssets(fixtures: Fixtures) {
  const entry = (name: string) => ({
    type: "model" as const, format: "glb" as const, url: fixtures[name]!.url, hash: `sha256-${fixtures[name]!.sha256}`,
    integrity: { version: 1, digest: `sha256-${fixtures[name]!.sha256}` }, metadata: { license: "MIT" }
  });
  return defineAuraAssets({ glowQuad: entry("glowQuad"), matteQuad: entry("matteQuad"), plainQuad: entry("plainQuad") } as never) as unknown as Record<"glowQuad" | "matteQuad" | "plainQuad", Parameters<typeof model>[0]>;
}
/** The model rests on the ground, so the 2.4-unit quad spans y 0..2.4: this camera frames it as the primitive quad is. */
const modelView = { camera: camera.perspective({ position: [0, 1.2, 4], target: [0, 1.2, 0], fov: 42 }) };

const CASES: Record<string, (backend: Backend, fixtures: Fixtures) => Promise<Record<string, Awaited<ReturnType<typeof render>>>>> = {
  /**
   * Displacement on a primitive: the quad's normals point along +x and the height map is black on the bottom row, white
   * on the top, so the top edge moves right by `displacementScale` and the silhouette becomes a parallelogram.
   */
  async displacement(backend) {
    const height = () => data(1, 2, [0, 0, 0, 255, 255, 255, 255, 255]);
    return {
      flat: await render(backend, [quadNode(glowing(), SIDEWAYS)]),
      displaced: await render(backend, [quadNode(glowing({ displacementMap: height(), displacementScale: 0.8 }), SIDEWAYS)]),
      biased: await render(backend, [quadNode(glowing({ displacementMap: height(), displacementScale: 0, displacementBias: -0.8 }), SIDEWAYS)])
    };
  },
  /**
   * A displaced mesh casts its shadow from the displaced shape. The blocker is a small horizontal quad whose normals
   * point along +x; a mid-grey height map (128 / 255) at scale 2 moves it 1.0039 object units, 0.3012 world units at
   * the node's 0.3 scale. `moved` is the same quad without displacement, placed 0.3012 units along +x. Each is rendered
   * with and without shadows, so the difference isolates the shadow.
   */
  async displacedShadow(backend) {
    const sun = (shadow: boolean) => lights.directional({ name: "sun", position: [0, 6, 0.01], target: [0, 0, 0], intensity: 2, shadow });
    const floor = () => primitives.plane({ name: "floor", size: [8, 1, 8], material: matte(), receiveShadow: true, castShadow: false }).position(0, -1, 0) as Node;
    const blocker = (surface: Material, x: number) => (geometry.custom(quad(SIDEWAYS), { name: "blocker", material: surface, castShadow: true }) as Node)
      .rotate(-Math.PI / 2, 0, 0).scale(0.3).position(x, 0.6, 0) as Node;
    const plain = () => matte({ doubleSided: true });
    const displaced = () => matte({ doubleSided: true, displacementMap: data(1, 1, [128, 128, 128, 255]), displacementScale: 2 });
    const view = { camera: camera.perspective({ position: [0, 7, 5], target: [0.6, -1, 0], fov: 42 }) };
    const pair = async (name: string, make: () => Node) => ({
      [name]: await render(backend, [floor(), make()], { lights: [sun(true)], ...view }),
      [`${name}Unshadowed`]: await render(backend, [floor(), make()], { lights: [sun(false)], ...view })
    });
    return {
      ...await pair("base", () => blocker(plain(), 0)),
      ...await pair("displaced", () => blocker(displaced(), 0)),
      ...await pair("moved", () => blocker(plain(), 0.3012))
    };
  },
  /**
   * Alpha map on a primitive, over a blue background. `cutout` uses the existing mask mode: the right half (green 0)
   * is discarded. `blend` and `opacity` are the same half-transparent surface, one through a uniform alpha map and
   * one through the existing `opacity`, so the map is compared with existing blending on the same backend.
   */
  async alphaMap(backend) {
    const half = () => data(1, 1, [0, 128, 0, 255]);
    return {
      opaque: await render(backend, [quadNode(glowing())], { background: "#0000ff" }),
      cutout: await render(backend, [quadNode(glowing({ alphaMap: mask(), alphaMode: "mask", alphaCutoff: 0.5 }))], { background: "#0000ff" }),
      blended: await render(backend, [quadNode(glowing({ alphaMap: mask(), alphaMode: "blend" }))], { background: "#0000ff" }),
      blend: await render(backend, [quadNode(glowing({ alphaMap: half(), alphaMode: "blend" }))], { background: "#0000ff" }),
      opacity: await render(backend, [quadNode(glowing({ opacity: 128 / 255 }))], { background: "#0000ff" })
    };
  },
  /**
   * Light map on a mid-grey primitive lit only by the scene's ambient light. The second UV set is mirrored, so the
   * bright texel lands on the right through UV set 2 (the default) and on the left through UV set 1.
   */
  async lightMap(backend) {
    return {
      none: await render(backend, [quadNode(grey())]),
      uv2: await render(backend, [quadNode(grey({ lightMap: bake(), lightMapIntensity: Math.PI }))]),
      uv1: await render(backend, [quadNode(grey({ lightMap: bake(), lightMapIntensity: Math.PI, texCoords: { lightMap: 0 } }))]),
      dim: await render(backend, [quadNode(grey({ lightMap: bake(), lightMapIntensity: Math.PI / 4 }))])
    };
  },
  /** The same three slots on an imported glTF model, set through `model(asset, { material })`. */
  async importedModel(backend, fixtures) {
    const assets = modelAssets(fixtures);
    const glow = (surface?: Record<string, unknown>) => model(assets.glowQuad, { name: "quad", targetMaxDimension: 2.4, ...(surface ? { material: surface } : {}) } as never);
    const lit = (surface?: Record<string, unknown>) => model(assets.matteQuad, { name: "quad", targetMaxDimension: 2.4, ...(surface ? { material: surface } : {}) } as never);
    return {
      flat: await render(backend, [glow()], { background: "#0000ff", ...modelView }),
      // A mid-grey height at scale 1.6 moves every vertex 0.8 units along the model's +x normals.
      displaced: await render(backend, [glow({ displacementMap: data(1, 1, [128, 128, 128, 255]), displacementScale: 1.6 })], { background: "#0000ff", ...modelView }),
      masked: await render(backend, [glow({ alphaMap: mask() })], { background: "#0000ff", ...modelView }),
      unlit: await render(backend, [lit()], modelView),
      uv2: await render(backend, [lit({ lightMap: bake(), lightMapIntensity: Math.PI })], modelView),
      uv1: await render(backend, [lit({ lightMap: bake(), lightMapIntensity: Math.PI, texCoords: { lightMap: 0 } })], modelView),
      // The same light map on a file that samples only TEXCOORD_0: the loader keeps one UV set for it.
      droppedUv2: await render(backend, [model(assets.plainQuad, { name: "quad", targetMaxDimension: 2.4, material: { lightMap: bake(), lightMapIntensity: Math.PI } } as never)], modelView)
    };
  },
  /**
   * A light map on a floor that receives a contact-hardening sun shadow (the scene of the lights worker's contact
   * hardening check: a tall thin wall lit at 45 degrees, seen from above). The light map has a UV offset, so its
   * values and the shadow's two contact-hardening values are all non-zero at once.
   */
  async lightMapWithContactHardening(backend) {
    const shifted = () => { const handle = bake(); handle.wrapS = "repeat"; handle.offset = [0.5, 0]; return handle; };
    const run = (shadow: Record<string, unknown>, lightMapped: boolean) => render(backend, [
      primitives.plane({ name: "floor", size: [16, 1, 16], material: matte(lightMapped ? { lightMap: shifted(), lightMapIntensity: 0.5, texCoords: { lightMap: 0 } } : {}), receiveShadow: true, castShadow: false }).position(0, 0, 0),
      primitives.box({ name: "wall", size: [0.2, 6, 2.4], material: matte(), castShadow: true, receiveShadow: false }).position(-3, 3, 0)
    ], {
      size: 256,
      lights: [lights.directional({ name: "sun", position: [-6, 6, 0], target: [0, 0, 0], intensity: 2, shadow: { fit: { center: [0, 0, 0], extent: 8, depth: 40 }, mapSize: 1024, ...shadow } as never })],
      camera: camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 4 })
    });
    const hardening = { contactHardening: true, lightSize: 0.12 };
    return {
      hardeningLightMap: await run(hardening, true),
      hardening: await run(hardening, false),
      plainLightMap: await run({}, true),
      plain: await run({}, false)
    };
  }
};

window.__S08B_SLOTS__ = {
  cases: Object.keys(CASES),
  async run(id, backend, fixtures) {
    if (backend === "webgpu") {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      if (!await gpu?.requestAdapter()) throw new Error("WEBGPU_ADAPTER_MISSING");
    }
    const renders = await CASES[id]!(backend, fixtures);
    const frames: Record<string, Frame> = {};
    const errors: string[] = [];
    for (const [name, result] of Object.entries(renders)) {
      frames[name] = result.frame;
      errors.push(...result.errors.map((error) => `${name}: ${error}`));
      if (result.backend !== backend) errors.push(`${name}: drew on ${result.backend}`);
    }
    return { backend, frames, errors };
  }
};
