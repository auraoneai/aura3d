import { test, expect } from "@playwright/test";

/** Preserve software CI by default. A physical run must prove which adapters
 * the test actually obtained, including requests made after navigation. */
export function parityAdapter(softwareByDefault = true, requiredFor = /.*/) {
  const expected = process.env.AURA3D_WEBGPU_VENDOR?.trim().toLowerCase();
  if (!expected) {
    if (softwareByDefault) test.use({ launchOptions: { args: [
      "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
      "--use-gl=angle", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader"
    ] } });
    return;
  }
  type Observed = { vendor: string; architecture: string; fallback: boolean };
  const observations = new WeakMap<object, Observed[]>();
  test.beforeEach(async ({ page }) => {
    const adapters: Observed[] = [];
    observations.set(page, adapters);
    await page.exposeFunction("__auraAdapterObserved", (info: Observed) => { adapters.push(info); });
    await page.addInitScript(() => {
      const gpu = (navigator as any).gpu;
      if (!gpu) return;
      const original = gpu.requestAdapter.bind(gpu);
      gpu.requestAdapter = async (...args: unknown[]) => {
        const adapter = await original(...args);
        if (adapter) {
          const info = adapter.info ?? await adapter.requestAdapterInfo();
          await (window as any).__auraAdapterObserved({
            vendor: info.vendor, architecture: info.architecture,
            fallback: !!(info.isFallbackAdapter || adapter.isFallbackAdapter)
          });
        }
        return adapter;
      };
    });
  });
  test.afterEach(async ({ page }, info) => {
    const adapters = observations.get(page) ?? [];
    console.log("WEBGPU_ADAPTERS", info.title, JSON.stringify(adapters));
    if (!adapters.length && !requiredFor.test(info.title)) return;
    expect(adapters.length, "no WebGPU adapter observed").toBeGreaterThan(0);
    for (const adapter of adapters) {
      expect(adapter.fallback).toBe(false);
      expect(adapter.vendor.toLowerCase()).toBe(expected);
      expect(adapter.architecture).not.toMatch(/swiftshader|software|llvmpipe/i);
    }
  });
}
