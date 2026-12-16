import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Frame cost, draw calls and first-frame time for the cube and the PBR stand-in scene (beat-three.js PRD, WP-P1.4;
 * targets P1-P4 and Q2). Remote only (tools/remote-acr/run.sh): the runner is software WebGL2 (SwiftShader), so
 * these are software-rasteriser times, never GPU times.
 *
 *   SPECS=tests/browser/frame-cost.spec.ts tools/remote-acr/run.sh
 *
 * Metrics are printed between FRAME_COST_JSON_BEGIN/END lines in the run log. Set FRAME_COST_GATE=0 to record without
 * asserting the targets (used to take baselines); the console-empty assertion always applies.
 */
const GATE = process.env.FRAME_COST_GATE !== "0";
const FRAMES = Number(process.env.FRAME_COST_FRAMES ?? 60);
/** Frames in the steady-state CPU profile: a sampled profile of a ~1 ms frame needs hundreds of frames to be more than noise. */
const PROFILE_FRAMES = Number(process.env.FRAME_COST_PROFILE_FRAMES ?? 400);
const COLD_LOADS = Number(process.env.FRAME_COST_COLD_LOADS ?? 5);
const REPORT = "tests/reports/frame-cost/frame-cost.json";
const results: Record<string, unknown> = {};

/** Targets from the PRD (software GL). `pbr` P4 applies to the PBR viewer; here it is judged on the stand-in scene. */
const TARGETS = {
  cube: { totalMsMedian: 5, cpuMsMedian: 0.5, firstFrameMs: 500, drawCalls: 1 },
  pbr: { drawCalls: 25 }
} as const;

const GL_HOOK = `(() => {
  const c = { draws: 0, blits: 0, msaa: [] };
  window.__GLC__ = c;
  const proto = WebGL2RenderingContext.prototype;
  for (const [name] of [["drawArrays"], ["drawElements"], ["drawArraysInstanced"], ["drawElementsInstanced"], ["drawRangeElements"]]) {
    const orig = proto[name];
    if (!orig) continue;
    proto[name] = function (...a) { c.draws++; return orig.apply(this, a); };
  }
  const bf = proto.blitFramebuffer;
  proto.blitFramebuffer = function (...a) { c.blits++; return bf.apply(this, a); };
  const rm = proto.renderbufferStorageMultisample;
  proto.renderbufferStorageMultisample = function (t, samples, fmt, w, h) {
    const key = samples + "x " + fmt + " " + w + "x" + h;
    if (!c.msaa.includes(key) && c.msaa.length < 24) c.msaa.push(key);
    return rm.call(this, t, samples, fmt, w, h);
  };
})();`;

interface Run { firstFrameMs: number; mountMs: number; cpuMs: number[]; cpuSteadyMs: number[]; totalMs: number[]; draws: number; blits: number; msaa: string[]; renderPath: unknown; errors: string[]; console: string[] }

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};

function distribution(samples: number[]) {
  if (!samples.length || samples.some(ms => !Number.isFinite(ms) || ms < 0)) throw Error("Invalid timing series");
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.ceil(q * sorted.length) - 1]!;
  return { p50: at(.5), p95: at(.95), p99: at(.99), samples };
}

async function load(page: Page, origin: string, scene: string, quality: string): Promise<Run> {
  const consoleProblems: string[] = [];
  page.on("console", (message) => {
    // "GPU stall due to ReadPixels" is Chromium's note on the harness's own blocking readPixels (the gl.finish stand-in), not the app.
    if ((message.type() === "warning" || message.type() === "error") && !/GPU stall due to ReadPixels/.test(message.text())) {
      consoleProblems.push(`${message.type()}: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => consoleProblems.push(`pageerror: ${error.message}`));
  await page.addInitScript(GL_HOOK);
  await page.goto(`${origin}/tests/browser/frame-cost-harness.html?scene=${scene}&quality=${quality}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean((window as unknown as { __FRAME_COST__?: unknown }).__FRAME_COST__), undefined, { timeout: 120_000 });
  return page.evaluate((frames) => {
    const api = (window as unknown as { __FRAME_COST__: { ready: boolean; firstFrameMs: number; mountMs: number; errors: string[]; renderPath: unknown; measure(n: number, warmup?: number): { cpuMs: number[]; totalMs: number[] }; stepOnce(): void; drawCalls(): number } }).__FRAME_COST__;
    const glc = (window as unknown as { __GLC__: { draws: number; blits: number; msaa: string[] } }).__GLC__;
    const measured = api.measure(frames);
    // Same measurement after 100 further warm-up frames: past the sampled getError window and the JIT tier-up, so the cost of a settled frame.
    const settled = api.measure(frames, 100);
    // One more frame with a zeroed counter: all passes (shadow, background, output) of a single steady frame.
    glc.draws = 0; glc.blits = 0;
    api.stepOnce();
    return { firstFrameMs: api.firstFrameMs, mountMs: api.mountMs, ...measured, cpuSteadyMs: settled.cpuMs, draws: glc.draws, blits: glc.blits, msaa: glc.msaa, renderPath: api.renderPath, errors: api.errors, console: [] };
  }, FRAMES).then((run) => ({ ...run, console: consoleProblems }));
}

test.describe("frame cost (software WebGL2)", () => {
  test.setTimeout(30 * 60_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => {
    await server.close();
    mkdirSync(dirname(resolve(REPORT)), { recursive: true });
    writeFileSync(resolve(REPORT), `${JSON.stringify({ generatedAt: new Date().toISOString(), renderer: "swiftshader", results }, null, 2)}\n`);
    const base64 = Buffer.from(JSON.stringify(results)).toString("base64");
    console.log("FRAME_COST_JSON_BEGIN");
    for (let i = 0; i * 3000 < base64.length; i += 1) console.log(`FRAME_COST_JSON:${i}:${base64.slice(i * 3000, (i + 1) * 3000)}`);
    console.log("FRAME_COST_JSON_END");
  });

  for (const scene of ["cube", "pbr"] as const) {
    test(`${scene}: auto quality`, async ({ browser }) => {
      const firstFrames: number[] = [];
      const coldRuns: Run[] = [];
      const cpuMedians: number[] = [];
      const cpuSettledMedians: number[] = [];
      const mounts: number[] = [];
      const problems: string[] = [];
      let last: Run | undefined;
      for (let i = 0; i < COLD_LOADS; i += 1) {
        const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
        const page = await context.newPage();
        last = await load(page, server.origin, scene, "auto");
        coldRuns.push(last);
        firstFrames.push(last.firstFrameMs);
        cpuMedians.push(median(last.cpuMs));
        cpuSettledMedians.push(median(last.cpuSteadyMs));
        mounts.push(last.mountMs);
        await context.close();
        // Q2: nothing on the console, and no page errors, on any cold load.
        problems.push(...last.errors.map((m) => `page error: ${m}`), ...last.console);
      }
      const run = last!;
      const summary = {
        scene,
        quality: "auto",
        coldRuns: coldRuns.map(load => ({
          firstFrameMs: load.firstFrameMs, mountMs: load.mountMs, draws: load.draws,
          cpuMs: distribution(load.cpuMs), cpuSteadyMs: distribution(load.cpuSteadyMs),
          synchronizedMs: distribution(load.totalMs),
          synchronizationMs: distribution(load.totalMs.map((total, i) => total - load.cpuMs[i]!)),
          gpuMs: null
        })),
        renderPath: run.renderPath,
        firstFrameMsMedian: median(firstFrames),
        mountMsMedian: median(mounts),
        totalMsMedian: median(run.totalMs),
        // `cpuMsMedian` / `cpuMsSettledMedian` are the median of the 60 measured frames of the LAST cold load only (the P2
        // gate figure, unchanged). The `...OfLoads` fields are the true median across the per-load medians below.
        cpuMsMedian: median(run.cpuMs),
        cpuMsSettledMedian: median(run.cpuSteadyMs),
        cpuMsMedianOfLoads: median(cpuMedians),
        cpuMsSettledMedianOfLoads: median(cpuSettledMedians),
        // One entry per cold load. The runner is shared and its load varies by tens of percent between runs, so the lowest
        // median across loads is the least-contended estimate of the cost.
        cpuMsMediansPerLoad: cpuMedians,
        cpuMsSettledMediansPerLoad: cpuSettledMedians,
        cpuMsMinMedian: Math.min(...cpuMedians),
        cpuMsSettledMinMedian: Math.min(...cpuSettledMedians),
        drawCalls: run.draws,
        blits: run.blits,
        msaaTargets: run.msaa,
        consoleProblems: problems
      };
      results[`${scene}/auto`] = summary;
      console.log(`FRAME_COST ${JSON.stringify(summary)}`);
      expect(problems, `${scene} console warnings/errors and page errors (Q2)`).toEqual([]);
      if (scene === "cube") expect((run.renderPath as { path?: string } | null)?.path).toBe("direct");
      if (!GATE) return;
      if (scene === "cube") {
        expect(summary.totalMsMedian, "P1 steady-state frame (ms)").toBeLessThanOrEqual(TARGETS.cube.totalMsMedian);
        expect(summary.cpuMsMedian, "P2 CPU inside frame() (ms)").toBeLessThanOrEqual(TARGETS.cube.cpuMsMedian);
        // The in-repo harness loads ~hundreds of unbundled dev-server modules, so time since navigation is not the bench's
        // bundled figure; the engine-owned part (createAuraApp to first frame) is what this gate measures.
        expect(summary.mountMsMedian, "P3 createAuraApp to first frame (ms)").toBeLessThanOrEqual(TARGETS.cube.firstFrameMs);
        expect(summary.drawCalls, "P4 draw calls").toBeLessThanOrEqual(TARGETS.cube.drawCalls);
      } else {
        expect(summary.drawCalls, "P4 draw calls (PBR stand-in)").toBeLessThanOrEqual(TARGETS.pbr.drawCalls);
      }
    });
  }

  test("cube: quality production keeps the HDR multisampled path", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const run = await load(page, server.origin, "cube", "production");
    await context.close();
    const summary = {
      scene: "cube",
      quality: "production",
      renderPath: run.renderPath,
      totalMsMedian: median(run.totalMs),
      cpuMsMedian: median(run.cpuMs),
      drawCalls: run.draws,
      blits: run.blits,
      msaaTargets: run.msaa
    };
    results["cube/production"] = { ...summary, consoleProblems: [...run.errors, ...run.console] };
    console.log(`FRAME_COST ${JSON.stringify(results["cube/production"])}`);
    expect((run.renderPath as { path?: string } | null)?.path).toBe("hdr-msaa");
    expect([...run.errors, ...run.console], "console warnings/errors and page errors").toEqual([]);
  });
});

interface ProfileNode { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[]; }
interface CpuProfile { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] }

/** Top self-time functions of a V8 sampling profile (ms and % of non-idle time). */
function topSelfTimes(profile: CpuProfile, limit = 18): { fn: string; selfMs: number; pct: number }[] {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map<string, number>();
  let busy = 0;
  profile.samples.forEach((id, i) => {
    const node = byId.get(id);
    const dt = (profile.timeDeltas[i] ?? 0) / 1000;
    if (!node || node.callFrame.functionName === "(idle)") return;
    const file = node.callFrame.url.split("/").slice(-2).join("/");
    const key = `${node.callFrame.functionName || "(anonymous)"} @ ${file}:${node.callFrame.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + dt);
    busy += dt;
  });
  return [...self.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([fn, selfMs]) => ({ fn, selfMs: Math.round(selfMs * 10) / 10, pct: Math.round((selfMs / Math.max(busy, 1)) * 1000) / 10 }));
}

/**
 * Inclusive time per function (each function counted once per sample, so recursion does not double count) and a pruned call
 * tree, both in ms and as % of non-idle time. This is what shows which part of frame() the CPU goes to; self time alone
 * scatters it over hundreds of small functions.
 */
function inclusiveReport(profile: CpuProfile, limit = 70, treeMinPct = 0.8, treeDepth = 16): { inclusive: { fn: string; ms: number; pct: number }[]; tree: string[] } {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const label = (n: ProfileNode): string => {
    const file = n.callFrame.url.split("/").slice(-1)[0] ?? "";
    return `${n.callFrame.functionName || "(anonymous)"} @ ${file}:${n.callFrame.lineNumber + 1}`;
  };
  const inclusive = new Map<string, number>();
  const nodeTotal = new Map<number, number>();
  let busy = 0;
  profile.samples.forEach((id, i) => {
    const dt = (profile.timeDeltas[i] ?? 0) / 1000;
    const leaf = byId.get(id);
    if (!leaf || leaf.callFrame.functionName === "(idle)") return;
    busy += dt;
    const seen = new Set<string>();
    for (let cur: number | undefined = id; cur !== undefined; cur = parent.get(cur)) {
      const node = byId.get(cur)!;
      nodeTotal.set(cur, (nodeTotal.get(cur) ?? 0) + dt);
      const key = label(node);
      if (!seen.has(key)) { seen.add(key); inclusive.set(key, (inclusive.get(key) ?? 0) + dt); }
    }
  });
  const pct = (ms: number): number => Math.round((ms / Math.max(busy, 1)) * 1000) / 10;
  const tree: string[] = [];
  const walk = (id: number, depth: number): void => {
    const node = byId.get(id)!;
    const total = nodeTotal.get(id) ?? 0;
    if (pct(total) < treeMinPct || depth > treeDepth) return;
    tree.push(`${"  ".repeat(depth)}${Math.round(total * 10) / 10}ms ${pct(total)}% ${label(node)}`);
    for (const child of [...(node.children ?? [])].sort((a, b) => (nodeTotal.get(b) ?? 0) - (nodeTotal.get(a) ?? 0))) walk(child, depth + 1);
  };
  const root = profile.nodes.find((n) => !parent.has(n.id));
  if (root) walk(root.id, 0);
  return {
    inclusive: [...inclusive.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([fn, ms]) => ({ fn, ms: Math.round(ms * 10) / 10, pct: pct(ms) })),
    tree
  };
}

test.describe("frame cost: CPU profiles (unminified dev-server modules, direct path)", () => {
  test.setTimeout(10 * 60_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("cube: first-frame and steady-frame profiles", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
    await cdp.send("Profiler.start");
    await page.goto(`${server.origin}/tests/browser/frame-cost-harness.html?scene=cube&quality=auto`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean((window as unknown as { __FRAME_COST__?: unknown }).__FRAME_COST__), undefined, { timeout: 120_000 });
    const first = (await cdp.send("Profiler.stop")).profile as unknown as CpuProfile;
    // Settle past the sampled getError warm-up (first 30 frames) and lazy first-use work, so the steady profile is steady frames only.
    await page.evaluate(() => { const api = (window as unknown as { __FRAME_COST__: { stepOnce(): void } }).__FRAME_COST__; for (let i = 0; i < 60; i += 1) api.stepOnce(); });
    await cdp.send("Profiler.start");
    await page.evaluate((frames) => (window as unknown as { __FRAME_COST__: { measure(n: number): unknown } }).__FRAME_COST__.measure(frames), PROFILE_FRAMES);
    const steady = (await cdp.send("Profiler.stop")).profile as unknown as CpuProfile;
    const report = { firstFrame: topSelfTimes(first), steadyFrames: topSelfTimes(steady, 40) };
    results["cube/auto/profile"] = report;
    console.log(`FRAME_COST_PROFILE ${JSON.stringify(report)}`);
    // Cold start: inclusive time per function from navigation to the first finished frame (what a plain scene pays for
    // before it draws). The module-graph load and its top-level initialisers are in here too, under `__init`.
    console.log(`FRAME_COST_FIRST_FRAME_INCLUSIVE ${JSON.stringify(inclusiveReport(first, 160).inclusive)}`);
    const steadyInclusive = inclusiveReport(steady);
    console.log(`FRAME_COST_PROFILE_INCLUSIVE ${JSON.stringify(steadyInclusive.inclusive)}`);
    for (const line of steadyInclusive.tree) console.log(`FRAME_COST_PROFILE_TREE ${line}`);
    await context.close();
  });
});

test.describe("frame cost: JS vs GL-call split (cube, direct path)", () => {
  test.setTimeout(10 * 60_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  /**
   * The cube frame's CPU time with and without the cost of its WebGL calls. After 100 settle frames the state-setting, bind,
   * uniform and draw calls are replaced by no-ops (queries and object creation stay real), so what remains is the JS the
   * engine runs to decide what to submit. The difference is what the calls themselves cost on this runner. Reported, not gated.
   */
  test("cube: frame() CPU with real GL calls vs with the submission calls stubbed", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto(`${server.origin}/tests/browser/frame-cost-harness.html?scene=cube&quality=auto`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean((window as unknown as { __FRAME_COST__?: unknown }).__FRAME_COST__), undefined, { timeout: 120_000 });
    const split = await page.evaluate((frames) => {
      const api = (window as unknown as { __FRAME_COST__: { measure(n: number, warmup?: number): { cpuMs: number[] } } }).__FRAME_COST__;
      const med = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
      const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
      const real = api.measure(frames, 100).cpuMs;
      const proto = WebGL2RenderingContext.prototype as unknown as Record<string, unknown>;
      const stubbed = /^(draw|uniform|bindBuffer|bindBufferBase|bindTexture|bindSampler|bindVertexArray|bindFramebuffer|enable|disable|depth|colorMask|cullFace|clear|viewport|scissor|useProgram|activeTexture|bufferSubData|blend|stencil|polygonOffset)/;
      const originals = new Map<string, unknown>();
      for (const name of Object.getOwnPropertyNames(proto)) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        if (typeof descriptor?.value === "function" && stubbed.test(name) && !/^(getUniform|clearBuffer)/.test(name)) originals.set(name, descriptor.value);
      }
      const setStubbed = (on: boolean): void => {
        for (const [name, original] of originals) proto[name] = on ? function () { return undefined; } : original;
      };
      // The first pair is the old single comparison (real, then stubbed), which favours the second measurement: the JIT is
      // warmer by then. The remaining rounds alternate real and stubbed on the same page so drift and tier-up cancel; the
      // summary medians use rounds 2.. only.
      setStubbed(true);
      const none = api.measure(frames, 100).cpuMs;
      const rounds: { real: number; stubbed: number }[] = [{ real: med(real), stubbed: med(none) }];
      for (let round = 0; round < 4; round += 1) {
        setStubbed(false);
        const realRound = api.measure(frames, 20).cpuMs;
        setStubbed(true);
        const stubbedRound = api.measure(frames, 20).cpuMs;
        rounds.push({ real: med(realRound), stubbed: med(stubbedRound) });
      }
      setStubbed(false);
      const later = rounds.slice(1);
      return {
        stubbedMethods: originals.size,
        realMedian: med(real), realMean: mean(real), stubbedMedian: med(none), stubbedMean: mean(none),
        rounds,
        interleavedRealMedian: med(later.map((r) => r.real)),
        interleavedStubbedMedian: med(later.map((r) => r.stubbed))
      };
    }, FRAMES * 3);
    results["cube/auto/glSplit"] = split;
    console.log(`FRAME_COST_GL_SPLIT ${JSON.stringify(split)}`);
    await context.close();
  });
});

/** Every WebGL2 call of one steady frame, by name: the native cost behind "(program)" in the CPU profile is proportional to this. */
const GL_CENSUS_HOOK = `(() => {
  const counts = {};
  const trace = [];
  window.__GL_CENSUS__ = { counts, trace, on: false };
  const proto = WebGL2RenderingContext.prototype;
  const describe = (v) => (v === null ? "null" : typeof v === "number" || typeof v === "boolean" ? String(v) : typeof v === "object" ? (v.constructor && v.constructor.name) || "object" : typeof v);
  for (const name of Object.getOwnPropertyNames(proto)) {
    let fn;
    try { fn = proto[name]; } catch { continue; }
    if (typeof fn !== "function" || name === "constructor") continue;
    proto[name] = function (...a) {
      if (window.__GL_CENSUS__.on) {
        counts[name] = (counts[name] || 0) + 1;
        trace.push(name + "(" + a.slice(0, 4).map(describe).join(",") + ")");
      }
      return fn.apply(this, a);
    };
  }
})();`;

test.describe("frame cost: GL call census (direct path)", () => {
  test.setTimeout(10 * 60_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  // Keep invasive GL instrumentation outside timing and V8 allocation profiles.
  test("cube: static versus transform-only GPU writes", async ({ page }) => {
    await page.goto(server.origin + "/tests/browser/frame-cost-harness.html?scene=cube&quality=auto&effects=0");
    await page.waitForFunction(() => Boolean(Reflect.get(window, "__FRAME_COST__")), undefined, { timeout: 120_000 });
    await page.evaluate(async () => {
      const api = (window as unknown as { __FRAME_COST__?: { stepOnce?: () => void } }).__FRAME_COST__;
      for (let i = 0; i < 4; i += 1) {
        api?.stepOnce?.();
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
      }
      await new Promise<void>((r) => setTimeout(r, 400));
      api?.stepOnce?.();
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
    });
    await page.waitForFunction(() => {
      const api = (window as unknown as {
        __FRAME_COST__?: { probeSnapshot?: () => Record<string, unknown>; stepOnce?: () => void };
      }).__FRAME_COST__;
      const s = api?.probeSnapshot?.();
      if (!s) return true;
      const pending =
        s.environmentProbeStatus === "pending" ||
        s.probeStatus === "pending" ||
        s.status === "pending" ||
        s.hdriStatus === "pending";
      if (!pending) return true;
      api?.stepOnce?.();
      return false;
    }, undefined, { timeout: 30_000 }).catch(() => undefined);
    const census = await page.evaluate(() => {
      const api = Reflect.get(window, "__FRAME_COST__") as { staticStep(): void; stepOnce(): void; renderPath: { path?: string } | null };
      const proto = WebGL2RenderingContext.prototype;
      const original = new Map<string, PropertyDescriptor>();
      let counts = { draws: 0, uniformCalls: 0, bufferBytes: 0, bufferWrites: 0, textureWrites: 0, allocations: 0 };
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (!/^(draw(Arrays|Elements|Range)|uniform[1-4M]|buffer(Sub)?Data|tex(Sub)?Image|create(Buffer|Texture|Framebuffer|VertexArray|Program|Renderbuffer))/.test(name)) continue;
        const descriptor = Object.getOwnPropertyDescriptor(proto, name)!;
        if (typeof descriptor.value !== "function") continue;
        original.set(name, descriptor);
        Object.defineProperty(proto, name, { ...descriptor, value: function (this: WebGL2RenderingContext, ...args: unknown[]) {
          if (name.startsWith("draw")) counts.draws++;
          else if (name.startsWith("uniform")) counts.uniformCalls++;
          else if (name.startsWith("create")) counts.allocations++;
          else if (name.startsWith("tex")) counts.textureWrites++;
          else {
            const sub = name === "bufferSubData";
            const data = args[sub ? 2 : 1];
            if (typeof data === "number") counts.allocations++;
            else if (data && typeof data === "object" && "byteLength" in data) {
              const unit = "BYTES_PER_ELEMENT" in data ? Number(data.BYTES_PER_ELEMENT) : 1;
              counts.bufferWrites++;
              counts.bufferBytes += Number(args[4]) ? Number(args[4]) * unit :
                Number(data.byteLength) - Number(args[3] ?? 0) * unit;
            }
          }
          return Reflect.apply(descriptor.value, this, args);
        } });
      }
      function sample(step: () => void) {
        counts = { draws: 0, uniformCalls: 0, bufferBytes: 0, bufferWrites: 0, textureWrites: 0, allocations: 0 };
        for (let i = 0; i < 60; ++i) step();
        return Array.from({ length: 30 }, () => {
          counts = { draws: 0, uniformCalls: 0, bufferBytes: 0, bufferWrites: 0, textureWrites: 0, allocations: 0 };
          step();
          return { ...counts };
        });
      }
      try { return { renderPath: api.renderPath?.path ?? null, unchanged: sample(api.staticStep), moving: sample(api.stepOnce) }; }
      finally { for (const [name, d] of original) Object.defineProperty(proto, name, d); }
    });
    results["cube/writes"] = census;
    expect(census.renderPath).toBe("direct");
    for (const frame of [...census.unchanged, ...census.moving]) {
      expect(frame.draws).toBe(1);
      expect(frame.allocations).toBe(0);
      expect(frame.textureWrites).toBe(0);
    }
    for (const frame of census.unchanged) expect(frame.bufferWrites).toBe(0);
  });

  test("cube (effects=1): default post passes stay bounded with zero per-frame GPU allocations", async ({ page }) => {
    await page.goto(server.origin + "/tests/browser/frame-cost-harness.html?scene=cube&quality=auto&effects=1");
    await page.waitForFunction(() => Boolean(Reflect.get(window, "__FRAME_COST__")), undefined, { timeout: 120_000 });
    await page.evaluate(async () => {
      const api = (window as unknown as { __FRAME_COST__?: { stepOnce?: () => void } }).__FRAME_COST__;
      for (let i = 0; i < 4; i += 1) {
        api?.stepOnce?.();
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
      }
      await new Promise<void>((r) => setTimeout(r, 400));
      api?.stepOnce?.();
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
    });
    await page.waitForFunction(() => {
      const api = (window as unknown as {
        __FRAME_COST__?: { probeSnapshot?: () => Record<string, unknown>; stepOnce?: () => void };
      }).__FRAME_COST__;
      const s = api?.probeSnapshot?.();
      if (!s) return true;
      const pending =
        s.environmentProbeStatus === "pending" ||
        s.probeStatus === "pending" ||
        s.status === "pending" ||
        s.hdriStatus === "pending";
      if (!pending) return true;
      api?.stepOnce?.();
      return false;
    }, undefined, { timeout: 30_000 }).catch(() => undefined);
    const census = await page.evaluate(() => {
      const api = Reflect.get(window, "__FRAME_COST__") as { staticStep(): void; stepOnce(): void; renderPath: { path?: string } | null };
      const proto = WebGL2RenderingContext.prototype;
      const original = new Map<string, PropertyDescriptor>();
      let counts = { draws: 0, textureWrites: 0, allocations: 0 };
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (!/^(draw(Arrays|Elements|Range)|tex(Sub)?Image|create(Buffer|Texture|Framebuffer|VertexArray|Program|Renderbuffer))/.test(name)) continue;
        const descriptor = Object.getOwnPropertyDescriptor(proto, name)!;
        if (typeof descriptor.value !== "function") continue;
        original.set(name, descriptor);
        Object.defineProperty(proto, name, { ...descriptor, value: function (this: WebGL2RenderingContext, ...args: unknown[]) {
          if (name.startsWith("draw")) counts.draws++;
          else if (name.startsWith("create")) counts.allocations++;
          else if (name.startsWith("tex")) counts.textureWrites++;
          return Reflect.apply(descriptor.value, this, args);
        } });
      }
      for (let i = 0; i < 60; ++i) api.stepOnce();
      const moving = Array.from({ length: 15 }, () => {
        counts = { draws: 0, textureWrites: 0, allocations: 0 };
        api.stepOnce();
        return counts;
      });
      try { return { renderPath: api.renderPath?.path ?? null, moving }; }
      finally { for (const [name, d] of original) Object.defineProperty(proto, name, d); }
    });
    results["cube/effects1/writes"] = census;
    const steadyDraws = census.moving[0]?.draws ?? 0;
    expect(steadyDraws).toBeGreaterThanOrEqual(1);
    for (const frame of census.moving) {
      expect(frame.draws).toBe(steadyDraws);
      expect(frame.allocations).toBe(0);
      expect(frame.textureWrites).toBe(0);
    }
  });

  test("cube: GL calls in one steady frame", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.addInitScript(GL_CENSUS_HOOK);
    await page.goto(`${server.origin}/tests/browser/frame-cost-harness.html?scene=cube&quality=auto`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean((window as unknown as { __FRAME_COST__?: unknown }).__FRAME_COST__), undefined, { timeout: 120_000 });
    const census = await page.evaluate(() => {
      const api = (window as unknown as { __FRAME_COST__: { stepOnce(): void } }).__FRAME_COST__;
      const state = (window as unknown as { __GL_CENSUS__: { counts: Record<string, number>; trace: string[]; on: boolean } }).__GL_CENSUS__;
      for (let i = 0; i < 60; i += 1) api.stepOnce();
      for (const key of Object.keys(state.counts)) delete state.counts[key];
      state.trace.length = 0;
      state.on = true;
      api.stepOnce();
      state.on = false;
      return { counts: { ...state.counts }, trace: [...state.trace] };
    });
    const total = Object.values(census.counts).reduce((a, b) => a + b, 0);
    console.log(`GL_CENSUS ${JSON.stringify({ total, calls: Object.entries(census.counts).sort((a, b) => b[1] - a[1]) })}`);
    console.log(`GL_TRACE ${JSON.stringify(census.trace)}`);
    await context.close();
  });
});

/** Every WebGL2 call from page start, plus what was compiled and allocated: the GPU-side work behind the first frame. */
const FIRST_FRAME_GL_HOOK = `(() => {
  const state = { counts: {}, ms: {}, shaders: [], storage: [], contexts: 0, contextCallers: [] };
  window.__FIRST_FRAME_GL__ = state;
  const seenCanvases = new WeakSet();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    // A canvas hands out one context however often it is asked, so a context is counted once per canvas.
    if (type === "webgl2" && !seenCanvases.has(this)) {
      seenCanvases.add(this);
      state.contexts += 1;
      // Who asked first: the engine functions on the stack (the page is one bundle, so names are what identifies them).
      const frames = String(new Error().stack).split("\\n").slice(2, 7).map((line) => (/at ([^ (]+)/.exec(line) || [])[1] || "?");
      state.contextCallers.push((this.isConnected ? "page canvas" : "detached canvas") + ": " + frames.join(" < "));
    }
    return getContext.call(this, type, ...rest);
  };
  const proto = WebGL2RenderingContext.prototype;
  const readPixels = proto.readPixels;
  const getParameter = proto.getParameter;
  let firstDrawPending = true;
  for (const name of Object.getOwnPropertyNames(proto)) {
    let fn;
    try { fn = proto[name]; } catch { continue; }
    if (typeof fn !== "function" || name === "constructor") continue;
    proto[name] = function (...a) {
      state.counts[name] = (state.counts[name] || 0) + 1;
      // The first draw into the canvas, bracketed by two blocking reads: the first read waits for everything submitted
      // before the draw (texture uploads, shader compile and link), the second for the draw itself (on a software
      // rasteriser that includes building the pipeline's routines). Only when the draw targets the default framebuffer,
      // where a read is always legal.
      if (firstDrawPending && name.startsWith("draw") && name !== "drawBuffers" && getParameter.call(this, 0x8ca6) === null) {
        firstDrawPending = false;
        const sink = new Uint8Array(4);
        const t0 = performance.now();
        readPixels.call(this, 0, 0, 1, 1, 0x1908, 0x1401, sink);
        const t1 = performance.now();
        const result = fn.apply(this, a);
        readPixels.call(this, 0, 0, 1, 1, 0x1908, 0x1401, sink);
        state.split = { beforeFirstDrawMs: t1 - t0, firstDrawMs: performance.now() - t1, sinceNavigationMs: t0 };
        return result;
      }
      if (name === "shaderSource") {
        const source = String(a[1]);
        if (source.length > (state.largestShader || "").length) state.largestShader = source;
        const label = (source.split("\\n").find((line) => line.startsWith("// ")) || "").slice(3, 90);
        state.shaders.push({ bytes: source.length, label });
      } else if (name === "texStorage2D" || name === "texStorage3D" || name === "renderbufferStorage" || name === "renderbufferStorageMultisample") {
        state.storage.push(name + "(" + a.filter((v) => typeof v === "number").join(",") + ")");
      } else if (name === "texImage2D" && typeof a[3] === "number" && typeof a[4] === "number") {
        state.storage.push("texImage2D(" + a[0] + "," + a[1] + "," + a[2] + "," + a[3] + "x" + a[4] + ")");
      }
      // Time spent inside the call: the calls that block on the GPU process (link status, readPixels, uploads) show here.
      const started = performance.now();
      try { return fn.apply(this, a); } finally { state.ms[name] = (state.ms[name] || 0) + (performance.now() - started); }
    };
  }
})();`;

test.describe("frame cost: GL work before the first frame", () => {
  test.setTimeout(10 * 60_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  /**
   * What the engine asks of the GPU from page start to the first finished frame: contexts created, shaders compiled (count
   * and source bytes), programs linked, textures, renderbuffers and framebuffers allocated. These are counters, so they
   * compare between builds on any machine; the time they cost on software WebGL2 is `mountMs` in the "auto quality" test.
   * `production` is the HDR multisampled route. Reported as FIRST_FRAME_GL lines; the direct route's upper bounds are gated.
   */
  for (const quality of ["auto", "production"] as const) {
    test(`cube (${quality}): GL calls up to the first frame`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      await page.addInitScript(FIRST_FRAME_GL_HOOK);
      await page.goto(`${server.origin}/tests/browser/frame-cost-harness.html?scene=cube&quality=${quality}${quality === "auto" ? "&effects=0" : ""}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => Boolean((window as unknown as { __FRAME_COST__?: unknown }).__FRAME_COST__), undefined, { timeout: 120_000 });
      const seen = await page.evaluate(() => {
        const state = (window as unknown as { __FIRST_FRAME_GL__: { counts: Record<string, number>; ms: Record<string, number>; shaders: { bytes: number; label: string }[]; storage: string[]; contexts: number; contextCallers: string[]; split?: { beforeFirstDrawMs: number; firstDrawMs: number; sinceNavigationMs: number }; largestShader?: string } }).__FIRST_FRAME_GL__;
        const api = (window as unknown as { __FRAME_COST__: { renderPath: { path?: string } | null; mountMs: number } }).__FRAME_COST__;
        return { counts: { ...state.counts }, ms: { ...state.ms }, shaders: [...state.shaders], storage: [...state.storage], contexts: state.contexts, contextCallers: [...state.contextCallers], split: state.split ?? null, largestShader: state.largestShader ?? "", renderPath: api.renderPath?.path ?? null, mountMs: api.mountMs };
      });
      const count = (name: string): number => seen.counts[name] ?? 0;
      const summary = {
        scene: "cube",
        quality,
        renderPath: seen.renderPath,
        // Instrumented: every GL call is wrapped and the first draw is bracketed by blocking reads, so this is not the
        // figure of the "auto quality" test.
        instrumentedMountMs: Math.round(seen.mountMs),
        // Where the first frame waits on the GPU process (direct route only; ms, software WebGL2, noisy).
        gpuWaitMs: seen.split ? { beforeFirstDraw: Math.round(seen.split.beforeFirstDrawMs), firstDraw: Math.round(seen.split.firstDrawMs) } : null,
        totalCalls: Object.values(seen.counts).reduce((a, b) => a + b, 0),
        webgl2Contexts: seen.contexts,
        webgl2ContextCallers: seen.contextCallers,
        shadersCompiled: count("compileShader"),
        shaderSourceBytes: seen.shaders.reduce((sum, shader) => sum + shader.bytes, 0),
        programsLinked: count("linkProgram"),
        textures: count("createTexture"),
        framebuffers: count("createFramebuffer"),
        renderbuffers: count("createRenderbuffer"),
        buffers: count("createBuffer"),
        vertexArrays: count("createVertexArray"),
        getError: count("getError"),
        getParameter: count("getParameter"),
        getExtension: count("getExtension"),
        shaders: seen.shaders,
        storage: seen.storage,
        top: Object.entries(seen.counts).sort((a, b) => b[1] - a[1]).slice(0, 24),
        // Milliseconds inside each GL call (software WebGL2, noisy): which calls the first frame waits in.
        slowestCallsMs: Object.entries(seen.ms).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, ms]) => [name, Math.round(ms * 10) / 10])
      };
      // FRAME_COST_DUMP_DIR=<dir> writes the largest shader the first frame compiled, for reading what a plain scene compiles.
      if (process.env.FRAME_COST_DUMP_DIR) writeFileSync(`${process.env.FRAME_COST_DUMP_DIR}/first-frame-${quality}-largest-shader.glsl`, seen.largestShader);
      results[`cube/${quality}/firstFrameGl`] = summary;
      console.log(`FIRST_FRAME_GL ${JSON.stringify(summary)}`);
      expect(seen.renderPath).toBe(quality === "auto" ? "direct" : "hdr-msaa");
      if (quality === "auto") {
        // A plain scene on the direct path allocates no offscreen target before it draws.
        expect(summary.framebuffers, "framebuffers created before the first frame").toBe(0);
        expect(summary.renderbuffers, "renderbuffers created before the first frame").toBe(0);
        // One program (a vertex and a fragment shader): no output-pass program is compiled for a scene that never uses it.
        expect(summary.programsLinked, "programs linked before the first frame").toBeLessThanOrEqual(1);
        expect(summary.shadersCompiled, "shaders compiled before the first frame").toBeLessThanOrEqual(2);
      }
      await context.close();
    });
  }
});

interface HeapNode { callFrame: { functionName: string; url: string; lineNumber: number }; selfSize: number; children?: HeapNode[] }

/**
 * Allocated bytes per function (self) of a V8 sampling heap profile, largest first. An allocation inside a native
 * (`next`, `set`, `getOwnPropertyDescriptor`, typed array constructors) is charged to the nearest script caller, with the
 * native's name appended, so the list names engine code and not built-ins.
 */
function topAllocations(head: HeapNode, limit = 30): { total: number; top: { fn: string; bytes: number }[] } {
  const self = new Map<string, number>();
  let total = 0;
  const label = (node: HeapNode): string => `${node.callFrame.functionName || "(anonymous)"} @ ${node.callFrame.url.split("/").slice(-1)[0] ?? ""}:${node.callFrame.lineNumber + 1}`;
  const walk = (node: HeapNode, scriptCaller: HeapNode | null): void => {
    const isScript = node.callFrame.url !== "";
    if (node.selfSize > 0) {
      const key = isScript || !scriptCaller ? label(node) : `${label(scriptCaller)} [via ${node.callFrame.functionName}]`;
      self.set(key, (self.get(key) ?? 0) + node.selfSize);
      total += node.selfSize;
    }
    for (const child of node.children ?? []) walk(child, isScript ? node : scriptCaller);
  };
  walk(head, null);
  return { total, top: [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([fn, bytes]) => ({ fn, bytes })) };
}

const ALLOCATION_FRAMES = Number(process.env.FRAME_COST_ALLOCATION_FRAMES ?? 1500);

test.describe("frame cost: allocation per steady frame (sampling heap profile)", () => {
  test.setTimeout(20 * 60_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  /**
   * Bytes the engine allocates per steady frame, and where. V8's sampling heap profiler (CDP `HeapProfiler.startSampling`,
   * 512-byte interval) counts objects that were already collected as well, so the total is what was allocated during the
   * measured frames, not what is still alive. It is a statistical estimate: the counter to compare between builds is
   * `bytesPerFrame`, and `top` names the functions to look at. Reported, not gated. Printed as FRAME_ALLOCATION lines.
   */
  for (const [sceneName, quality] of [["cube", "auto"], ["cube", "production"], ["lit", "auto"], ["pbr", "auto"]] as const) {
    test(`${sceneName} (${quality}): allocated bytes per steady frame`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await page.goto(`${server.origin}/tests/browser/frame-cost-harness.html?scene=${sceneName}&quality=${quality}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => Boolean((window as unknown as { __FRAME_COST__?: unknown }).__FRAME_COST__), undefined, { timeout: 120_000 });
      // Settle past lazy first-use work and the JIT tier-up before sampling.
      await page.evaluate(() => { const api = (window as unknown as { __FRAME_COST__: { stepOnce(): void } }).__FRAME_COST__; for (let i = 0; i < 200; i += 1) api.stepOnce(); });
      await cdp.send("HeapProfiler.enable");
      await cdp.send("HeapProfiler.startSampling", { samplingInterval: 512, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const renderPath = await page.evaluate((frames) => {
        const api = (window as unknown as { __FRAME_COST__: { stepOnce(): void; renderPath: unknown } }).__FRAME_COST__;
        for (let i = 0; i < frames; i += 1) api.stepOnce();
        return api.renderPath;
      }, ALLOCATION_FRAMES);
      const profile = (await cdp.send("HeapProfiler.stopSampling")).profile as unknown as { head: HeapNode };
      const allocations = topAllocations(profile.head);
      // The harness is served as one bundle, so a profile line number is a bundle line: print that line's text with it.
      const bundle = (await page.evaluate(() => fetch("/tests/browser/frame-cost-harness.ts").then((response) => response.text()))).split("\n");
      const sourceLine = (fn: string): string => {
        const line = Number(/frame-cost-harness\.ts:(\d+)(?: \[via .*\])?$/.exec(fn)?.[1] ?? 0);
        return line > 0 ? (bundle[line - 1] ?? "").trim().slice(0, 150) : "";
      };
      const summary = {
        scene: sceneName,
        quality,
        renderPath: (renderPath as { path?: string } | null)?.path ?? null,
        frames: ALLOCATION_FRAMES,
        bytesPerFrame: Math.round(allocations.total / ALLOCATION_FRAMES),
        top: allocations.top.map((entry) => ({ fn: entry.fn, bytesPerFrame: Math.round(entry.bytes / ALLOCATION_FRAMES), source: sourceLine(entry.fn) }))
      };
      results[`${sceneName}/${quality}/allocation`] = summary;
      console.log(`FRAME_ALLOCATION ${JSON.stringify(summary)}`);
      expect(summary.bytesPerFrame).toBeGreaterThan(0);
      await context.close();
    });
  }
});

/** Mean absolute channel difference (0..255) between two RGBA frames over all pixels, and over "interior" pixels only. */
function compareFrames(a: Buffer, b: Buffer, width: number, height: number): { mean: number; interior: number; max: number; edgePixels: number; differingPixels: number } {
  const edge = new Uint8Array(width * height);
  const channelGap = (x0: number, y0: number, x1: number, y1: number): number => {
    let gap = 0;
    for (const img of [a, b]) for (let c = 0; c < 3; c += 1) gap = Math.max(gap, Math.abs(img[(y0 * width + x0) * 4 + c]! - img[(y1 * width + x1) * 4 + c]!));
    return gap;
  };
  // An edge pixel: a neighbour (right or below) in either frame differs by more than 24/255 in any channel. The pair and the
  // pixels within 2-3 px of it are excluded from "interior", so the MSAA-versus-single-sample silhouette difference is not counted.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const steep = (x + 1 < width && channelGap(x, y, x + 1, y) > 24) || (y + 1 < height && channelGap(x, y, x, y + 1) > 24);
      if (!steep) continue;
      for (let dy = -2; dy <= 3; dy += 1) {
        for (let dx = -2; dx <= 3; dx += 1) {
          const px = x + dx;
          const py = y + dy;
          if (px >= 0 && py >= 0 && px < width && py < height) edge[py * width + px] = 1;
        }
      }
    }
  }
  let total = 0; let interiorTotal = 0; let interiorCount = 0; let max = 0; let differing = 0; let edgePixels = 0;
  for (let p = 0; p < width * height; p += 1) {
    let sum = 0;
    for (let c = 0; c < 3; c += 1) {
      const d = Math.abs(a[p * 4 + c]! - b[p * 4 + c]!);
      sum += d;
      if (d > max) max = d;
    }
    total += sum / 3;
    if (sum > 0) differing += 1;
    if (edge[p]) edgePixels += 1; else { interiorTotal += sum / 3; interiorCount += 1; }
  }
  const r = (v: number): number => Math.round(v * 1000) / 1000;
  return { mean: r(total / (width * height)), interior: r(interiorTotal / Math.max(1, interiorCount)), max, edgePixels, differingPixels: differing };
}

test.describe("frame pixels: auto vs production, and per-build hashes", () => {
  test.setTimeout(10 * 60_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  /**
   * One frame of the same scene at `quality: "auto"` (direct path) and `quality: "production"` (HDR multisampled path), after the
   * same number of frames (same cube yaw). Prints a sha256 of each frame: running this spec on two builds and comparing the
   * hashes shows whether the output changed byte for byte (production is the one that must not change; the auto hash is reported
   * for the same comparison on the direct path). The auto-versus-production mean and interior difference is gated at 2/255 for the cube.
   */
  for (const sceneName of ["cube", "lit"] as const) {
    test(`${sceneName}: auto vs production frames`, async ({ browser }) => {
      const grab = async (quality: "auto" | "production") => {
        const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
        const page = await context.newPage();
        const problems: string[] = [];
        page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
        await page.goto(`${server.origin}/tests/browser/frame-cost-harness.html?scene=${sceneName}&quality=${quality}`, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => Boolean((window as unknown as { __FRAME_COST__?: unknown }).__FRAME_COST__), undefined, { timeout: 120_000 });
        const shot = await page.evaluate(() => (window as unknown as { __FRAME_COST__: { snapshot(n: number): { width: number; height: number; rgbaBase64: string } } }).__FRAME_COST__.snapshot(20));
        await context.close();
        expect(problems).toEqual([]);
        return { ...shot, rgba: Buffer.from(shot.rgbaBase64, "base64") };
      };
      const auto = await grab("auto");
      const production = await grab("production");
      expect(auto.rgba.length).toBe(auto.width * auto.height * 4);
      expect(production.rgba.length).toBe(auto.rgba.length);
      const sha = (buf: Buffer): string => createHash("sha256").update(buf).digest("hex");
      const diff = compareFrames(auto.rgba, production.rgba, auto.width, auto.height);
      const summary = { scene: sceneName, width: auto.width, height: auto.height, autoSha256: sha(auto.rgba), productionSha256: sha(production.rgba), autoVsProduction: diff };
      results[`${sceneName}/pixels`] = summary;
      console.log(`FRAME_PIXELS ${JSON.stringify(summary)}`);
      // A blank frame would trivially "match": the frame must contain more than one colour.
      const first = auto.rgba.subarray(0, 3).toString("hex");
      let varied = false;
      for (let p = 1; p < auto.width * auto.height && !varied; p += 1) varied = auto.rgba.subarray(p * 4, p * 4 + 3).toString("hex") !== first;
      expect(varied, "auto frame is not a single flat colour").toBe(true);
      if (GATE && sceneName === "cube") {
        expect(diff.mean, "auto vs production mean abs difference (/255)").toBeLessThanOrEqual(2);
        expect(diff.interior, "auto vs production interior abs difference (/255)").toBeLessThanOrEqual(2);
      }
    });
  }
});
