import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { discoverRoutes, growthIssues, hardwareIssues, reconcileRoutes } from "../../browser/r187-route-roster";
import { checkSurfaceOpacity, changedState, motion, waitForPresentation, type Snapshot } from "../../browser/r187-route-observation";
import { trackR187Resources } from "../../browser/r187-native-resources";

describe("r187 route denominator", () => {
  it("retains the 36 pinned games, aliases and nested examples", () => {
    const roster = discoverRoutes(process.cwd());
    expect(roster.removed).toEqual([]);
    expect(roster.routes.length).toBeGreaterThanOrEqual(55);
    expect(roster.routes.filter((r) => r.kind === "game").length).toBeGreaterThanOrEqual(36);
    expect(roster.routes).toContainEqual({ source: "/apps/showcase-tidebound/", kind: "game", canonical: "/apps/showcase-tidebound/" });
    expect(roster.routes).toContainEqual({ source: "/apps/showcase-ninja-runner-port/", kind: "game", canonical: "/apps/shadowstep-gauntlet/" });
    expect(roster.routes.some((r) => r.source === "/examples/aura-slam/view/rigparity/")).toBe(true);
  });

  const pinned = { revision: "pinned", games: { alpha: "/apps/alpha/", beta: "/apps/beta/" }, other: ["/examples/example/"] };
  it("does not hide game demotions, deleted examples or changed URLs when the size stays constant", () => {
    expect(reconcileRoutes(["/apps/alpha/", "/apps/beta/", "/apps/gamma/"],
      [{ appFolder: "alpha", url: "/apps/renamed/" }, { appFolder: "gamma", url: "/apps/gamma/" }], pinned)).toMatchObject({
      removed: ["/apps/beta/", "/examples/example/"], added: ["/apps/gamma/"],
      renamed: [{ source: "/apps/alpha/", before: "/apps/alpha/", after: "/apps/renamed/" }]
    });
  });
  it("rejects duplicate game keys, aliases shadowing existing apps, and unstaged entries", () => {
    const alpha = { appFolder: "alpha", url: "/apps/alpha/" };
    expect(() => reconcileRoutes(["/apps/alpha/"], [alpha, alpha], pinned)).toThrow(/Duplicate/);
    expect(() => reconcileRoutes(["/apps/alpha/", "/apps/beta/"], [{ ...alpha, url: "/apps/beta/" }], pinned)).toThrow(/shadowed/);
    expect(() => reconcileRoutes(["/apps/beta/"], [alpha], pinned)).toThrow(/Missing/);
  });
});

describe("physical device and runtime qualification", () => {
  it("uses the selected API even after fallback and rejects a lost device", async () => {
    const renderer = { backendSelection: { active: "webgl2", requested: "webgpu", deviceLost: false } };
    const marker = { status: "ready", diagnostics: { renderer } };
    const canvas = { width: 10, height: 10, clientWidth: 10, clientHeight: 10 };
    vi.stubGlobal("window", { location: { pathname: "/apps/showcase-tidebound/" }, __AURA3D_ROUTE_READY__: marker, __AURA3D_LIVE_APPS__: { count: () => 1 } });
    vi.stubGlobal("document", { body: { dataset: { aura3dDrawCalls: "3", aura3dRuntimeBackend: "production-runtime", aura3dReady: "true" } },
      querySelectorAll: () => [canvas] });
    const page = { waitForFunction: (fn: (arg: unknown) => unknown, arg: unknown) => ({
      jsonValue: () => fn(arg), dispose: () => {}
    }) } as unknown as Parameters<typeof waitForPresentation>[0];
    try {
      expect(await waitForPresentation(page, "game", false)).toMatchObject({ backend: "webgl2", runtime: "production-runtime" });
      renderer.backendSelection.deviceLost = true;
      await expect(waitForPresentation(page, "game", false)).rejects.toThrow("device lost");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it.each(["/apps/showcase-silt-and-signal-port/", "/apps/duneglide/", "/examples/silt-and-signal-port/"])(
    "waits for the Silt loading screen to clear before recording %s", async pathname => {
      let covered = true;
      const canvas = { width: 10, height: 10, clientWidth: 10, clientHeight: 10 };
      vi.stubGlobal("window", {
        location: { pathname }, __AURA3D_ROUTE_READY__: { status: "ready" }, __AURA3D_LIVE_APPS__: { count: () => 1 }
      });
      vi.stubGlobal("document", {
        body: { dataset: { aura3dDrawCalls: "171", aura3dReady: "true" } },
        getElementById: (id: string) => id === "loading" ? { getClientRects: () => covered ? [{}] : [] } : null,
        querySelectorAll: () => [canvas]
      });
      const page = { waitForFunction: (fn: (arg: unknown) => unknown, arg: unknown) => {
        expect(fn(arg)).toBe(false);
        covered = false;
        return { jsonValue: () => fn(arg), dispose: () => {} };
      } } as unknown as Parameters<typeof waitForPresentation>[0];
      try {
        expect(await waitForPresentation(page, pathname.startsWith("/apps/") ? "game" : "example", false))
          .toMatchObject({ drawCalls: 171, marker: "ready" });
      } finally { vi.unstubAllGlobals(); }
    }
  );
  const device = { cell: "android-adreno", renderer: "Adreno 730", software: false, driver: "v1", ua: "Chrome Android",
    device: "device-a", browserVersion: "143", os: "Android 15", thermalState: "nominal" };
  it("rejects software, mismatched and missing hardware evidence", () => {
    expect(hardwareIssues(device)).toEqual([]);
    expect(hardwareIssues({ ...device, renderer: "ANGLE SwiftShader" })).toContain("software renderer");
    expect(hardwareIssues({ ...device, cell: "android-mali" })).toContain("renderer does not match device cell");
    expect(hardwareIssues({ ...device, driver: "unknown" })).toContain("missing driver");
    expect(hardwareIssues({ ...device, cell: "iphone-safari" })).toContain("Safari device mismatch");
  });
  it("distinguishes a bounded cache from missing readings and monotonic growth", () => {
    expect(growthIssues([1, 2, 1, 1].map((textures) => ({ textures })))).toEqual([]);
    expect(growthIssues([1, 1, 2, 3].map((textures) => ({ textures })))).toEqual(["monotonic growth textures"]);
    expect(growthIssues([{}, {}, {}, {}])).toEqual(["missing live resource counters"]);
    expect(growthIssues([{ a: 3 }, {}, { a: 3 }, { a: 3 }])).toEqual(["invalid series a"]);
    expect(growthIssues([{ a: 3 }])).toEqual(["insufficient post-warmup samples"]);
  });
  it("does not mistake ambient score drift for button response", () => {
    const sample = (score: number, paused: boolean): Snapshot => ({ frames: [score], state: { score, paused }, memory: {}, atMs: score });
    expect(changedState(sample(1, false), sample(2, false), sample(3, true))).toEqual(["paused"]);
    expect(changedState(sample(1, false), sample(2, false), sample(3, false))).toEqual([]);
  });
  it("distinguishes HUD-only WebGPU composites from intentionally transparent scenes", () => {
    expect(() => checkSurfaceOpacity(true, 0.024)).toThrow("missing from browser composition");
    expect(() => checkSurfaceOpacity(true, 1)).not.toThrow();
    expect(() => checkSurfaceOpacity(false, 0.024)).not.toThrow();
  });
  it("rejects HUD-only motion and localizes a moving central actor", async () => {
    const frame = (left: number) => sharp({ create: { width: 128, height: 128, channels: 3, background: "#121212" } })
      .composite([{ input: { create: { width: 10, height: 10, channels: 3, background: "#fff" } }, top: 60, left }]).png().toBuffer();
    const left = await frame(1);
    const right = await frame(117);
    const center = await frame(58);
    expect(motion(left, right).every((tile) => tile.changedRatio === 0)).toBe(true);
    expect(motion(left, center).map((tile) => tile.strongChangedRatio > 0)).toEqual([false, false, false, false, true, false, false, false, false]);
  });
  it("keeps resource counts distinct across GL contexts and device disposal", () => {
    class Gl {
      createBuffer() { return {}; }
      deleteBuffer(_buffer: object) { return undefined; }
    }
    class Texture { destroy() { return undefined; } }
    class Device {
      createTexture() { return new Texture(); }
      destroy() { return undefined; }
    }
    const host = { GPUDevice: Device, GPUTexture: Texture, WebGL2RenderingContext: Gl };
    vi.stubGlobal("window", host);
    vi.stubGlobal("document", { addEventListener: vi.fn() });
    try {
      trackR187Resources();
      const read = (host as unknown as { __r187Resources: () => { live: Record<string, number> } }).__r187Resources;
      const a = new Gl(), b = new Gl();
      const buffer = a.createBuffer();
      b.deleteBuffer(buffer);
      expect(read().live["gl.Buffer"]).toBe(1);
      a.deleteBuffer(buffer);
      expect(read().live["gl.Buffer"]).toBe(0);
      const gpu = new Device(), other = new Device();
      gpu.createTexture();
      const texture = other.createTexture();
      expect(read().live["gpu.Texture"]).toBe(2);
      gpu.destroy();
      expect(read().live["gpu.Texture"]).toBe(1);
      texture.destroy();
      expect(read().live["gpu.Texture"]).toBe(0);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("WP18 route evidence aggregation", () => {
  it("requires every current route across each device class even when no runner is available", async () => {
    const { routeEvidenceIssues } = await import("../../browser/r187-route-evidence");
    const roster = discoverRoutes(process.cwd());
    const issues = routeEvidenceIssues("a".repeat(40), roster, []);
    expect(issues).toHaveLength(roster.routes.length * 7);
    expect(issues).toContain("android-mali:webgl2:/apps/showcase-tidebound/: absent");
    expect(issues).toContain("iphone-safari:webgl2:/examples/aura-slam/view/harness.html: absent");
    expect(issues).toContain("apple-silicon:webgl2:/examples/aura-slam/view/rigparity/: absent");
  });
  it("rejects partial smoke runs, wrong candidate evidence and mismatched rosters before inspecting artifacts", async () => {
    const { routeEvidenceIssues } = await import("../../browser/r187-route-evidence");
    const { createHash } = await import("node:crypto");
    const roster = discoverRoutes(process.cwd());
    const candidate = "a".repeat(40);
    const record = { schema: "aura3d.r187.route/1", candidate, route: roster.routes[0]!, backend: "webgl2", cell: "apple-silicon",
      status: "pass", scope: "workspace", errors: [], runs: [], soak: false, rosterSha256: createHash("sha256").update(JSON.stringify(roster)).digest("hex") };
    const read = vi.fn();
    const issues = routeEvidenceIssues(candidate, roster, [
      { record, read }, { record: { ...record, candidate: "b".repeat(40) }, read }, { record: { ...record, rosterSha256: "" }, read }
    ]);
    expect(issues.filter((s) => s.endsWith("identity mismatch"))).toHaveLength(2);
    expect(issues.some((s) => s.includes("non-candidate lifecycle"))).toBe(true);
    expect(read).not.toHaveBeenCalled();
  });
});

it("reports uncaptured GPU errors and unexpected loss while allowing normal teardown", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const listen = vi.fn();
  class Adapter {
    async requestDevice(reason: string) {
      return { addEventListener: listen, lost: Promise.resolve({ reason, message: "device detail" }) };
    }
  }
  vi.stubGlobal("window", { GPUAdapter: Adapter });
  vi.stubGlobal("document", { addEventListener: vi.fn() });
  try {
    trackR187Resources();
    const adapter = new Adapter();
    await adapter.requestDevice("destroyed");
    expect(log).not.toHaveBeenCalled();
    expect(listen).toHaveBeenCalledWith("uncapturederror", expect.any(Function));
    listen.mock.calls[0]![1]({ error: { message: "invalid pipeline" } });
    expect(log).toHaveBeenCalledWith("WebGPU uncaptured error", "invalid pipeline");
    await adapter.requestDevice("unknown");
    expect(log).toHaveBeenCalledWith("WebGPU device lost", "unknown", "device detail");
  } finally {
    log.mockRestore();
    vi.unstubAllGlobals();
  }
});
