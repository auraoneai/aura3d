import { camera, createAuraApp, effects, primitives, scene, texture } from "@aura3d/engine";

const backend = new URLSearchParams(location.search).get("backend") === "webgpu" ? "webgpu" : "webgl2";
const alphaMode = new URLSearchParams(location.search).get("alphaMode") as "preserve" | "straight-rgba" | "associated-alpha";

window.r187BlendAlpha = (async () => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  document.body.append(canvas);
  const app = createAuraApp(canvas, {
    scene: scene().background("#000000")
      .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1 }))
      .add(primitives.box({ name: "offscreen-renderable" }).position(10, 0, 0)),
    autoStart: false, resize: false, pixelRatio: 1, preserveDrawingBuffer: true, strict: true,
    renderer: {
      qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw",
      output: { toneMapping: "none", exposure: 1, dither: false }
    }
  });
  try {
    await app.ready();
    if (app.backend !== backend) throw new Error(`BACKEND_MISMATCH:${backend}:${app.backend}`);
    if (!app.post?.addChain || !app.post.whenReady || !app.screenshotAsync) {
      throw new Error("R187-715 requires live post chains and screenshot readback");
    }
    const aRed = alphaMode === "associated-alpha" ? 0 : 1;
    const other = texture.data({ width: 1, height: 1, data: new Uint8Array([0, 0, 255, 255]) });
    app.post.addChain(effects.chain({ name: "blend-alpha", passes: [
      effects.shaderPass({ name: "source", insertAt: "after-tonemap", glsl: `void main() { outColor = vec4(${aRed}.0, 0.0, 0.0, 0.0); }` }),
      effects.pass.blend({ texture: other, alphaMode, amount: 0.5, opacity: 0.5 }),
      effects.shaderPass({ name: "measure", insertAt: "after-tonemap", glsl: "void main() { vec4 c = texture(u_color, v_uv); outColor = vec4(c.r, c.a, c.b, 1.0); }" })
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
      sample: [...ctx.getImageData(8, 8, 1, 1).data],
      stages: post?.stagesRan ?? [],
      errors: diagnostics.errors,
      shaderFailures: diagnostics.shaderFailures ?? []
    };
  } finally {
    await app.disposeAsync();
  }
})();

declare global {
  interface Window {
    r187BlendAlpha: Promise<{ backend: string; sample: number[]; stages: readonly string[]; errors: readonly string[]; shaderFailures: readonly unknown[] }>;
  }
}
