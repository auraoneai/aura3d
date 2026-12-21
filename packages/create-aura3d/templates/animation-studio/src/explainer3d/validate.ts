/**
 * explainer3d/validate.ts — pure per-beat validation for 3D explainer beats (engine-free).
 *
 * Document-level rules (window inside the episode, overlapping same-kind beats, params.kind ==
 * kind) live in `validateExplainerMotionFields` (episode-document.ts); this module checks the
 * params of one beat, typed asset keys and physics availability.
 */
import { MONUMENT_SUPPORTED_RE } from "./math.js";
import {
  EXPLAINER_3D_KINDS,
  PHYSICS_BACKEND_INSTALL_COMMAND,
  type Explainer3DBeat,
  type Explainer3DValidationContext
} from "./types.js";

const PLANET_PRESETS = new Set(["earth", "mars", "saturn", "titan", "exoplanet"]);
const CHART_THEMES = new Set(["dark-analytics", "light-analytics", "neon-analytics"]);
const STACK_LAYOUTS = new Set(["tower", "grid", "pile"]);
const CHAIN_PATHS = new Set(["line", "arc", "spiral"]);
const MONUMENT_MATERIALS = new Set(["concrete", "brass", "marble", "neon"]);
const LEADER_SIDES = new Set(["left", "right", "auto"]);
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isVec3 = (v: unknown): v is readonly [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(isNum);
const isPositiveVec3 = (v: unknown): boolean => isVec3(v) && v.every((x) => x > 0);
const isNonZeroVec3 = (v: unknown): boolean => isVec3(v) && Math.hypot(v[0], v[1], v[2]) > 1e-9;
const isLonLat = (v: unknown): boolean =>
  Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]) && v[0] >= -180 && v[0] <= 180 && v[1] >= -90 && v[1] <= 90;
const isText = (v: unknown, max: number): boolean => typeof v === "string" && v.trim().length > 0 && v.length <= max;

/** Validate one explainer3d beat. Returns human-readable errors (empty = valid). */
export function validateExplainer3DBeat(beat: Explainer3DBeat, ctx: Explainer3DValidationContext = {}): string[] {
  const errors: string[] = [];
  const id = typeof beat?.id === "string" && beat.id.trim() ? beat.id : "(missing id)";
  const err = (msg: string): void => {
    errors.push(`explainer3d ${id}: ${msg}`);
  };
  if (!beat || typeof beat !== "object") return ["explainer3d: beat must be an object"];
  if (id === "(missing id)") err("id must be a non-empty string");
  if (!(EXPLAINER_3D_KINDS as readonly string[]).includes(beat.kind)) {
    err(`unknown kind "${String(beat.kind)}" (expected one of ${EXPLAINER_3D_KINDS.join(", ")})`);
    return errors;
  }
  if (!beat.params || typeof beat.params !== "object") {
    err("params must be an object");
    return errors;
  }
  if (beat.params.kind !== beat.kind) err(`params.kind "${String(beat.params.kind)}" must equal kind "${beat.kind}"`);
  if (!isNum(beat.startSec) || beat.startSec < 0) err("startSec must be a finite number ≥ 0");
  if (!isNum(beat.endSec) || !(beat.endSec > beat.startSec)) err("endSec must be a finite number > startSec");
  if (beat.anchor !== undefined && !isVec3(beat.anchor)) err("anchor must be a finite [x, y, z]");
  if (beat.seed !== undefined && !(Number.isInteger(beat.seed) && beat.seed >= 0)) err("seed must be a non-negative integer");
  const duration = isNum(beat.startSec) && isNum(beat.endSec) ? beat.endSec - beat.startSec : 0;

  const checkAsset = (key: unknown, field: string, required: boolean): void => {
    if (key === undefined && !required) return;
    if (typeof key !== "string" || !key.trim()) {
      err(`${field} must be a non-empty typed asset key`);
      return;
    }
    if (ctx.assetKeys && !ctx.assetKeys.has(key)) {
      err(`${field} "${key}" is not in src/aura-assets.ts — admit it first: npx @aura3d/cli@latest assets resolve "<object>" --name ${key}`);
    }
  };
  const checkColor = (c: unknown, field: string): void => {
    if (c !== undefined && !(typeof c === "string" && HEX_COLOR_RE.test(c))) err(`${field} must be a #rgb or #rrggbb color`);
  };

  const p = beat.params;
  switch (p.kind) {
    case "globe-arcs": {
      if (!PLANET_PRESETS.has(p.planet)) err(`planet must be one of ${[...PLANET_PRESETS].join(", ")}`);
      if (!Array.isArray(p.arcs) || p.arcs.length < 1 || p.arcs.length > 24) err("arcs must hold 1..24 arcs");
      (p.arcs ?? []).forEach((arc, i) => {
        if (!isLonLat(arc?.fromLonLat)) err(`arcs[${i}].fromLonLat must be [lon −180..180, lat −90..90]`);
        if (!isLonLat(arc?.toLonLat)) err(`arcs[${i}].toLonLat must be [lon −180..180, lat −90..90]`);
        if (arc?.altitude !== undefined && !(isNum(arc.altitude) && arc.altitude >= 0 && arc.altitude <= 2)) {
          err(`arcs[${i}].altitude must be 0..2 (fraction of the planet radius)`);
        }
        checkColor(arc?.color, `arcs[${i}].color`);
      });
      if (p.pins !== undefined) {
        if (!Array.isArray(p.pins) || p.pins.length > 16) err("pins must hold at most 16 pins");
        (p.pins ?? []).forEach((pin, i) => {
          if (!isLonLat(pin?.lonLat)) err(`pins[${i}].lonLat must be [lon −180..180, lat −90..90]`);
          if (!isText(pin?.label, 40)) err(`pins[${i}].label must be 1..40 characters`);
        });
      }
      if (p.cameraOrbitDeg !== undefined && !(isNum(p.cameraOrbitDeg) && Math.abs(p.cameraOrbitDeg) <= 360)) {
        err("cameraOrbitDeg must be within −360..360");
      }
      break;
    }
    case "data-columns": {
      const rows = Array.isArray(p.dataset) ? p.dataset : [];
      if (rows.length < 1 || rows.length > 8) err("dataset must have 1..8 rows (engine charts.dataBars3D grid ≤ 8)");
      const cols = rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);
      rows.forEach((r, i) => {
        if (!Array.isArray(r) || r.length < 1 || r.length > 8) err(`dataset[${i}] must have 1..8 values`);
        else if (!r.every(isNum)) err(`dataset[${i}] must contain finite numbers only`);
      });
      if (p.rowLabels !== undefined && (!Array.isArray(p.rowLabels) || p.rowLabels.length > rows.length || !p.rowLabels.every((l) => isText(l, 24)))) {
        err(`rowLabels must be ≤ ${rows.length} labels of 1..24 characters`);
      }
      if (p.colLabels !== undefined && (!Array.isArray(p.colLabels) || p.colLabels.length > cols || !p.colLabels.every((l) => isText(l, 24)))) {
        err(`colLabels must be ≤ ${cols} labels of 1..24 characters`);
      }
      if (p.theme !== undefined && !CHART_THEMES.has(p.theme)) err(`theme must be one of ${[...CHART_THEMES].join(", ")}`);
      if (p.growSec !== undefined && !(isNum(p.growSec) && p.growSec > 0 && p.growSec <= Math.max(duration, 0.1))) {
        err("growSec must be > 0 and ≤ the beat duration");
      }
      break;
    }
    case "cutaway": {
      checkAsset(p.assetKey, "assetKey", true);
      if (!p.plane || !isNonZeroVec3(p.plane.normal)) err("plane.normal must be a non-zero finite [x, y, z]");
      if (!p.plane || !isNum(p.plane.fromOffset) || !isNum(p.plane.toOffset)) err("plane.fromOffset and plane.toOffset must be finite numbers");
      else if (p.plane.fromOffset === p.plane.toOffset) err("plane.fromOffset and plane.toOffset must differ (nothing would move)");
      checkColor(p.capColor, "capColor");
      break;
    }
    case "exploded-view": {
      checkAsset(p.assetKey, "assetKey", true);
      if (!isNonZeroVec3(p.axis)) err("axis must be a non-zero finite [x, y, z]");
      if (!(isNum(p.maxSpread) && p.maxSpread > 0 && p.maxSpread <= 20)) err("maxSpread must be within (0, 20]");
      const order = p.partOrder ?? [];
      if (p.partOrder !== undefined) {
        if (!Array.isArray(p.partOrder) || !p.partOrder.every((n) => isText(n, 128))) err("partOrder must list glTF node names");
        else if (new Set(p.partOrder).size !== p.partOrder.length) err("partOrder must not repeat a part");
      }
      if (p.labels !== undefined) {
        if (!Array.isArray(p.labels) || p.labels.length > 16) err("labels must hold at most 16 entries");
        (p.labels ?? []).forEach((l, i) => {
          if (!isText(l?.part, 128)) err(`labels[${i}].part must name a glTF node`);
          if (!isText(l?.label, 40)) err(`labels[${i}].label must be 1..40 characters`);
          if (order.length > 0 && typeof l?.part === "string" && !order.includes(l.part)) err(`labels[${i}].part "${l.part}" is not in partOrder`);
        });
      }
      if (order.length === 0 && (p.labels ?? []).length === 0) {
        err("exploded-view needs partOrder (or labels) naming the model's glTF nodes — inspect with: npx @aura3d/cli@latest assets inspect <file.glb>");
      }
      break;
    }
    case "scale-stack": {
      checkAsset(p.unitAssetKey, "unitAssetKey", false);
      checkAsset(p.referenceAssetKey, "referenceAssetKey", false);
      if (!isPositiveVec3(p.unitSize)) err("unitSize must be three positive numbers");
      if (!(Number.isInteger(p.count) && p.count >= 1 && p.count <= 20000)) err("count must be an integer within 1..20000");
      if (!STACK_LAYOUTS.has(p.layout)) err(`layout must be one of ${[...STACK_LAYOUTS].join(", ")}`);
      break;
    }
    case "chain-reaction": {
      if (!(Number.isInteger(p.pieces) && p.pieces >= 2 && p.pieces <= 400)) err("pieces must be an integer within 2..400");
      if (!CHAIN_PATHS.has(p.path)) err(`path must be one of ${[...CHAIN_PATHS].join(", ")}`);
      if (!isPositiveVec3(p.pieceSize)) err("pieceSize must be three positive numbers [width, height, thickness]");
      if (!(isNum(p.spacing) && p.spacing > 0)) err("spacing must be > 0");
      else if (isPositiveVec3(p.pieceSize)) {
        if (p.spacing <= p.pieceSize[2]) err(`spacing ${p.spacing} must exceed piece thickness ${p.pieceSize[2]} (pieces would overlap)`);
        if (p.spacing >= p.pieceSize[1]) err(`spacing ${p.spacing} must be below piece height ${p.pieceSize[1]} or the chain cannot propagate`);
      }
      if (!(isNum(p.triggerAtSec) && p.triggerAtSec >= 0 && p.triggerAtSec < Math.max(duration, 0))) {
        err("triggerAtSec must be ≥ 0 and inside the beat (seconds relative to startSec)");
      }
      if (ctx.physicsAvailable === false) {
        err(`chain-reaction needs the Aura3D physics backend (Rapier), which is not installed. Install it with: ${PHYSICS_BACKEND_INSTALL_COMMAND}`);
      }
      break;
    }
    case "monument-type": {
      if (!isText(p.text, 32)) err("text must be 1..32 characters");
      else if (!MONUMENT_SUPPORTED_RE.test(p.text)) err("text may only use A–Z, 0–9, space, '.' and '-' (engine text3D extruded glyph set)");
      if (!(isNum(p.depth) && p.depth > 0 && p.depth <= 3)) err("depth must be within (0, 3]");
      if (p.material !== undefined && !MONUMENT_MATERIALS.has(p.material)) err(`material must be one of ${[...MONUMENT_MATERIALS].join(", ")}`);
      if (p.riseSec !== undefined && !(isNum(p.riseSec) && p.riseSec > 0)) err("riseSec must be > 0");
      break;
    }
    case "label-leaders": {
      if (!Array.isArray(p.anchors) || p.anchors.length < 1 || p.anchors.length > 12) err("anchors must hold 1..12 entries");
      (p.anchors ?? []).forEach((a, i) => {
        if (!isVec3(a?.worldPos)) err(`anchors[${i}].worldPos must be a finite [x, y, z]`);
        if (!isText(a?.text, 48)) err(`anchors[${i}].text must be 1..48 characters`);
        if (a?.side !== undefined && !LEADER_SIDES.has(a.side)) err(`anchors[${i}].side must be left, right or auto`);
      });
      break;
    }
    case "terrain-route": {
      if (p.demTile !== undefined && !isText(p.demTile, 2048)) err("demTile must be a non-empty URL or path");
      if (!Array.isArray(p.route) || p.route.length < 2 || p.route.length > 512) err("route must hold 2..512 points");
      (p.route ?? []).forEach((pt, i) => {
        if (!(Array.isArray(pt) && pt.length === 2 && isNum(pt[0]) && isNum(pt[1]) && pt[0] >= 0 && pt[0] <= 1 && pt[1] >= 0 && pt[1] <= 1)) {
          err(`route[${i}] must be normalized [u, v] tile coordinates within 0..1`);
        }
      });
      checkColor(p.lineColor, "lineColor");
      break;
    }
  }
  return errors;
}

/** Validate a beat list: per-beat params plus unique ids. */
export function validateExplainer3DBeats(beats: readonly Explainer3DBeat[], ctx: Explainer3DValidationContext = {}): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const beat of beats) {
    errors.push(...validateExplainer3DBeat(beat, ctx));
    if (typeof beat?.id === "string") {
      if (seen.has(beat.id)) errors.push(`explainer3d ${beat.id}: duplicate id`);
      seen.add(beat.id);
    }
  }
  return errors;
}
