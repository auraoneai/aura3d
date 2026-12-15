import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { parityAdapter } from "./parity-adapter";
import type {} from "./r187-field1-harness";

parityAdapter(true, /webgpu/i);
let server: ExampleDevServer;
test.setTimeout(240_000);
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });

for (const backend of ["webgl2", "webgpu"] as const) {
  for (const game of ["bunker-zero", "heatsink"] as const) {
    test(`F1 ${backend} ${game} HDRI source equivalence and key response`, async ({ page }, info) => {
      const failures: string[] = [];
      page.on("pageerror", error => failures.push(error.message));
      page.on("console", msg => { if (msg.type() === "error") failures.push(msg.text()); });
      async function capture(source: "url" | "typed", key: boolean) {
        // A new document discards decoded environment and GPU resource caches.
        await page.goto(`${server.origin}/tests/browser/r187-field1-harness.html`, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => typeof window.__field1 === "function");
        const { ids, rgb, ...meta } = await page.evaluate(options => window.__field1!(options), { backend, game, source, key });
        const label = `${game}-${backend}-${source}-${key ? "key" : "ibl"}`;
        await info.attach(label, { body: JSON.stringify(meta), contentType: "application/json" });
        const vendor = process.env.AURA3D_WEBGPU_VENDOR?.trim().toLowerCase();
        if (vendor && backend === "webgl2") {
          expect(meta.adapter.toLowerCase()).toContain(vendor);
          expect(meta.adapter).not.toMatch(/swiftshader|software|llvmpipe|fallback/i);
        }
        expect(meta.errors).toEqual([]);
        expect(meta.backed).toBe(true);
        expect(meta.malformed).toEqual(["HDRI_URL_INVALID", "HDRI_TEXTURE_INVALID", "HDRI_SOURCE_INVALID", "HDRI_SOURCE_INVALID", "HDRI_URL_INVALID"]);
        const mask = Buffer.from(ids, "base64");
        const data = Buffer.from(rgb, "base64");
        await info.attach(label + ".ids.u32", { body: mask, contentType: "application/octet-stream" });
        await info.attach(label + ".rgb.f32", { body: data, contentType: "application/octet-stream" });
        const values = new Float32Array(data.buffer, data.byteOffset, data.length / 4);
        expect(mask.length).toBe(meta.width * meta.height * 4);
        expect(values.length).toBe(meta.width * meta.height * 3);
        expect(values.every(Number.isFinite)).toBe(true);
        return { mask, values, meta };
      }

      const url = await capture("url", false);
      const typed = await capture("typed", false);
      const urlKey = await capture("url", true);
      const typedKey = await capture("typed", true);
      expect(failures).toEqual([]);
      for (const frame of [typed, urlKey, typedKey]) {
        expect(frame.meta).toEqual(url.meta);
        expect(frame.mask.equals(url.mask)).toBe(true);
      }
      for (const [id, card] of [[1, "grey"], [2, "chrome"]] as const) {
        let samples = 0, energy = 0, peak = 0, maxRelativeError = 0, keyGain = 0, typedGain = 0;
        for (let i = 0; i < url.values.length; i++) {
          if (url.mask.readUInt32LE(Math.floor(i / 3) * 4) !== id) continue;
          const a = url.values[i]!, b = typed.values[i]!, c = urlKey.values[i]!, d = typedKey.values[i]!;
          maxRelativeError = Math.max(maxRelativeError, Math.abs(a - b) / Math.max(1, a), Math.abs(c - d) / Math.max(1, c));
          samples++;
          energy += a;
          peak = Math.max(peak, a);
          keyGain += c - a;
          typedGain += d - b;
        }
        const stats = { game, backend, card, pixels: samples / 3, mean: energy / samples, peak, maxRelativeError,
          urlKeyGain: keyGain / samples, typedKeyGain: typedGain / samples };
        await info.attach(card, { body: JSON.stringify(stats), contentType: "application/json" });
        console.log("FIELD1", JSON.stringify(stats));
        expect(stats.pixels).toBeGreaterThan(100);
        expect(stats.mean).toBeGreaterThan(0.0001);
        expect(maxRelativeError).toBeLessThanOrEqual(0.002);
        if (card === "grey") {
          expect(stats.urlKeyGain).toBeGreaterThan(0.0001);
          expect(stats.typedKeyGain).toBeGreaterThan(0.0001);
        } else expect(peak).toBeGreaterThan(stats.mean * 1.1);
      }
    });
  }
}
