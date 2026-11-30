import { camera, createAuraApp, effects, geometry, instances, lights, material, primitives, scene, texture, tsl } from "@aura3d/engine";

/**
 * three.js r187 parity, step 12: renders TSL node materials on a requested backend and returns the frames as raw RGBA,
 * together with the CPU reference (`tsl.evaluate`) of the same node at a list of sample points. The spec compares the
 * WebGL2 frame with the WebGPU frame and both with the reference. Every frame is 128 x 128, tone mapping and dither off.
 */
type Backend = "webgl2" | "webgpu";
type Node = ReturnType<typeof tsl.vec3>;
type NodeOptions = Parameters<typeof material.node>[0];
interface Frame { readonly rgba: string; readonly png: string }
/** `srgb8` is the expected mean of the 5 x 5 pixel block centred on (x, y), in 0..255 units. */
interface Sample { readonly x: number; readonly y: number; readonly srgb8: readonly number[]; readonly label: string }
export interface TslCaseResult {
  readonly backend: string;
  readonly frames: Readonly<Record<string, Frame>>;
  readonly samples: Readonly<Record<string, readonly Sample[]>>;
  readonly errors: readonly string[];
}

declare global {
  interface Window { __S12_TSL__?: { readonly cases: readonly string[]; run(id: string, backend: Backend): Promise<TslCaseResult> } }
}

const SIZE = 128;
/**
 * Not black: a black scene background clears to 0 on WebGL2 and to 6 / 255 on WebGPU (a background difference between
 * the back ends that has nothing to do with the material), which would be counted against every frame.
 */
const BACKGROUND = "#102040";
/** The quad spans x and y -1.2..1.2 in front of a 42 degree camera at z = 4: 13.98..114.02 px on a 128 px frame. */
const QUAD_MIN = 64 - (1.2 / (4 * Math.tan((21 * Math.PI) / 180))) * 64;
const QUAD_SPAN = SIZE - 2 * QUAD_MIN;

interface Shot {
  readonly options: NodeOptions;
  readonly shape?: "quad" | "sphere";
  readonly background?: string;
  /** The node whose CPU value is the expected colour, and where to sample it (uv on the quad). */
  readonly reference?: { readonly node: Node; readonly uvs: readonly (readonly [number, number, string?])[] };
  /** Uniform writes applied after the first capture; the frame after them is returned as `<name>After`. */
  readonly writes?: Readonly<Record<string, unknown>>;
  /** Milliseconds to wait before the second capture. */
  readonly pause?: number;
  /** Adds an unlit green quad of half the size at this z (the probe is at z = 0, the camera at z = 4). */
  readonly occluderZ?: number;
  /** Adds scene fog of this colour and density (`effects.fog`). */
  readonly sceneFog?: { readonly color: string; readonly density: number };
  /** Moves and scales the probe quad, so the model matrix is not the identity. */
  readonly transform?: { readonly position: readonly [number, number, number]; readonly scale: number };
  /** Gives the quad a second UV set (mirrored left to right) and vertex colours. */
  readonly attributes?: boolean;
  /** Reverses the quad's winding, so it faces away from the camera. */
  readonly flipped?: boolean;
  /** Adds a dim hemisphere light and a directional light from the upper right, for the lit slots. */
  readonly lit?: boolean;
  /** Draws the material on an instanced mesh: three boxes of side 0.7 at x = -1, 0 and 1. */
  readonly instanced?: boolean;
  /**
   * Replaces the scene: a white lit floor at y = -1 seen from straight above, a shadow-casting light from the left
   * (so the shadow falls to the right of the caster and is not hidden by it), and (unless "none") a sphere of
   * diameter 1.4 at y = 0.4 that casts a shadow. "node" gives the sphere this shot's node material, "pbr" a built-in
   * material for comparison.
   */
  readonly shadowCaster?: "node" | "pbr" | "none";
  /**
   * Names an earlier shot of the same case whose centre pixel, decoded to linear light, is added to every reference
   * value before it is encoded. For a lit material: the light the surface draws without the term under test.
   */
  readonly referenceBase?: string;
}

/** Vertex colours of the attribute quad: red, green, blue and white at the four corners (bottom left first, anticlockwise). */
const CORNER_COLORS = [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 0.5] as const;

function quad(half = 1.2, z = 0, options: { readonly attributes?: boolean; readonly flipped?: boolean } = {}) {
  return geometry.dynamic({
    positions: new Float32Array([-half, -half, z, half, -half, z, half, half, z, -half, half, z]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    ...(options.attributes ? { uv1s: new Float32Array([1, 0, 0, 0, 0, 1, 1, 1]), colors: new Float32Array(CORNER_COLORS) } : {}),
    indices: options.flipped ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]
  });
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

async function render(backend: Backend, shot: Shot): Promise<{ frame: Frame; second?: Frame; errors: string[]; backend: string }> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.body.append(canvas);
  const surface = material.node(shot.options);
  const row = shot.instanced ? instances.mesh("box", surface as never, 3) : undefined;
  if (row) {
    for (let i = 0; i < 3; i += 1) row.setMatrixAt(i, [0.7, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 0.7, 0, i - 1, 0, 0, 1] as never);
    row.needsUpdate = true;
  }
  const node = shot.shape === "sphere"
    ? primitives.sphere({ name: "probe", material: surface, size: 2, castShadow: false })
    : geometry.custom(quad(1.2, 0, shot), {
      name: "probe", material: surface,
      ...(shot.transform ? { position: shot.transform.position, scale: shot.transform.scale } : {})
    } as never);
  let builder = scene().background(shot.background ?? BACKGROUND)
    .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 42 }) as never)
    .add((row ?? (node as { runtime(options: { id: string }): unknown }).runtime({ id: "probe" })) as never);
  if (shot.sceneFog) builder = builder.add(effects.fog(shot.sceneFog) as never);
  if (shot.shadowCaster) {
    builder = scene().background(BACKGROUND)
      .camera(camera.perspective({ position: [0, 9, 0.01], target: [0, -1, 0], fov: 42 }) as never)
      .add(lights.hemisphere({ intensity: 0.3 }) as never)
      .add(lights.directional({ position: [-6, 6, 0], target: [0, -1, 0], intensity: 3, shadow: true }) as never)
      .add(primitives.plane({ name: "floor", size: [8, 1, 8], position: [0, -1, 0], material: material.pbr({ color: "#ffffff", roughness: 1 }), receiveShadow: true, castShadow: false }) as never);
    if (shot.shadowCaster !== "none") {
      builder = builder.add(primitives.sphere({
        name: "caster", size: 1.4, position: [0, 0.4, 0], castShadow: true,
        material: shot.shadowCaster === "node" ? surface : material.pbr({ color: "#ff3300", roughness: 1 })
      }) as never);
    }
  }
  if (shot.lit) {
    builder = builder.add(lights.hemisphere({ intensity: 0.12 }) as never).add(lights.directional({ position: [4, 2, 5], intensity: 3 }) as never);
  }
  if (shot.occluderZ !== undefined) {
    builder = builder.add(geometry.custom(quad(0.6, shot.occluderZ), { name: "occluder", material: material.basic({ color: "#00ff00" }) }) as never);
  }
  const app = createAuraApp(canvas, {
    autoStart: false, resize: false, pixelRatio: 1, strict: true,
    renderer: { qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw" },
    output: { toneMapping: "none", dither: false },
    scene: builder
  } as never);
  try {
    await app.ready();
    if (app.backend !== backend) throw new Error(`BACKEND_MISMATCH:${backend}:${String(app.backend)}`);
    const capture = async (): Promise<Frame> => {
      for (let i = 0; i < 3; i += 1) await app.stepAsync!(1 / 60);
      const blob = await app.capture?.({ type: "png-blob" });
      if (!(blob instanceof Blob)) throw new Error("CAPTURE_MISSING");
      const bitmap = await createImageBitmap(blob);
      const target = new OffscreenCanvas(SIZE, SIZE);
      const context = target.getContext("2d");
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
    };
    const frame = await capture();
    let second: Frame | undefined;
    if (shot.writes) {
      const handle = (app as unknown as { nodes: { require(id: string): { setUniform?(name: string, value: unknown): void } } }).nodes.require("probe");
      if (!handle.setUniform) throw new Error("SET_UNIFORM_MISSING");
      for (const [name, value] of Object.entries(shot.writes)) handle.setUniform(name, value);
      if (shot.pause) await new Promise((resolve) => setTimeout(resolve, shot.pause));
      second = await capture();
    }
    const errors = (app.diagnostics().errors ?? []).map(String);
    return { frame, ...(second ? { second } : {}), errors, backend: String(app.backend) };
  } finally {
    app.dispose();
    canvas.remove();
  }
}

/** The harness camera: at (0, 0, 4) looking down -z, vertical field of view 42 degrees, square frame. */
const VIEW = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -4, 1] as const;
const FOCAL = 1 / Math.tan((21 * Math.PI) / 180);

/** The sRGB transfer function (IEC 61966-2-1) the renderer applies to a material's linear output, as an 8-bit value. */
const srgb8 = (linear: number): number => {
  const value = Math.min(1, Math.max(0, linear));
  return (value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055) * 255;
};

/**
 * CPU reference of `node` near each requested uv of the quad. The spec reads the mean of a 5 x 5 pixel block, so the
 * reference is built the same way: the node is evaluated at the centre of each of the 25 pixels, each value is
 * sRGB-encoded as the renderer encodes it, and the 25 results are averaged. (Encoding the value at the block's centre
 * alone is wrong where the colour is dark and changing: the sRGB curve is steep there, and the mean of the encoded
 * values is lower than the encoding of the mean.)
 */
/** sRGB byte to linear light (the inverse of `srgb8`). */
const linearOf = (byte: number): number => {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
};

/** The centre pixel of a captured frame, as linear light. */
function centreLinear(frame: Frame): readonly [number, number, number] {
  const binary = atob(frame.rgba);
  const offset = ((SIZE / 2) * SIZE + SIZE / 2) * 4;
  return [linearOf(binary.charCodeAt(offset)), linearOf(binary.charCodeAt(offset + 1)), linearOf(binary.charCodeAt(offset + 2))];
}

function referenceSamples(shot: Shot, base: readonly [number, number, number] = [0, 0, 0]): Sample[] {
  const reference = shot.reference!;
  const scale = shot.transform?.scale ?? 1;
  const [tx, ty, tz] = shot.transform?.position ?? [0, 0, 0];
  const model = [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, tx, ty, tz, 1];
  // Where the quad's uv lands on screen: world position projected by the harness camera.
  const pixelOf = (u: number, v: number): readonly [number, number] => {
    const depth = 4 - tz;
    const ndcX = ((-1.2 + 2.4 * u) * scale + tx) * FOCAL / depth;
    const ndcY = ((-1.2 + 2.4 * v) * scale + ty) * FOCAL / depth;
    return [(ndcX * 0.5 + 0.5) * SIZE, (0.5 - ndcY * 0.5) * SIZE];
  };
  const [left, bottom] = pixelOf(0, 0);
  const [right, top] = pixelOf(1, 1);
  const at = (x: number, y: number): readonly number[] => {
    const u = (x + 0.5 - left) / (right - left);
    const v = (y + 0.5 - bottom) / (top - bottom);
    const local = [-1.2 + 2.4 * u, -1.2 + 2.4 * v, 0];
    // The quad is two triangles, (0, 1, 2) below the diagonal u = v and (0, 2, 3) above it, and a vertex colour is
    // interpolated linearly inside each one (barycentric weights), not bilinearly across the quad.
    const weights = v <= u ? [1 - u, u - v, v, 0] : [1 - v, 0, u, v - u];
    const colour = [0, 1, 2, 3].map((channel) => weights.reduce((sum, weight, index) => sum + weight * CORNER_COLORS[index * 4 + channel]!, 0));
    return tsl.evaluate(reference.node, {
      uv: [u, v],
      uv1: [1 - u, v],
      vertexColor: colour,
      positionLocal: local,
      positionWorld: [local[0]! * scale + tx, local[1]! * scale + ty, tz],
      normalLocal: [0, 0, 1],
      normalWorld: [0, 0, 1],
      cameraPosition: [0, 0, 4],
      modelWorldMatrix: model,
      // Uniform scale: the inverse transpose of the upper-left 3 x 3 is the identity over the scale.
      modelNormalMatrix: [1 / scale, 0, 0, 0, 1 / scale, 0, 0, 0, 1 / scale],
      cameraViewMatrix: VIEW,
      // The x and y terms are the same on both back ends; the depth terms follow the frame's depth convention and
      // are not used by any reference here.
      cameraProjectionMatrix: [FOCAL, 0, 0, 0, 0, FOCAL, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0],
      screenCoordinate: [x + 0.5, y + 0.5],
      screenSize: [SIZE, SIZE],
      frontFacing: shot.flipped !== true,
      time: 0
    }).value;
  };
  return reference.uvs.map(([requestedU, requestedV, label]) => {
    const x = Math.floor(left + requestedU * (right - left));
    const y = Math.floor(bottom + requestedV * (top - bottom));
    const sum = [0, 0, 0];
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      const value = at(x + dx, y + dy);
      for (let c = 0; c < 3; c += 1) sum[c]! += srgb8(value[c]! + base[c]!);
    }
    return { x, y, srgb8: sum.map((channel) => channel / 25), label: label ?? `uv(${requestedU},${requestedV})` };
  });
}

/**
 * A 5 x 5 grid of uv points away from the quad's edges and away from 0.25, 0.5 and 0.75, where the cases below place
 * their discontinuities: a sample is the mean of a 5 x 5 pixel block, which must not straddle a step.
 */
const AXIS = [0.12, 0.3, 0.45, 0.7, 0.88] as const;
const GRID: readonly (readonly [number, number])[] = AXIS.flatMap((x) => AXIS.map((y) => [x, y] as const));
/**
 * Packs several vec3 expressions into one material: the quad is cut into vertical bands, band `i` shows `nodes[i]`.
 * Each band is sampled at its centre at three heights (0.2, 0.45 and 0.8, clear of the steps at 0.25, 0.5 and 0.75), so
 * every expression is checked against its CPU value.
 */
function bands(nodes: readonly (readonly [string, Node])[]): Shot {
  const count = nodes.length;
  const band = tsl.floor(tsl.uv().x.mul(count));
  let colorNode = nodes[count - 1]![1];
  for (let i = count - 2; i >= 0; i -= 1) colorNode = tsl.select(tsl.lessThan(band, i + 0.5), nodes[i]![1], colorNode);
  return {
    options: { colorNode },
    reference: {
      node: colorNode,
      uvs: nodes.flatMap(([label], i) => [0.2, 0.45, 0.8].map((v) => [(i + 0.5) / count, v, `${label} at v=${v}`] as const))
    }
  };
}

const uv = () => tsl.uv();
const u = () => tsl.uv().x;
const v = () => tsl.uv().y;

const CASES: Record<string, () => Record<string, Shot>> = {
  /** The uv gradient: red grows to the right, green grows upward. Fixes the orientation every other case relies on. */
  uvGradient: () => {
    const node = tsl.vec3(uv(), 0.25);
    return { gradient: { options: { colorNode: node }, reference: { node, uvs: GRID } } };
  },
  /** The arithmetic and common functions of the subset that existed before this step, one band each. */
  subsetMath: () => ({
    arithmetic: bands([
      ["add", tsl.vec3(u().add(0.25), v().sub(0.25), tsl.mul(u(), v()))],
      ["div/mod", tsl.vec3(tsl.div(v(), 2), tsl.mod(v().mul(3), 1), tsl.mod(v().mul(-3), 1))],
      ["pow/sqrt", tsl.vec3(tsl.pow(v(), 2), tsl.sqrt(v()), tsl.pow(v(), 0.5))],
      ["min/max", tsl.vec3(tsl.min(v(), 0.5), tsl.max(v(), 0.5), tsl.clamp(v(), 0.25, 0.75))],
      ["mix/step", tsl.vec3(tsl.mix(0.2, 0.9, v()), tsl.step(0.5, v()), tsl.smoothstep(0.2, 0.8, v()))],
      ["abs/sign", tsl.vec3(tsl.abs(v().sub(0.5)), tsl.sign(v().sub(0.5)).mul(0.5).add(0.5), tsl.negate(v()).add(1))],
      ["floor/ceil", tsl.vec3(tsl.floor(v().mul(4)).div(4), tsl.ceil(v().mul(4)).div(4), tsl.fract(v().mul(4)))],
      ["sat/oneMinus", tsl.vec3(tsl.saturate(v().mul(2).sub(0.5)), tsl.oneMinus(v()), tsl.clamp(v()))]
    ]),
    transcendental: bands([
      ["sin/cos", tsl.vec3(tsl.sin(v().mul(3)).mul(0.5).add(0.5), tsl.cos(v().mul(3)).mul(0.5).add(0.5), tsl.tan(v()).mul(0.5))],
      ["exp/log", tsl.vec3(tsl.exp(v()).div(3), tsl.log(v().add(1)), tsl.atan2(v(), 0.5).div(2))],
      ["dot/len", tsl.vec3(tsl.dot(tsl.vec3(v(), 0.5, 0.25), tsl.vec3(0.5, 0.5, 0.5)), tsl.length(tsl.vec2(v(), 0.3)), tsl.distance(tsl.vec2(v(), 0), tsl.vec2(0, 0.4)))],
      ["cross/norm", tsl.cross(tsl.vec3(v(), 0.2, 0.1), tsl.vec3(0.1, 0.9, 0.3)).mul(0.5).add(0.5).mul(tsl.normalize(tsl.vec3(v().add(0.2), 0.5, 0.5)))],
      ["compare", tsl.vec3(
        tsl.select(tsl.and(tsl.greaterThan(v(), 0.3), tsl.lessThan(v(), 0.7)), 1, 0.1),
        tsl.select(tsl.or(tsl.lessThanEqual(v(), 0.3), tsl.greaterThanEqual(v(), 0.7)), 0.8, 0.2),
        tsl.select(tsl.not(tsl.greaterThan(v(), 0.5)), 0.6, 0.3))],
      ["int", tsl.vec3(tsl.float(tsl.int(v().mul(4))).div(4), tsl.float(tsl.int(v().mul(4)).mul(2)).div(8), tsl.float(tsl.add(tsl.int(v().mul(3)), 1)).div(4))]
    ])
  }),
  /** The math functions added in this step, one band each, every one checked against its CPU value. */
  mathFunctions: () => ({
    trig: bands([
      ["asin/acos/atan", tsl.vec3(tsl.asin(v()).div(tsl.HALF_PI), tsl.acos(v()).div(tsl.PI), tsl.atan(v().mul(2)).div(tsl.HALF_PI))],
      ["atan(y,x)", tsl.vec3(tsl.atan(v(), 0.5).div(2), tsl.atan(v().sub(0.5), -0.25).div(tsl.TWO_PI).add(0.5), tsl.degrees(v()).div(60))],
      ["sinh/cosh/tanh", tsl.vec3(tsl.sinh(v()).div(1.2), tsl.cosh(v()).sub(1), tsl.tanh(v().mul(2)))],
      ["asinh/acosh/atanh", tsl.vec3(tsl.asinh(v()), tsl.acosh(v().add(1)).div(1.4), tsl.atanh(v().mul(0.9)).div(1.5))],
      ["exp2/log2/isqrt", tsl.vec3(tsl.exp2(v()).sub(1), tsl.log2(v().add(1)), tsl.inverseSqrt(v().add(1)))]
    ]),
    rounding: bands([
      ["trunc/round/radians", tsl.vec3(tsl.trunc(v().mul(4)).div(4), tsl.round(v().mul(4)).div(4), tsl.sin(tsl.radians(v().mul(90))))],
      // 0.5, 1.5 and 2.5 are exact ties: all must go to the even neighbour (0, 2, 2).
      ["round ties", tsl.vec3(tsl.round(tsl.float(0.5)).add(0.25), tsl.round(tsl.floor(v().mul(2)).add(1.5)).div(4), tsl.round(tsl.float(2.5)).div(4))],
      ["cbrt/pow2/pow3", tsl.vec3(tsl.cbrt(v().sub(0.5)).mul(0.5).add(0.5), tsl.pow2(v().sub(1)), tsl.pow3(v().sub(1)).add(1))],
      ["pow4/recip/lenSq", tsl.vec3(tsl.pow4(v().sub(1)), tsl.reciprocal(v().add(1)), tsl.lengthSq(tsl.vec2(v(), 0.3)))],
      ["diff/element", tsl.vec3(tsl.difference(v(), 0.5), tsl.mixElement(v(), 0.2, 0.9), tsl.smoothstepElement(v(), 0.1, 0.9).mul(tsl.stepElement(v(), 0.3)))]
    ]),
    vectors: bands([
      ["reflect", tsl.reflect(tsl.vec3(v(), -0.5, 0.25), tsl.vec3(0, 1, 0))],
      ["refract", tsl.refract(tsl.normalize(tsl.vec3(v(), -1, 0)), tsl.vec3(0, 1, 0), 0.7).mul(0.5).add(0.5)],
      // For eta 1.5 the critical angle has tangent 0.894, reached at v = 0.894 / 1.45 = 0.617: the samples at v = 0.2
      // and 0.45 refract, the one at 0.8 is past it (total internal reflection) and gets the zero vector.
      ["refract TIR", tsl.refract(tsl.normalize(tsl.vec3(v().mul(1.45), -1, 0)), tsl.vec3(0, 1, 0), 1.5).mul(0.5).add(0.5)],
      ["faceForward", tsl.faceForward(tsl.vec3(0.2, 0.6, 1), tsl.vec3(0, 0, v().sub(0.5)), tsl.vec3(0, 0, 1)).mul(0.5).add(0.5)],
      ["xor/equals", tsl.vec3(
        tsl.select(tsl.xor(tsl.greaterThan(v(), 0.3), tsl.greaterThan(v(), 0.6)), 1, 0.2),
        tsl.select(tsl.equals(tsl.floor(tsl.vec2(v().mul(2), v().mul(4))), tsl.vec2(1, 3)), 0.9, 0.1),
        tsl.select(tsl.equals(tsl.floor(v().mul(2)), 0), 0.7, 0.3))]
    ]),
    integers: bands([
      ["and/xor/shl", tsl.vec3(
        tsl.float(tsl.bitAnd(tsl.int(v().mul(8)), 1)),
        tsl.float(tsl.bitXor(tsl.int(v().mul(8)), 5)).div(8),
        tsl.float(tsl.shiftLeft(1, tsl.int(v().mul(4)))).div(8))],
      ["or/not/shr", tsl.vec3(
        tsl.float(tsl.bitOr(tsl.int(v().mul(8)), 8)).div(16),
        tsl.float(tsl.bitAnd(tsl.bitNot(tsl.int(v().mul(8))), 7)).div(8),
        tsl.float(tsl.shiftRight(tsl.int(v().mul(16)), 1)).div(8))],
      ["hash", tsl.vec3(tsl.hash(tsl.floor(v().mul(8))), tsl.hash(tsl.floor(v().mul(8)).add(100)), tsl.hash(tsl.floor(v().mul(8)).mul(-0.5)))],
      ["noise", tsl.vec3(tsl.noise(v().mul(3)), tsl.noise(uv().mul(3)), tsl.noise(tsl.vec3(uv().mul(3), 0.5)))]
    ]),
    // Derivatives have no CPU value: the spec checks them against the quad's known size in pixels.
    derivatives: { options: { colorNode: tsl.vec3(tsl.dFdx(u()).mul(50), tsl.dFdy(v()).mul(50), tsl.fwidth(u().add(v())).mul(25)) } },
    // Value noise over a larger area, compared between the back ends.
    noiseField: { options: { colorNode: tsl.vec3(tsl.noise(uv().mul(12)), tsl.noise(tsl.vec3(uv().mul(6), 3.5)), tsl.hash(tsl.floor(u().mul(16)).add(tsl.floor(v().mul(16)).mul(16)))) } }
  }),
  /** Position, normal and camera accessors that existed before this step. */
  subsetAccessors: () => {
    const node = tsl.vec3(
      tsl.positionLocal.x.mul(0.4).add(0.5),
      tsl.positionWorld.y.mul(0.4).add(0.5),
      tsl.normalWorld.z.mul(tsl.normalLocal.z).mul(tsl.cameraPosition.z).div(8));
    return {
      quad: { options: { colorNode: node }, reference: { node, uvs: GRID } },
      // No CPU reference for the sphere: the two back ends are compared with each other.
      sphere: { options: { colorNode: tsl.normalWorld.mul(0.5).add(0.5) }, shape: "sphere" }
    };
  },
  /**
   * The accessors added in this step, on a quad moved to (0.3, -0.2, -1) and scaled by 0.8, so the model matrix, the
   * view-space position and the screen position are all different from the plain case.
   */
  accessors: () => {
    const transform = { position: [0.3, -0.2, -1] as const, scale: 0.8 };
    const shot = (node: Node, extra: Partial<Shot> = {}): Shot => ({ options: { colorNode: node, ...(extra.options ?? {}) }, reference: { node, uvs: GRID }, transform, ...extra, ...(extra.options ? { options: { colorNode: node, ...extra.options } } : {}) });
    return {
      matrices: shot(tsl.vec3(
        tsl.modelWorldMatrix.mul(tsl.vec4(tsl.positionLocal, 1)).x.mul(0.4).add(0.5),
        tsl.modelViewMatrix.mul(tsl.vec4(tsl.positionLocal, 1)).z.negate().div(8),
        tsl.modelNormalMatrix.mul(tsl.normalLocal).z.mul(0.5))),
      model: shot(tsl.vec3(tsl.modelPosition.x.add(0.2), tsl.modelScale.y.mul(0.5), tsl.positionWorld.sub(tsl.modelPosition).y.mul(0.5).add(0.5))),
      view: shot(tsl.vec3(tsl.positionView.x.mul(0.4).add(0.5), tsl.positionView.z.negate().div(8), tsl.normalView.z.mul(0.75))),
      directions: shot(tsl.vec3(tsl.positionViewDirection.x.mul(2).add(0.5), tsl.positionWorldDirection.y.mul(2).add(0.5), tsl.positionViewDirection.z.mul(0.9))),
      camera: shot(tsl.vec3(
        tsl.cameraWorldMatrix.mul(tsl.vec4(0, 0, 0, 1)).z.div(8),
        tsl.cameraNormalMatrix.mul(tsl.vec3(0.2, 0.6, 0.4)).y,
        tsl.cameraProjectionMatrix.mul(tsl.vec4(0, 0.2, 0, 0)).y)),
      // The clip position's x and y over w is the screen position in -1..1.
      clip: shot(tsl.vec3(tsl.varying(tsl.modelViewProjection.xy.div(tsl.modelViewProjection.w)).mul(0.5).add(0.5), 0.25)),
      screen: shot(tsl.vec3(tsl.screenUV, tsl.screenCoordinate.x.div(tsl.screenSize.x).mul(0.5))),
      viewport: shot(tsl.vec3(tsl.viewportUV.y, tsl.viewportCoordinate.y.div(tsl.viewportSize.y), tsl.viewportSize.x.div(256))),
      attributes: shot(tsl.vec3(tsl.uv(1).x, tsl.vertexColor().g, tsl.vertexColor().a), { attributes: true }),
      vertexColour: shot(tsl.vertexColor().rgb, { attributes: true }),
      varying: shot(tsl.vec3(tsl.varying(tsl.positionLocal.x.mul(0.4).add(0.5)), tsl.varying(tsl.uv().y), tsl.varying(tsl.vec2(0.2, 0.7)).y)),
      matrixMath: shot(tsl.vec3(
        tsl.mat2(0, 1, -1, 0).mul(tsl.uv().sub(0.5)).x.add(0.5),
        tsl.determinant(tsl.mat3(tsl.modelWorldMatrix)),
        tsl.inverse(tsl.modelWorldMatrix).mul(tsl.vec4(tsl.positionWorld, 1)).y.mul(0.4).add(0.5))),
      matrixInverse: shot(tsl.vec3(
        tsl.inverse(tsl.mat2(2, 0.5, -0.7, 1.1)).mul(tsl.uv()).x.add(0.3),
        tsl.inverse(tsl.mat3(2, 0.5, -1, 0.1, 1.5, 0.4, -0.7, 0.2, 1.1)).mul(tsl.vec3(tsl.uv(), 0.5)).y.add(0.3),
        tsl.transpose(tsl.mat3(1, 2, 3, 4, 5, 6, 7, 8, 9)).mul(tsl.vec3(tsl.uv().x, 0, 0)).z.div(8))),
      front: shot(tsl.select(tsl.frontFacing, tsl.vec3(0.1, 0.8, 0.2), tsl.vec3(0.9, 0.1, 0.1)).mul(tsl.faceDirection.mul(0.25).add(0.75)), { options: { side: "double" } as never }),
      back: shot(tsl.select(tsl.frontFacing, tsl.vec3(0.1, 0.8, 0.2), tsl.vec3(0.9, 0.1, 0.1)).mul(tsl.faceDirection.mul(0.25).add(0.75)), { options: { side: "double" } as never, flipped: true })
    };
  },
  /** The utility and display functions added in this step, one band each, every one checked against its CPU value. */
  utilities: () => {
    const tint = tsl.vec3(v(), 0.4, tsl.sub(0.8, v().mul(0.5)));
    const bright = tsl.vec3(v().mul(4), v().mul(2), 0.3);
    return {
      shaping: bands([
        ["remap/posterize", tsl.vec3(tsl.remap(v(), 0.25, 0.75), tsl.remapClamp(v(), 0.25, 0.75, 0.2, 0.8), tsl.posterize(v(), 4))],
        ["rotate", tsl.vec3(tsl.rotate(tsl.vec2(v(), 0.3), 0.8).x.add(0.3), tsl.rotate(tsl.vec2(v(), 0.3), 0.8).y, tsl.rotateUV(tsl.vec2(0.9, v()), 0.6).y)],
        ["oscillators", tsl.vec3(tsl.oscSine(v()), tsl.oscTriangle(v().mul(1.5)), tsl.oscSawtooth(v().mul(1.5)))],
        ["square/checker", tsl.vec3(tsl.oscSquare(v().mul(1.4)), tsl.checker(tsl.vec2(0.1, v().mul(1.3))), tsl.checker(tsl.vec2(0.6, v().mul(1.3))).mul(0.5))],
        ["sheet/matcap", tsl.vec3(tsl.spritesheetUV([4, 2], tsl.vec2(0.5, v()), 5), tsl.matcapUV().x)],
        ["Switch/array", tsl.Fn(() => {
          const colour = tsl.vec3(0, 0, 0).toVar();
          const palette = tsl.array([tsl.vec3(0.9, 0.1, 0.1), tsl.vec3(0.1, 0.9, 0.1), tsl.vec3(0.1, 0.1, 0.9)]);
          tsl.Switch(tsl.int(v().mul(4)))
            .Case(0, () => { colour.assign(palette.element(0)); })
            .Case(1, 2, () => { colour.assign(palette.element(tsl.int(v().mul(4)))); })
            .Default(() => { colour.assign(tsl.vec3(0.5, 0.5, 0.5)); });
          return colour;
        })()]
      ]),
      colour: bands([
        ["luminance/gray", tsl.vec3(tsl.luminance(tint), tsl.grayscale(tint).y, tsl.luminance(tint, tsl.vec3(1, 0, 0)))],
        ["saturation", tsl.saturation(tint, 0.3)],
        ["vibrance", tsl.vibrance(tint, 0.6)],
        ["hue", tsl.hue(tsl.vec3(0.9, 0.2, 0.1), v().mul(tsl.TWO_PI))],
        // The green channel exercises the linear segment of each curve (below 0.0031308 linear, 0.04045 encoded) and the
        // red the power segment. The results stay above 0.02: on WebGL2 the renderer stores a material's linear colour
        // in 8 bits before it encodes it, so darker values cannot be compared with a reference there.
        ["sRGB encode", tsl.sRGBTransferOETF(tsl.vec3(v().mul(0.5), v().mul(0.002).add(0.0012), 0.2))],
        ["sRGB decode", tsl.sRGBTransferEOTF(tsl.vec3(v(), v().mul(0.02), 0.8)).add(tsl.vec3(0, 0.05, 0))],
        ["alpha", tsl.vec3(tsl.premultiplyAlpha(tsl.vec4(1, 0.5, 0.25, v())).xy, tsl.unpremultiplyAlpha(tsl.vec4(0.2, 0.1, 0, v().add(0.3))).x)]
      ]),
      tone: bands([
        ["linear", tsl.toneMapping("linear", bright, 0.8)],
        ["reinhard", tsl.reinhardToneMapping(bright)],
        ["cineon", tsl.cineonToneMapping(bright)],
        ["aces", tsl.acesFilmicToneMapping(bright, 1.2)],
        ["agx", tsl.agxToneMapping(bright)],
        ["neutral", tsl.neutralToneMapping(bright)]
      ]),
      blend: bands([
        ["burn", tsl.blendBurn(tsl.vec3(v(), 0.8, 0.5), tsl.vec3(0.6, 0.7, v().add(0.1)))],
        ["dodge", tsl.blendDodge(tsl.vec3(v().mul(0.5), 0.3, 0.2), tsl.vec3(0.4, v().mul(0.9), 0.5))],
        ["screen", tsl.blendScreen(tsl.vec3(v(), 0.2, 0.5), tsl.vec3(0.3, v(), 0.1))],
        ["overlay", tsl.blendOverlay(tsl.vec3(v(), 0.3, 0.7), tsl.vec3(0.6, v(), v()))],
        ["over", tsl.blendColor(tsl.vec4(0, 0.2, 1, 1), tsl.vec4(1, 0.3, 0, v())).rgb]
      ])
    };
  },
  /**
   * The derivative-based tangent frame. On the quad the tangent is +x and the bitangent +y. The normal map texture is
   * two texels wide: the left one tilts the normal fully toward the tangent, the right one toward the bitangent.
   */
  tangents: () => {
    const tilt = data(2, 1, [255, 128, 128, 255, 128, 255, 128, 255]);
    const encode = (node: Node): Node => node.mul(0.5).add(0.5);
    return {
      tangent: { options: { colorNode: encode(tsl.tangentWorld()) } },
      bitangent: { options: { colorNode: encode(tsl.bitangentWorld()) } },
      flatNormal: { options: { colorNode: encode(tsl.normalMap(tsl.vec3(0.5, 0.5, 1))) } },
      mapped: { options: { colorNode: encode(tsl.normalMap(tsl.texture(tilt, uv(), { name: "uNormalMap" }))) } },
      halfStrength: { options: { colorNode: encode(tsl.normalMap(tsl.vec3(1, 0.5, 0.75), 0.5)) } },
      // On a sphere the frame turns with the surface: the two back ends are compared with each other.
      sphereTangent: { options: { colorNode: encode(tsl.tangentWorld()) }, shape: "sphere" },
      sphereMatcap: { options: { colorNode: tsl.vec3(tsl.matcapUV(), 0.5) }, shape: "sphere" }
    };
  },
  /**
   * The lit slots: `normalNode`, `roughnessNode` and `metalnessNode` make `material.node` a lit metallic-roughness
   * material (through the shader graph adapter). A sphere under one directional light from the upper right.
   */
  litSlots: () => {
    const red = tsl.vec3(0.8, 0.2, 0.2);
    const lit = (options: NodeOptions, extra: Partial<Shot> = {}): Shot => ({ options, shape: "sphere", lit: true, ...extra });
    return {
      smooth: lit({ colorNode: red, roughnessNode: tsl.float(0.25), metalnessNode: tsl.float(0) }),
      rough: lit({ colorNode: red, roughnessNode: tsl.float(0.95), metalnessNode: tsl.float(0) }),
      metal: lit({ colorNode: red, roughnessNode: tsl.float(0.25), metalnessNode: tsl.float(1) }),
      // The shading normal is pulled toward -x, away from the light: the lit side darkens.
      normal: lit({ colorNode: red, roughnessNode: tsl.float(0.95), normalNode: tsl.normalize(tsl.normalWorld.add(tsl.vec3(-1.5, 0, 0))) }),
      emissive: lit({ colorNode: red, roughnessNode: tsl.float(0.95), emissiveNode: tsl.vec3(0, 0.4, 0) }),
      displaced: lit({ colorNode: red, roughnessNode: tsl.float(0.95), positionNode: tsl.positionLocal.mul(0.6) }),
      uniform: lit({ colorNode: red, roughnessNode: tsl.uniform(0.25, { name: "uRoughness" }), metalnessNode: tsl.float(0) }, { writes: { uRoughness: 0.95 } })
    };
  },
  /**
   * A lit material using functions the shader graph adapter has no operation for: they are rewritten into ones it
   * has. `unlit` draws the function values, in vertical bands, as the colour of an unlit material: the direct emitter
   * and the shading language's own asin, tanh, round and so on. `lit` draws the same tree as the emissive slot of a
   * lit material with a black base colour and full roughness: the shader graph adapter and the rewritten operations.
   * A lit black surface is not black in this scene (it draws 59 of 255), so `base` renders it with no emissive and
   * the reference for `lit` is that measured light plus the function value.
   */
  litFunctions: () => {
    const functions = (): Shot => bands([
      ["asin/acos/atan", tsl.vec3(tsl.asin(v()).div(tsl.HALF_PI), tsl.acos(v()).div(tsl.PI), tsl.atan(v().mul(2)).div(tsl.HALF_PI))],
      ["sinh/cosh/tanh", tsl.vec3(tsl.sinh(v()).div(1.2), tsl.cosh(v()).sub(1), tsl.tanh(v().mul(2)))],
      ["asinh/acosh/atanh", tsl.vec3(tsl.asinh(v()), tsl.acosh(v().add(1)).div(1.4), tsl.atanh(v().mul(0.9)).div(1.5))],
      ["exp2/log2/isqrt", tsl.vec3(tsl.exp2(v()).sub(1), tsl.log2(v().add(1)), tsl.inverseSqrt(v().add(1)))],
      ["trunc/round/deg", tsl.vec3(tsl.trunc(v().mul(4)).div(4), tsl.round(v().mul(4)).div(4), tsl.degrees(v()).div(60))],
      // 0.5, 1.5 and 2.5 are exact ties: all must go to the even neighbour (0, 2, 2).
      ["round ties", tsl.vec3(tsl.round(tsl.float(0.5).add(v().mul(0))).add(0.25), tsl.round(tsl.floor(v().mul(2)).add(1.5)).div(4), tsl.round(tsl.float(2.5).add(v().mul(0))).div(4))],
      ["reflect/refract", tsl.vec3(
        tsl.reflect(tsl.vec3(v(), -0.5, 0.25), tsl.vec3(0, 1, 0)).y,
        tsl.refract(tsl.normalize(tsl.vec3(v().mul(1.45), -1, 0)), tsl.vec3(0, 1, 0), 1.5).x.mul(0.5).add(0.5),
        tsl.faceForward(tsl.vec3(0.2, 0.6, 1), tsl.vec3(0, 0, v().sub(0.5)), tsl.vec3(0, 0, 1)).z.mul(0.5).add(0.5))],
      ["logic", tsl.vec3(
        tsl.select(tsl.and(tsl.greaterThanEqual(v(), 0.3), tsl.lessThanEqual(v(), 0.7)), 1, 0.1),
        tsl.select(tsl.or(tsl.not(tsl.greaterThan(v(), 0.3)), tsl.notEqual(tsl.floor(v().mul(2)), 0)), 0.8, 0.2),
        tsl.select(tsl.xor(tsl.greaterThan(v(), 0.3), tsl.greaterThan(v(), 0.6)), 0.7, 0.3))]
    ]);
    const tree = functions();
    const surface = { colorNode: tsl.vec3(0, 0, 0), roughnessNode: tsl.float(1), metalnessNode: tsl.float(0) };
    // The same node the unlit frame draws as its colour: it is also what the CPU reference evaluates.
    const values = tree.reference!.node;
    return {
      unlit: tree,
      base: { options: surface },
      lit: { options: { ...surface, emissiveNode: values }, reference: tree.reference!, referenceBase: "base" }
    };
  },
  /**
   * Shadows cast by a node material. `floor` has no caster; `builtIn` is a built-in material for comparison. The
   * `positionNode` of the displaced shots scales the sphere by 1.6: without `castShadow` its shadow keeps the size of
   * the undisplaced sphere (the behaviour before the option existed), with `castShadow: true` it grows with the sphere.
   */
  shadows: () => {
    const orange = tsl.vec3(1, 0.2, 0);
    const grown = (): Node => tsl.positionLocal.mul(tsl.uniform(1.6, { name: "uGrow" }));
    return {
      floor: { options: { colorNode: orange }, shadowCaster: "none" },
      builtIn: { options: { colorNode: orange }, shadowCaster: "pbr" },
      plain: { options: { colorNode: orange }, shadowCaster: "node" },
      displacedDefault: { options: { colorNode: orange, positionNode: grown() }, shadowCaster: "node" },
      displacedCasting: { options: { colorNode: orange, positionNode: grown(), castShadow: true }, shadowCaster: "node" },
      litDisplaced: { options: { colorNode: orange, roughnessNode: tsl.float(1), positionNode: grown() }, shadowCaster: "node" }
    };
  },
  /** A node material on an instanced mesh: every instance is drawn at its own position, on both back ends. */
  instancing: () => ({
    flat: { options: { colorNode: tsl.vec3(1, 0.2, 0.1) }, instanced: true },
    varyings: { options: { colorNode: tsl.vec3(tsl.uv(), 0.2) }, instanced: true },
    displaced: { options: { colorNode: tsl.vec3(0.2, 0.9, 0.3), positionNode: tsl.positionLocal.mul(tsl.uniform(0.6, { name: "uShrink" })) }, instanced: true }
  }),
  /** `Fn`, `If`, `Loop`, local variables and compound assignment. */
  controlFlow: () => {
    const node = tsl.Fn(() => {
      const acc = tsl.vec3(0, 0, 0).toVar();
      tsl.Loop(4, ({ i }) => {
        tsl.If(tsl.float(i).lessThan(u().mul(4)), () => { acc.addAssign(tsl.vec3(0.25, 0.1, 0)); })
          .ElseIf(tsl.greaterThan(v(), 0.5), () => { acc.addAssign(tsl.vec3(0, 0, 0.2)); })
          .Else(() => { acc.mulAssign(0.5); });
      });
      return acc;
    })();
    return { loop: { options: { colorNode: node }, reference: { node, uvs: GRID } } };
  },
  /** A named uniform, a uniform array indexed by a node, and a runtime write. */
  uniforms: () => {
    const tint = tsl.uniform([0.2, 0.6, 1], { name: "uTint" });
    const gain = tsl.uniform(0.5, { name: "uGain" });
    const flag = tsl.uniform(true, { name: "uFlag" });
    const steps = tsl.uniform(3, { name: "uSteps", type: "int" });
    const palette = tsl.uniformArray([[1, 0, 0], [0, 1, 0], [0, 0, 1]], "vec3", { name: "uPalette" });
    const node = tsl.select(flag, tint.mul(gain), tsl.vec3(1, 1, 1)).add(palette.element(tsl.int(u().mul(steps))).mul(0.4));
    return {
      uniforms: {
        options: { colorNode: node },
        reference: { node, uvs: GRID },
        writes: { uGain: 1, uFlag: false }
      }
    };
  },
  /** A texture sampled with a node uv: a 2 x 2 texture, red / green on the bottom row and blue / white on the top. */
  textures: () => {
    const map = data(2, 2, [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    return {
      sampled: { options: { colorNode: tsl.texture(map, uv(), { name: "uMap" }).rgb } },
      scaled: { options: { colorNode: tsl.texture(map, uv().mul(0.5), { name: "uMap" }).rgb.mul(tsl.vec3(1, 0.5, 0.5)) } }
    };
  },
  /** Vertex displacement through `positionNode`, emissive, opacity and the alpha test. */
  outputs: () => ({
    displaced: { options: { positionNode: tsl.positionLocal.add(tsl.vec3(tsl.positionLocal.y.mul(0.4), 0, 0)), colorNode: tsl.vec3(1, 1, 1) } },
    emissive: { options: { colorNode: tsl.vec3(0.2, 0, 0), emissiveNode: tsl.vec3(0, v(), 0.5) } },
    cutout: { options: { colorNode: tsl.vec4(1, 0, 0, u()), alphaTest: 0.5 }, background: "#0000ff" },
    blended: { options: { colorNode: tsl.vec3(1, 0, 0), opacityNode: tsl.float(0.5), transparent: true } }
  }),
  /**
   * Depth: a node material must sort against other geometry by distance, not by draw order. The probe is red; a
   * smaller green quad sits in front of it (visible) or behind it (hidden). `fragmentOnly` keeps the default vertex
   * stage, `displaced` supplies its own through `positionNode`.
   */
  depth: () => {
    const red = tsl.vec3(1, 0, 0);
    const own = tsl.positionLocal.add(tsl.vec3(0, 0, 0));
    return {
      fragmentOnlyFront: { options: { colorNode: red }, occluderZ: 1 },
      fragmentOnlyBehind: { options: { colorNode: red }, occluderZ: -1 },
      ownVertexFront: { options: { colorNode: red, positionNode: own.mul(tsl.uniform(1, { name: "uScale" })) }, occluderZ: 1 },
      ownVertexBehind: { options: { colorNode: red, positionNode: own.mul(tsl.uniform(1, { name: "uScale" })) }, occluderZ: -1 }
    };
  },
  /**
   * Scene fog on a node material (`fog: true`): white fog over a red quad 4 units away. `plain` has no vertex work of
   * its own, `ownVertex` writes one through `positionNode`, `optedOut` leaves fog off and must stay pure red.
   */
  fog: () => {
    const red = tsl.vec3(1, 0, 0);
    const sceneFog = { color: "#ffffff", density: 0.2 };
    return {
      plain: { options: { colorNode: red, fog: true }, sceneFog },
      ownVertex: { options: { colorNode: red, fog: true, positionNode: tsl.positionLocal.mul(tsl.uniform(1, { name: "uScale" })) }, sceneFog },
      varyings: { options: { colorNode: tsl.vec3(1, 0, 0).mul(tsl.step(-1, tsl.uv().x)), fog: true }, sceneFog },
      optedOut: { options: { colorNode: red }, sceneFog },
      noSceneFog: { options: { colorNode: red, fog: true } }
    };
  },
  /**
   * `time` is the renderer's frame clock (wall-clock seconds), so its value is not fixed: the case captures twice, with
   * an empty write in between, and the spec checks that the two frames differ. Two periods, so both cannot repeat.
   */
  time: () => ({
    clock: { options: { colorNode: tsl.vec3(tsl.fract(tsl.time.mul(4)), tsl.fract(tsl.time.mul(1.7)), 0.5) }, writes: {}, pause: 120 }
  })
};

window.__S12_TSL__ = {
  cases: Object.keys(CASES),
  async run(id, backend) {
    if (backend === "webgpu") {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      if (!await gpu?.requestAdapter()) throw new Error("WEBGPU_ADAPTER_MISSING");
    }
    const frames: Record<string, Frame> = {};
    const samples: Record<string, readonly Sample[]> = {};
    const errors: string[] = [];
    for (const [name, shot] of Object.entries(CASES[id]!())) {
      const result = await render(backend, shot);
      frames[name] = result.frame;
      if (result.second) frames[`${name}After`] = result.second;
      if (shot.reference) {
        if (shot.referenceBase !== undefined && !frames[shot.referenceBase]) throw new Error(`REFERENCE_BASE_MISSING:${shot.referenceBase}`);
        samples[name] = referenceSamples(shot, shot.referenceBase !== undefined ? centreLinear(frames[shot.referenceBase]!) : undefined);
      }
      errors.push(...result.errors.map((error) => `${name}: ${error}`));
      if (result.backend !== backend) errors.push(`${name}: drew on ${result.backend}`);
    }
    return { backend, frames, samples, errors };
  }
};
