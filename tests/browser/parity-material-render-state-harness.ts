/**
 * three.js r187 parity (s04) harness: one small scene per material render-state option, drawn through the public
 * `@aura3d/engine` entry on the back end named in the query string (`?backend=webgl2` or `?backend=webgpu`).
 *
 * Every scene uses unlit materials on a black background with tone mapping off, an orthographic camera looking
 * down -Z, and no post effects, so a pixel is the material colour or the background and the assertions in
 * `parity-material-render-state.spec.ts` can be exact about which surface won.
 */
import { camera, createAuraApp, environments, lights, material, model, primitives, scene, texture, tsl, type AuraMaterialSpec, type AuraModelOptions, type AuraSceneBuilder } from "@aura3d/engine";

const SIZE = 96;
type Rgba = readonly [number, number, number, number];

interface CaseResult {
  readonly id: string;
  readonly backend: string;
  readonly drawCalls: number;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  /** Shader programs the renderer could not build or run for this frame (stage and message). */
  readonly shaderFailures: readonly string[];
  /** Named probe points, each the mean of a 5x5 block. */
  readonly probes: Readonly<Record<string, Rgba>>;
  /** Share of pixels in the central 60% whose red channel exceeds the green channel by more than 60. */
  readonly redShare: number;
  /** Share of all pixels brighter than the background (sum of channels above 60): how much of the frame is drawn. */
  readonly litShare: number;
  /**
   * Shading facets across the middle row: the number of distinct brightness plateaus (runs of at least 3 pixels
   * whose red channel stays within 2) and the largest brightness step between neighbouring pixels on the surface.
   */
  readonly facets: { readonly plateaus: number; readonly largestStep: number; readonly surfacePixels: number };
  readonly width: number;
  readonly height: number;
  readonly dataUrl: string;
  /** Set when the case could not be mounted or drawn; the other fields are then empty. */
  readonly failure?: string;
}

declare global {
  interface Window {
    __PARITY_S04__?: { readonly status: "ready"; readonly backend: string; readonly requested: string; readonly cases: readonly CaseResult[]; readonly builders: readonly string[] } | { readonly status: "error"; readonly error: string };
  }
}

const requested = new URLSearchParams(location.search).get("backend") === "webgpu" ? "webgpu" : "webgl2";

/** A camera-facing quad (the plane primitive lies in XZ, so it is tipped up to face +Z). */
const quad = (name: string, spec: AuraMaterialSpec, z: number, size: number, extra: { readonly renderOrder?: number; readonly x?: number } = {}) =>
  primitives.plane({ name, size: [size, 1, size], material: spec, ...(extra.renderOrder === undefined ? {} : { renderOrder: extra.renderOrder }) })
    .rotate(Math.PI / 2, 0, 0).position(extra.x ?? 0, 0, z);

const flat = (color: string, extra: AuraMaterialSpec = {}): AuraMaterialSpec => material.pbr({ color, unlit: true, ...extra });

const RED = "#ff0000";
const GREEN = "#00ff00";
const BLUE = "#0000ff";
const WHITE = "#ffffff";

/**
 * A custom shader that paints opaque red, with a WGSL twin so it also runs on the WebGPU back end. The WGSL vertex
 * stage remaps clip depth from -1..1 to WebGPU's 0..1 itself, as the shipped custom shaders do: the engine's default
 * WGSL vertex stage does not, so geometry in the near half of the depth range is clipped with it.
 */
const CUSTOM_RED = {
  glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(1.0, 0.0, 0.0, 1.0); }" },
  wgsl: {
    vertex: `override a3dZeroToOneProjection: bool = false;
@vertex fn vs_main(@location(0) position: vec3<f32>) -> @builtin(position) vec4<f32> {
  let clip = aura.u_modelViewProjection * vec4<f32>(position, 1.0);
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}`,
    fragment: "@fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(1.0, 0.0, 0.0, 1.0); }"
  }
} as const;

/**
 * The builders with their own option types (s04b). Each draws a 1.6 quad; `extra` is spread into its options, so the
 * same call proves an option on every one of them. `material.shadow` is left out: it draws nothing without a shadow.
 */
const whitePixel = () => texture.data({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
const BUILDERS: Readonly<Record<string, (extra: Record<string, unknown>) => AuraMaterialSpec>> = {
  toon: (extra) => material.toon({ color: "#ffb347", ...extra }),
  matcap: (extra) => material.matcap({ map: whitePixel(), ...extra }),
  normal: (extra) => material.normal(extra),
  depth: (extra) => material.depth({ near: 0.1, far: 10, ...extra }),
  distance: (extra) => material.distance({ near: 0, far: 4, ...extra }),
  strata: (extra) => material.strata({ bands: 4, ...extra }),
  caustics: (extra) => material.caustics({ strength: 1, ...extra }),
  node: (extra) => material.node({ colorNode: tsl.vec3(1, 0, 0), backend: "wgsl", ...extra }),
  basic: (extra) => material.basic({ color: "#ffffff", ...extra }),
  lambert: (extra) => material.lambert({ color: "#ffffff", ...extra }),
  phong: (extra) => material.phong({ color: "#ffffff", ...extra })
};
/** A lit scene with the builder's quad, and (with `masked`) a stencil mask in the middle that the quad must avoid. */
const builderScene = (name: string, masked: boolean): AuraSceneBuilder => {
  const lit = base().add(lights.directional({ name: "key", color: "#ffffff", intensity: 3 }).position(1, 2, 4));
  if (!masked) return lit.add(quad("surface", BUILDERS[name]!({}), 0, 1.6));
  return lit
    .add(quad("mask", flat(WHITE, { colorWrite: false, depthWrite: false, stencil: { ref: 1, zPass: "replace" } }), 1, 0.7, { renderOrder: 1 }))
    .add(quad("surface", BUILDERS[name]!({ stencil: { func: "not-equal", ref: 1 } }), 0, 1.6, { renderOrder: 2 }));
};

/**
 * Imported models (s04b). A binary glTF built here and loaded through `model.unverifiedUrl`, so the options are
 * proven on materials the glTF loader created, not on a primitive.
 */
interface GlbPart { readonly name: string; readonly material: number; readonly positions: readonly number[]; readonly normals: readonly number[]; readonly indices: readonly number[]; readonly z?: number }
interface GlbMaterial { readonly name: string; readonly color: readonly [number, number, number]; readonly unlit: boolean }
function glbUrl(parts: readonly GlbPart[], materials: readonly GlbMaterial[]): string {
  const chunks: Uint8Array[] = [];
  const bufferViews: { buffer: 0; byteOffset: number; byteLength: number; target: number }[] = [];
  const accessors: Record<string, unknown>[] = [];
  let offset = 0;
  const push = (bytes: Uint8Array, target: number): number => {
    const padded = new Uint8Array(Math.ceil(bytes.byteLength / 4) * 4);
    padded.set(bytes);
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength, target });
    chunks.push(padded);
    offset += padded.byteLength;
    return bufferViews.length - 1;
  };
  const meshes = parts.map((part) => {
    const count = part.positions.length / 3;
    const axis = (index: number) => part.positions.filter((_value, at) => at % 3 === index);
    const position = accessors.push({ bufferView: push(new Uint8Array(new Float32Array(part.positions).buffer), 34962), componentType: 5126, count, type: "VEC3",
      min: [0, 1, 2].map((index) => Math.min(...axis(index))), max: [0, 1, 2].map((index) => Math.max(...axis(index))) }) - 1;
    const normal = accessors.push({ bufferView: push(new Uint8Array(new Float32Array(part.normals).buffer), 34962), componentType: 5126, count, type: "VEC3" }) - 1;
    const indices = accessors.push({ bufferView: push(new Uint8Array(new Uint16Array(part.indices).buffer), 34963), componentType: 5123, count: part.indices.length, type: "SCALAR" }) - 1;
    return { name: part.name, primitives: [{ attributes: { POSITION: position, NORMAL: normal }, indices, material: part.material }] };
  });
  const json = JSON.stringify({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: parts.map((_part, index) => index) }],
    nodes: parts.map((part, index) => ({ name: part.name, mesh: index, translation: [0, 0, part.z ?? 0] })), meshes,
    materials: materials.map((entry) => ({ name: entry.name, pbrMetallicRoughness: { baseColorFactor: [...entry.color, 1], metallicFactor: 0, roughnessFactor: 1 },
      ...(entry.unlit ? { extensions: { KHR_materials_unlit: {} } } : {}) })),
    ...(materials.some((entry) => entry.unlit) ? { extensionsUsed: ["KHR_materials_unlit"] } : {}),
    accessors, bufferViews, buffers: [{ byteLength: offset }]
  });
  const text = new TextEncoder().encode(json);
  const jsonChunk = new Uint8Array(Math.ceil(text.byteLength / 4) * 4).fill(0x20);
  jsonChunk.set(text);
  const total = 12 + 8 + jsonChunk.byteLength + 8 + offset;
  const glb = new Uint8Array(total);
  const view = new DataView(glb.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, total, true);
  view.setUint32(12, jsonChunk.byteLength, true); view.setUint32(16, 0x4e4f534a, true); glb.set(jsonChunk, 20);
  let at = 20 + jsonChunk.byteLength;
  view.setUint32(at, offset, true); view.setUint32(at + 4, 0x004e4942, true); at += 8;
  for (const chunk of chunks) { glb.set(chunk, at); at += chunk.byteLength; }
  // A data: URL. (A blob: URL cannot be loaded: the glTF loader resolves "." against the document URL, which a
  // blob: URL does not support.)
  let binary = "";
  for (let index = 0; index < glb.byteLength; index += 0x8000) binary += String.fromCharCode(...glb.subarray(index, index + 0x8000));
  return `data:model/gltf-binary;base64,${btoa(binary)}`;
}
/** A quad in the XY plane facing +Z (the camera), `size` wide. */
const glbQuad = (name: string, materialIndex: number, size: number, z: number): GlbPart => {
  const h = size / 2;
  return { name, material: materialIndex, z, positions: [-h, -h, 0, h, -h, 0, h, h, 0, -h, h, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], indices: [0, 1, 2, 0, 2, 3] };
};
/** A coarse sphere with smooth vertex normals (8 x 6 segments), radius 0.8. */
const glbSphere = (name: string, materialIndex: number): GlbPart => {
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  const across = 8, down = 6;
  for (let row = 0; row <= down; row += 1) for (let column = 0; column <= across; column += 1) {
    const phi = (row / down) * Math.PI, theta = (column / across) * Math.PI * 2;
    const normal = [Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)];
    normals.push(...normal); positions.push(...normal.map((value) => value * 0.8));
  }
  for (let row = 0; row < down; row += 1) for (let column = 0; column < across; column += 1) {
    const a = row * (across + 1) + column, b = a + across + 1;
    indices.push(a, a + 1, b, a + 1, b + 1, b);
  }
  return { name, material: materialIndex, positions, normals, indices };
};
const glbUrls = new Map<string, string>();
const cachedGlb = (key: string, build: () => string): string => { let url = glbUrls.get(key); if (!url) { url = build(); glbUrls.set(key, url); } return url; };
/** A far red quad ("Far") and a nearer green quad ("Near"), both unlit. */
const stackedQuads = () => cachedGlb("stacked", () => glbUrl(
  [glbQuad("far", 0, 1.2, 0), glbQuad("near", 1, 0.7, 1)],
  [{ name: "Far", color: [1, 0, 0], unlit: true }, { name: "Near", color: [0, 1, 0], unlit: true }]));
/** Two coplanar quads, red ("A") and green ("B"), unlit. */
const coplanarQuads = () => cachedGlb("coplanar", () => glbUrl(
  [glbQuad("a", 0, 1.2, 0), glbQuad("b", 1, 1.2, 0)],
  [{ name: "A", color: [1, 0, 0], unlit: true }, { name: "B", color: [0, 1, 0], unlit: true }]));
const litBall = () => cachedGlb("ball", () => glbUrl([glbSphere("ball", 0)], [{ name: "Ball", color: [1, 0, 0], unlit: false }]));
/** The model in authored units at the origin, in the scene of the other cases. */
const modelScene = (url: string, id: string, options: AuraModelOptions, lit = false): AuraSceneBuilder => {
  const node = model(model.unverifiedUrl(url, { id, format: "glb", bounds: [1.6, 1.6, 1.6] }), { name: id, scaleMode: "world", ...options });
  const builder = base().add(node);
  return lit ? builder.add(environments.none()).add(lights.directional({ name: "key", color: "#ffffff", intensity: 3 }).position(3, 2, 4)) : builder;
};

/** The colours of the tone-curve cases, and the unlit box they are drawn on (its front face fills the middle). */
const TONE_COLOURS: readonly (readonly [string, string])[] = [["red", RED], ["white", WHITE], ["grey", "#808080"]];
const toneBox = (color: string) => primitives.box({ name: "tone-box", size: [1.2, 1.2, 1.2], material: flat(color) });

/** A custom shader that paints red at alpha 0.5 (see `CUSTOM_RED` for the WGSL vertex stage). */
const CUSTOM_HALF_RED = {
  glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(1.0, 0.0, 0.0, 0.5); }" },
  wgsl: { vertex: CUSTOM_RED.wgsl.vertex, fragment: "@fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(1.0, 0.0, 0.0, 0.5); }" }
} as const;

/** A low-polygon lit sphere (8 x 6 segments, smooth vertex normals), key light up and to the right. */
const litSphere = (extra: AuraMaterialSpec): AuraSceneBuilder => base()
  .add(lights.directional({ name: "key", color: "#ffffff", intensity: 3 }).position(3, 2, 4))
  .add(primitives.sphere({ name: "ball", size: 1.6, params: { widthSegments: 8, heightSegments: 6 },
    material: material.pbr({ color: "#ff0000", roughness: 1, metallic: 0, envMapIntensity: 0, ...extra }) }));

const base = (background = "#000000"): AuraSceneBuilder => scene()
  .background(background)
  .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1, near: 0.1, far: 20 }));

/** Each case: the scene, and the point of the option under test in one line. */
/**
 * `output`: the renderer output of the case. Left out, the case draws with tone mapping off, so a pixel is a pure
 * material colour. `"plain"` passes no output at all (an app with no authored look or output, which presents through
 * Khronos PBR Neutral); an object is passed through as the authored output.
 */
type CaseOutput = "plain" | { readonly toneMapping: "neutral" | "aces" | "none"; readonly exposure: number; readonly dither: boolean };
/** `live`: runs after the first frames, on the mounted app; two more frames are drawn before the read. */
type LiveApp = { readonly nodes: { require(id: string): { setMaterial(spec: AuraMaterialSpec): unknown } } };
const CASES: readonly { readonly id: string; readonly build: () => AuraSceneBuilder; readonly settle?: boolean; readonly output?: CaseOutput; readonly live?: (app: LiveApp) => void }[] = [
  // Reference: a near green quad over a far red quad. Depth testing shows green in the middle.
  { id: "depth-default", build: () => base().add(quad("far-red", flat(RED), 0, 1.2, { renderOrder: 2 })).add(quad("near-green", flat(GREEN), 1, 0.7, { renderOrder: 1 })) },
  // depthFunc "always": the far red quad is drawn last and passes the depth test anyway, so it covers green.
  { id: "depth-func-always", build: () => base().add(quad("far-red", flat(RED, { depthFunc: "always" }), 0, 1.2, { renderOrder: 2 })).add(quad("near-green", flat(GREEN), 1, 0.7, { renderOrder: 1 })) },
  // depthFunc "never": the near green quad never passes, so only red shows.
  { id: "depth-func-never", build: () => base().add(quad("far-red", flat(RED), 0, 1.2, { renderOrder: 1 })).add(quad("near-green", flat(GREEN, { depthFunc: "never" }), 1, 0.7, { renderOrder: 2 })) },
  // depthFunc "greater": the far red quad passes only where the nearer green quad already wrote depth.
  { id: "depth-func-greater", build: () => base().add(quad("near-green", flat(GREEN), 1, 0.7, { renderOrder: 1 })).add(quad("far-red", flat(RED, { depthFunc: "greater" }), 0, 1.2, { renderOrder: 2 })) },
  // depthTest false: the far red quad ignores the depth buffer and covers green.
  { id: "depth-test-off", build: () => base().add(quad("far-red", flat(RED, { depthTest: false }), 0, 1.2, { renderOrder: 2 })).add(quad("near-green", flat(GREEN), 1, 0.7, { renderOrder: 1 })) },
  // depthWrite false on the near quad: it draws first without writing depth, so the far red quad covers it.
  { id: "depth-write-off", build: () => base().add(quad("near-green", flat(GREEN, { depthWrite: false }), 1, 0.7, { renderOrder: 1 })).add(quad("far-red", flat(RED), 0, 1.2, { renderOrder: 2 })) },
  // Two coplanar quads, red drawn second. With the default "less-equal" the second draw wins everywhere.
  { id: "coplanar-default", build: () => base().add(quad("green", flat(GREEN), 0, 1.2, { renderOrder: 1 })).add(quad("red", flat(RED), 0, 1.2, { renderOrder: 2 })) },
  // polygonOffset pushes the second (red) quad away: the first (green) quad now wins everywhere.
  { id: "polygon-offset-push", build: () => base().add(quad("green", flat(GREEN), 0, 1.2, { renderOrder: 1 })).add(quad("red", flat(RED, { polygonOffset: { factor: 4, units: 4096 } }), 0, 1.2, { renderOrder: 2 })) },
  // polygonOffset pulls a decal toward the camera so it wins over a coplanar wall under a strict "less" compare.
  { id: "polygon-offset-pull", build: () => base().add(quad("wall-green", flat(GREEN), 0, 1.2, { renderOrder: 1 })).add(quad("decal-red", flat(RED, { depthFunc: "less", polygonOffset: { factor: -4, units: -4096 } }), 0, 0.7, { renderOrder: 2 })) },
  // The same decal without the offset: "less" fails against the equal depth of the wall, so no red is drawn.
  { id: "coplanar-less-no-offset", build: () => base().add(quad("wall-green", flat(GREEN), 0, 1.2, { renderOrder: 1 })).add(quad("decal-red", flat(RED, { depthFunc: "less" }), 0, 0.7, { renderOrder: 2 })) },
  // colorWrite leaves the red channel untouched: a white quad over black shows as cyan.
  { id: "color-write-no-red", build: () => base().add(quad("white", flat(WHITE, { colorWrite: [false, true, true, true] }), 0, 1.2)) },
  // colorWrite false draws nothing visible but still writes depth, hiding the farther red quad behind it.
  { id: "color-write-off-occluder", build: () => base().add(quad("occluder", flat(WHITE, { colorWrite: false }), 1, 0.7, { renderOrder: 1 })).add(quad("far-red", flat(RED), 0, 1.2, { renderOrder: 2 })) },
  // Stencil: an invisible mask writes 1 in the middle; the red quad passes only where the stencil equals 1.
  { id: "stencil-equal", build: () => base()
    .add(quad("mask", flat(WHITE, { colorWrite: false, depthWrite: false, stencil: { ref: 1, zPass: "replace" } }), 1, 0.7, { renderOrder: 1 }))
    .add(quad("inside-red", flat(RED, { stencil: { func: "equal", ref: 1 } }), 0, 1.6, { renderOrder: 2 })) },
  // Stencil "not-equal": the complement, red everywhere except the masked middle.
  { id: "stencil-not-equal", build: () => base()
    .add(quad("mask", flat(WHITE, { colorWrite: false, depthWrite: false, stencil: { ref: 1, zPass: "replace" } }), 1, 0.7, { renderOrder: 1 }))
    .add(quad("outside-red", flat(RED, { stencil: { func: "not-equal", ref: 1 } }), 0, 1.6, { renderOrder: 2 })) },
  // Stencil masks: the mask writes 0b11; with funcMask 0b01 a reference of 0b01 matches it.
  { id: "stencil-func-mask", build: () => base()
    .add(quad("mask", flat(WHITE, { colorWrite: false, depthWrite: false, stencil: { ref: 3, zPass: "replace" } }), 1, 0.7, { renderOrder: 1 }))
    .add(quad("inside-red", flat(RED, { stencil: { func: "equal", ref: 1, funcMask: 1 } }), 0, 1.6, { renderOrder: 2 })) },
  // Stencil writeMask 0 makes the mask draw read-only: nothing is written, so "equal 1" passes nowhere.
  { id: "stencil-write-mask-zero", build: () => base()
    .add(quad("mask", flat(WHITE, { colorWrite: false, depthWrite: false, stencil: { ref: 1, zPass: "replace", writeMask: 0 } }), 1, 0.7, { renderOrder: 1 }))
    .add(quad("inside-red", flat(RED, { stencil: { func: "equal", ref: 1 } }), 0, 1.6, { renderOrder: 2 })) },
  // Stencil zFail: the mask is behind an opaque blocker, fails the depth test, and writes through zFail.
  { id: "stencil-z-fail", build: () => base()
    .add(quad("blocker-blue", flat(BLUE), 2, 1.6, { renderOrder: 1 }))
    .add(quad("mask", flat(WHITE, { colorWrite: false, depthWrite: false, stencil: { ref: 1, zFail: "replace" } }), 1, 0.7, { renderOrder: 2 }))
    .add(quad("inside-red", flat(RED, { depthTest: false, stencil: { func: "equal", ref: 1 } }), 0, 1.6, { renderOrder: 3 })) },
  // Custom blend, additive (one, one): red over green gives yellow.
  { id: "blend-add", build: () => base().add(quad("green", flat(GREEN), 0, 1.2, { renderOrder: 1 })).add(quad("red", flat(RED, { blendEquation: { src: "one", dst: "one" } }), 1, 0.7, { renderOrder: 2 })) },
  // Custom blend, reverse-subtract: white minus red leaves cyan.
  { id: "blend-reverse-subtract", build: () => base().add(quad("white", flat(WHITE), 0, 1.2, { renderOrder: 1 })).add(quad("red", flat(RED, { blendEquation: { equation: "reverse-subtract", src: "one", dst: "one" } }), 1, 0.7, { renderOrder: 2 })) },
  // Custom blend, min: the per-channel minimum of red and green is black.
  { id: "blend-min", build: () => base().add(quad("green", flat(GREEN), 0, 1.2, { renderOrder: 1 })).add(quad("red", flat(RED, { blendEquation: { equation: "min" } }), 1, 0.7, { renderOrder: 2 })) },
  // Custom blend with a constant colour: source * constant + stored * (1 - constant).
  { id: "blend-constant", build: () => base().add(quad("green", flat(GREEN), 0, 1.2, { renderOrder: 1 })).add(quad("red", flat(RED, { blendEquation: { src: "constant", dst: "one-minus-constant", constant: [0.5, 0.5, 0.5, 1] } }), 1, 0.7, { renderOrder: 2 })) },
  // side: a box seen from outside. "back" draws its inner faces: the far wall, lit differently from the near one.
  { id: "side-front-box", build: () => base().add(primitives.box({ name: "box", size: [1, 1, 1], material: flat(RED, { side: "front" }) })).add(quad("inner-green", flat(GREEN), 0, 0.5)) },
  { id: "side-back-box", build: () => base().add(primitives.box({ name: "box", size: [1, 1, 1], material: flat(RED, { side: "back" }) })).add(quad("inner-green", flat(GREEN), 0, 0.5)) },
  // flatShading: a coarse sphere with smooth vertex normals, lit from the camera side. Smooth shading gives a
  // continuous gradient; flat shading gives one brightness per triangle, so the middle row is a few plateaus.
  { id: "shading-smooth", build: () => litSphere({}) },
  { id: "shading-flat", build: () => litSphere({ flatShading: true }) },
  // material.custom carries the same options. Control: a custom shader that paints red, drawn far, loses the
  // depth test in the middle. With depthFunc "always" the same shader covers the nearer green quad.
  { id: "custom-depth-default", build: () => base()
    .add(quad("far-red", material.custom({ ...CUSTOM_RED }), 0, 1.2, { renderOrder: 2 }))
    .add(quad("near-green", flat(GREEN), 1, 0.7, { renderOrder: 1 })) },
  { id: "custom-depth-func-always", build: () => base()
    .add(quad("far-red", material.custom({ ...CUSTOM_RED, depthFunc: "always" }), 0, 1.2, { renderOrder: 2 }))
    .add(quad("near-green", flat(GREEN), 1, 0.7, { renderOrder: 1 })) },
  // A blended draw attenuates what is behind it, whatever that is. Over the background colour: red at opacity 0.5
  // over blue leaves half of each in linear light. (WebGPU kept the pre-inverted background colour unclamped in its
  // float scene target, so the blue half stayed above 1 and the draw looked additive.)
  { id: "alpha-over-background", build: () => base(BLUE).add(quad("half-red", flat(RED, { opacity: 0.5 }), 1, 0.7)) },
  { id: "alpha-black-over-white-background", build: () => base(WHITE).add(quad("half-black", flat("#000000", { opacity: 0.5 }), 1, 0.7)) },
  { id: "alpha-black-over-orange-background", build: () => base("#ff8000").add(quad("half-black", flat("#000000", { opacity: 0.5 }), 1, 0.7)) },
  { id: "alpha-premultiplied-over-background", build: () => base(BLUE).add(quad("half-red", flat(RED, { opacity: 0.5, blend: "premultiplied" }), 1, 0.7)) },
  { id: "alpha-custom-over-background", build: () => base(BLUE).add(quad("half-red", material.custom({ ...CUSTOM_HALF_RED, transparent: true }), 1, 0.7)) },
  // The same draw over opaque geometry (the background, green, is covered by the blue quad).
  { id: "alpha-over-opaque", build: () => base(GREEN).add(quad("blue", flat(BLUE), 0, 1.2, { renderOrder: 1 })).add(quad("half-red", flat(RED, { opacity: 0.5 }), 1, 0.7, { renderOrder: 2 })) },
  // Over an environment drawn as the background: black at opacity 0.5 halves the environment behind it.
  // `settle`: the environment arrives a few frames after mount (a plain white background is drawn until then), so
  // these cases are read once the frame has stopped changing.
  { id: "alpha-over-environment", settle: true, build: () => base().add(environments.preset("outdoor")).add(quad("half-black", flat("#000000", { opacity: 0.5 }), 1, 0.7)) },
  { id: "alpha-red-over-environment", settle: true, build: () => base().add(environments.preset("softbox")).add(quad("half-red", flat(RED, { opacity: 0.5 }), 1, 0.7)) },
  // The neutral tone curve. A plain app (no authored look or output) presents through Khronos PBR Neutral on both
  // back ends: an unlit colour keeps its brightness (white near 238) and the background shows as authored.
  ...TONE_COLOURS.map(([name, colour]) => ({ id: `tone-plain-${name}`, output: "plain" as const, build: () => base().add(toneBox(colour)) })),
  { id: "tone-plain-background", output: "plain", build: () => base("#404080").add(quad("grey", flat("#808080"), 0, 0.4)) },
  // An authored `toneMapping: "neutral"` keeps the per-channel curve it always had (white near 196), on both back ends.
  ...TONE_COLOURS.map(([name, colour]) => ({ id: `tone-neutral-${name}`, output: { toneMapping: "neutral", exposure: 1, dither: false } as const, build: () => base().add(toneBox(colour)) })),
  // The builders with their own option types carry the options too. Control: the builder's surface fills the middle.
  // With `stencil: { func: "not-equal", ref: 1 }` the same surface leaves a hole where the mask wrote 1.
  ...Object.keys(BUILDERS).flatMap((name) => [
    { id: `builder-${name}-control`, build: () => builderScene(name, false) },
    { id: `builder-${name}-stencil`, build: () => builderScene(name, true) }
  ]),
  // depthFunc on a cel-shaded surface: drawn last and far, it covers the nearer green quad.
  { id: "builder-toon-depth-func-always", build: () => base()
    .add(lights.directional({ name: "key", color: "#ffffff", intensity: 3 }).position(1, 2, 4))
    .add(quad("near-green", flat(GREEN), 1, 0.7, { renderOrder: 1 }))
    .add(quad("far-toon", material.toon({ color: "#ff0000", shadowColor: "#ff0000", depthFunc: "always" }), 0, 1.2, { renderOrder: 2 })) },
  // colorWrite on the depth preview: the grey preview loses its red channel.
  { id: "builder-depth-color-write-no-red", build: () => base().add(quad("preview", material.depth({ near: 0.1, far: 10, colorWrite: [false, true, true, true] }), 0, 1.6)) }
  ,
  // Imported models. Control: the nearer green quad covers the middle of the far red quad.
  { id: "model-control", settle: true, build: () => modelScene(stackedQuads(), "stacked-control", {}) },
  // depthFunc "never" on the material named "Near": that quad is never drawn, the far one shows.
  { id: "model-named-depth-func-never", settle: true, build: () => modelScene(stackedQuads(), "stacked-never", { materialOverrides: [{ target: "Near", depthFunc: "never" }] }) },
  // side "back" on "Near": its front faces are culled, so it disappears from this side.
  { id: "model-named-side-back", settle: true, build: () => modelScene(stackedQuads(), "stacked-side", { materialOverrides: [{ target: "Near", side: "back" }] }) },
  // colorWrite on "Near" only: the green quad writes no green, so the middle is black; the far quad is untouched.
  { id: "model-named-color-write", settle: true, build: () => modelScene(stackedQuads(), "stacked-mask", { materialOverrides: [{ target: "Near", colorWrite: [true, false, true, true] }] }) },
  // colorWrite on the whole model through `material`: neither quad writes red.
  { id: "model-all-color-write", settle: true, build: () => modelScene(stackedQuads(), "stacked-all", { material: material.pbr({ colorWrite: [false, true, true, true] }) }) },
  // polygonOffset decides between two coplanar materials whichever is drawn first: pull "A" and red wins everywhere,
  // pull "B" and green wins everywhere.
  { id: "model-polygon-offset-a", settle: true, build: () => modelScene(coplanarQuads(), "coplanar-a", { materialOverrides: [{ target: "A", polygonOffset: { factor: -4, units: -4096 } }] }) },
  { id: "model-polygon-offset-b", settle: true, build: () => modelScene(coplanarQuads(), "coplanar-b", { materialOverrides: [{ target: "B", polygonOffset: { factor: -4, units: -4096 } }] }) },
  // flatShading on a loaded material: the coarse sphere shows its facets.
  { id: "model-shading-smooth", settle: true, build: () => modelScene(litBall(), "ball-smooth", {}, true) },
  { id: "model-shading-flat", settle: true, build: () => modelScene(litBall(), "ball-flat", { materialOverrides: [{ flatShading: true }] }, true) },
  // wireframe: the triangle edges of the mesh as lines, the faces empty. Control: a solid unlit red box.
  { id: "wire-solid", build: () => base().add(primitives.box({ name: "box", size: [1.2, 1.2, 1.2], material: flat(RED) })) },
  { id: "wire-pbr", build: () => base().add(primitives.box({ name: "box", size: [1.2, 1.2, 1.2], material: flat(RED, { wireframe: true }) })) },
  // The lines take the material's own colour and lighting: a lit sphere, brighter toward the key light.
  { id: "wire-lit-sphere", build: () => litSphere({ wireframe: true }) },
  // A custom shader, a builder with its own option type, and an instanced mesh.
  { id: "wire-custom", build: () => base().add(primitives.box({ name: "box", size: [1.2, 1.2, 1.2], material: material.custom({ ...CUSTOM_RED, wireframe: true }) })) },
  { id: "wire-toon", build: () => base().add(lights.directional({ name: "key", color: "#ffffff", intensity: 3 }).position(1, 2, 4))
    .add(primitives.box({ name: "box", size: [1.2, 1.2, 1.2], material: material.toon({ color: "#ff0000", shadowColor: "#ff0000", wireframe: true }) })) },
  // Lines are depth tested like the surface: a solid green quad in front hides the part of the cage behind it.
  { id: "wire-depth", build: () => base().add(primitives.box({ name: "box", size: [1.2, 1.2, 1.2], material: flat(RED, { wireframe: true }) })).add(quad("front-green", flat(GREEN), 2, 0.5)) },
  // Culling is off for the lines: with `side: "back"` the cage is still drawn.
  { id: "wire-side-back", build: () => base().add(primitives.box({ name: "box", size: [1.2, 1.2, 1.2], material: flat(RED, { wireframe: true, side: "back" }) })) },
  // An imported model: the material named "Near" as wireframe, "Far" solid behind it.
  { id: "wire-model-named", settle: true, build: () => modelScene(stackedQuads(), "stacked-wire", { materialOverrides: [{ target: "Near", wireframe: true }] }) },
  { id: "wire-model-all", settle: true, build: () => modelScene(stackedQuads(), "stacked-wire-all", { material: material.pbr({ wireframe: true }) }) },
  // Switched on a live material: the box is mounted solid, then `handle.setMaterial` turns the flag on, then off.
  { id: "wire-live-on", build: () => base().add(primitives.box({ name: "box", size: [1.2, 1.2, 1.2], material: flat(RED) }).runtime({ id: "live-box" })),
    live: (app) => { app.nodes.require("live-box").setMaterial(flat(RED, { wireframe: true })); } },
  { id: "wire-live-off-again", build: () => base().add(primitives.box({ name: "box", size: [1.2, 1.2, 1.2], material: flat(RED, { wireframe: true }) }).runtime({ id: "live-box" })),
    live: (app) => { app.nodes.require("live-box").setMaterial(flat(RED)); } }
];

/** The builder names of the `builder-*` cases, read by the spec through the result. */
const BUILDER_NAMES = Object.keys(BUILDERS);

async function readPresented(app: { screenshotAsync?(): Promise<{ readonly dataUrl: string; readonly width: number; readonly height: number }> }): Promise<{ data: Uint8ClampedArray; width: number; height: number; dataUrl: string }> {
  if (!app.screenshotAsync) throw new Error("app.screenshotAsync is required to read the presented frame");
  const shot = await app.screenshotAsync();
  const image = new Image();
  image.src = shot.dataUrl;
  await image.decode();
  const copy = document.createElement("canvas");
  copy.width = shot.width;
  copy.height = shot.height;
  const context = copy.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("2D context is required to read the presented frame");
  context.drawImage(image, 0, 0);
  return { data: context.getImageData(0, 0, shot.width, shot.height).data, width: shot.width, height: shot.height, dataUrl: shot.dataUrl };
}

/** Mean of a 5x5 block centred at a normalised position (0..1, origin top-left). */
function probe(frame: { data: Uint8ClampedArray; width: number; height: number }, u: number, v: number): Rgba {
  const cx = Math.round(u * (frame.width - 1));
  const cy = Math.round(v * (frame.height - 1));
  const sum = [0, 0, 0, 0];
  let count = 0;
  for (let y = cy - 2; y <= cy + 2; y += 1) for (let x = cx - 2; x <= cx + 2; x += 1) {
    if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) continue;
    const offset = (y * frame.width + x) * 4;
    for (let channel = 0; channel < 4; channel += 1) sum[channel] = sum[channel]! + frame.data[offset + channel]!;
    count += 1;
  }
  return [Math.round(sum[0]! / count), Math.round(sum[1]! / count), Math.round(sum[2]! / count), Math.round(sum[3]! / count)];
}

function redShare(frame: { data: Uint8ClampedArray; width: number; height: number }): number {
  let red = 0;
  let total = 0;
  for (let y = Math.floor(frame.height * 0.2); y < Math.ceil(frame.height * 0.8); y += 1) for (let x = Math.floor(frame.width * 0.2); x < Math.ceil(frame.width * 0.8); x += 1) {
    const offset = (y * frame.width + x) * 4;
    if (frame.data[offset]! - frame.data[offset + 1]! > 60) red += 1;
    total += 1;
  }
  return red / total;
}

function litShare(frame: { data: Uint8ClampedArray; width: number; height: number }): number {
  let lit = 0;
  for (let offset = 0; offset < frame.data.length; offset += 4) if (frame.data[offset]! + frame.data[offset + 1]! + frame.data[offset + 2]! > 60) lit += 1;
  return lit / (frame.width * frame.height);
}

/** Brightness plateaus and steps along the middle row, over the pixels that belong to a surface (red above 12). */
function facets(frame: { data: Uint8ClampedArray; width: number; height: number }): CaseResult["facets"] {
  const y = Math.floor(frame.height / 2);
  const row: number[] = [];
  for (let x = 0; x < frame.width; x += 1) {
    const red = frame.data[(y * frame.width + x) * 4]!;
    if (red > 12) row.push(red);
  }
  let plateaus = 0;
  let largestStep = 0;
  let run = 1;
  // Skip the two edge pixels on each side: they are partly background.
  for (let index = 3; index < row.length - 2; index += 1) {
    const step = Math.abs(row[index]! - row[index - 1]!);
    largestStep = Math.max(largestStep, step);
    if (step <= 2) { run += 1; continue; }
    if (run >= 3) plateaus += 1;
    run = 1;
  }
  if (run >= 3) plateaus += 1;
  return { plateaus, largestStep, surfacePixels: row.length };
}

/**
 * Steps until the presented frame has been identical for three samples in a row, after at least 600 ms of wall time
 * (asynchronous resources such as an environment are time-bound, not frame-bound). Gives up after 6 seconds and lets
 * the assertions report what was drawn.
 */
async function settle(app: { stepAsync(delta: number): Promise<unknown>; screenshotAsync?(): Promise<{ readonly dataUrl: string }> }): Promise<void> {
  if (!app.screenshotAsync) return;
  const started = performance.now();
  let previous = "";
  let same = 0;
  while (performance.now() - started < 6000) {
    await app.stepAsync(1 / 60);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const current = (await app.screenshotAsync()).dataUrl;
    same = current === previous ? same + 1 : 0;
    previous = current;
    if (same >= 2 && performance.now() - started >= 600) return;
  }
}

async function renderCase(entry: (typeof CASES)[number]): Promise<CaseResult> {
  // An explicit square canvas: the app must not pick its own size, the probe points assume a 2x2 unit view.
  const stage = document.createElement("canvas");
  stage.width = SIZE;
  stage.height = SIZE;
  Object.assign(stage.style, { width: `${SIZE}px`, height: `${SIZE}px`, display: "block" });
  document.body.append(stage);
  const app = createAuraApp(stage, {
    scene: entry.build(), autoStart: false, pixelRatio: 1, resize: false, preserveDrawingBuffer: true,
    renderer: {
      qualityProfile: "production",
      ...(requested === "webgpu" ? { backend: "webgpu" as const, allowFallback: false } : {}),
      ...(entry.output === "plain" ? {} : { output: entry.output ?? { toneMapping: "none" as const, exposure: 1, dither: false } })
    }
  });
  try {
    await app.ready();
    for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
    if (entry.settle) await settle(app);
    if (entry.live) {
      entry.live(app as unknown as LiveApp);
      for (let frame = 0; frame < 2; frame += 1) await app.stepAsync(1 / 60);
    }
    const frame = await readPresented(app);
    const diagnostics = app.diagnostics();
    return {
      id: entry.id,
      backend: String(app.backend),
      drawCalls: diagnostics.drawCalls,
      errors: [...diagnostics.errors],
      warnings: [...diagnostics.warnings],
      shaderFailures: (diagnostics.shaderFailures ?? []).map((failure) => JSON.stringify(failure).slice(0, 600)),
      probes: {
        center: probe(frame, 0.5, 0.5),
        // Inside the 1.2 quad and outside the 0.7 quad (the view spans 2 units).
        ring: probe(frame, 0.5, 0.26),
        // Outside every quad of size 1.2; inside the 1.6 quads.
        outer: probe(frame, 0.5, 0.14),
        // Inside the unit box and outside the 0.5 quad placed inside it.
        boxWall: probe(frame, 0.5, 0.32),
        // Inside a face of the 1.2 box, away from its edges and its diagonal: empty when the box is a wireframe.
        face: probe(frame, 0.5, 0.36),
        // On the top edge of the 1.2 box (the view spans 2 units, so the edge is at 20% from the top).
        edge: probe(frame, 0.36, 0.2),
        corner: probe(frame, 0.04, 0.04)
      },
      redShare: redShare(frame),
      litShare: litShare(frame),
      facets: facets(frame),
      width: frame.width,
      height: frame.height,
      dataUrl: frame.dataUrl
    };
  } finally {
    await app.disposeAsync();
    stage.remove();
  }
}

async function main(): Promise<void> {
  const only = new URLSearchParams(location.search).get("case");
  // `?prefix=tone-` runs the cases whose id starts with the prefix.
  const prefix = new URLSearchParams(location.search).get("prefix");
  const cases: CaseResult[] = [];
  for (const entry of CASES) {
    if (only && entry.id !== only) continue;
    if (prefix && !entry.id.startsWith(prefix)) continue;
    try {
      cases.push(await renderCase(entry));
    } catch (error) {
      // One case that cannot mount must not hide the results of the others.
      const zero: Rgba = [0, 0, 0, 0];
      cases.push({
        id: entry.id, backend: requested, drawCalls: 0, errors: [], warnings: [], shaderFailures: [], probes: { center: zero, ring: zero, outer: zero, boxWall: zero, corner: zero, face: zero, edge: zero },
        redShare: 0, litShare: 0, facets: { plateaus: 0, largestStep: 0, surfacePixels: 0 }, width: 0, height: 0, dataUrl: "", failure: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error)
      });
    }
  }
  window.__PARITY_S04__ = { status: "ready", backend: cases[0]?.backend ?? "none", requested, cases, builders: BUILDER_NAMES };
}

void main().catch((error: unknown) => {
  window.__PARITY_S04__ = { status: "error", error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) };
});
