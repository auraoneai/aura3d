import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * WP16 browser stereo WebXR presentation verification (simulated/injected session).
 *
 * Evidence boundary:
 * - Exercises real browser WebGL2 framebuffers, per-eye viewport + scissor
 *   isolation, asymmetric stereo frusta, per-eye layer masks, HDR/TAA post
 *   presentation, `xr.inputRig`, `xr.planes`, `xr.estimatedLight`, authored
 *   camera restoration, and `WEBGL_lose_context` cleanup.
 * - Uses an injected `XRSession` and mock `XRWebGLLayer` backed by a real
 *   WebGL2 framebuffer (`realDeviceClaimed: false`).
 * - Does NOT claim physical headset presentation, hardware compositor pacing,
 *   real optical tracking, or native AR passthrough.
 */
const HARNESS = "/tests/browser/rendering-webgpu-harness.html";
const EYE_SIZE = 128;

interface EyeStats {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly blueCenterX: number | null;
}

interface StereoPathResult {
  readonly provenance: string;
  readonly realDeviceClaimed: boolean;
  readonly activePath: string;
  readonly simulationTicks: number;
  readonly expectedSimulationTicks: number;
  readonly frame0: { readonly left: EyeStats; readonly right: EyeStats };
  readonly frame1: { readonly left: EyeStats; readonly right: EyeStats };
  readonly restoredAfterExit: boolean;
  readonly planeDrawn: boolean;
  readonly lightEstimated: boolean;
  readonly lightRestored: boolean;
  readonly errors: readonly string[];
}

test.describe("WP16 stereo XR presentation (simulated/injected WebGL2 session; realDeviceClaimed: false)", () => {
  test.setTimeout(180_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const scenario of [
    { name: "direct", post: false },
    { name: "hdr-post-taa", post: true }
  ] as const) {
    test(`isolates side-by-side stereo eyes, updates xr.inputRig before eye draws and restores camera on ${scenario.name}`, async ({ page }, testInfo) => {
      testInfo.annotations.push({
        type: "xr-evidence",
        description: "simulated/injected WebXR session in browser WebGL2; realDeviceClaimed: false; not physical headset evidence"
      });
      const pageErrors: string[] = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

      const result = await page.evaluate(async ({ engineUrl, eyeSize, usePost }) => {
        const { camera, createAuraApp, effects, lights, material, primitives, scene, xr } = await import(engineUrl);
        const canvas = document.createElement("canvas");
        canvas.width = eyeSize * 2;
        canvas.height = eyeSize;
        document.body.append(canvas);
        const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
        if (!gl) throw new Error("WebGL2 context unavailable");

        // Build asymmetric perspective matrix (column-major) to test off-axis stereo frusta.
        const asymmetricProj = (left: number, right: number, bottom: number, top: number, near: number, far: number): number[] => [
          (2 * near) / (right - left), 0, 0, 0,
          0, (2 * near) / (top - bottom), 0, 0,
          (right + left) / (right - left), (top + bottom) / (top - bottom), -(far + near) / (far - near), -1,
          0, 0, -(2 * far * near) / (far - near), 0
        ];
        const leftProj = asymmetricProj(-0.07, 0.05, -0.06, 0.06, 0.1, 20);
        const rightProj = asymmetricProj(-0.05, 0.07, -0.06, 0.06, 0.1, 20);
        const translate = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

        let authored = scene().background("#000000")
          .camera(camera.perspective({ position: [0, 0, 2.2], target: [0, 0, 0], fov: 50 }))
          .add(lights.ambient({ intensity: 1.5 }))
          .add(lights.directional({ intensity: 1.0, color: "#ffffff", direction: [0, -1, -0.5] }).runtime({ id: "sun" }))
          // Left-only red marker (bit 1 = layers: 2)
          .add(primitives.box({ scale: [0.35, 0.35, 0.1], layers: 2, material: material.basic({ color: "#ff1010" }) }).position(-0.25, 0.15, 0))
          // Right-only green marker (bit 2 = layers: 4)
          .add(primitives.box({ scale: [0.35, 0.35, 0.1], layers: 4, material: material.basic({ color: "#10ff10" }) }).position(0.25, 0.15, 0));
        if (usePost) {
          authored = authored
            .add(effects.colorGrade({ contrast: 1.05, saturation: 1.05 }))
            .add(effects.antiAlias({ mode: "taa" }));
        }

        const app = createAuraApp(canvas, {
          scene: authored,
          autoStart: false,
          resize: false,
          pixelRatio: 1,
          quality: usePost ? "production" : "auto",
          effects: usePost
        });
        await app.readyStrict();
        app.step(1 / 60);

        const readCanvasHash = (): number => {
          const buf = new Uint8Array(canvas.width * canvas.height * 4);
          const prevRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
          try {
            gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          } finally {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevRead);
          }
          let lit = 0;
          for (let i = 0; i < buf.length; i += 4) if (buf[i]! + buf[i + 1]! + buf[i + 2]! > 30) lit++;
          return lit;
        };
        const beforeExitLit = readCanvasHash();

        const rig = xr.inputRig({
          nodes: app.nodes,
          runtime: app.xr,
          controllerModels: { color: "#1040ff" }
        });
        const planes = xr.planes(app.xr, {
          nodes: app.nodes,
          id: "stereo-plane",
          material: { color: "#d8c820", doubleSided: true }
        });
        const light = xr.estimatedLight(app.xr, {
          directional: app.nodes.require("sun"),
          authored: { directional: { intensity: 1.0, color: "#ffffff" } }
        });

        // Real WebGL2 side-by-side stereo framebuffer backing our injected XRWebGLLayer.
        const fbWidth = eyeSize * 2, fbHeight = eyeSize;
        const fb = gl.createFramebuffer()!;
        const colorTex = gl.createTexture()!;
        const depthRb = gl.createRenderbuffer()!;
        gl.bindTexture(gl.TEXTURE_2D, colorTex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, fbWidth, fbHeight);
        gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, fbWidth, fbHeight);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          throw new Error("Stereo XR framebuffer incomplete");
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        const OriginalXRWebGLLayer = (globalThis as Record<string, unknown>).XRWebGLLayer;
        const originalMakeXRCompatible = Object.getOwnPropertyDescriptor(gl, "makeXRCompatible");
        Object.defineProperty(gl, "makeXRCompatible", {
          configurable: true,
          writable: true,
          value: async () => undefined
        });
        (globalThis as Record<string, unknown>).XRWebGLLayer = class MockXRWebGLLayer {
          framebuffer = fb;
          framebufferWidth = fbWidth;
          framebufferHeight = fbHeight;
          getViewport(view: { eye?: string }) {
            return { x: view.eye === "right" ? eyeSize : 0, y: 0, width: eyeSize, height: eyeSize };
          }
        };

        let simulationTicks = 0;
        const offFrame = app.onFrame(() => { simulationTicks++; });
        const listeners = new Map<string, Set<(event?: unknown) => void>>();
        const rafs: Array<(time: number, frame: unknown) => void> = [];
        let controllerX = -0.3;
        const gripSpace = { tag: "grip" };
        const planeSpace = { tag: "plane" };
        const fakePlane = {
          planeSpace,
          orientation: "horizontal",
          semanticLabel: "floor",
          lastChangedTime: 1,
          polygon: [{ x: 0, y: 0, z: 0 }, { x: 0.4, y: 0, z: 0 }, { x: 0.4, y: 0, z: -0.2 }, { x: 0.2, y: 0, z: -0.2 }, { x: 0.2, y: 0, z: -0.4 }, { x: 0, y: 0, z: -0.4 }]
        };
        const lightProbe = { tag: "light-probe" };

        const fakeSession = {
          visibilityState: "visible",
          renderState: {},
          enabledFeatures: new Set(["local-floor", "plane-detection", "light-estimation"]),
          inputSources: [{
            handedness: "left",
            targetRayMode: "tracked-pointer",
            profiles: [],
            gripSpace,
            targetRaySpace: gripSpace,
            gamepad: { axes: [], buttons: [{ pressed: false, touched: false, value: 0 }] }
          }],
          async requestReferenceSpace() {
            return { addEventListener() {}, removeEventListener() {} };
          },
          async requestLightProbe() { return lightProbe; },
          async updateRenderState(state: Record<string, unknown>) { fakeSession.renderState = { ...fakeSession.renderState, ...state }; },
          requestAnimationFrame(cb: (time: number, frame: unknown) => void) { rafs.push(cb); return rafs.length; },
          cancelAnimationFrame() {},
          addEventListener(type: string, fn: (event?: unknown) => void) {
            let set = listeners.get(type);
            if (!set) { set = new Set(); listeners.set(type, set); }
            set.add(fn);
          },
          removeEventListener(type: string, fn: (event?: unknown) => void) { listeners.get(type)?.delete(fn); },
          async end() {
            for (const fn of [...(listeners.get("end") ?? [])]) fn();
          }
        };

        const sampleStereoEyes = () => {
          const buf = new Uint8Array(fbWidth * fbHeight * 4);
          const prevRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
          try {
            gl.readPixels(0, 0, fbWidth, fbHeight, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          } finally {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevRead);
          }
          const scan = (xStart: number, xEnd: number): EyeStats => {
            let red = 0, green = 0, blue = 0, blueSum = 0;
            for (let y = 0; y < fbHeight; y++) {
              for (let x = xStart; x < xEnd; x++) {
                const o = (y * fbWidth + x) * 4;
                const r = buf[o]!, g = buf[o + 1]!, b = buf[o + 2]!;
                if (r > 140 && g < 60 && b < 60) red++;
                else if (g > 140 && r < 60 && b < 60) green++;
                else if (b > 110 && b > r * 1.4 && b > g * 1.4) { blue++; blueSum += (x - xStart); }
              }
            }
            return { red, green, blue, blueCenterX: blue > 0 ? blueSum / blue : null };
          };
          return { left: scan(0, eyeSize), right: scan(eyeSize, fbWidth) };
        };

        const stepXR = (timeMs: number) => {
          const cb = rafs.shift();
          if (!cb) throw new Error("No queued XR rAF callback");
          const views = [
            { eye: "left", transform: { matrix: translate(-0.04, 0, 2.2) }, projectionMatrix: leftProj },
            { eye: "right", transform: { matrix: translate(0.04, 0, 2.2) }, projectionMatrix: rightProj }
          ];
          cb(timeMs, {
            session: fakeSession,
            detectedPlanes: new Set([fakePlane]),
            getLightEstimate: () => ({
              primaryLightDirection: { x: 0, y: 1, z: 0 },
              primaryLightIntensity: { x: 2.0, y: 1.5, z: 1.0 },
              sphericalHarmonicsCoefficients: new Float32Array(27)
            }),
            getViewerPose: () => ({
              transform: { position: { x: 0, y: 0, z: 2.2 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, matrix: translate(0, 0, 2.2) },
              views
            }),
            getPose: (space: unknown) => space === gripSpace
              ? { transform: { matrix: translate(controllerX, -0.2, 1.35) } }
              : space === planeSpace
                ? { transform: { matrix: translate(-0.2, -0.5, -0.2) } }
                : null
          });
        };

        try {
          const attached = await app.xr.attach(fakeSession as never, {
            mode: "immersive-vr",
            ownership: "owned",
            referenceSpace: "local-floor",
            planeDetection: true,
            lightEstimation: true,
            eyeMasks: { left: 3, right: 5 }
          });
          if (!attached.started) throw new Error(`XR attach failed: ${attached.message ?? attached.reason}`);

          // First XR pose spawns xr.inputRig / xr.planes PBR meshes. On GPUs with
          // KHR_parallel_shader_compile, compiling those new shaders finishes on a
          // subsequent animation frame before holdOutputOnPendingPrograms releases.
          controllerX = -0.35;
          let xrFramesStepped = 0;
          let frame0 = sampleStereoEyes();
          for (let attempt = 0; attempt < 20; attempt += 1) {
            xrFramesStepped += 1;
            stepXR(16 * xrFramesStepped);
            frame0 = sampleStereoEyes();
            if (frame0.left.red > 30 && frame0.right.green > 30 && frame0.left.blue > 10) break;
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          }

          controllerX = 0.35;
          xrFramesStepped += 1;
          stepXR(16 * xrFramesStepped);
          const frame1 = sampleStereoEyes();

          const planeDrawn = app.nodes.get("stereo-plane/1")?.visible === true;
          const lightEstimated = light.estimating;
          await app.xr.exit();
          offFrame();
          const lightRestored = !light.estimating;

          app.step(1 / 60);
          const afterExitLit = readCanvasHash();
          const restoredAfterExit = !app.xr.isPresenting && app.xr.currentView === null &&
            beforeExitLit > 30 && Math.abs(afterExitLit - beforeExitLit) / Math.max(1, beforeExitLit) < 0.08;

          const errors = [...app.diagnostics().errors];
          rig.dispose();
          planes.dispose();
          light.dispose();
          await app.disposeAsync();
          return {
            provenance: attached.provenance,
            realDeviceClaimed: false,
            activePath: attached.presentation?.active ?? "unknown",
            simulationTicks,
            expectedSimulationTicks: xrFramesStepped,
            frame0,
            frame1,
            restoredAfterExit,
            planeDrawn,
            lightEstimated,
            lightRestored,
            errors
          };
        } finally {
          (globalThis as Record<string, unknown>).XRWebGLLayer = OriginalXRWebGLLayer;
          if (originalMakeXRCompatible) Object.defineProperty(gl, "makeXRCompatible", originalMakeXRCompatible);
          else delete (gl as unknown as Record<string, unknown>).makeXRCompatible;
          gl.deleteFramebuffer(fb);
          gl.deleteTexture(colorTex);
          gl.deleteRenderbuffer(depthRb);
          canvas.remove();
        }
      }, { engineUrl: `${server.origin}/packages/engine/src/public/index.ts`, eyeSize: EYE_SIZE, usePost: scenario.post }) as StereoPathResult;

      expect(pageErrors).toEqual([]);
      expect(result.errors).toEqual([]);
      expect(result.provenance).toBe("injected");
      expect(result.realDeviceClaimed).toBe(false);
      expect(result.activePath).toBe("webgl-stereo");
      // Exactly 1 simulation tick per XR frame (never 2 per stereo eye pair).
      expect(result.expectedSimulationTicks).toBeGreaterThanOrEqual(2);
      expect(result.simulationTicks).toBe(result.expectedSimulationTicks);
      // Stereo isolation: left eye sees ONLY red (+ shared blue controller), right eye sees ONLY green (+ shared blue controller).
      expect(result.frame0.left.red).toBeGreaterThan(30);
      expect(result.frame0.left.green).toBe(0);
      expect(result.frame0.right.green).toBeGreaterThan(30);
      expect(result.frame0.right.red).toBe(0);
      // Zero-stale-frame controller pose: moving controllerX from -0.35 to +0.35 shifts blue centroid right on frame 1.
      expect(result.frame0.left.blue).toBeGreaterThan(10);
      expect(result.frame1.left.blue).toBeGreaterThan(10);
      expect(result.frame1.left.blueCenterX!).toBeGreaterThan(result.frame0.left.blueCenterX! + 15);
      // Plane mesh + light estimation + authored camera restoration.
      expect(result.planeDrawn).toBe(true);
      expect(result.lightEstimated).toBe(true);
      expect(result.lightRestored).toBe(true);
      expect(result.restoredAfterExit).toBe(true);
    });
  }

  test("exits XR cleanly on WEBGL_lose_context without uncaught errors", async ({ page }, testInfo) => {
    testInfo.annotations.push({
      type: "xr-evidence",
      description: "simulated/injected WebXR session with real WEBGL_lose_context; realDeviceClaimed: false; not physical headset evidence"
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const outcome = await page.evaluate(async (engineUrl) => {
      const { camera, createAuraApp, lights, primitives, scene } = await import(engineUrl);
      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 64;
      document.body.append(canvas);
      const gl = canvas.getContext("webgl2", { antialias: false });
      if (!gl) throw new Error("WebGL2 context unavailable");
      const loseExt = gl.getExtension("WEBGL_lose_context");
      const app = createAuraApp(canvas, {
        scene: scene().background("#000000")
          .camera(camera.perspective({ position: [0, 0, 2], target: [0, 0, 0], fov: 50 }))
          .add(lights.ambient({ intensity: 1 }))
          .add(primitives.box({ scale: 0.4 })),
        autoStart: false, resize: false, pixelRatio: 1, effects: false
      });
      await app.readyStrict();

      const fb = gl.createFramebuffer()!;
      const color = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, color);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 128, 64);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      const OriginalXRWebGLLayer = (globalThis as Record<string, unknown>).XRWebGLLayer;
      const originalMakeXRCompatible = Object.getOwnPropertyDescriptor(gl, "makeXRCompatible");
      Object.defineProperty(gl, "makeXRCompatible", {
        configurable: true,
        writable: true,
        value: async () => undefined
      });
      (globalThis as Record<string, unknown>).XRWebGLLayer = class MockXRWebGLLayer {
        framebuffer = fb;
        framebufferWidth = 128;
        framebufferHeight = 64;
        getViewport(view: { eye?: string }) {
          return { x: view.eye === "right" ? 64 : 0, y: 0, width: 64, height: 64 };
        }
      };

      const listeners = new Map<string, Set<(event?: unknown) => void>>();
      const fakeSession = {
        visibilityState: "visible",
        renderState: {},
        inputSources: [],
        async requestReferenceSpace() { return { addEventListener() {}, removeEventListener() {} }; },
        async updateRenderState(state: Record<string, unknown>) { fakeSession.renderState = { ...fakeSession.renderState, ...state }; },
        requestAnimationFrame() { return 1; },
        cancelAnimationFrame() {},
        addEventListener(type: string, fn: (event?: unknown) => void) {
          let set = listeners.get(type);
          if (!set) { set = new Set(); listeners.set(type, set); }
          set.add(fn);
        },
        removeEventListener(type: string, fn: (event?: unknown) => void) { listeners.get(type)?.delete(fn); },
        async end() { for (const fn of [...(listeners.get("end") ?? [])]) fn(); }
      };

      let ended = false;
      app.xr.on("sessionend", () => { ended = true; });
      try {
        const res = await app.xr.attach(fakeSession as never, { mode: "immersive-vr", ownership: "owned" });
        if (!res.started) throw new Error(`attach failed: ${res.reason}${res.message ? ` (${res.message})` : ""}`);
        if (!loseExt) {
          await app.xr.exit();
          return { hadLoseExt: false, ended, presenting: app.xr.isPresenting };
        }
        loseExt.loseContext();
        const deadline = performance.now() + 500;
        while ((!ended || app.xr.isPresenting) && performance.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return { hadLoseExt: true, ended, presenting: app.xr.isPresenting };
      } finally {
        (globalThis as Record<string, unknown>).XRWebGLLayer = OriginalXRWebGLLayer;
        if (originalMakeXRCompatible) Object.defineProperty(gl, "makeXRCompatible", originalMakeXRCompatible);
        else delete (gl as unknown as Record<string, unknown>).makeXRCompatible;
        if (!gl.isContextLost()) {
          gl.deleteFramebuffer(fb);
          gl.deleteTexture(color);
        }
        await app.disposeAsync();
        canvas.remove();
      }
    }, `${server.origin}/packages/engine/src/public/index.ts`);

    expect(pageErrors).toEqual([]);
    expect(outcome.ended).toBe(true);
    expect(outcome.presenting).toBe(false);
  });
});
