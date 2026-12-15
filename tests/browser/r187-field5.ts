import { camera, createAuraApp, lights, material, primitives, scene, tsl } from "@aura3d/engine";
// @ts-ignore Native benchmark target reader is JavaScript.
import { readGL, readGPU } from "../../tools/bench-vs-threejs/harness/device-gpu.mjs";

type Backend = "webgpu" | "webgl2";
type Mode = "clear" | "fixed" | "pcss" | "near";
type Frame = { radiance: Float32Array; ids: Uint32Array };
const size = 256;
// Place boundaries on pixel edges so single-sample control IDs match HDR
// coverage even when the color attachment is multisampled.
const unit = 6 / size;
const laneWidth = 50 * unit;
const poses = [-10 * unit, 0, 10 * unit];
const families = ["pbr", "classic", "graph", "custom"];
const pbr = () => material.pbr({ color: "#ffffff", roughness: 1, metallic: 0 });

// With three direct lights the light list retains input order. The custom
// receiver writes the three visibility values directly, bypassing its BRDF.
function custom() {
  return material.custom({
    lightVisibility: true,
    glsl: {
      vertex: `out vec3 world;
void main() {
  world = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`,
      fragment: `in vec3 world;
out vec4 outColor;
void main() {
  vec3 n = vec3(0.0, 1.0, 0.0);
  outColor = vec4(a3dLightVisibility(0, world, n, gl_FragCoord.xyz),
                  a3dLightVisibility(1, world, n, gl_FragCoord.xyz),
                  a3dLightVisibility(2, world, n, gl_FragCoord.xyz), 1.0);
}`
    },
    wgsl: {
      // At z = -12 the legacy projection yields clip.z = -1/239, just
      // outside WebGPU's depth range. Match graph and classic projection.
      vertex: `override a3dZeroToOneProjection: bool = false;
struct RoadVertex { @builtin(position) clip: vec4f, @location(0) world: vec3f }
@vertex fn vs_main(@location(0) position: vec3f) -> RoadVertex {
  let clip = aura.u_modelViewProjection * vec4f(position, 1.0);
  let depth = select((clip.z + clip.w) * 0.5, clip.z, a3dZeroToOneProjection);
  return RoadVertex(vec4f(clip.xy, depth, clip.w),
                    (aura.u_modelMatrix * vec4f(position, 1.0)).xyz);
}`,
      fragment: `@fragment fn fs_main(@builtin(position) clip: vec4f, @location(0) world: vec3f) -> @location(0) vec4f {
  let n = vec3f(0.0, 1.0, 0.0);
  return vec4f(a3dLightVisibility(0, world, n, clip.xyz),
               a3dLightVisibility(1, world, n, clip.xyz),
               a3dLightVisibility(2, world, n, clip.xyz), 1.0);
}`
    }
  });
}

const pose = (x: number) => ({ position: [x, 12, 0] as const, up: [0, 0, -1] as const, target: [x, 0, 0] as const });

async function replay(backend: Backend, split: boolean, mode: Mode) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  document.body.append(canvas);
  // Primaries isolate each light in pre-transfer HDR. Keep the same visible
  // blocker even in the denominator pass so coverage is identical.
  let road = scene().background("#000000")
    .camera(camera.orthographic({ ...pose(poses[0]!), orthographicSize: 3, near: 0.1, far: 24 }))
    .add(lights.ambient({ intensity: 0 }))
    .add(lights.directional({ name: "sun", color: "#ff0000", position: [0, 4, -5], target: [0, 0, 0],
      intensity: 2, shadow: { fit: { center: [0, 0, 0], extent: 6, depth: 30 }, mapSize: 1024, contactHardening: mode === "pcss" || mode === "near", lightSize: 0.12 } }))
    .add(lights.point({ name: "north", color: "#00ff00", position: [0, 4, -3], intensity: 30, distance: 20, shadow: true }))
    .add(lights.point({ name: "south", color: "#0000ff", position: [0, 4, 4], intensity: 30, distance: 20, shadow: true }))
    .add(primitives.box({ name: "bar", size: [7, 0.1, 20 * unit], material: pbr(), castShadow: mode !== "clear" })
      .position(0, mode === "near" ? 0.65 : 1, 0).runtime({ id: "bar" }));
  const surfaces = split ? [pbr(), material.lambert({ color: "#ffffff" }),
    material.node({ colorNode: tsl.vec3(1, 1, 1), roughnessNode: tsl.float(1), metalnessNode: tsl.float(0) }), custom()]
    : families.map(pbr);
  for (const [index, name] of families.entries()) {
    road = road.add(primitives.plane({ name, size: [laneWidth, 1, 6], material: surfaces[index]!, receiveShadow: true, castShadow: false })
      .position((index - 1.5) * laneWidth, 0, 0).runtime({ id: name }));
  }
  const app = createAuraApp(canvas, {
    scene: road, autoStart: false, pixelRatio: 1, resize: false, strict: true,
    renderer: { backend, qualityProfile: "production", shaderFailures: "throw", allowFallback: false },
    output: { toneMapping: "none", dither: false }, lighting: { maxShadowedLights: 4 }
  });
  const frames: Frame[] = [];
  const diagnostics = [];
  let adapter = "";
  try {
    await app.ready();
    // Exclude the production environment contribution from direct-light ratios.
    app.lighting!.setEnvironmentIntensity(0);
    if (app.backend !== backend) throw new Error("Unexpected backend " + app.backend);
    for (let i = 0; i < 3; i++) await app.stepAsync(1 / 60);
    for (const x of poses) {
      app.camera!.setPose(pose(x));
      const token = Object.freeze({ x, mode, split });
      // Only generated PBR controls provide object masks. Portable shaders
      // can change their silhouette, so request HDR alone for split draws.
      const ids = new Map(families.map((name, i) => [name, split ? 0 : i + 1] as const));
      app.requestFrameCapture!(token, ids.set("bar", split ? 0 : 5).set("$background", split ? 0 : 6));
      await app.stepAsync(1 / 60);
      const targets = app.getFrameCapture!(token);
      if (targets.frame !== token || canvas.width !== size || canvas.height !== size) throw new Error("Mismatched native frame");
      let pixels: Frame;
      if (backend === "webgl2") {
        const gl = canvas.getContext("webgl2")!;
        const debug = gl.getExtension("WEBGL_debug_renderer_info")!;
        adapter = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
        pixels = readGL(gl, targets, size, size);
      } else {
        const info = (targets.gpu as unknown as { adapterInfo: { vendor: string; description: string; architecture: string } }).adapterInfo;
        adapter = [info.vendor, info.architecture, info.description].join(" ");
        pixels = await readGPU(targets.gpu, targets, size, size);
      }
      if (pixels.ids.length !== size ** 2 || pixels.radiance.length !== size ** 2 * 3 || !pixels.radiance.every(Number.isFinite)) {
        throw new Error("Incomplete or nonfinite road capture");
      }
      if (split && pixels.ids.some(id => id !== 0)) throw new Error("Unexpected ID in radiance-only capture");
      frames.push(pixels);
      const lighting = app.lighting!.diagnostics();
      diagnostics.push({ x, split, mode, adapter, capture: split ? "radiance-only" : "radiance-and-ids", errors: app.diagnostics().errors.map(String),
        locals: lighting.localShadowLights, dropped: lighting.droppedFeatures,
        blockers: lighting.shadows.find(row => row.light === "sun")?.blockerTaps ?? 0 });
    }
    return { frames, diagnostics };
  } finally {
    await app.disposeAsync();
    canvas.remove();
  }
}

function ratio(light: Frame, clear: Frame, index: number) {
  const denominator = clear.radiance[index]!;
  if (denominator <= 0.001) throw new Error("Unlit receiver at component " + index);
  return light.radiance[index]! / denominator;
}

function edge(values: number[]) {
  const first = values.findIndex(value => value < 0.5);
  let last = values.length - 1;
  while (last >= 0 && values[last]! >= 0.5) last--;
  return [first, last] as const;
}

function transition(values: number[]) {
  const dark = Math.min(...values), span = Math.max(...values) - dark;
  return values.filter(v => v > dark + 0.1 * span && v < dark + 0.9 * span).length;
}

function compare(clear: Frame, near: Frame, fixed: Frame, soft: Frame, referenceClear: Frame, referenceSoft: Frame) {
  const mask = referenceClear.ids;
  if (!mask.every((id, i) => id === referenceSoft.ids[i])) throw new Error("PBR control masks differ");
  // Independently check the split draw in linear RGB. The three primaries
  // must illuminate every receiver in the clear pass. Even in a shadow one
  // opposing light must remain visible, including at the material seams.
  for (let pixel = 0; pixel < mask.length; pixel++) {
    const id = mask[pixel]!;
    if (id === 5) continue; // Occluding bar
    const i = pixel * 3;
    if (id === 6) {
      if (Math.max(clear.radiance[i]!, clear.radiance[i + 1]!, clear.radiance[i + 2]!) > 0.001) {
        throw new Error("Split road outside control silhouette at " + pixel);
      }
      continue;
    }
    if (id < 1 || id > 4 || Math.min(clear.radiance[i]!, clear.radiance[i + 1]!, clear.radiance[i + 2]!) <= 0.001) {
      throw new Error("Missing split road illumination at pixel " + pixel + " in " + families[id - 1]);
    }
    for (const shot of [near, fixed, soft]) {
      if (Math.max(shot.radiance[i]!, shot.radiance[i + 1]!, shot.radiance[i + 2]!) <= 0.001) {
        throw new Error("Missing shadowed road pixel " + pixel + " in " + families[id - 1]);
      }
    }
  }
  return families.flatMap((family, lane) => {
    const xs = Array.from({ length: size }, (_, i) => i).filter(x => mask[16 * size + x] === lane + 1);
    if (xs.length < 48 || xs.at(-1)! - xs[0]! + 1 !== xs.length) throw new Error("Incomplete road lane " + family);
    if (lane && mask[16 * size + xs[0]! - 1] !== lane) throw new Error("Gap before " + family);
    return ["sun", "north", "south"].map((light, channel) => {
      let maxError = 0, displacement = 0, filterDelta = 0, missing = 0;
      let width = 0, nearWidth = 0;
      const traces = [];
      for (const x of xs) {
        // The two northern lights project toward +Z. Keep the bar itself
        // outside both windows and measure both boundaries of each shadow.
        const begin = channel === 2 ? 20 : 144;
        const actual = [], reference = [], control = [], closer = [];
        for (let y = begin; y < begin + 92; y++) {
          const pixel = y * size + x;
          if (mask[pixel] !== lane + 1) throw new Error("Receiver coverage changed within shadow probe");
          const i = pixel * 3 + channel;
          actual.push(ratio(soft, clear, i));
          reference.push(ratio(referenceSoft, referenceClear, i));
          control.push(ratio(fixed, clear, i));
          if (channel === 0) closer.push(ratio(near, clear, i));
        }
        if (channel === 0) {
          const [start, end] = edge(closer);
          if (start <= 0 || end >= closer.length - 1 || end - start < 4) missing++;
          width += transition(actual) / xs.length;
          nearWidth += transition(closer) / xs.length;
        }
        const [a, b] = edge(actual), [c, d] = edge(reference);
        if (a <= 0 || c <= 0 || b >= actual.length - 1 || d >= reference.length - 1 || b - a < 4 || d - c < 4) missing++;
        displacement = Math.max(displacement, Math.abs(a - c), Math.abs(b - d));
        // Bound each column separately, including the two columns at every
        // material transition. Ignore distant lit pixels in the error mean.
        const lo = Math.max(0, Math.min(a, c) - 4), hi = Math.min(actual.length - 1, Math.max(b, d) + 4);
        let error = 0;
        for (let k = lo; k <= hi; k++) {
          error += Math.abs(actual[k]! - reference[k]!);
          filterDelta = Math.max(filterDelta, Math.abs(actual[k]! - control[k]!));
        }
        maxError = Math.max(maxError, error / (hi - lo + 1));
        if (x === xs[0] || x === xs.at(-1) || x === xs[Math.floor(xs.length / 2)]) {
          traces.push({ x, begin, actual, reference, control, closer });
        }
      }
      return { family, light, missing, displacement, maxError, filterDelta, width, nearWidth, traces };
    });
  });
}

async function run(backend: Backend) {
  const baseline = await replay(backend, false, "clear");
  const reference = await replay(backend, false, "pcss");
  const clear = await replay(backend, true, "clear");
  const fixed = await replay(backend, true, "fixed");
  const near = await replay(backend, true, "near");
  const soft = await replay(backend, true, "pcss");
  return {
    diagnostics: [baseline, reference, clear, fixed, near, soft].flatMap(pass => pass.diagnostics),
    frames: poses.map((x, i) => ({ x, rows: compare(clear.frames[i]!, near.frames[i]!, fixed.frames[i]!, soft.frames[i]!,
      baseline.frames[i]!, reference.frames[i]!) }))
  };
}

declare global {
  interface Window { __field5: typeof run }
}
window.__field5 = run;
