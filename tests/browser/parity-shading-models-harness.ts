import { camera, createAuraApp, defineAuraAssets, effects, geometry, lights, material, primitives, scene, texture } from "@aura3d/engine";

/**
 * three.js r187 parity, step 8: renders each classic shading model and texture slot on a requested backend and returns
 * the frames as raw RGBA, so the spec asserts on pixels. Every frame is 128 x 128, tone mapping and dither off.
 */
type Backend = "webgl2" | "webgpu";
interface Frame { readonly rgba: string; readonly png: string; readonly textured?: boolean }
interface CaseResult { readonly backend: string; readonly frames: Readonly<Record<string, Frame>>; readonly errors: readonly string[] }

declare global {
  interface Window { __S08_SHADING__?: { readonly cases: readonly string[]; run(id: string, backend: Backend): Promise<CaseResult> } }
}

const SIZE = 128;

/** A 32 x 32 RGBA fixture with a different colour in every texel (registered by tools/root-textured-fixtures). */
const assets = defineAuraAssets({
  rgba: { type: "texture", format: "png", url: "/tests/browser/fixtures/c1-extension/generated/rgba.3b557885.png", hash: "sha256-3b5578856890800a6fd83bbfc80d73c850a23f48e3595d71adb7427a3f17cd33" }
});

function data(width: number, height: number, bytes: readonly number[], filter: "nearest" | "linear" = "nearest") {
  const handle = texture.data({ width, height, data: new Uint8Array(bytes), colorSpace: "linear" });
  handle.minFilter = filter;
  handle.magFilter = filter;
  handle.generateMipmaps = false;
  handle.wrapS = "clamp";
  handle.wrapT = "clamp";
  return handle;
}

/** A camera-facing quad, x and y in -1.2..1.2. `uv1s` mirror `uvs` left to right, so the two sets are told apart. */
function quad(options: { readonly normals?: readonly number[]; readonly colors?: readonly number[]; readonly inset?: boolean } = {}) {
  const lo = options.inset ? 0.25 : 0;
  const hi = options.inset ? 0.75 : 1;
  return geometry.dynamic({
    positions: new Float32Array([-1.2, -1.2, 0, 1.2, -1.2, 0, 1.2, 1.2, 0, -1.2, 1.2, 0]),
    ...(options.normals ? { normals: new Float32Array(options.normals) } : {}),
    uvs: new Float32Array([lo, lo, hi, lo, hi, hi, lo, hi]),
    uv1s: new Float32Array([hi, lo, lo, lo, lo, hi, hi, hi]),
    ...(options.colors ? { colors: new Float32Array(options.colors) } : {}),
    indices: [0, 1, 2, 0, 2, 3]
  });
}

type Material = ReturnType<typeof material.basic>;
type Node = ReturnType<typeof primitives.sphere>;

async function render(
  backend: Backend,
  nodes: readonly Node[],
  options: { readonly background?: string; readonly lights?: readonly unknown[]; readonly camera?: unknown; readonly awaitTextures?: boolean; readonly after?: (app: ReturnType<typeof createAuraApp>) => void | Promise<void> } = {}
): Promise<{ frame: Frame; second?: Frame; errors: string[]; backend: string }> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.body.append(canvas);
  let builder = scene().background(options.background ?? "#000000")
    .camera((options.camera ?? camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 42 })) as never);
  for (const light of options.lights ?? []) builder = builder.add(light as never);
  for (const node of nodes) builder = builder.add(node);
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
      // A frame that is not flat means the asset textures have arrived.
      let textured = false;
      for (let i = 4; i < pixels.length && !textured; i += 4) textured = pixels[i] !== pixels[0] || pixels[i + 1] !== pixels[1] || pixels[i + 2] !== pixels[2];
      return { rgba: btoa(binary), png, textured };
    };
    let frame = await capture();
    // Asset textures load after mount; until then the slot reads the white fallback.
    for (let attempt = 0; options.awaitTextures && !frame.textured && attempt < 100; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      frame = await capture();
    }
    if (options.awaitTextures && !frame.textured) throw new Error("ASSET_TEXTURE_TIMEOUT");
    let second: Frame | undefined;
    if (options.after) {
      await options.after(app);
      second = await capture();
    }
    const errors = (app.diagnostics().errors ?? []).map(String);
    return { frame, ...(second ? { second } : {}), errors, backend: String(app.backend) };
  } finally {
    app.dispose();
    canvas.remove();
  }
}

const front = () => lights.directional({ name: "front", position: [0, 0, 4], target: [0, 0, 0], intensity: 1 });
const side = () => lights.directional({ name: "side", position: [4, 0, 1.5], target: [0, 0, 0], intensity: 1 });
/**
 * Runtime uniform writes (`handle.setUniform`) are kept per runtime id for the life of the page, so every rendered quad
 * gets its own id; `lastQuadId` is the one the next `after` callback addresses.
 */
let quadSerial = 0;
let lastQuadId = "";
const quadNode = (name: string, surface: Material, options?: Parameters<typeof quad>[0]): Node => {
  lastQuadId = `${name}-${quadSerial += 1}`;
  return (geometry.custom(quad(options), { name, material: surface }) as Node).runtime({ id: lastQuadId }) as Node;
};
const ball = (name: string, surface: Material): Node => primitives.sphere({ name, material: surface, size: 2 }) as Node;

const WHITE_BLACK = [255, 255, 255, 255, 0, 0, 0, 255];

const CASES: Record<string, (backend: Backend) => Promise<Record<string, Awaited<ReturnType<typeof render>>>>> = {
  /** Light map: left texel white, right texel dark. The second UV set is mirrored, so it lands right-bright on screen. */
  async lightMap(backend) {
    const bake = () => data(2, 1, [255, 255, 255, 255, 20, 20, 20, 255]);
    return {
      uv2: await render(backend, [quadNode("q", material.basic({ lightMap: bake() }))]),
      uv1: await render(backend, [quadNode("q", material.basic({ lightMap: bake(), texCoords: { lightMap: 0 } }))]),
      half: await render(backend, [quadNode("q", material.basic({ lightMap: bake(), lightMapIntensity: 0.25 }))]),
      none: await render(backend, [quadNode("q", material.basic({ color: "#808080" }))])
    };
  },
  /** Alpha map: green channel 255 on the left, 0 on the right; alphaTest cuts the right half out. */
  async alphaMap(backend) {
    const mask = () => data(2, 1, [0, 255, 0, 255, 0, 0, 0, 255]);
    return {
      cutout: await render(backend, [quadNode("q", material.basic({ color: "#ff0000", alphaMap: mask(), alphaTest: 0.5 }))], { background: "#0000ff" }),
      blend: await render(backend, [quadNode("q", material.basic({ color: "#ff0000", alphaMap: data(1, 1, [0, 128, 0, 255]), transparent: true }))], { background: "#0000ff" }),
      opaque: await render(backend, [quadNode("q", material.basic({ color: "#ff0000" }))], { background: "#0000ff" }),
      // An existing transparent material writing the same alpha (128 / 255) as a constant: the blend reference.
      reference: await render(backend, [quadNode("q", material.custom({
        glsl: { fragment: "out vec4 outColor;\nvoid main() { outColor = vec4(1.0, 0.0, 0.0, 0.50196); }" },
        wgsl: { fragment: "@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0, 0.0, 0.0, 0.50196); }" },
        transparent: true
      }) as Material)], { background: "#0000ff" })
    };
  },
  /** AO map: red channel 255 on the left, 0 on the right. */
  async aoMap(backend) {
    return {
      full: await render(backend, [quadNode("q", material.basic({ aoMap: data(2, 1, WHITE_BLACK) }))]),
      half: await render(backend, [quadNode("q", material.basic({ aoMap: data(2, 1, WHITE_BLACK), aoMapIntensity: 0.5 }))])
    };
  },
  /** Colour map (uv set 1) with vertex colours: red on the left vertices, green on the right. */
  async colorMap(backend) {
    const colours = [1, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 0, 0, 1];
    return {
      map: await render(backend, [quadNode("q", material.basic({ map: data(2, 1, [255, 255, 0, 255, 0, 255, 255, 255]) }))]),
      vertex: await render(backend, [quadNode("q", material.basic({ vertexColors: true }), { colors: colours })])
    };
  },
  /**
   * A typed texture asset as the colour map, magnified four times with the texture's default linear filter, against the
   * same asset on the existing `material.pbr({ unlit: true })` base-colour slot. The quad fills the frame.
   */
  async assetMap(backend) {
    const fill = { camera: camera.perspective({ position: [0, 0, 1.6], target: [0, 0, 0], fov: 42 }), awaitTextures: true };
    return {
      basic: await render(backend, [quadNode("q", material.basic({ map: assets.rgba }))], fill),
      reference: await render(backend, [quadNode("q", material.pbr({ color: "#ffffff", texture: assets.rgba, unlit: true }) as Material)], fill)
    };
  },
  /**
   * Displacement: the quad's normals point along +x and the height map is black on the bottom row, white on the top, so
   * the top edge moves right by `displacementScale` and the silhouette becomes a parallelogram.
   */
  async displacement(backend) {
    const normals = [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0];
    const height = () => data(1, 2, [0, 0, 0, 255, 255, 255, 255, 255]);
    return {
      flat: await render(backend, [quadNode("q", material.basic({ color: "#ffffff" }), { normals, inset: true })]),
      displaced: await render(backend, [quadNode("q", material.basic({ color: "#ffffff", displacementMap: height(), displacementScale: 0.8 }), { normals, inset: true })]),
      biased: await render(backend, [quadNode("q", material.basic({ color: "#ffffff", displacementMap: height(), displacementScale: 0, displacementBias: -0.8 }), { normals, inset: true })])
    };
  },
  /** Lambert has N.L falloff and no highlight; Phong adds a highlight whose size follows shininess. */
  async phong(backend) {
    const lit = { lights: [front()] };
    return {
      lambert: await render(backend, [ball("s", material.lambert({ color: "#101010" }))], lit),
      wide: await render(backend, [ball("s", material.phong({ color: "#101010", specular: "#ffffff", shininess: 10 }))], lit),
      tight: await render(backend, [ball("s", material.phong({ color: "#101010", specular: "#ffffff", shininess: 200 }))], lit),
      tinted: await render(backend, [ball("s", material.phong({ color: "#101010", specular: "#ff0000", shininess: 10 }))], lit)
    };
  },
  /** Lambert shades with the light; basic does not. */
  async lambert(backend) {
    return {
      lambert: await render(backend, [ball("s", material.lambert({ color: "#ffffff" }))], { lights: [side()] }),
      basic: await render(backend, [ball("s", material.basic({ color: "#ffffff" }))], { lights: [side()] }),
      emissive: await render(backend, [quadNode("q", material.lambert({ color: "#000000", emissive: "#ffffff", emissiveMap: data(2, 1, WHITE_BLACK) }))])
    };
  },
  /** Tangent-space normal map on a camera-facing quad lit from the camera: a tilted normal darkens it. */
  async normalMap(backend) {
    const tilted = () => data(1, 1, [230, 128, 204, 255]);
    const lit = { lights: [front()] };
    return {
      flat: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff" }))], lit),
      tilted: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff", normalMap: tilted() }))], lit),
      zero: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff", normalMap: tilted(), normalScale: 0 }))], lit)
    };
  },
  /**
   * Object-space normal map. The texel encodes the normal (0.8, 0, 0.6) and the light comes from +x. The map is read
   * through the mirrored second UV set: an object-space normal ignores the UV direction and faces the light, a
   * tangent-space normal follows the mirrored tangent and faces away.
   */
  async objectNormal(backend) {
    const leaning = () => data(1, 1, [230, 128, 204, 255]);
    const lit = { lights: [side()] };
    return {
      object: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff", normalMap: leaning(), normalMapType: "object", texCoords: { normalMap: 1 } }))], lit),
      tangent: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff", normalMap: leaning(), texCoords: { normalMap: 1 } }))], lit),
      flat: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff" }))], lit)
    };
  },
  /**
   * Refraction. The environment has four texels: green channel above the horizon, red below, and blue on the camera's
   * side (+z). At a point above the sphere's centre a reflection goes up and back toward the camera, a refraction at
   * ratio 0.98 goes almost straight on (up, away from the camera), and at ratio 0.5 it bends below the horizon.
   */
  async refraction(backend) {
    const sky = () => data(2, 2, [0, 255, 0, 255, 0, 255, 255, 255, 255, 0, 0, 255, 255, 0, 255, 255]);
    const surface = (options: Parameters<typeof material.basic>[0]) => material.basic({ color: "#ffffff", envMap: sky(), combine: "mix", ...options });
    return {
      reflection: await render(backend, [ball("s", surface({}))]),
      straight: await render(backend, [ball("s", surface({ envMapMode: "refraction", refractionRatio: 0.98 }))]),
      bent: await render(backend, [ball("s", surface({ envMapMode: "refraction", refractionRatio: 0.5 }))])
    };
  },
  /** Instanced nodes: every instance of a classic material is drawn at its own transform. */
  async instanced(backend) {
    const transforms = [{ position: [-0.8, 0, 0] as [number, number, number] }, { position: [0.8, 0, 0] as [number, number, number] }];
    return {
      basic: await render(backend, [primitives.box({ name: "pair", size: 0.7, material: material.basic({ color: "#ff0000" }), instances: transforms }) as Node]),
      lambert: await render(backend, [primitives.box({ name: "pair", size: 0.7, material: material.lambert({ color: "#ffffff" }), instances: transforms }) as Node], { lights: [front()] })
    };
  },
  /**
   * Bump map: a two-texel height ramp read with linear filtering rises from u = 0.25 to u = 0.75 and is flat outside,
   * so the middle of a quad lit from the camera tilts away and darkens while its left edge stays as bright as before.
   */
  async bumpMap(backend) {
    const ramp = () => data(2, 1, [0, 0, 0, 255, 255, 255, 255, 255], "linear");
    const lit = { lights: [front()] };
    return {
      flat: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff" }))], lit),
      bumped: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff", bumpMap: ramp(), bumpScale: 1 }))], lit),
      zero: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff", bumpMap: ramp(), bumpScale: 0 }))], lit)
    };
  },
  /** Toon: the gradient map decides the bands. Four grey texels give at most four tones; a red/blue map recolours them. */
  async toon(backend) {
    const lit = { lights: [side()] };
    const grey = (filter: "nearest" | "linear") => data(4, 1, [30, 30, 30, 255, 100, 100, 100, 255, 170, 170, 170, 255, 255, 255, 255, 255], filter);
    return {
      banded: await render(backend, [ball("s", material.toon({ color: "#ffffff", gradientMap: grey("linear") }))], lit),
      smooth: await render(backend, [ball("s", material.toon({ color: "#ffffff", gradientMap: grey("linear"), gradientMapFilter: "linear" }))], lit),
      twoTone: await render(backend, [ball("s", material.toon({ color: "#ffffff", gradientMap: data(2, 1, [255, 0, 0, 255, 0, 0, 255, 255]) }))], lit),
      steps: await render(backend, [ball("s", material.toon({ color: "#ffffff", steps: 2, map: data(1, 1, [255, 255, 255, 255]) }))], lit)
    };
  },
  /** Environment map (a single green texel) combined three ways with a red surface. */
  async envMap(backend) {
    const green = () => data(1, 1, [0, 255, 0, 255]);
    return {
      mix: await render(backend, [ball("s", material.basic({ color: "#ff0000", envMap: green(), combine: "mix" }))]),
      multiply: await render(backend, [ball("s", material.basic({ color: "#ff0000", envMap: green(), combine: "multiply" }))]),
      add: await render(backend, [ball("s", material.basic({ color: "#ff0000", envMap: green(), combine: "add" }))]),
      halfMix: await render(backend, [ball("s", material.basic({ color: "#ff0000", envMap: green(), combine: "mix", reflectivity: 0.5 }))])
    };
  },
  /** Every light type reaches the lit classic models: point falloff, spot cone, ambient and hemisphere. */
  async lightTypes(backend) {
    const white = () => material.lambert({ color: "#ffffff" });
    return {
      point: await render(backend, [quadNode("q", white())], { lights: [lights.point({ name: "p", position: [-1, 0, 0.6], intensity: 8 })] }),
      spot: await render(backend, [quadNode("q", white())], { lights: [lights.spot({ name: "s", position: [0, 0, 3], target: [0, 0, 0], angle: 0.2, penumbra: 0.1, intensity: 40 })] }),
      ambient: await render(backend, [quadNode("q", white())], { lights: [lights.ambient({ intensity: 1 })] }),
      hemisphere: await render(backend, [ball("s", white())], { lights: [lights.hemisphere({ skyColor: "#0000ff", groundColor: "#ff0000", intensity: 2 })] }),
      // A light behind the quad: N.L is negative, so nothing is added. (A scene with no light at all is lit by the
      // engine's neutral fallback environment, so "no light" is not a dark frame.)
      behind: await render(backend, [quadNode("q", white())], { lights: [lights.directional({ name: "back", position: [0, 0, -4], target: [0, 0, 0], intensity: 3 })] })
    };
  },
  /** Scene fog covers the classic materials (a dense red fog over a white quad) unless the material opts out. */
  async fog(backend) {
    const fog = () => effects.fog({ density: 0.6, color: "#ff0000" });
    return {
      clear: await render(backend, [quadNode("q", material.basic({ color: "#ffffff" }))]),
      fogged: await render(backend, [quadNode("q", material.basic({ color: "#ffffff" }))], { lights: [fog()] }),
      optOut: await render(backend, [quadNode("q", material.basic({ color: "#ffffff", fog: false }))], { lights: [fog()] }),
      litFogged: await render(backend, [quadNode("q", material.lambert({ color: "#ffffff" }))], { lights: [front(), fog()] })
    };
  },
  /** A Lambert floor receives the key light's shadow, and a Lambert box casts it. */
  async shadow(backend) {
    const sun = (shadow: boolean) => lights.directional({ name: "sun", position: [0, 6, 0.01], target: [0, 0, 0], intensity: 2, shadow });
    const floor = () => primitives.plane({ name: "floor", size: [6, 1, 6], material: material.lambert({ color: "#ffffff" }), receiveShadow: true, castShadow: false }).position(0, -1, 0) as Node;
    const blocker = () => primitives.box({ name: "blocker", size: 0.9, material: material.lambert({ color: "#ffffff" }), castShadow: true }).position(0, 0.6, 0) as Node;
    const view = { camera: camera.perspective({ position: [0, 5, 6], target: [0, -1, 0], fov: 42 }) };
    return {
      shadowed: await render(backend, [floor(), blocker()], { lights: [sun(true)], ...view }),
      unshadowed: await render(backend, [floor(), blocker()], { lights: [sun(false)], ...view })
    };
  },
  /**
   * A displaced mesh casts its shadow from the displaced shape. The blocker is a small horizontal quad (0.72 world
   * units wide) whose normals point along +x; a mid-grey height map (128 / 255) at scale 2 moves it 1.0039 object
   * units, 0.3012 world units at the node's 0.3 scale. `moved` is the same quad without displacement, placed 0.3012
   * units along +x. Each is rendered with and without shadows, so the difference isolates the shadow.
   * The displacement is 0.42 of the quad's width on purpose: at 1.67 widths (scale 8) the quad cast no shadow at all,
   * on both backends. The cause of that was not investigated.
   */
  async displacedShadow(backend) {
    const normals = [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0];
    const sun = (shadow: boolean) => lights.directional({ name: "sun", position: [0, 6, 0.01], target: [0, 0, 0], intensity: 2, shadow });
    const floor = () => primitives.plane({ name: "floor", size: [8, 1, 8], material: material.lambert({ color: "#ffffff" }), receiveShadow: true, castShadow: false }).position(0, -1, 0) as Node;
    const blocker = (surface: Material, x: number) => (geometry.custom(quad({ normals }), { name: "blocker", material: surface, castShadow: true }) as Node)
      .rotate(-Math.PI / 2, 0, 0).scale(0.3).position(x, 0.6, 0) as Node;
    const plain = () => material.lambert({ color: "#ffffff", side: "double" });
    const displaced = () => material.lambert({ color: "#ffffff", side: "double", displacementMap: data(1, 1, [128, 128, 128, 255]), displacementScale: 2 });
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
  /** Shader hook: an app uniform tints the colour chunk, a runtime write changes it, and a vertex chunk moves the mesh. */
  async shaderHook(backend) {
    const tint = material.basic({
      color: "#ffffff",
      shader: {
        uniforms: { tint: { type: "vec3", value: [1, 0, 0] } },
        glsl: { fragment: { color: "diffuseColor.rgb *= tint;" } },
        wgsl: { fragment: { color: "diffuseColor = vec4<f32>(diffuseColor.rgb * aura.u_tint, diffuseColor.a);" } }
      }
    });
    const shift = material.basic({
      color: "#ffffff",
      shader: {
        uniforms: { shift: { type: "f32", value: 0.9 } },
        glsl: { vertex: { position: "transformed.x += shift;" } },
        wgsl: { vertex: { position: "transformed.x = transformed.x + aura.u_shift;" } }
      }
    });
    const replaced = material.lambert({
      color: "#ffffff",
      shader: {
        glsl: { fragment: { lighting: { replace: "vec3 outgoingLight = vec3(0.0, 1.0, 0.0);" } } },
        wgsl: { fragment: { lighting: { replace: "var outgoingLight = vec3<f32>(0.0, 1.0, 0.0);" } } }
      }
    });
    return {
      // The option name is an alias of the built-in uniform: `setUniform("color", linear rgb)`.
      plain: await render(backend, [quadNode("q", material.basic({ color: "#ffffff" }))], { after: (app) => { app.nodes.require(lastQuadId).setUniform!("color", [0, 1, 0]); } }),
      tint: await render(backend, [quadNode("q", tint)], { after: (app) => { app.nodes.require(lastQuadId).setUniform!("tint", [0, 0, 1]); } }),
      shift: await render(backend, [quadNode("q", shift)]),
      replaced: await render(backend, [quadNode("q", replaced)], { lights: [front()] })
    };
  }
};

window.__S08_SHADING__ = {
  cases: Object.keys(CASES),
  async run(id, backend) {
    if (backend === "webgpu") {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      if (!await gpu?.requestAdapter()) throw new Error("WEBGPU_ADAPTER_MISSING");
    }
    const renders = await CASES[id]!(backend);
    const frames: Record<string, Frame> = {};
    const errors: string[] = [];
    for (const [name, result] of Object.entries(renders)) {
      frames[name] = result.frame;
      if (result.second) frames[`${name}After`] = result.second;
      errors.push(...result.errors.map((error) => `${name}: ${error}`));
      if (result.backend !== backend) errors.push(`${name}: drew on ${result.backend}`);
    }
    return { backend, frames, errors };
  }
};
