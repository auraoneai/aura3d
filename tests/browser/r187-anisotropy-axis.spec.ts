import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-158 ${backend}: a 90 degree brush rotation turns the highlight axis`, async ({ page }, testInfo) => {
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const result = await page.evaluate(async backend => {
        const path = "/packages/rendering/src/index.ts";
        const scenePath = "/packages/scene/src/index.ts";
        const { Geometry, PBRMaterial, Renderer, VertexBuffer, VertexFormat, computeOrthographicCameraView } =
          await import(path) as typeof import("../../packages/rendering/src");
        const { DirectionalLight } = await import(scenePath) as typeof import("../../packages/scene/src");
        const size = 96;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const renderer = await Renderer.create({ backend, canvas, width: size, height: size, antialias: false, clearColor: [0, 0, 0, 1] });
        const device = renderer.device;
        const target = device.createRenderTarget({ width: size, height: size, format: "rgba16f", depth: true });
        const sphere = Geometry.uvSphere(0.8, 64, 48, { textured: true });
        const sourceVertices = sphere.vertexBuffer;
        const makeGeometry = (basis: "authored" | "mirrored" | "fallback") => {
          const vertices = new VertexBuffer(basis === "fallback" ? VertexFormat.P3N3T2 : VertexFormat.P3N3T4T2, sourceVertices.vertexCount);
          for (let i = 0; i < sourceVertices.vertexCount; i++) {
            for (const key of ["position", "normal"] as const) vertices.setAttribute(i, key, sourceVertices.getAttribute(i, key));
            const [u, v] = sourceVertices.getAttribute(i, "uv");
            const mirror = basis === "mirrored" ? -1 : 1;
            vertices.setAttribute(i, "uv", [mirror < 0 ? 1 - u! : u!, v!]);
            if (basis !== "fallback") {
              const [x, y, z, sign] = sourceVertices.getAttribute(i, "tangent");
              vertices.setAttribute(i, "tangent", [mirror * x!, mirror * y!, mirror * z!, mirror * sign!]);
            }
          }
          return new Geometry(vertices, sphere.indexBuffer);
        };
        const material = new PBRMaterial({ baseColor: [0.4, 0.4, 0.4, 1], metallic: 1, roughness: 0.28, anisotropyStrength: 0.86,
          environmentIntensity: 0, renderState: { cullMode: "none" } });
        const light = { kind: "directional" as const, color: [1, 1, 1] as const, intensity: 0.6, position: [0, 0, 4] as const,
          direction: [0, 0, -1] as const, range: 0, spotAngle: 0, penumbra: 0, castsShadow: false,
          layerMask: 0xffffffff, source: new DirectionalLight("r187-axis") };
        const camera = computeOrthographicCameraView({ left: -1, right: 1, top: 1, bottom: -1, eye: [0, 0, 4], near: 0.1, far: 10 });
        const measure = async (geometry: typeof sphere, rotation: number) => {
          material.setParameter("u_anisotropyRotation", rotation);
          await renderer.renderAsync({ renderTarget: target, renderItems: [{ geometry, material }], collectedLights: [light],
            environmentLighting: false, shadow: { enabled: false } }, camera);
          const pixels = await device.readRenderTargetPixels!({ target });
          const centre = size / 2;
          let weight = 0, xx = 0, xy = 0, yy = 0, peak = 0;
          for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const dx = x - centre + 0.5, dy = y - centre + 0.5;
            if (Math.hypot(dx, dy) > 17) continue;
            const value = pixels[(y * size + x) * 4]!;
            peak = Math.max(peak, value);
            const w = value * value;
            weight += w;
            xx += w * dx * dx; xy += w * dx * dy; yy += w * dy * dy;
          }
          return { peak, weight, angle: 0.5 * Math.atan2(2 * xy, xx - yy) * 180 / Math.PI,
            anisotropy: Math.hypot(xx - yy, 2 * xy) / (xx + yy) };
        };
        try {
          if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
          const measurements = [];
          for (const basis of ["authored", "mirrored", "fallback"] as const) {
            const geometry = makeGeometry(basis);
            try {
              const zero = await measure(geometry, 0);
              const quarter = await measure(geometry, Math.PI / 2);
              const turn = Math.abs(quarter.angle - zero.angle) % 180;
              measurements.push({ basis, zero, quarter, rotation: Math.min(turn, 180 - turn) });
            } finally { geometry.dispose(); }
          }
          return { backend: device.kind, measurements };
        } finally { renderer.dispose(); sphere.dispose(); material.dispose(); target.dispose(); }
      }, backend);
      await reportR187Metric(testInfo, "anisotropy-axis", result);
      expect(result.backend).toBe(backend);
      for (const { basis, zero, quarter, rotation } of result.measurements) {
        expect(Math.min(zero.peak, quarter.peak), basis).toBeGreaterThan(0.01);
        expect(Math.min(zero.anisotropy, quarter.anisotropy), basis).toBeGreaterThan(0.05);
        expect(Math.abs(rotation - 90), basis).toBeLessThanOrEqual(3);
      }
    } finally { await server.close(); }
  });
}
