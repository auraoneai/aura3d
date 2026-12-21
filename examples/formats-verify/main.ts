/**
 * Real-GPU verification route for asset formats and format-adjacent renderer paths (AUDIT rows 38-41).
 *   ?case=<id>&backend=webgl2|webgpu   (default webgl2; renderer never falls back)
 * Case ids are routed by prefix to a lazily imported module in ./cases/. Each module loads its fixture from
 * `./fixtures/<format>/` through public engine APIs and typed asset refs with SHA-256 digests.
 * Sets `data-aura3d-ready="true"` on <body> after the first frame that follows `app.ready()` (or the case's own
 * `ready` promise), `"error"` on failure, and exposes `window.__v` (status) and `window.__diag()` (case evidence).
 */
import type { FormatsVerifyMount, FormatsVerifyMounted } from "./cases/types";

const q = new URLSearchParams(location.search);
const which = q.get("case") ?? "gltf-skinned-texcoord-unlit";
const backend = q.get("backend") === "webgpu" ? "webgpu" : "webgl2";
const w = window as unknown as Record<string, unknown>;
w.__v = { status: "boot", case: which, backend };

const CASES: readonly (readonly [string, () => Promise<{ mount: FormatsVerifyMount }>])[] = [
  ["gltf-", () => import("./cases/gltf")],
  ["fbx", () => import("./cases/fbx")],
  ["exr", () => import("./cases/exr")],
  ["pvr", () => import("./cases/pvr")],
  ["nrrd", () => import("./cases/nrrd")],
  ["vox", () => import("./cases/vox")],
  ["obj", () => import("./cases/obj")],
  ["usdc", () => import("./cases/usdc")],
  ["rhino", () => import("./cases/rhino")],
  ["3dm", () => import("./cases/rhino")],
  ["oit", () => import("./cases/oit")],
  ["worker", () => import("./cases/worker")]
];

const fail = (stage: string, e: unknown): void => {
  w.__v = { ...(w.__v as object), status: stage, error: String((e as Error)?.stack ?? e) };
  document.body.setAttribute("data-aura3d-ready", "error");
};

async function main(): Promise<void> {
  const t0 = performance.now();
  const entry = CASES.find(([prefix]) => which.startsWith(prefix));
  if (!entry) throw new Error(`unknown case ${which}`);
  const canvas = document.querySelector<HTMLCanvasElement>("#app")!;
  const mounted: FormatsVerifyMounted = await (await entry[1]()).mount(canvas, backend, q);
  w.__app = mounted.app;
  let frames = 0;
  w.__diag = () => ({ case: which, backend, frames, ...((mounted.diag?.() as object | undefined) ?? {}) });
  const markReady = (): void => {
    w.__v = { ...(w.__v as object), status: "ready", readyMs: Math.round(performance.now() - t0) };
    document.body.setAttribute("data-aura3d-ready", "true");
  };
  if (mounted.ready) {
    await mounted.ready;
    markReady();
    return;
  }
  const app = mounted.app as { ready(): Promise<void>; onFrame(cb: () => void): void };
  let ready = false;
  app.onFrame(() => {
    frames++;
    if (ready && document.body.getAttribute("data-aura3d-ready") !== "true") markReady();
  });
  await app.ready();
  ready = true;
}

main().catch((e: unknown) => fail("error", e));
