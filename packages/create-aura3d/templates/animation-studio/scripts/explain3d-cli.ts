/**
 * explain3d-cli.ts — `scene explain3d <add|list|remove>`: author 3D-native explainer beats
 * (`doc.explainer3d`) on the working document with full undo history.
 *
 *   explain3d add --kind globe-arcs --id routes --start 2 --end 7 --params '{"planet":"earth","arcs":[...]}'
 *                 [--anchor 0,1.2,-3] [--seed 7] [--json]
 *   explain3d add --kind data-columns --id growth --start 8 --end 12 --params @beats/growth.json
 *   explain3d list [--json]
 *   explain3d remove --id routes [--json]
 *
 * Validation: `validateExplainer3DBeat` (params, typed asset keys from src/aura-assets.ts when
 * importable, physics backend availability for chain-reaction) + `validateExplainerMotionFields`
 * (window inside the episode, no overlapping same-kind beats) + the document shape check.
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  EXPLAINER_3D_KINDS,
  validateExplainerMotionFields,
  type Explainer3DBeat,
  type Explainer3DKind,
  type Explainer3DParams,
  type Vec3
} from "../src/episode-document.js";
import { PHYSICS_BACKEND_INSTALL_COMMAND, type Explainer3DValidationContext } from "../src/explainer3d/types.js";
import { validateExplainer3DBeat } from "../src/explainer3d/validate.js";
import { argFlag, argOpt, argPositionals, editWorkingDoc, loadWorkingDoc, readJsonArg, TEMPLATE_DIR } from "./lib/doc-store.js";

const USAGE = [
  "usage: explain3d add --kind <kind> --id <id> --start <sec> --end <sec> --params <json|@file> [--anchor x,y,z] [--seed n] [--json]",
  "       explain3d list [--json]",
  "       explain3d remove --id <id> [--json]",
  `kinds: ${EXPLAINER_3D_KINDS.join(", ")}`
].join("\n");

/** Typed asset keys from src/aura-assets.ts, or `undefined` when the module cannot be loaded here. */
export async function loadAssetKeys(): Promise<Set<string> | undefined> {
  const file = resolve(TEMPLATE_DIR, "src", "aura-assets.ts");
  if (!existsSync(file)) return undefined;
  try {
    const mod = (await import(pathToFileURL(file).href)) as { readonly assets?: Record<string, unknown> };
    return mod.assets ? new Set(Object.keys(mod.assets)) : undefined;
  } catch {
    return undefined;
  }
}

/** True when the Rapier backend (`@dimforge/rapier3d-compat`) resolves from the template or the engine. */
export function detectPhysicsBackend(): boolean {
  const bases = [resolve(TEMPLATE_DIR, "package.json")];
  for (const pkg of ["@aura3d/engine/package.json", "@aura3d/physics-rapier/package.json"]) {
    for (const from of [...bases]) {
      try {
        bases.push(createRequire(from).resolve(pkg));
      } catch {
        // not installed from this base
      }
    }
  }
  for (const from of bases) {
    try {
      createRequire(from).resolve("@dimforge/rapier3d-compat");
      return true;
    } catch {
      // try the next base
    }
  }
  return false;
}

function parseNumber(raw: string | undefined, name: string): number {
  const v = raw === undefined ? Number.NaN : Number(raw);
  if (!Number.isFinite(v)) throw new Error(`--${name} must be a number`);
  return v;
}

function parseAnchor(raw: string | undefined): Vec3 | undefined {
  if (raw === undefined) return undefined;
  const parts = raw.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 3 || !parts.every(Number.isFinite)) throw new Error("--anchor must be x,y,z (three numbers)");
  return [parts[0]!, parts[1]!, parts[2]!];
}

function pad(s: string, n: number): string {
  return s.length >= n ? `${s.slice(0, n - 1)}…` : s.padEnd(n);
}

function summarize(beat: Explainer3DBeat): string {
  const p = beat.params;
  switch (p.kind) {
    case "globe-arcs":
      return `${p.planet}, ${p.arcs.length} arc(s), ${(p.pins ?? []).length} pin(s)`;
    case "data-columns":
      return `${p.dataset.length}×${p.dataset.reduce((m, r) => Math.max(m, r.length), 0)} ${p.theme ?? "dark-analytics"}`;
    case "cutaway":
      return `${p.assetKey} ${p.plane.fromOffset}→${p.plane.toOffset}`;
    case "exploded-view":
      return `${p.assetKey} ${(p.partOrder ?? []).length} part(s) spread ${p.maxSpread}`;
    case "scale-stack":
      return `${p.count} × ${p.unitAssetKey ?? "box"} ${p.layout}`;
    case "chain-reaction":
      return `${p.pieces} pieces ${p.path} @${p.triggerAtSec}s`;
    case "monument-type":
      return `"${p.text}" ${p.material ?? "concrete"}`;
    case "label-leaders":
      return `${p.anchors.length} anchor(s)`;
    case "terrain-route":
      return `${p.route.length} pts${p.demTile ? " DEM" : " procedural"}${p.flyover ? " flyover" : ""}`;
  }
}

function printTable(beats: readonly Explainer3DBeat[]): void {
  if (beats.length === 0) {
    console.log("no explainer3d beats. Add one: explain3d add --kind <kind> --id <id> --start <s> --end <s> --params <json>");
    return;
  }
  console.log(`${pad("ID", 18)} ${pad("KIND", 15)} ${pad("START", 7)} ${pad("END", 7)} SUMMARY`);
  for (const b of beats) {
    console.log(`${pad(b.id, 18)} ${pad(b.kind, 15)} ${pad(b.startSec.toFixed(2), 7)} ${pad(b.endSec.toFixed(2), 7)} ${summarize(b)}`);
  }
}

async function validationContext(kind: Explainer3DKind): Promise<Explainer3DValidationContext> {
  return {
    ...(await loadAssetKeys().then((keys) => (keys ? { assetKeys: keys } : {}))),
    ...(kind === "chain-reaction" ? { physicsAvailable: detectPhysicsBackend() } : {})
  };
}

/** Entry point for `scene explain3d …`. Returns the process exit code. */
export async function runExplain3dVerb(argv: readonly string[]): Promise<number> {
  const [verb] = argPositionals(argv);
  const json = argFlag(argv, "json");
  try {
    if (verb === "list") {
      const beats = loadWorkingDoc().explainer3d ?? [];
      if (json) console.log(JSON.stringify(beats, null, 2));
      else printTable(beats);
      return 0;
    }
    if (verb === "remove") {
      const id = argOpt(argv, "id");
      if (!id) throw new Error("remove needs --id <id>");
      let removed: Explainer3DBeat | undefined;
      editWorkingDoc((doc) => {
        removed = (doc.explainer3d ?? []).find((b) => b.id === id);
        if (!removed) throw new Error(`no explainer3d beat "${id}" (see: explain3d list)`);
        const rest = (doc.explainer3d ?? []).filter((b) => b.id !== id);
        const { explainer3d: _drop, ...without } = doc;
        return rest.length > 0 ? { ...doc, explainer3d: rest } : without;
      });
      if (json) console.log(JSON.stringify(removed, null, 2));
      else console.log(`removed explainer3d ${id} (undo: animation-scene undo)`);
      return 0;
    }
    if (verb === "add") {
      const kind = argOpt(argv, "kind") as Explainer3DKind | undefined;
      if (!kind || !(EXPLAINER_3D_KINDS as readonly string[]).includes(kind)) throw new Error(`--kind must be one of ${EXPLAINER_3D_KINDS.join(", ")}`);
      const id = argOpt(argv, "id");
      if (!id) throw new Error("add needs --id <id>");
      const rawParams = argOpt(argv, "params");
      if (!rawParams) throw new Error("add needs --params <json|@file>");
      const parsed = readJsonArg<Record<string, unknown>>(rawParams);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("--params must be a JSON object");
      if (parsed.kind !== undefined && parsed.kind !== kind) throw new Error(`--params kind "${String(parsed.kind)}" contradicts --kind ${kind}`);
      const anchor = parseAnchor(argOpt(argv, "anchor"));
      const seedRaw = argOpt(argv, "seed");
      const beat: Explainer3DBeat = {
        id,
        kind,
        startSec: parseNumber(argOpt(argv, "start"), "start"),
        endSec: parseNumber(argOpt(argv, "end"), "end"),
        ...(anchor ? { anchor } : {}),
        ...(seedRaw !== undefined ? { seed: parseNumber(seedRaw, "seed") } : {}),
        params: { ...parsed, kind } as Explainer3DParams
      };
      const beatErrors = validateExplainer3DBeat(beat, await validationContext(kind));
      if (beatErrors.length > 0) throw new Error(`REJECTED — invalid beat:\n - ${beatErrors.join("\n - ")}`);
      editWorkingDoc((doc) => {
        if ((doc.explainer3d ?? []).some((b) => b.id === id)) throw new Error(`explainer3d "${id}" already exists (explain3d remove --id ${id} first)`);
        const next = { ...doc, explainer3d: [...(doc.explainer3d ?? []), beat] };
        const docErrors = validateExplainerMotionFields(next).filter((e) => e.startsWith("explainer3d"));
        if (docErrors.length > 0) throw new Error(`REJECTED — edit would break the scene:\n - ${docErrors.join("\n - ")}`);
        return next;
      });
      if (json) console.log(JSON.stringify(beat, null, 2));
      else console.log(`added explainer3d ${id} (${kind}, ${beat.startSec}–${beat.endSec}s): ${summarize(beat)}`);
      return 0;
    }
    if (verb === undefined || verb === "help") {
      console.log(USAGE);
      return verb === undefined ? 1 : 0;
    }
    throw new Error(`unknown explain3d verb "${verb}"`);
  } catch (error) {
    const message = (error as Error).message;
    console.error(`explain3d: ${message}`);
    if (message.includes(PHYSICS_BACKEND_INSTALL_COMMAND)) console.error(`fix: ${PHYSICS_BACKEND_INSTALL_COMMAND}`);
    else if (!message.includes("\n")) console.error(USAGE.split("\n")[0]);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runExplain3dVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
