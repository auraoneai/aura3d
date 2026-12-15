import { createReadStream, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

type GameWindow = Window & {
  __AURA3D_GAME__?: { app: { step(seconds: number): void } };
  __AURA3D_CROSS_HOP__?: {
    status: string; frame: number; nodesOk: boolean; nodeErr: string; movers: number;
    state: { time: number; paused: boolean; dead: string | null };
  };
};

// This is a diagnostic replay only. Synchronous GL inspection can stall the GPU,
// so no speed verdict is ever drawn from these frames.
function replayPoses() {
  const game = window as GameWindow;
  const app = game.__AURA3D_GAME__!.app;
  const canvas = document.querySelector<HTMLCanvasElement>("#app canvas")!;
  const gl = canvas.getContext("webgl2");
  if (!gl) throw new Error("F7 requires the live WebGL2 game canvas");
  const maxAttributes = gl.getParameter(gl.MAX_VERTEX_ATTRIBS);
  const restore: Array<() => void> = [];
  function before<T extends object, K extends keyof T & string>(
    target: T, name: K, inspect: T[K] extends (...args: infer A) => unknown ? (...args: A) => void : never
  ) {
    const original = Reflect.get(target, name);
    if (typeof original !== "function") throw new Error("Missing GL method " + name);
    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    restore.push(() => {
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else Reflect.deleteProperty(target, name);
    });
    Object.defineProperty(target, name, {
      configurable: true, writable: true,
      value(...args: unknown[]) {
        Reflect.apply(inspect, target, args);
        return Reflect.apply(original, target, args);
      }
    });
  }

  const instanceBuffers = new Set<WebGLBuffer>();
  const draws: number[][] = [];
  const objectIds = new Map<object, number>();
  function id(object: object | null) {
    if (!object) return 0;
    if (!objectIds.has(object)) objectIds.set(object, objectIds.size + 1);
    return objectIds.get(object)!;
  }
  const uploads: Array<{ buffer: WebGLBuffer; bytes: number; identical: boolean }> = [];
  const allocations = new Map<WebGLBuffer, number>();
  function draw(mode: number, count: number, instances: number, indexed: number) {
    // Include the program, mesh and ordered instance streams. Equal counts
    // alone could silently substitute different meshes or visible pools.
    const command = [mode, count, instances, indexed];
    draws.push(command);
    if (!gl || instances < 2) return;
    command.push(id(gl.getParameter(gl.CURRENT_PROGRAM)), indexed ? id(gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING)) : 0);
    for (let i = 0; i < maxAttributes; ++i) {
      if (!gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED) ||
          !gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_DIVISOR)) continue;
      const buffer = gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
      command.push(i, id(buffer));
      if (buffer) instanceBuffers.add(buffer);
    }
  }

  // Read the actual previous bytes, including storage allocated before the
  // observer attached. Filter by the divisors at draw time, after the writes.
  function upload(target: number, offset: number, data: ArrayBufferView | ArrayBuffer | number | null, start = 0, length = 0) {
    if (!gl || target !== gl.ARRAY_BUFFER || data === null) return;
    const buffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    if (!buffer) return;
    if (typeof data === "number") {
      if (data) allocations.set(buffer, data);
      return;
    }
    const unit = "BYTES_PER_ELEMENT" in data ? Number(data.BYTES_PER_ELEMENT) : 1;
    const bytes = length ? length * unit : data.byteLength - start * unit;
    if (!bytes) return;
    const source = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset + start * unit, bytes)
      : new Uint8Array(data, start * unit, bytes);
    let identical = false;
    if (offset + bytes <= gl.getBufferParameter(target, gl.BUFFER_SIZE)) {
      const old = new Uint8Array(bytes);
      gl.getBufferSubData(target, offset, old);
      identical = old.every((value, i) => value === source[i]);
    }
    uploads.push({ buffer, bytes, identical });
  }

  let now = performance.now();
  const clock = Object.getOwnPropertyDescriptor(performance, "now");
  try {
    // Cross Hop uses performance.now() for its fixed-step loop. Keep it and
    // app.step in lockstep, within a single task so no native RAF interleaves.
    Object.defineProperty(performance, "now", { configurable: true, value: () => now });
    app.step(1 / 60);
    before(gl, "drawArrays", (m, _first, n) => draw(m, n, 1, 0));
    before(gl, "drawElements", (m, n) => draw(m, n, 1, 1));
    before(gl, "drawArraysInstanced", (m, _first, n, k) => draw(m, n, k, 0));
    before(gl, "drawElementsInstanced", (m, n, _type, _offset, k) => draw(m, n, k, 1));
    const multi = gl.getExtension("WEBGL_multi_draw");
    if (multi) before(multi, "multiDrawElementsInstancedWEBGL",
      (mode, counts, first, _type, _offsets, _start, instances, base, size) => {
        if (!(counts instanceof Int32Array || Array.isArray(counts)) ||
            !(instances instanceof Int32Array || Array.isArray(instances))) throw new Error("Uninspectable multi-draw");
        for (let i = 0; i < size; ++i) draw(mode, counts[first + i]!, instances[base + i]!, 1);
      });
    before(gl, "bufferSubData", upload);
    before(gl, "bufferData", (target, data, _usage, start, length) => upload(target, 0, data, start, length));

    function frame(dt: number) {
      uploads.length = draws.length = 0;
      instanceBuffers.clear();
      allocations.clear();
      now += dt * 1000;
      app.step(dt);
      const writes = uploads.filter(w => instanceBuffers.has(w.buffer));
      return {
        workload: draws.slice(),
        draws: draws.length, buffers: instanceBuffers.size,
        instances: draws.reduce((sum, d) => sum + (d[2]! > 1 ? d[2]! : 0), 0),
        allocated: Array.from(instanceBuffers).reduce<number>((n, buffer) => n + (allocations.get(buffer) ?? 0), 0),
        bytes: writes.reduce((sum, w) => sum + w.bytes, 0),
        unchangedWrites: writes.filter(w => w.identical).length
      };
    }
    const results = [];
    for (let i = 0; i < 6; ++i) {
      const { workload, ...animated } = frame(1 / 60);
      const { workload: replay, ...frozen } = frame(0);
      const first = workload.findIndex((command, i) => {
        const other = replay[i];
        return !other || command.length !== other.length || command.some((value, j) => value !== other[j]);
      });
      const matched = first === -1 && workload.length === replay.length;
      const index = first === -1 ? workload.length : first;
      results.push({ animated, frozen, matched, ...(!matched ? {
        difference: { index, animated: workload[index], frozen: replay[index] }
      } : {}) });
    }
    return { results, lost: gl.isContextLost(), error: gl.getError() };
  } finally {
    while (restore.length) restore.pop()!();
    if (clock) Object.defineProperty(performance, "now", clock);
    else Reflect.deleteProperty(performance, "now");
  }
}

test("F7 isolated Cross Hop replays the same visible poses without instance writes", async ({ page }, info) => {
  test.setTimeout(420_000);
  const server = await startExampleDevServer();
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(server.origin + "/apps/showcase-cross-hop/?seed=1414&theme=0&autostart=1&backend=webgl2", {
      waitUntil: "commit", timeout: 120_000
    });
    await page.waitForFunction(() => {
      const game = window as GameWindow;
      return document.body?.dataset.aura3dReady === "true" && game.__AURA3D_GAME__?.app &&
        game.__AURA3D_CROSS_HOP__?.status === "live";
    }, undefined, { timeout: 300_000 });
    const live = await page.evaluate(async () => {
      const game = window as GameWindow;
      const start = game.__AURA3D_CROSS_HOP__!;
      const timestamps: number[] = [];
      do {
        timestamps.push(await new Promise<number>(resolve => requestAnimationFrame(resolve)));
      } while (timestamps.length < 17 || timestamps.at(-1)! - timestamps[0]! < 500);
      return { start, end: game.__AURA3D_CROSS_HOP__!, frameMs: timestamps.slice(1).map((t, i) => t - timestamps[i]!) };
    });
    expect(live.end.nodesOk, live.end.nodeErr).toBe(true);
    expect(live.end.state.paused).toBe(false);
    expect(live.end.state.dead).toBeNull();
    expect(live.end.state.time).toBeGreaterThan(live.start.state.time);
    expect(live.end.movers).toBeGreaterThan(0);
    const replay = await page.evaluate(replayPoses);
    // The remote line reporter does not retain in-memory attachments on failure.
    console.log("F7_CROSS_HOP", JSON.stringify({ frameMs: live.frameMs, replay }));
    await info.attach("cross-hop-webgl2.json", { body: JSON.stringify({ live, replay }), contentType: "application/json" });
    expect(replay.lost).toBe(false);
    expect(replay.error).toBe(0);
    for (const { animated, frozen, matched } of replay.results) {
      expect(matched).toBe(true);
      expect(animated.instances).toBeGreaterThan(1);
      expect(animated.buffers).toBeGreaterThan(0);
      expect(animated.bytes).toBeGreaterThan(0);
      expect(animated.unchangedWrites).toBe(0);
      expect(frozen.buffers).toBe(animated.buffers);
      expect(frozen.allocated).toBe(0);
      expect(frozen.bytes).toBe(0);
    }
  } finally {
    await server.close();
  }
});

test("F7 matched B09 speed against the frozen comparator", async ({}, info) => {
  const directory = process.env.AURA3D_F7_B09;
  test.skip(!directory, "No B09 capture directory supplied. Speed is unmeasured.");
  const candidate = process.env.AURA3D_F7_CANDIDATE;
  expect(candidate).toMatch(/^[0-9a-f]{40}$/);
  const validator = "../../tools/bench-vs-threejs/visual/validate.mjs";
  const { validatePlan, pairedLoads } = await import(validator);
  const plan = JSON.parse(readFileSync(join(directory!, "plan.json"), "utf8"));
  const sequences = validatePlan(candidate, { ...plan, sequences: plan.sequences.filter(
    (s: { id: string; recipe: string }) => s.id === "B09" && s.recipe === "matched"
  ) }, true);
  async function* loads() {
    const input = createReadStream(join(directory!, "loads.jsonl"));
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      const row = JSON.parse(line);
      if (row.id === "B09") yield row;
    }
  }
  const reports = await pairedLoads(sequences, loads(), candidate, plan);
  await info.attach("B09-paired.json", { body: JSON.stringify({ candidate, reports }), contentType: "application/json" });
  expect(reports.length).toBeGreaterThan(0);
  for (const report of reports) expect(report.ok, JSON.stringify(report.rows)).toBe(true);
});
