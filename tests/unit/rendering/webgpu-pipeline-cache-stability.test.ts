import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ResourceLifecycle } from "../../../packages/rendering/src/ResourceLifecycle";
import {
  canonicalizeWebGPUPipelineKey,
  WebGPUPipelineCache,
  WebGPURingResourcePool,
  type DestroyableGPUResource
} from "../../../packages/rendering/src/webgpu/WebGPUPipelineCache";
import { collectW1 } from "../../../tools/bench-vs-threejs/run-w-ambition.mjs";
import {
  computeHardwareIssues,
  createBenchStaticServer,
  parseCollectArgs,
  resolveHardwareEnv
} from "../../../tools/bench-vs-threejs/harness/collect-local.mjs";
import { SCENES } from "../../../tools/bench-vs-threejs/harness/tally.mjs";

describe("WebGPUPipelineCache canonical key stability", () => {
  it("canonicalizes key ordering, negative zero, float jitter, and strips ephemeral fields", () => {
    const a = canonicalizeWebGPUPipelineKey({
      target: "wgsl",
      alphaMode: "opaque",
      roughness: 0.30000000000000004,
      bias: -0,
      tiny: 1e-15,
      timestamp: 1001,
      frameIndex: 1,
      debugId: "draw-1",
      nested: { b: 2, a: 1, nonce: "aaa" }
    });
    const b = canonicalizeWebGPUPipelineKey({
      nested: { a: 1, b: 2, nonce: "bbb" },
      alphaMode: "opaque",
      target: "wgsl",
      roughness: 0.3,
      bias: 0,
      tiny: 0,
      timestamp: 2002,
      frameIndex: 2,
      debugId: "draw-99"
    });
    expect(a).toBe(b);
  });

  it("canonicalizes JSON string keys and prevents monotonic pipeline/shader-module growth over 120 frames", () => {
    const cache = new WebGPUPipelineCache<{ id: number }>();
    let created = 0;
    const series: number[] = [];

    for (let frame = 0; frame < 120; frame += 1) {
      const jsonKey = JSON.stringify({
        frame,
        timestamp: frame * 16.67,
        pass: "forward",
        material: { roughness: 0.5 + (frame % 2) * 1e-14, metallic: 0.2 },
        lights: { dir: 1, point: 0 }
      });
      const entry = cache.getOrCreate(jsonKey, () => ({ id: ++created }));
      expect(entry.id).toBe(1);
      series.push(cache.size);
    }

    expect(created).toBe(1);
    expect(cache.size).toBe(1);
    expect(cache.misses).toBe(1);
    expect(cache.hits).toBe(119);
    expect(series.at(-1)).toBe(series[0]);
    cache.dispose();
    expect(cache.size).toBe(0);
  });

  it("enforces bounded LRU eviction and invokes onEvict on eviction and clear", () => {
    const evicted: string[] = [];
    const cache = new WebGPUPipelineCache<string>({
      maxEntries: 2,
      onEvict: (value) => evicted.push(value)
    });

    cache.getOrCreate("p1", () => "v1");
    cache.getOrCreate("p2", () => "v2");
    // Touch p1 so p2 becomes least-recently-used.
    expect(cache.getOrCreate("p1", () => "unused")).toBe("v1");
    cache.getOrCreate("p3", () => "v3");

    expect(cache.size).toBe(2);
    expect(evicted).toEqual(["v2"]);
    expect(cache.has("p2")).toBe(false);
    expect(cache.has("p1")).toBe(true);
    expect(cache.has("p3")).toBe(true);

    cache.clear();
    expect(cache.size).toBe(0);
    expect(evicted).toEqual(["v2", "v1", "v3"]);
  });
});

describe("WebGPURingResourcePool transient buffer/texture bounded recycling", () => {
  it("recycles transient buffers across frames with zero monotonic live growth and destroys on resize", () => {
    let live = 0;
    const makeResource = (): DestroyableGPUResource & { destroyed: boolean } => {
      live += 1;
      return {
        destroyed: false,
        get disposed() { return this.destroyed; },
        destroy() {
          if (!this.destroyed) {
            this.destroyed = true;
            live -= 1;
          }
        }
      };
    };

    const pool = new WebGPURingResourcePool<DestroyableGPUResource & { destroyed: boolean }>({ capacityPerBucket: 2 });
    const liveSeries: number[] = [];

    for (let frame = 0; frame < 40; frame += 1) {
      const a = pool.acquire({ kind: "buffer", size: 4096, frame }, makeResource);
      const b = pool.acquire({ kind: "buffer", size: 4096, frame }, makeResource);
      pool.release({ kind: "buffer", size: 4096 }, a);
      pool.release({ kind: "buffer", size: 4096 }, b);
      liveSeries.push(live);
    }

    expect(pool.allocatedCount).toBe(2);
    expect(pool.recycledCount).toBe(78);
    expect(live).toBe(2);
    expect(liveSeries.every((n) => n === 2)).toBe(true);

    // Overflow beyond fixed capacity destroys immediately.
    const extra = makeResource();
    pool.release({ kind: "buffer", size: 4096 }, extra);
    expect(extra.destroyed).toBe(true);
    expect(live).toBe(2);

    // Resize / scale step-down retires superseded bucket cleanly.
    expect(pool.retireBucket({ kind: "buffer", size: 4096 })).toBe(2);
    expect(live).toBe(0);
    expect(pool.pooledCount).toBe(0);
  });
});

describe("ResourceLifecycle mid-lifecycle release and pruning", () => {
  it("releases replaced resources mid-session and prunes externally disposed handles", () => {
    const lifecycle = new ResourceLifecycle();
    const first = { disposed: false, dispose: vi.fn(function (this: { disposed: boolean }) { this.disposed = true; }) };
    const second = { disposed: false, dispose: vi.fn(function (this: { disposed: boolean }) { this.disposed = true; }) };

    lifecycle.track(first);
    lifecycle.track(second);
    expect(lifecycle.trackedCount).toBe(2);

    expect(lifecycle.release(first)).toBe(true);
    expect(first.disposed).toBe(true);
    expect(lifecycle.trackedCount).toBe(1);
    expect(lifecycle.leakCount()).toBe(1);

    second.dispose();
    expect(lifecycle.pruneDisposed()).toBe(1);
    expect(lifecycle.trackedCount).toBe(0);
    expect(lifecycle.leakCount()).toBe(0);

    lifecycle.dispose();
    expect(lifecycle.disposed).toBe(true);
    expect(first.dispose).toHaveBeenCalledOnce();
    expect(second.dispose).toHaveBeenCalledOnce();
  });
});

describe("Benchmark harness stability fixes (collectW1, collect-local hardware env, /favicon.ico 204)", () => {
  it("collectW1 resolves renderer from parsed.env.renderer (gpu-t4-results.json shape)", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura-w1-env-"));
    try {
      const candidate = "b".repeat(40);
      const evidenceRoot = join(dir, "evidence");
      mkdirSync(join(evidenceRoot, candidate), { recursive: true });
      const gpuResultsPath = join(dir, "gpu-t4-results.json");
      writeFileSync(gpuResultsPath, JSON.stringify({
        env: {
          renderer: "ANGLE (NVIDIA, Vulkan 1.4.312 (NVIDIA Tesla T4 (0x00001EB8)), NVIDIA)"
        },
        scenes: Object.fromEntries(SCENES.map((s: string) => [s, {
          results: {
            "aura-auto": { failed: false, totalMs: { samples: Array(60).fill(5.0) } },
            "three-msaa": { failed: false, totalMs: { samples: Array(60).fill(6.0) } }
          }
        }]))
      }));
      const result = collectW1({ candidate, evidenceRoot, gpuResultsPath });
      expect(result.entry.data.renderer).toContain("NVIDIA Tesla T4");
      expect(result.entry.failures).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("collect-local parses hardware metadata flags and clears env.hardwareIssues on real hardware", () => {
    const parsed = parseCollectArgs([
      "/tmp/reports",
      "/tmp/out",
      "m4-pro",
      "--cell", "apple-silicon",
      "--device", "Apple M4 Pro",
      "--driver", "Metal 3.2",
      "--os", "macOS 15.3",
      "--thermal-state", "nominal"
    ]);
    expect(parsed).toMatchObject({
      reportsDir: "/tmp/reports",
      outDir: "/tmp/out",
      label: "m4-pro",
      cell: "apple-silicon",
      device: "Apple M4 Pro",
      driver: "Metal 3.2",
      os: "macOS 15.3",
      thermalState: "nominal"
    });

    const resolved = resolveHardwareEnv({
      renderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)",
      ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/147.0.0.0",
      browserVersion: "147.0.7727.15",
      cell: "unknown",
      device: "unknown",
      driver: "unknown",
      os: "unknown",
      thermalState: "unknown",
      software: false
    }, parsed, {});

    expect(resolved.cell).toBe("apple-silicon");
    expect(resolved.device).toBe("Apple M4 Pro");
    expect(resolved.driver).toBe("Metal 3.2");
    expect(resolved.os).toBe("macOS 15.3");
    expect(resolved.thermalState).toBe("nominal");
    expect(resolved.hardwareIssues).toEqual([]);
    expect(computeHardwareIssues(resolved)).toEqual([]);
  });

  it("createBenchStaticServer serves 204 No Content for /favicon.ico", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura-bench-http-"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><html><body>ok</body></html>");
    const { server, origin } = await createBenchStaticServer(dir);
    try {
      const fav = await fetch(`${origin}/favicon.ico`);
      expect(fav.status).toBe(204);
      const idx = await fetch(`${origin}/index.html`);
      expect(idx.status).toBe(200);
      expect(await idx.text()).toContain("ok");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
