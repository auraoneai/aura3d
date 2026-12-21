/**
 * BVH lifecycle for the scene tracers: a full SAH build (`buildPathTraceBvhBuffers`, the engine's BVH builder) run
 * in a Web Worker so large scenes never block a frame, a synchronous build where no worker can start (Node, a
 * page whose CSP forbids blob workers), and an O(n) refit for moved geometry whose topology is unchanged.
 */
import { buildPathTraceBvhBuffers, type PathTraceBvhBuffers } from "../pathtracing/WebGpuPathTracer";

export type { PathTraceBvhBuffers };

/** Mutable BVH buffers (a refit rewrites them in place). */
export interface SceneBvh extends PathTraceBvhBuffers {
  readonly nodeBuffer: Float32Array;
  readonly triangleBuffer: Float32Array;
}

/** Synchronous build over a triangle soup (9 floats per triangle). */
export function buildSceneBvh(positions: Float32Array, materialIds: Uint32Array): SceneBvh {
  return buildPathTraceBvhBuffers(positions, materialIds, 4);
}

let workerUrl: string | null | undefined;

function createBvhWorker(): Worker | null {
  const WorkerCtor = (globalThis as { Worker?: typeof Worker }).Worker;
  const BlobCtor = (globalThis as { Blob?: typeof Blob }).Blob;
  const urls = (globalThis as { URL?: typeof URL }).URL;
  if (!WorkerCtor || !BlobCtor || typeof urls?.createObjectURL !== "function") return null;
  if (workerUrl === null) return null;
  try {
    if (workerUrl === undefined) {
      const source = `const build = ${buildPathTraceBvhBuffers.toString()};
self.onmessage = (event) => {
  const { id, positions, materialIds } = event.data;
  try {
    const bvh = build(positions, materialIds, 4);
    self.postMessage({ id, bvh }, [bvh.nodeBuffer.buffer, bvh.nodeLinks.buffer, bvh.triangleBuffer.buffer, bvh.triIndices.buffer]);
  } catch (error) { self.postMessage({ id, error: String(error && error.message || error) }); }
};`;
      workerUrl = urls.createObjectURL(new BlobCtor([source], { type: "text/javascript" }));
    }
    return new WorkerCtor(workerUrl);
  } catch {
    workerUrl = null;
    return null;
  }
}

/** Where the last build ran: `"worker"` off the main thread, or `"main-thread"` when no worker could start. */
export type SceneBvhBuildSite = "worker" | "main-thread";

/**
 * Build a BVH off the main thread. Resolves with the buffers and where they were built. The inputs are copied
 * before transfer, so the caller keeps its arrays.
 */
export function buildSceneBvhAsync(positions: Float32Array, materialIds: Uint32Array): Promise<{ readonly bvh: SceneBvh; readonly site: SceneBvhBuildSite }> {
  const worker = createBvhWorker();
  if (!worker) return Promise.resolve({ bvh: buildSceneBvh(positions, materialIds), site: "main-thread" });
  return new Promise((resolve, reject) => {
    const copyPositions = positions.slice(), copyIds = materialIds.slice();
    const done = () => { try { worker.terminate(); } catch { /* already gone */ } };
    worker.onmessage = (event: MessageEvent<{ readonly bvh?: SceneBvh; readonly error?: string }>) => {
      done();
      if (event.data.bvh) { resolve({ bvh: event.data.bvh, site: "worker" }); return; }
      // The worker could not run the builder (for example a bundler-injected helper missing from its source): build
      // here instead and stop using workers for this page.
      workerUrl = null;
      try { resolve({ bvh: buildSceneBvh(positions, materialIds), site: "main-thread" }); } catch (error) { reject(error); }
    };
    worker.onerror = () => {
      done();
      // A worker that cannot evaluate (CSP, unsupported) falls back to building here.
      workerUrl = null;
      try { resolve({ bvh: buildSceneBvh(positions, materialIds), site: "main-thread" }); } catch (error) { reject(error); }
    };
    worker.postMessage({ id: 1, positions: copyPositions, materialIds: copyIds }, [copyPositions.buffer, copyIds.buffer]);
  });
}

/**
 * Refit `bvh` in place to new triangle positions with the same triangle order (`positions` indexed by source
 * triangle): rewrite every triangle slot (vertex, edges, normal) and recompute node bounds bottom-up. Children are
 * always stored after their parent, so one reverse pass over the nodes suffices.
 */
export function refitSceneBvh(bvh: SceneBvh, positions: Float32Array): void {
  const tb = bvh.triangleBuffer, nb = bvh.nodeBuffer, links = bvh.nodeLinks, ids = bvh.triIndices;
  for (let slot = 0; slot < bvh.triangleCount; slot += 1) {
    const p = ids[slot]! * 9, o = slot * 16;
    const v0x = positions[p]!, v0y = positions[p + 1]!, v0z = positions[p + 2]!;
    const e1x = positions[p + 3]! - v0x, e1y = positions[p + 4]! - v0y, e1z = positions[p + 5]! - v0z;
    const e2x = positions[p + 6]! - v0x, e2y = positions[p + 7]! - v0y, e2z = positions[p + 8]! - v0z;
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    tb[o] = v0x; tb[o + 1] = v0y; tb[o + 2] = v0z;
    tb[o + 4] = e1x; tb[o + 5] = e1y; tb[o + 6] = e1z;
    tb[o + 8] = e2x; tb[o + 9] = e2y; tb[o + 10] = e2z;
    tb[o + 12] = nx; tb[o + 13] = ny; tb[o + 14] = nz;
  }
  for (let node = bvh.nodeCount - 1; node >= 0; node -= 1) {
    const o = node * 8;
    const first = links[node * 2]!, count = links[node * 2 + 1]!;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    if (count > 0) {
      for (let slot = first; slot < first + count; slot += 1) {
        const t = slot * 16;
        for (let k = 0; k < 3; k += 1) {
          const x = tb[t]! + (k === 1 ? tb[t + 4]! : k === 2 ? tb[t + 8]! : 0);
          const y = tb[t + 1]! + (k === 1 ? tb[t + 5]! : k === 2 ? tb[t + 9]! : 0);
          const z = tb[t + 2]! + (k === 1 ? tb[t + 6]! : k === 2 ? tb[t + 10]! : 0);
          if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
          if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
        }
      }
    } else {
      for (const child of [first, first + 1]) {
        const c = child * 8;
        minX = Math.min(minX, nb[c]!); minY = Math.min(minY, nb[c + 1]!); minZ = Math.min(minZ, nb[c + 2]!);
        maxX = Math.max(maxX, nb[c + 4]!); maxY = Math.max(maxY, nb[c + 5]!); maxZ = Math.max(maxZ, nb[c + 6]!);
      }
    }
    nb[o] = minX; nb[o + 1] = minY; nb[o + 2] = minZ; nb[o + 4] = maxX; nb[o + 5] = maxY; nb[o + 6] = maxZ;
  }
}
