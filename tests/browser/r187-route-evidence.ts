/**
 * Replay the route receipts from one or more Playwright output trees.
 * pnpm exec tsx tests/browser/r187-route-evidence.ts <candidate-sha> <artifacts-root> [...]
 * Require complete installed-scope runs. Smoke runs and workspace observations are useful diagnostics only.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { discoverRoutes, growthIssues, hardwareIssues, physicalCells, type DeviceRecord, type RouteEntry, type RouteRoster } from "./r187-route-roster";
import { checkSurfaceOpacity, changedState, motion, type Snapshot } from "./r187-route-observation";
import { analyzePng } from "./showcase-visual-quality";

interface Cycle {
  cycle: number;
  url: string;
  autoplay: boolean;
  closed: boolean;
  links?: string[];
  device: DeviceRecord & {
    webgl2?: { source: string };
    webgpu: { available: boolean; fallback?: boolean; reason?: string };
  };
  ready: { opaqueSurface?: boolean; backend: string; startup?: { phase: string }; marker?: string; dataset?: string; drawCalls: number };
  initial: { sha256: string };
  idle: { sha256: string };
  active: { sha256: string };
  first: Snapshot;
  idleState: Snapshot;
  activeState: Snapshot;
  postWarmup: Snapshot[];
  input: string;
  rafIntervalsMs: number[];
  teardown: { disposed: number; bodyMarker: string | null; routeMarker: boolean; remaining: number; newApps: number;
    native: { created: Record<string, number>; live: Record<string, number> } };
}
export interface RouteReceipt {
  schema: string;
  candidate: string;
  rosterSha256: string;
  cell: string;
  backend: string;
  route: RouteEntry;
  runs: Cycle[];
  status: string;
  errors: string[];
  scope: string;
  soak: boolean;
}

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

function verifyReceipt(record: RouteReceipt, roster: RouteRoster, read: (name: string) => Buffer): void {
  const { cell, backend, route } = record;
  if (record.status !== "pass" || record.scope !== "installed" || record.errors.length !== 0 || record.soak !== true || record.runs.length !== 5) {
    throw new Error("incomplete or non-candidate lifecycle");
  }
  for (const [index, run] of record.runs.entries()) {
    const url = new URL(run.url);
    if (run.cycle !== index || run.closed !== true || url.pathname !== route.source) throw new Error("cycle or route mismatch");
    if (route.kind === "index") {
      const expected = roster.routes.filter((r) => r.kind === "game").map((r) => r.canonical).sort();
      if (JSON.stringify(run.links?.slice().sort()) !== JSON.stringify(expected)) throw new Error("incomplete game links");
      continue;
    }
    const device = run.device;
    if (device.cell !== cell || hardwareIssues(device).length > 0) throw new Error("invalid hardware observation");
    if (backend === "webgpu" && (!device.webgpu.available || device.webgpu.fallback === true)) throw new Error("WebGPU adapter absent or fallback");
    if (backend === "webgl2" && device.webgl2?.source !== "surface") throw new Error("unobserved WebGL context");
    const readImage = (suffix: string, digest: string) => {
      const bytes = read(`cycle-${index}-${suffix}.png`);
      if (hash(bytes) !== digest) throw new Error("image hash mismatch");
      const stats = analyzePng(bytes);
      checkSurfaceOpacity(run.ready.opaqueSurface === true, stats.opaqueRatio);
      if (stats.width < 64 || stats.height < 64 || stats.lumaMean < 2 || stats.lumaVariance < 4 || stats.uniqueColorBuckets < 8) throw new Error("blank pixels");
      return bytes;
    };
    const first = readImage("first", run.initial.sha256);
    if (!(run.ready.drawCalls > 0)) throw new Error("no draw submissions");
    if (route.kind === "lookdev") {
      if (index !== 0 && run.initial.sha256 === record.runs[index - 1]!.initial.sha256) throw new Error("camera change had no effect");
      continue;
    }
    if (run.ready.dataset !== "true" || run.ready.marker !== "ready" || !run.ready.backend.toLowerCase().includes(backend)) throw new Error("missing backend or readiness");
    if (route.source === "/apps/showcase-bunker-zero/" && run.ready.startup?.phase !== "ready") throw new Error("incomplete bunker startup");
    const t = run.teardown;
    if (!t.disposed || t.bodyMarker !== null || t.routeMarker !== false || t.remaining !== 0 || t.newApps !== 0 ||
        !Object.values(t.native.created).some((n) => n > 0) || !Object.values(t.native.live).length || Object.values(t.native.live).some((n) => n !== 0)) throw new Error("incomplete disposal");
    if (route.kind === "rig") continue;
    if (route.kind === "court") {
      readImage("grass", run.active.sha256);
      if (run.active.sha256 === run.initial.sha256) throw new Error("static court");
      continue;
    }
    const idle = readImage("idle", run.idle.sha256);
    const active = readImage("active", run.active.sha256);
    const tiles = motion(idle, active);
    const autoplay = (route.kind === "game" || route.kind === "example") && index % 2 === 1;
    if (autoplay !== run.autoplay || autoplay !== (url.searchParams.get("autoplay") === "1")) throw new Error("missing replay");
    if (autoplay) {
      if (!run.activeState.frames.some((frame, i) => frame !== null && frame > (run.idleState.frames[i] ?? 0)) ||
          tiles.filter((tile) => tile.changedRatio >= 0.001).length < 2) throw new Error("no gameplay motion");
    } else {
      const ambient = motion(first, idle);
      if (!run.input || (!changedState(run.first, run.idleState, run.activeState).length &&
          !tiles.some((tile, i) => tile.strongChangedRatio > ambient[i]!.strongChangedRatio * 2 + 0.005))) throw new Error("no input response");
    }
    if (run.rafIntervalsMs.length !== 30 || !run.rafIntervalsMs.every((n) => Number.isFinite(n) && n > 0)) throw new Error("missing frame intervals");
    if (run.postWarmup.length !== 12 || !run.postWarmup.every((s, i, series) => Number.isFinite(s.atMs) &&
        (i === 0 || s.atMs - series[i - 1]!.atMs >= 4_900)) || growthIssues(run.postWarmup.map((s) => s.memory)).length) throw new Error("invalid soak");
  }
}

/** Device/browser XR sessions are verified separately by WP16. An ordinary page never proves headset acceptance. */
export function routeEvidenceIssues(candidate: string, roster: RouteRoster, observations: Iterable<{ record: RouteReceipt; read: (name: string) => Buffer }>) {
  const issues: string[] = [];
  const expected = new Map(roster.routes.map((route) => [route.source, route]));
  const rosterHash = hash(JSON.stringify(roster));
  if (!/^[a-f0-9]{40}$/.test(candidate)) issues.push("missing full candidate SHA");
  if (roster.removed.length || expected.size !== roster.routes.length || !expected.size) issues.push("stale route inventory");
  const verified = new Map<string, RouteReceipt>();
  for (const { record, read } of observations) {
    const id = `${record.cell}:${record.backend}:${record.route.source}`;
    const route = expected.get(record.route.source);
    if (record.schema !== "aura3d.r187.route/1" || record.candidate !== candidate || record.rosterSha256 !== rosterHash ||
        !route || route.canonical !== record.route.canonical || route.kind !== record.route.kind ||
        !physicalCells.some((cell) => cell === record.cell) || !["webgl2", "webgpu"].includes(record.backend)) {
      issues.push(`${id}: identity mismatch`);
      continue;
    }
    if (verified.has(id)) { issues.push(`${id}: duplicate result`); continue; }
    try {
      verifyReceipt(record, roster, read);
      verified.set(id, record);
    } catch (error) { issues.push(`${id}: ${String(error)}`); }
  }
  for (const cell of physicalCells) {
    if (cell === "xr-headset") continue;
    for (const route of roster.routes) {
      const gl = verified.get(`${cell}:webgl2:${route.source}`);
      if (!gl) { issues.push(`${cell}:webgl2:${route.source}: absent`); continue; }
      if (route.kind === "index" || route.kind === "lookdev") continue;
      const supported = gl.runs.some((run) => run.device.webgpu.available);
      if (supported && !verified.has(`${cell}:webgpu:${route.source}`)) issues.push(`${cell}:webgpu:${route.source}: absent`);
      if (!supported && gl.runs.some((run) => !run.device.webgpu.reason?.trim())) issues.push(`${cell}:${route.source}: missing WebGPU capability probe`);
    }
  }
  return issues;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [candidate = "", ...roots] = process.argv.slice(2);
  function* files(root: string): Generator<{ record: RouteReceipt; read: (name: string) => Buffer }> {
    for (const file of readdirSync(root, { withFileTypes: true })) {
      if (file.isDirectory()) yield* files(join(root, file.name));
      else if (file.isFile() && file.name === "route-lifecycle.json") yield {
        record: JSON.parse(readFileSync(join(root, file.name), "utf8")) as RouteReceipt,
        read: (name) => readFileSync(join(root, name))
      };
    }
  }
  const issues = routeEvidenceIssues(candidate, discoverRoutes(process.cwd()), roots.flatMap((root) => [...files(root)]));
  console.log(JSON.stringify({ candidate, issues, status: issues.length ? "incomplete" : "pass" }));
  if (issues.length) process.exitCode = 1;
}
