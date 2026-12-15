// Neutral descriptions are sampled by both isolated benchmark consumers. No renderer imports.
export const radians = degrees => degrees * Math.PI / 180;
export function shot(index, options, { position, target, fov }) {
  if (!Number.isInteger(index) || index < 0 || index >= 240) throw new RangeError("expected a frame in [0,239]");
  const { loop = "continuous", recipe = "matched" } = options;
  if (!["continuous", "reset"].includes(loop) || !["default", "matched", "isolation"].includes(recipe)) {
    throw new Error("unknown visual protocol");
  }
  const cut = loop === "reset" && index >= 120;
  const resized = loop === "reset" && index >= 180;
  const width = options.width ?? 1920, height = options.height ?? 1080;
  if (![width,height].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error("invalid viewport");
  const camera = { position: cut ? [-position[2], position[1], position[0]] : position, target, fov, near: 0.05, far: 500 };
  return {
    index, time: index / 60, recipe, loop, camera, resized,
    width: resized ? height : width, height: resized ? width : height,
    historyReset: index === 0 || (loop === "reset" && (index === 120 || index === 180))
  };
}

export function panels(angle = 0) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [
    { name: "key", position: [-2 * c + 2 * s, 3, 2 * c + 2 * s], intensity: 1000, width: 2, height: 1 },
    { name: "fill", position: [2, 2, 1], intensity: 250, width: 2, height: 1 },
    { name: "rim", position: [0, 2, -2], intensity: 1000, width: 0.25, height: 2 }
  ];
}

export function numeric(samples, label, min = 1) {
  if ((!Array.isArray(samples) && !ArrayBuffer.isView(samples)) || !(samples.length >= min) ||
      !samples.every(value => Number.isFinite(value) && value >= 0)) throw new Error("invalid " + label);
  return samples;
}

// The independent reference is generated offline. The harness must provide the converged
// frame if pixels are requested. Analytic controls never substitute for missing radiance.
export function reference(options, sample, control) {
  return lifecycle(options, sample, frame => ({ ...frame, controls: control(frame) }), () => {}, () => ({}),
    frame => {
      if (!options.readReference) throw new Error("independent offline frame required");
      return options.readReference(frame);
    });
}

export function lifecycle(options, sample, render, release, context, capture) {
  let current, disposed = false;
  return {
    context() {
      if (disposed) throw new Error("disposed fixture");
      return context();
    },
    diagnostics() {
      if (disposed) throw new Error("disposed fixture");
      const ctx = context();
      return ctx.app?.diagnostics() ?? ctx.renderer?.info;
    },
    frame(index) {
      if (disposed) throw new Error("disposed fixture");
      current = undefined;
      const frame = sample(index, options);
      current = render(frame) ?? frame;
      return current;
    },
    capture() {
      if (!current || disposed) throw new Error("render before capture");
      if (capture) return capture(current);
      if (!options.captureAttachments) throw new Error("native frame attachments required");
      return options.captureAttachments({ ...context(), canvas: options.canvas, frame: current });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
    }
  };
}

export function makeAura(options, frame) {
  const A = options.aura;
  const world = A.scene().background(frame.background).camera(A.camera.perspective(frame.camera));
  if (frame.panels.length) {
    for (const panel of frame.panels) {
      world.add(A.lights.rectArea({ ...panel, target: frame.camera.target }).runtime({ id: panel.name }));
    }
  }
  world.add(A.lights.ambient({ intensity: frame.ambient }));
  if (!frame.sphere) {
    // A uniform 18% radiance probe at an exactly representable RGBE level shared by both arms.
    const header = "#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 64 +X 128\n";
    const scan = String.fromCharCode(2,2,0,128) + [184,184,184,126].map(channel =>
      String.fromCharCode(192,channel,192,channel)).join("");
    const probe = btoa(header + scan.repeat(64));
    const texture = A.defineAuraAssets({ grey: { type: "texture", format: "hdr", url: "data:application/octet-stream;base64," + probe,
      metadata: { license: "CC0-1.0, original neutral calibration field" } } }).grey;
    world.add(A.environments.hdri({ texture, intensity: 1, background: false }));
  }
  return world;
}

export async function mountAura(options, frame, world) {
  options.canvas.width = frame.width;
  options.canvas.height = frame.height;
  const app = options.aura.createAuraApp(options.canvas, {
    scene: world, autoStart: false, resize: false, pixelRatio: 1,
    renderer: { backend: options.backend ?? "webgl2", allowFallback: false },
    ...(frame.recipe === "default" ? {} : {
      effects: false, output: { toneMapping: "neutral", neutralCurve: "khronos", exposure: 1, dither: false }
    })
  });
  try {
    await app.ready();
    if (!app.camera) throw new Error("public camera handle missing");
    return app;
  } catch (error) {
    app.dispose();
    throw error;
  }
}

export function stepAura(app, frame, options, objectIds) {
  if (app.canvas.width !== frame.width || app.canvas.height !== frame.height) {
    app.canvas.width = frame.width;
    app.canvas.height = frame.height;
  }
  app.camera.setPose(frame.camera, { cut: frame.historyReset });
  options.requestTargets?.(app, frame, objectIds);
  app.step(1 / 60);
}

export function makeComparator(options, frame) {
  const T = options.three;
  if (T.REVISION !== "187") throw new Error("r187 comparator required");
  const renderer = new T.WebGLRenderer({ canvas: options.canvas, antialias: options.samples === 4 });
  renderer.setSize(frame.width, frame.height, false);
  if (frame.recipe !== "default") renderer.toneMapping = T.NeutralToneMapping;
  const scene = new T.Scene();
  if (!frame.sphere) {
    const pixels = new Float32Array(128 * 64 * 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = i % 4 === 3 ? 1 : 184 / 1024;
    scene.environment = new T.DataTexture(pixels, 128, 64, T.RGBAFormat, T.FloatType);
    scene.environment.mapping = T.EquirectangularReflectionMapping;
    scene.environment.needsUpdate = true;
  }
  scene.background = new T.Color(frame.background);
  const camera = new T.PerspectiveCamera(frame.camera.fov, frame.width / frame.height, 0.05, 500);
  if (frame.panels.length) options.RectAreaLightUniformsLib.init();
  const lights = frame.panels.map(panel => {
    const light = new T.RectAreaLight(0xffffff, panel.intensity, panel.width, panel.height);
    scene.add(light);
    return light;
  });
  scene.add(new T.AmbientLight(0xffffff, frame.ambient));
  return {
    scene, camera, renderer,
    pose(current) {
      if (renderer.domElement.width !== current.width || renderer.domElement.height !== current.height) {
        renderer.setSize(current.width, current.height, false);
        camera.aspect = current.width / current.height;
        camera.updateProjectionMatrix();
      }
      camera.position.fromArray(current.camera.position);
      camera.lookAt(...current.camera.target);
      for (const [i, light] of lights.entries()) {
        light.position.fromArray(current.panels[i].position);
        light.lookAt(...current.camera.target);
      }
    },
    dispose() {
      const resources = new Set();
      scene.traverse(node => {
        if (node.geometry) resources.add(node.geometry);
        if (node.shadow) resources.add(node.shadow);
        for (const mat of [node.material].flat()) {
          if (!mat) continue;
          resources.add(mat);
          for (const value of Object.values(mat)) if (value?.isTexture) resources.add(value);
        }
      });
      if (scene.environment) resources.add(scene.environment);
      for (const resource of resources) resource.dispose();
      renderer.dispose();
    }
  };
}
