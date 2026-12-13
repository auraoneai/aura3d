import { camera, createAuraApp, effects, primitives, scene } from "@aura3d/engine";
import { decodeSrgbByte, vibranceSwatches } from "./r187-vibrance-reference";

const params = new URLSearchParams(location.search);
const backend = params.get("backend") === "webgpu" ? "webgpu" : "webgl2";
const radial = params.get("effect") === "radial";
const vibrance = params.get("effect") === "vibrance";
const bloom = params.get("effect") === "convolution-bloom";

async function render() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 16;
  document.body.append(canvas);
  const built = scene().background("#000000")
    .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1 }))
    .add(primitives.box({ name: "renderable" }));
  const app = createAuraApp(canvas, {
    scene: vibrance ? built.add(effects.antiAlias({ mode: "off" })) : built,
    autoStart: false, resize: false, pixelRatio: 1, preserveDrawingBuffer: true, strict: true,
    renderer: {
      qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw",
      output: { toneMapping: vibrance ? "linear" : "none", exposure: 1, dither: false }
    },
    ...(vibrance ? { qualityRebuild: { flags: ["post"] } } : {})
  });
  try {
    await app.ready();
    if (app.backend !== backend) throw new Error(`BACKEND_MISMATCH:${backend}:${app.backend}`);
    if (!app.post?.addChain || !app.post.whenReady || !app.screenshotAsync) throw new Error("Post chain readback unavailable");
    const passes = bloom ? effects.pass.convolutionBloom({ radius: 2, sigma: 1, intensity: 2 })
      : [vibrance ? effects.pass.colorCorrection({ vibrance: Number(params.get("amount")) })
        : radial ? effects.pass.chromaticAberration({ strength: 0.25 }) : effects.pass.rgbShift({ amount: 2 / 256, angle: 0 })];
    const source = bloom ? `void main() {
      vec2 pixel = floor(v_uv * vec2(256.0, 16.0));
      float impulse = (pixel.x == 128.0 && pixel.y == 8.0) ? 96.0 / 255.0 : 0.0;
      outColor = vec4(vec3(impulse), 1.0);
    }` : vibrance ? `void main() {
      vec3 swatch = v_uv.x < 0.333333 ? vec3(${vibranceSwatches[0].map(decodeSrgbByte).join(", ")})
        : v_uv.x < 0.666667 ? vec3(${vibranceSwatches[1].map(decodeSrgbByte).join(", ")}) : vec3(${vibranceSwatches[2].map(decodeSrgbByte).join(", ")});
      outColor = vec4(swatch, 1.0);
    }` : `void main() {
      float bar = step(0.25, v_uv.x) - step(0.75, v_uv.x);
      outColor = vec4(vec3(bar), 1.0);
    }`;
    app.post.addChain(effects.chain({ name: "r187-rgb-shift", passes: [
      effects.shaderPass({ name: bloom ? "impulse" : vibrance ? "swatches" : "bar", insertAt: vibrance ? "before-tonemap" : "after-tonemap", glsl: source }),
      ...passes
    ] }));
    await app.post.whenReady();
    for (let frame = 0; frame < 3; frame++) await app.stepAsync(1 / 60);
    const shot = await app.screenshotAsync();
    const image = new Image();
    image.src = shot.dataUrl;
    await image.decode();
    const copy = document.createElement("canvas");
    copy.width = shot.width;
    copy.height = shot.height;
    const ctx = copy.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const diagnostics = app.diagnostics();
    const post = (diagnostics as { post?: { stagesRan?: readonly string[] } }).post;
    return {
      backend: app.backend,
      width: shot.width,
      row: [...ctx.getImageData(0, Math.floor(shot.height / 2), shot.width, 1).data],
      ...(bloom ? { impulsePatch: [...ctx.getImageData(124, 3, 9, 10).data] } : {}),
      stages: post?.stagesRan ?? [],
      errors: diagnostics.errors,
      shaderFailures: diagnostics.shaderFailures ?? []
    };
  } finally {
    await app.disposeAsync();
  }
}

window.r187RgbShift = render();

declare global {
  interface Window {
    r187RgbShift: ReturnType<typeof render>;
  }
}
