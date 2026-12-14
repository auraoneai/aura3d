import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface GameRoute { appFolder: string; url: string }
export interface RouteBaseline { revision: string; games: Record<string, string>; other: string[] }
export type RouteKind = "game" | "example" | "application" | "index" | "lookdev" | "rig" | "court";
export interface RouteEntry {
  source: string;
  canonical: string;
  kind: RouteKind;
}
export interface RouteRoster {
  baseline: string;
  routes: RouteEntry[];
  added: string[];
  removed: string[];
  renamed: { source: string; before: string; after: string }[];
}

const sourceOf = (id: string) => `/apps/${id}/`;

/** The catalog maps aliases, but the physical HTML inventory determines coverage, including nested harnesses. */
export function reconcileRoutes(entries: string[], games: GameRoute[], baseline: RouteBaseline): RouteRoster {
  const sources = new Set(entries);
  if (!sources.size || sources.size !== entries.length) throw new Error("Empty or duplicate route entry");
  const aliases = new Map<string, string>();
  const urls = new Set<string>();
  for (const game of games) {
    const source = sourceOf(game.appFolder);
    if (!/^\/apps\/[a-z0-9-]+\/$/.test(game.url) || !sources.has(source)) throw new Error(`Missing game entry or invalid URL for ${source}`);
    if (aliases.has(source) || urls.has(game.url) || (game.url !== source && sources.has(game.url))) {
      throw new Error(`Duplicate or shadowed game route ${game.url}`);
    }
    aliases.set(source, game.url);
    urls.add(game.url);
  }
  const pinned = Object.keys(baseline.games).map(sourceOf);
  const routes = entries.slice().sort().map((source): RouteEntry => {
    const kind = aliases.has(source) ? "game" : source === "/apps/showcase-index/" ? "index"
      : source === "/apps/asset-lookdev/" ? "lookdev" : source === "/examples/aura-slam/view/rigparity/" ? "rig"
      : source === "/examples/aura-slam/view/harness.html" ? "court"
      : source.startsWith("/examples/") ? "example" : "application";
    return { source, kind, canonical: aliases.get(source) ?? source };
  });
  const added = entries.filter((source) => !pinned.includes(source) && !baseline.other.includes(source)).sort();
  const removed = [...pinned.filter((source) => !aliases.has(source)), ...baseline.other.filter((source) => !sources.has(source))];
  const renamed = Object.entries(baseline.games).flatMap(([id, before]) => {
    const source = sourceOf(id);
    const after = aliases.get(source);
    return after && after !== before ? [{ source, before, after }] : [];
  });
  return { baseline: baseline.revision, routes, added, removed, renamed };
}

export function discoverRoutes(root: string): RouteRoster {
  const baseline = JSON.parse(readFileSync(join(root, "tests/browser/r187-route-baseline.json"), "utf8")) as RouteBaseline;
  const catalog = JSON.parse(readFileSync(join(root, "tools/site/games.catalog.json"), "utf8")) as { games: GameRoute[] };
  const entries: string[] = [];
  function visit(folder: string): void {
    for (const file of readdirSync(join(root, folder), { withFileTypes: true })) {
      if (file.name.startsWith(".") || ["node_modules", "dist", "public", "assets", "coverage", "tests", "aura-evidence"].includes(file.name)) continue;
      if (file.isDirectory()) visit(`${folder}/${file.name}`);
      else if (file.name === "index.html") entries.push(`/${folder}/`);
      else if (file.name.endsWith(".html")) entries.push(`/${folder}/${file.name}`);
    }
  }
  visit("apps");
  visit("examples");
  return reconcileRoutes(entries, catalog.games, baseline);
}

export const physicalCells = ["apple-silicon", "windows-integrated", "windows-discrete", "android-adreno", "android-mali", "iphone-safari", "ipad-safari", "xr-headset"] as const;

export interface DeviceRecord {
  cell: string;
  device: string;
  os: string;
  driver: string;
  thermalState: string;
  renderer: string;
  ua: string;
  software: boolean;
  browserVersion: string;
}

export function hardwareIssues(device: DeviceRecord): string[] {
  const issues: string[] = [];
  if (!physicalCells.some((cell) => cell === device.cell)) issues.push("unknown device cell");
  for (const [name, value] of Object.entries(device)) {
    if (typeof value === "string" && (!value.trim() || /^(?:unknown|unavailable|n\/a)$/i.test(value.trim()))) issues.push(`missing ${name}`);
  }
  if (device.software || /swiftshader|llvmpipe|lavapipe|softpipe|software|microsoft basic render|emulator|subzero/i.test(device.renderer)) issues.push("software renderer");
  const signatures: Record<string, RegExp> = {
    "apple-silicon": /Apple[\s()]+M\d/i, "windows-integrated": /Intel|Radeon.*Graphics|AMD.*APU/i,
    "windows-discrete": /NVIDIA|Radeon|Arc /i, "android-adreno": /Adreno/i, "android-mali": /Mali/i
  };
  const pattern = signatures[device.cell];
  if (pattern && !pattern.test(device.renderer)) issues.push("renderer does not match device cell");
  if (device.cell.startsWith("windows-") && !/Windows/i.test(device.ua)) issues.push("Windows browser required");
  if (device.cell.startsWith("android-") && !/Android/i.test(device.ua)) issues.push("Android browser required");
  if (device.cell.endsWith("-safari") && (!/Version\/.*Safari/i.test(device.ua) ||
      !(device.cell === "iphone-safari" ? /iPhone/i : /iPad|Macintosh/i).test(device.ua))) issues.push("Safari device mismatch");
  return issues;
}

export type MemorySample = Record<string, number>;
/** Live renderer counters only. JS heap is neither GPU residency nor a substitute for disposal. */
export function growthIssues(samples: MemorySample[]): string[] {
  if (samples.length < 4) return ["insufficient post-warmup samples"];
  const keys = new Set(samples.flatMap((s) => Object.keys(s)));
  if (!keys.size) return ["missing live resource counters"];
  const issues: string[] = [];
  for (const key of keys) {
    const values = samples.map((s) => s[key]);
    if (values.some((n) => n === undefined || !Number.isFinite(n) || n < 0)) issues.push(`invalid series ${key}`);
    else if (values.every((n, i) => !i || n! >= values[i - 1]!) && values.at(-1)! > values[0]!) issues.push(`monotonic growth ${key}`);
  }
  return issues;
}
