/**
 * Aura3D 6.4.1 (UE5 Pillar 4) — Live Browser Viewport Studio & AST Code-Sync Inspector.
 *
 * Unified undoable command bus (`StudioCommandStack`) shared by human viewport actions & AI MCP
 * calls, non-destructive `ScenePatch` serialization, auto-reflected component inspector
 * (`buildInspectorSchema`), G-buffer LookDev debug modes (`StudioLookDevMode`), screen-space
 * constant-size Translate/Rotate/Scale gizmo math with snapping (`evaluateGizmoDrag`),
 * zero-boilerplate source stamping (`stampSourceProvenance`), and surgical minimal-diff
 * TypeScript code-sync writeback (`applyScenePatchToTypeScript`).
 *
 * Pure browser-safe TypeScript, zero top-level side effects, zero Three.js.
 */

export type StudioVec3 = readonly [number, number, number];
export type StudioCommandOrigin = "human-gizmo" | "human-inspector" | "human-spline" | "human-brush" | "agent-mcp" | "system";
export type StudioCommandKind = "transform" | "property" | "spline-knot" | "terrain-brush" | "foliage-brush" | "lookdev" | "batch";
export type StudioAtomicCommandKind = Exclude<StudioCommandKind, "batch">;
export type StudioGizmoMode = "translate" | "rotate" | "scale";
export type StudioGizmoSpace = "world" | "local";
export type StudioGizmoAxis = "x" | "y" | "z" | "xy" | "xz" | "yz" | "xyz";
export type InspectorControlType = "vec3" | "number" | "slider" | "color" | "boolean" | "string" | "enum" | "json";
export type InspectorSectionId = "transform" | "material" | "light" | "camera" | "pcg" | "general";

export const STUDIO_LOOKDEV_MODES = ["lit", "albedo", "normal", "roughness", "metalness", "ao", "depth", "wireframe"] as const;
export type StudioLookDevMode = (typeof STUDIO_LOOKDEV_MODES)[number];

export interface StudioSourceProvenance {
  readonly file: string; readonly line: number; readonly col: number; readonly callId: string; readonly callee?: string;
}
export interface StudioCommandInput {
  readonly id?: string; readonly kind: StudioAtomicCommandKind; readonly origin: StudioCommandOrigin;
  readonly label: string; readonly nodeId: string; readonly propertyPath: string;
  readonly before: unknown; readonly after: unknown; readonly provenance?: StudioSourceProvenance;
  readonly timestampMs?: number; readonly apply?: () => void; readonly revert?: () => void;
}
export interface StudioCommand extends StudioCommandInput { readonly id: string; readonly timestampMs: number; }
export interface StudioHistoryEntry {
  readonly id: string; readonly label: string; readonly origin: StudioCommandOrigin;
  readonly isTransaction: boolean; readonly commands: readonly StudioCommand[]; readonly timestampMs: number;
}
export interface StudioCommandStackOptions { readonly maxHistory?: number; readonly now?: () => number; }
export interface ScenePatchOperation {
  readonly nodeId: string; readonly propertyPath: string; readonly kind: StudioAtomicCommandKind;
  readonly origin: StudioCommandOrigin; readonly previousValue: unknown; readonly value: unknown;
  readonly provenance?: StudioSourceProvenance;
}
export interface ScenePatch {
  readonly version: 1; readonly generatedAtIso: string; readonly baseEntry?: string;
  readonly operations: readonly ScenePatchOperation[];
}
export interface ScenePatchExportOptions { readonly baseEntry?: string; readonly coalesce?: boolean; readonly generatedAtIso?: string; }
export interface StudioLookDevShaderConfig {
  readonly mode: StudioLookDevMode;
  readonly buffer: "final-lit" | "gbuffer-albedo" | "gbuffer-normal" | "gbuffer-orm" | "depth-linear" | "wireframe-overlay";
  readonly channelMask: readonly [number, number, number, number];
  readonly bypassToneMapping: boolean; readonly wireframeOverlay: boolean; readonly description: string;
}
export interface GizmoCameraState {
  readonly position: StudioVec3; readonly fovDeg: number; readonly viewportHeightPx: number; readonly targetScreenPx?: number;
}
export interface GizmoTransformState { readonly position: StudioVec3; readonly rotation: StudioVec3; readonly scale: StudioVec3; }
export interface GizmoDragInput {
  readonly mode: StudioGizmoMode; readonly axis: StudioGizmoAxis; readonly space?: StudioGizmoSpace;
  readonly initial: GizmoTransformState; readonly delta: StudioVec3;
  readonly snap?: number; readonly snapDegrees?: number; readonly uniformScale?: boolean;
  readonly minScale?: number; readonly camera?: GizmoCameraState;
}
export interface GizmoDragResult {
  readonly mode: StudioGizmoMode; readonly axis: StudioGizmoAxis; readonly space: StudioGizmoSpace;
  readonly transform: GizmoTransformState; readonly appliedDelta: StudioVec3;
  readonly snapped: boolean; readonly gizmoScreenScale?: number;
}
export interface InspectorFieldSchema {
  readonly key: string; readonly path: string; readonly label: string; readonly control: InspectorControlType;
  readonly value: unknown; readonly min?: number; readonly max?: number; readonly step?: number;
  readonly unit?: string; readonly options?: readonly string[];
}
export interface InspectorSectionSchema { readonly id: InspectorSectionId; readonly title: string; readonly fields: readonly InspectorFieldSchema[]; }
export interface StudioSceneNodeDescriptor {
  readonly id: string; readonly name?: string; readonly kind?: string;
  readonly position?: StudioVec3; readonly rotation?: StudioVec3; readonly scale?: StudioVec3; readonly visible?: boolean;
  readonly material?: Readonly<Record<string, unknown>>; readonly light?: Readonly<Record<string, unknown>>;
  readonly camera?: Readonly<Record<string, unknown>>; readonly pcg?: Readonly<Record<string, unknown>>;
  readonly splines?: Readonly<Record<string, readonly StudioVec3[]>>;
  readonly provenance?: StudioSourceProvenance; readonly __studioProvenance?: StudioSourceProvenance;
}
export interface InspectorNodeSchema {
  readonly nodeId: string; readonly name: string; readonly kind: string;
  readonly provenance?: StudioSourceProvenance; readonly sections: readonly InspectorSectionSchema[];
}
export interface StampedSourceSite {
  readonly file: string; readonly line: number; readonly col: number; readonly callId: string; readonly callee: string;
  readonly nodeId?: string; readonly callStart: number; readonly callEnd: number;
  readonly optionsStart?: number; readonly optionsEnd?: number;
}
export interface StampSourceProvenanceOptions { readonly callees?: readonly string[]; readonly injectProperty?: boolean; }
export interface StampSourceProvenanceResult { readonly file: string; readonly code: string; readonly stamps: readonly StampedSourceSite[]; }
export interface AppliedSourcePatchOp {
  readonly nodeId: string; readonly propertyPath: string; readonly line: number;
  readonly byteRange: readonly [number, number]; readonly beforeText: string; readonly afterText: string; readonly inserted: boolean;
}
export interface SkippedSourcePatchOp { readonly nodeId: string; readonly propertyPath: string; readonly reason: string; }
export interface ApplyScenePatchOptions { readonly filePath?: string; readonly callees?: readonly string[]; }
export interface ApplyScenePatchResult {
  readonly filePath: string; readonly code: string; readonly changed: boolean;
  readonly appliedOps: readonly AppliedSourcePatchOp[]; readonly skippedOps: readonly SkippedSourcePatchOp[];
  readonly unifiedDiff: string;
}
export type StudioMcpAction =
  | { readonly action: "inspect"; readonly nodeId: string }
  | { readonly action: "set-property"; readonly nodeId: string; readonly propertyPath: string; readonly value: unknown; readonly label?: string }
  | { readonly action: "gizmo-drag"; readonly nodeId: string; readonly drag: Omit<GizmoDragInput, "initial"> & { readonly initial?: GizmoTransformState } }
  | { readonly action: "set-lookdev"; readonly mode: StudioLookDevMode }
  | { readonly action: "undo" } | { readonly action: "redo" }
  | { readonly action: "export-patch"; readonly baseEntry?: string };
export interface StudioMcpActionResult { readonly ok: boolean; readonly action: StudioMcpAction["action"]; readonly data?: unknown; readonly error?: string; }
export interface ViewportStudioOptions {
  readonly baseEntry?: string; readonly maxHistory?: number; readonly initialLookDevMode?: StudioLookDevMode;
  readonly nodes?: readonly StudioSceneNodeDescriptor[]; readonly now?: () => number;
}

const LOOKDEV_SET: ReadonlySet<string> = new Set(STUDIO_LOOKDEV_MODES);
const GIZMO_MODES: ReadonlySet<string> = new Set(["translate", "rotate", "scale"]);
const GIZMO_SPACES: ReadonlySet<string> = new Set(["world", "local"]);
const GIZMO_AXES: ReadonlySet<string> = new Set(["x", "y", "z", "xy", "xz", "yz", "xyz"]);
const DEFAULT_CALLEES: readonly string[] = [
  "primitive", "primitives", "lights", "light", "camera", "material", "pcg", "terrain", "spline", "prefabs", "model", "group", "actor", "mesh"
];
const LOOKDEV_CONFIGS: Readonly<Record<StudioLookDevMode, StudioLookDevShaderConfig>> = {
  lit: { mode: "lit", buffer: "final-lit", channelMask: [1, 1, 1, 1], bypassToneMapping: false, wireframeOverlay: false, description: "Full PBR lit beauty output with tone mapping." },
  albedo: { mode: "albedo", buffer: "gbuffer-albedo", channelMask: [1, 1, 1, 0], bypassToneMapping: true, wireframeOverlay: false, description: "Unlit base-color / albedo G-buffer channel." },
  normal: { mode: "normal", buffer: "gbuffer-normal", channelMask: [1, 1, 1, 0], bypassToneMapping: true, wireframeOverlay: false, description: "World-space surface normal remapped to [0, 1]." },
  roughness: { mode: "roughness", buffer: "gbuffer-orm", channelMask: [0, 1, 0, 0], bypassToneMapping: true, wireframeOverlay: false, description: "Perceptual roughness G-buffer scalar visualization." },
  metalness: { mode: "metalness", buffer: "gbuffer-orm", channelMask: [0, 0, 1, 0], bypassToneMapping: true, wireframeOverlay: false, description: "Metallic mask G-buffer scalar visualization." },
  ao: { mode: "ao", buffer: "gbuffer-orm", channelMask: [1, 0, 0, 0], bypassToneMapping: true, wireframeOverlay: false, description: "Ambient occlusion factor from ORM buffer." },
  depth: { mode: "depth", buffer: "depth-linear", channelMask: [1, 1, 1, 0], bypassToneMapping: true, wireframeOverlay: false, description: "Linearized camera-space depth visualization." },
  wireframe: { mode: "wireframe", buffer: "wireframe-overlay", channelMask: [1, 1, 1, 1], bypassToneMapping: false, wireframeOverlay: true, description: "Shaded viewport with triangle topology wireframe overlay." }
};

function assertNonEmpty(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) throw new RangeError(`${label} must be a non-empty string.`);
  return value.trim();
}
function cleanNum(n: number): number {
  const r = Math.abs(n) < 1e-12 ? 0 : Number(n.toFixed(6));
  return Object.is(r, -0) ? 0 : r;
}
function assertVec3(vec: unknown, label: string): [number, number, number] {
  if (!Array.isArray(vec) || vec.length !== 3 || vec.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
    throw new RangeError(`${label} must be a finite 3-tuple [x, y, z].`);
  }
  return [cleanNum(vec[0]!), cleanNum(vec[1]!), cleanNum(vec[2]!)];
}
function cloneVal<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => cloneVal(v)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = cloneVal(v);
  return out as T;
}
function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  const ak = Object.keys(a as Record<string, unknown>), bk = Object.keys(b as Record<string, unknown>);
  return ak.length === bk.length && ak.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
const normSlashes = (p: string): string => p.replaceAll("\\", "/").replace(/^\.\//, "");

// 1. Unified Undoable Command Bus & ScenePatch Serialization
export class StudioCommandStack {
  private readonly maxHistory: number;
  private readonly now: () => number;
  private readonly entries: StudioHistoryEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private cursor = 0;
  private seq = 0;
  private activeTx: { id: string; label: string; origin: StudioCommandOrigin; commands: StudioCommand[] } | null = null;

  constructor(options: StudioCommandStackOptions = {}) {
    const maxHistory = options.maxHistory ?? 256;
    if (!Number.isInteger(maxHistory) || maxHistory < 1) throw new RangeError(`maxHistory must be an integer >= 1 (got ${String(maxHistory)}).`);
    this.maxHistory = maxHistory;
    this.now = options.now ?? (() => Date.now());
  }

  execute(input: StudioCommandInput): StudioCommand {
    const cmd: StudioCommand = {
      id: input.id ?? `cmd-${++this.seq}`,
      kind: input.kind, origin: input.origin,
      label: assertNonEmpty(input.label, "command.label"),
      nodeId: assertNonEmpty(input.nodeId, "command.nodeId"),
      propertyPath: assertNonEmpty(input.propertyPath, "command.propertyPath"),
      before: cloneVal(input.before), after: cloneVal(input.after),
      provenance: input.provenance ? { ...input.provenance } : undefined,
      timestampMs: input.timestampMs ?? this.now(),
      apply: input.apply, revert: input.revert
    };
    cmd.apply?.();
    if (this.activeTx) { this.activeTx.commands.push(cmd); this.emitChange(); return cmd; }
    this.pushEntry({ id: cmd.id, label: cmd.label, origin: cmd.origin, isTransaction: false, commands: [cmd], timestampMs: cmd.timestampMs });
    return cmd;
  }

  beginTransaction(label: string, origin: StudioCommandOrigin = "human-gizmo"): void {
    const clean = assertNonEmpty(label, "transaction.label");
    if (this.activeTx) throw new RangeError(`Transaction "${this.activeTx.label}" is already active.`);
    this.activeTx = { id: `tx-${++this.seq}`, label: clean, origin, commands: [] };
  }

  commitTransaction(): StudioHistoryEntry | null {
    if (!this.activeTx) throw new RangeError("No active transaction to commit.");
    const tx = this.activeTx;
    this.activeTx = null;
    if (tx.commands.length === 0) return null;
    const entry: StudioHistoryEntry = { id: tx.id, label: tx.label, origin: tx.origin, isTransaction: true, commands: [...tx.commands], timestampMs: this.now() };
    this.pushEntry(entry);
    return entry;
  }

  rollbackTransaction(): void {
    if (!this.activeTx) throw new RangeError("No active transaction to roll back.");
    const tx = this.activeTx;
    this.activeTx = null;
    for (let i = tx.commands.length - 1; i >= 0; i--) tx.commands[i]!.revert?.();
    this.emitChange();
  }

  runTransaction<T>(label: string, fn: () => T, origin: StudioCommandOrigin = "human-gizmo"): T {
    this.beginTransaction(label, origin);
    try { const out = fn(); this.commitTransaction(); return out; } catch (err) { if (this.activeTx) this.rollbackTransaction(); throw err; }
  }

  canUndo(): boolean { return this.cursor > 0 && this.activeTx === null; }
  canRedo(): boolean { return this.cursor < this.entries.length && this.activeTx === null; }
  getCursor(): number { return this.cursor; }
  getHistory(): readonly StudioHistoryEntry[] { return this.entries.slice(); }

  undo(): StudioHistoryEntry | null {
    if (this.activeTx) throw new RangeError("Cannot undo while a transaction is active.");
    if (this.cursor <= 0) return null;
    const entry = this.entries[this.cursor - 1]!;
    for (let i = entry.commands.length - 1; i >= 0; i--) entry.commands[i]!.revert?.();
    this.cursor -= 1;
    this.emitChange();
    return entry;
  }

  redo(): StudioHistoryEntry | null {
    if (this.activeTx) throw new RangeError("Cannot redo while a transaction is active.");
    if (this.cursor >= this.entries.length) return null;
    const entry = this.entries[this.cursor]!;
    for (const cmd of entry.commands) cmd.apply?.();
    this.cursor += 1;
    this.emitChange();
    return entry;
  }

  clear(): void { this.activeTx = null; this.entries.length = 0; this.cursor = 0; this.emitChange(); }
  onChange(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }

  toScenePatch(options: ScenePatchExportOptions = {}): ScenePatch {
    const coalesce = options.coalesce !== false;
    const active: StudioCommand[] = [];
    for (let i = 0; i < this.cursor; i++) for (const c of this.entries[i]!.commands) if (c.kind !== "lookdev") active.push(c);
    const operations: ScenePatchOperation[] = [];
    if (!coalesce) {
      for (const c of active) operations.push({ nodeId: c.nodeId, propertyPath: c.propertyPath, kind: c.kind, origin: c.origin, previousValue: cloneVal(c.before), value: cloneVal(c.after), provenance: c.provenance ? { ...c.provenance } : undefined });
    } else {
      const merged = new Map<string, ScenePatchOperation>();
      for (const c of active) {
        const key = `${c.nodeId}\0${c.propertyPath}`, prev = merged.get(key);
        merged.set(key, prev
          ? { ...prev, kind: c.kind, origin: c.origin, value: cloneVal(c.after), provenance: c.provenance ? { ...c.provenance } : prev.provenance }
          : { nodeId: c.nodeId, propertyPath: c.propertyPath, kind: c.kind, origin: c.origin, previousValue: cloneVal(c.before), value: cloneVal(c.after), provenance: c.provenance ? { ...c.provenance } : undefined });
      }
      for (const op of merged.values()) if (!deepEqual(op.previousValue, op.value)) operations.push(op);
    }
    return { version: 1, generatedAtIso: options.generatedAtIso ?? new Date(this.now()).toISOString(), baseEntry: options.baseEntry, operations };
  }

  private pushEntry(entry: StudioHistoryEntry): void {
    if (this.cursor < this.entries.length) this.entries.splice(this.cursor);
    this.entries.push(entry);
    if (this.entries.length > this.maxHistory) this.entries.shift();
    this.cursor = this.entries.length;
    this.emitChange();
  }
  private emitChange(): void { for (const fn of this.listeners) fn(); }
}

function validateScenePatch(value: unknown): ScenePatch {
  if (!value || typeof value !== "object") throw new RangeError("ScenePatch must be a JSON object.");
  const obj = value as Record<string, unknown>;
  if (obj.version !== 1) throw new RangeError(`Unsupported ScenePatch version: ${String(obj.version)} (expected 1).`);
  if (!Array.isArray(obj.operations)) throw new RangeError("ScenePatch.operations must be an array.");
  const operations: ScenePatchOperation[] = obj.operations.map((raw, idx) => {
    if (!raw || typeof raw !== "object") throw new RangeError(`ScenePatch.operations[${idx}] must be an object.`);
    const op = raw as Record<string, unknown>;
    let provenance: StudioSourceProvenance | undefined;
    if (op.provenance !== undefined) {
      const p = op.provenance as Record<string, unknown>;
      if (!p || typeof p !== "object" || typeof p.file !== "string" || !Number.isInteger(p.line) || (p.line as number) < 1 || !Number.isInteger(p.col) || (p.col as number) < 1 || typeof p.callId !== "string") {
        throw new RangeError(`operations[${idx}].provenance has invalid file/line/col/callId.`);
      }
      provenance = { file: p.file, line: p.line as number, col: p.col as number, callId: p.callId, callee: typeof p.callee === "string" ? p.callee : undefined };
    }
    return {
      nodeId: assertNonEmpty(op.nodeId, `operations[${idx}].nodeId`),
      propertyPath: assertNonEmpty(op.propertyPath, `operations[${idx}].propertyPath`),
      kind: (typeof op.kind === "string" ? op.kind : "property") as StudioAtomicCommandKind,
      origin: (typeof op.origin === "string" ? op.origin : "human-inspector") as StudioCommandOrigin,
      previousValue: cloneVal(op.previousValue), value: cloneVal(op.value), provenance
    };
  });
  return { version: 1, generatedAtIso: typeof obj.generatedAtIso === "string" ? obj.generatedAtIso : new Date(0).toISOString(), baseEntry: typeof obj.baseEntry === "string" ? obj.baseEntry : undefined, operations };
}

export function serializeScenePatch(patch: ScenePatch): string { validateScenePatch(patch); return `${JSON.stringify(patch, null, 2)}\n`; }
export function parseScenePatch(rawJson: string): ScenePatch {
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) throw new RangeError("ScenePatch JSON input must be a non-empty string.");
  try { return validateScenePatch(JSON.parse(rawJson)); } catch (err) {
    if (err instanceof RangeError) throw err;
    throw new RangeError(`Invalid ScenePatch JSON: ${(err as Error).message}`);
  }
}

// 2. Auto-Reflected Component Inspector, LookDev Debug Modes & Gizmo Math
export function validateLookDevMode(mode: string): StudioLookDevMode {
  if (typeof mode !== "string" || !LOOKDEV_SET.has(mode)) throw new RangeError(`Invalid StudioLookDevMode "${String(mode)}" (expected: ${STUDIO_LOOKDEV_MODES.join(", ")}).`);
  return mode as StudioLookDevMode;
}
export function getLookDevShaderConfig(mode: StudioLookDevMode): StudioLookDevShaderConfig { return LOOKDEV_CONFIGS[validateLookDevMode(mode)]; }

const SLIDER_PRESETS: Readonly<Record<string, { min: number; max: number; step: number; unit?: string }>> = {
  roughness: { min: 0, max: 1, step: 0.01 }, metalness: { min: 0, max: 1, step: 0.01 }, opacity: { min: 0, max: 1, step: 0.01 },
  clearcoat: { min: 0, max: 1, step: 0.01 }, density: { min: 0, max: 10, step: 0.05 }, intensity: { min: 0, max: 100, step: 0.1 },
  exposure: { min: -6, max: 6, step: 0.05, unit: "EV" }, fov: { min: 10, max: 140, step: 0.5, unit: "deg" },
  near: { min: 0.01, max: 100, step: 0.05, unit: "m" }, far: { min: 1, max: 100000, step: 1, unit: "m" },
  range: { min: 0.1, max: 500, step: 0.5, unit: "m" }, slopeMaxDeg: { min: 0, max: 90, step: 1, unit: "deg" }, ior: { min: 1, max: 2.5, step: 0.01 }
};

function inferField(prefix: string, key: string, value: unknown): InspectorFieldSchema {
  const path = prefix ? `${prefix}.${key}` : key;
  const label = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());
  if (Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n))) {
    return { key, path, label, control: "vec3", value: [...value], step: key === "rotation" ? 0.01 : 0.05 };
  }
  if (typeof value === "boolean") return { key, path, label, control: "boolean", value };
  if ((typeof value === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value)) || key.toLowerCase().includes("color") || key === "emissive") {
    return { key, path, label, control: "color", value };
  }
  if (typeof value === "number") {
    const preset = SLIDER_PRESETS[key];
    return preset ? { key, path, label, control: "slider", value, ...preset } : { key, path, label, control: "number", value, step: 0.1 };
  }
  if (typeof value === "string") {
    if (key === "type" && prefix === "light") return { key, path, label, control: "enum", value, options: ["directional", "point", "spot", "area", "hemisphere"] };
    if (key === "biome" && prefix === "pcg") return { key, path, label, control: "enum", value, options: ["temperate", "alpine", "coastal", "desert", "urban"] };
    return { key, path, label, control: "string", value };
  }
  return { key, path, label, control: "json", value: cloneVal(value) };
}

export function buildInspectorSchema(node: StudioSceneNodeDescriptor): InspectorNodeSchema {
  if (!node || typeof node !== "object") throw new RangeError("node descriptor must be an object.");
  const nodeId = assertNonEmpty(node.id, "node.id");
  const sections: InspectorSectionSchema[] = [];
  const tf: InspectorFieldSchema[] = [];
  if (node.position) tf.push(inferField("", "position", assertVec3(node.position, "node.position")));
  if (node.rotation) tf.push(inferField("", "rotation", assertVec3(node.rotation, "node.rotation")));
  if (node.scale) tf.push(inferField("", "scale", assertVec3(node.scale, "node.scale")));
  if (typeof node.visible === "boolean") tf.push(inferField("", "visible", node.visible));
  if (tf.length > 0) sections.push({ id: "transform", title: "Transform", fields: tf });
  for (const [id, title, bag] of [["material", "Material", node.material], ["light", "Light", node.light], ["camera", "Camera", node.camera], ["pcg", "PCG Scatter", node.pcg]] as const) {
    if (!bag || typeof bag !== "object") continue;
    const fields = Object.entries(bag).map(([k, v]) => inferField(id, k, v));
    if (fields.length > 0) sections.push({ id, title, fields });
  }
  return { nodeId, name: node.name?.trim() || nodeId, kind: node.kind?.trim() || "node", provenance: node.provenance ?? node.__studioProvenance, sections };
}

export function computeScreenSpaceGizmoScale(gizmoWorldPos: StudioVec3, camera: GizmoCameraState): number {
  const pos = assertVec3(gizmoWorldPos, "gizmoWorldPos"), cam = assertVec3(camera.position, "camera.position");
  if (!Number.isFinite(camera.fovDeg) || camera.fovDeg <= 0 || camera.fovDeg >= 180) throw new RangeError(`camera.fovDeg must be finite in (0, 180) (got ${String(camera.fovDeg)}).`);
  if (!Number.isFinite(camera.viewportHeightPx) || camera.viewportHeightPx <= 0) throw new RangeError(`camera.viewportHeightPx must be finite > 0 (got ${String(camera.viewportHeightPx)}).`);
  const targetPx = camera.targetScreenPx ?? 96;
  if (!Number.isFinite(targetPx) || targetPx <= 0) throw new RangeError(`camera.targetScreenPx must be finite > 0 (got ${String(targetPx)}).`);
  const dist = Math.max(Math.hypot(pos[0] - cam[0], pos[1] - cam[1], pos[2] - cam[2]), 1e-4);
  return cleanNum((targetPx / camera.viewportHeightPx) * 2 * dist * Math.tan(((camera.fovDeg * Math.PI) / 180) * 0.5));
}

function rotateEulerXyz(v: StudioVec3, e: StudioVec3): [number, number, number] {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(e[0]), Math.sin(e[0]), Math.cos(e[1]), Math.sin(e[1]), Math.cos(e[2]), Math.sin(e[2])];
  const y1 = v[1] * cx - v[2] * sx, z1 = v[1] * sx + v[2] * cx;
  const x2 = v[0] * cy + z1 * sy, z2 = -v[0] * sy + z1 * cy;
  return [cleanNum(x2 * cz - y1 * sz), cleanNum(x2 * sz + y1 * cz), cleanNum(z2)];
}

export function evaluateGizmoDrag(input: GizmoDragInput): GizmoDragResult {
  if (!GIZMO_MODES.has(input.mode)) throw new RangeError(`Invalid gizmo mode "${String(input.mode)}".`);
  if (!GIZMO_AXES.has(input.axis)) throw new RangeError(`Invalid gizmo axis "${String(input.axis)}".`);
  const space: StudioGizmoSpace = input.space ?? "world";
  if (!GIZMO_SPACES.has(space)) throw new RangeError(`Invalid gizmo space "${String(space)}".`);
  const initPos = assertVec3(input.initial.position, "initial.position"), initRot = assertVec3(input.initial.rotation, "initial.rotation");
  const initScale = assertVec3(input.initial.scale, "initial.scale"), rawDelta = assertVec3(input.delta, "delta");
  const minScale = input.minScale ?? 0.001;
  if (!Number.isFinite(minScale) || minScale <= 0) throw new RangeError(`minScale must be finite > 0 (got ${String(minScale)}).`);

  let snapStep = input.snap;
  if (snapStep !== undefined && (!Number.isFinite(snapStep) || snapStep <= 0)) throw new RangeError(`snap must be finite > 0 (got ${String(snapStep)}).`);
  if (input.snapDegrees !== undefined) {
    if (!Number.isFinite(input.snapDegrees) || input.snapDegrees <= 0) throw new RangeError(`snapDegrees must be finite > 0 (got ${String(input.snapDegrees)}).`);
    if (input.mode === "rotate" && snapStep === undefined) snapStep = (input.snapDegrees * Math.PI) / 180;
  }

  const mask: readonly [number, number, number] = [input.axis.includes("x") ? 1 : 0, input.axis.includes("y") ? 1 : 0, input.axis.includes("z") ? 1 : 0];
  const masked: [number, number, number] = [rawDelta[0] * mask[0], rawDelta[1] * mask[1], rawDelta[2] * mask[2]];
  const snapVal = (v: number): number => (snapStep ? cleanNum(Math.round(v / snapStep) * snapStep) : cleanNum(v));

  let nextPos: [number, number, number] = [...initPos], nextRot: [number, number, number] = [...initRot], nextScale: [number, number, number] = [...initScale];
  let appliedDelta: [number, number, number];
  if (input.mode === "translate") {
    if (space === "local") {
      const snappedLocal: [number, number, number] = [
        mask[0] ? snapVal(masked[0]) : 0,
        mask[1] ? snapVal(masked[1]) : 0,
        mask[2] ? snapVal(masked[2]) : 0
      ];
      const wd = rotateEulerXyz(snappedLocal, initRot);
      nextPos = [cleanNum(initPos[0] + wd[0]), cleanNum(initPos[1] + wd[1]), cleanNum(initPos[2] + wd[2])];
    } else {
      nextPos = [
        mask[0] ? snapVal(initPos[0] + masked[0]) : initPos[0],
        mask[1] ? snapVal(initPos[1] + masked[1]) : initPos[1],
        mask[2] ? snapVal(initPos[2] + masked[2]) : initPos[2]
      ];
    }
    appliedDelta = [cleanNum(nextPos[0] - initPos[0]), cleanNum(nextPos[1] - initPos[1]), cleanNum(nextPos[2] - initPos[2])];
  } else if (input.mode === "rotate") {
    nextRot = [mask[0] ? snapVal(initRot[0] + masked[0]) : initRot[0], mask[1] ? snapVal(initRot[1] + masked[1]) : initRot[1], mask[2] ? snapVal(initRot[2] + masked[2]) : initRot[2]];
    appliedDelta = [cleanNum(nextRot[0] - initRot[0]), cleanNum(nextRot[1] - initRot[1]), cleanNum(nextRot[2] - initRot[2])];
  } else {
    const uniform = input.uniformScale === true || input.axis === "xyz", count = mask[0] + mask[1] + mask[2];
    const avg = uniform && count > 0 ? (masked[0] + masked[1] + masked[2]) / count : 0;
    const raw: [number, number, number] = uniform ? [initScale[0] + avg, initScale[1] + avg, initScale[2] + avg] : [initScale[0] + masked[0], initScale[1] + masked[1], initScale[2] + masked[2]];
    nextScale = [mask[0] || uniform ? Math.max(minScale, snapVal(raw[0])) : initScale[0], mask[1] || uniform ? Math.max(minScale, snapVal(raw[1])) : initScale[1], mask[2] || uniform ? Math.max(minScale, snapVal(raw[2])) : initScale[2]];
    appliedDelta = [cleanNum(nextScale[0] - initScale[0]), cleanNum(nextScale[1] - initScale[1]), cleanNum(nextScale[2] - initScale[2])];
  }
  return {
    mode: input.mode, axis: input.axis, space, transform: { position: nextPos, rotation: nextRot, scale: nextScale },
    appliedDelta, snapped: snapStep !== undefined, gizmoScreenScale: input.camera ? computeScreenSpaceGizmoScale(nextPos, input.camera) : undefined
  };
}

// 3. Surgical TypeScript Lexer, Provenance Stamper & Minimal-Diff Patcher
interface TsToken { readonly kind: "ident" | "string" | "punct" | "other"; readonly value: string; readonly start: number; readonly end: number; }
interface ParsedProp { readonly key: string; readonly valueStart: number; readonly valueEnd: number; readonly valOpenIdx: number; readonly valCloseIdx: number; readonly shorthand: boolean; }
interface ScannedSite extends StampedSourceSite { readonly openBraceIdx?: number; readonly closeBraceIdx?: number; }

function tokenizeTs(src: string): TsToken[] {
  const out: TsToken[] = [];
  for (let i = 0, len = src.length; i < len; ) {
    const ch = src[i]!;
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") { i++; continue; }
    if (ch === "/" && src[i + 1] === "/") { i += 2; while (i < len && src[i] !== "\n") i++; continue; }
    if (ch === "/" && src[i + 1] === "*") { i += 2; while (i < len && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
    if (ch === '"' || ch === "'" || ch === "`") {
      const start = i++, q = ch;
      let tplDepth = 0;
      while (i < len) {
        const c = src[i]!;
        if (c === "\\") { i += 2; continue; }
        if (q === "`" && c === "$" && src[i + 1] === "{") { tplDepth++; i += 2; continue; }
        if (q === "`" && tplDepth > 0) { if (c === "{") tplDepth++; else if (c === "}") tplDepth--; i++; continue; }
        i++;
        if (c === q) break;
      }
      out.push({ kind: "string", value: src.slice(start, i), start, end: i });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i++;
      while (i < len && /[A-Za-z0-9_$]/.test(src[i]!)) i++;
      out.push({ kind: "ident", value: src.slice(start, i), start, end: i });
      continue;
    }
    if ("{}[]():,.;".includes(ch)) { out.push({ kind: "punct", value: ch, start: i, end: i + 1 }); i++; continue; }
    const start = i++;
    while (i < len && !/[\s"'`{}[\]():,.;/A-Za-z_$]/.test(src[i]!)) i++;
    out.push({ kind: "other", value: src.slice(start, i), start, end: i });
  }
  return out;
}

function buildLineStarts(src: string): number[] {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  return starts;
}
function offsetToLineCol(starts: readonly number[], off: number): { line: number; col: number } {
  let lo = 0, hi = starts.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (starts[mid]! <= off) lo = mid + 1; else hi = mid - 1; }
  const idx = Math.max(0, hi);
  return { line: idx + 1, col: off - starts[idx]! + 1 };
}
function matchClose(tokens: readonly TsToken[], openIdx: number, openCh: string, closeCh: string): number {
  for (let i = openIdx, d = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.kind === "punct" && t.value === openCh) d++;
    else if (t.kind === "punct" && t.value === closeCh && --d === 0) return i;
  }
  return -1;
}

function parseObjectProps(tokens: readonly TsToken[], openIdx: number, closeIdx: number): ParsedProp[] {
  const props: ParsedProp[] = [];
  for (let i = openIdx + 1; i < closeIdx; ) {
    const tok = tokens[i]!;
    if (tok.kind === "punct" && tok.value === ",") { i++; continue; }
    if (tok.kind === "punct" && tok.value === ".") {
      for (let d = 0; i < closeIdx; i++) {
        const c = tokens[i]!;
        if (c.kind === "punct" && "({[".includes(c.value)) d++;
        else if (c.kind === "punct" && ")}]".includes(c.value)) d--;
        else if (d === 0 && c.kind === "punct" && c.value === ",") break;
      }
      continue;
    }
    if (tok.kind !== "ident" && tok.kind !== "string") { i++; continue; }
    const key = tok.kind === "string" ? tok.value.slice(1, -1) : tok.value;
    const next = tokens[i + 1];
    if (next?.kind === "punct" && next.value === ":") {
      let j = i + 2, d = 0;
      while (j < closeIdx) {
        const c = tokens[j]!;
        if (c.kind === "punct" && "({[".includes(c.value)) d++;
        else if (c.kind === "punct" && ")}]".includes(c.value)) d--;
        else if (d === 0 && c.kind === "punct" && c.value === ",") break;
        j++;
      }
      if (j - 1 >= i + 2) props.push({ key, valueStart: tokens[i + 2]!.start, valueEnd: tokens[j - 1]!.end, valOpenIdx: i + 2, valCloseIdx: j - 1, shorthand: false });
      i = j + 1;
      continue;
    }
    if (!next || (next.kind === "punct" && (next.value === "," || next.value === "}"))) {
      props.push({ key, valueStart: tok.start, valueEnd: tok.end, valOpenIdx: i, valCloseIdx: i, shorthand: true });
      i += 2;
      continue;
    }
    i++;
  }
  return props;
}

function scanBuilderCalls(src: string, filePath: string, callees: readonly string[]): { tokens: TsToken[]; sites: ScannedSite[] } {
  const tokens = tokenizeTs(src), lineStarts = buildLineStarts(src), calleeSet = new Set(callees);
  const declKw = new Set(["function", "class", "interface", "type", "import", "export"]);
  const sites: ScannedSite[] = [], normFile = normSlashes(filePath);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.kind !== "ident" || !calleeSet.has(t.value)) continue;
    const prev = tokens[i - 1];
    if (prev && ((prev.kind === "ident" && declKw.has(prev.value)) || (prev.kind === "punct" && prev.value === "."))) continue;
    let callee = t.value, openParenIdx = i + 1;
    if (tokens[i + 1]?.value === "." && tokens[i + 2]?.kind === "ident" && tokens[i + 3]?.value === "(") { callee = `${t.value}.${tokens[i + 2]!.value}`; openParenIdx = i + 3; }
    else if (tokens[i + 1]?.value !== "(") continue;
    const closeParenIdx = matchClose(tokens, openParenIdx, "(", ")");
    if (closeParenIdx < 0 || tokens[closeParenIdx + 1]?.value === "{") continue;

    let openBraceIdx: number | undefined, closeBraceIdx: number | undefined;
    for (let j = openParenIdx + 1, argStart = openParenIdx + 1, d = 0; j <= closeParenIdx; j++) {
      const c = tokens[j]!, end = j === closeParenIdx, comma = !end && d === 0 && c.kind === "punct" && c.value === ",";
      if (!end && c.kind === "punct" && "({[".includes(c.value)) d++;
      else if (!end && c.kind === "punct" && ")}]".includes(c.value)) d--;
      if (comma || end) {
        if (j - 1 >= argStart && tokens[argStart]!.value === "{" && tokens[j - 1]!.value === "}") { openBraceIdx = argStart; closeBraceIdx = j - 1; break; }
        argStart = j + 1;
      }
    }
    let nodeId: string | undefined;
    if (openBraceIdx !== undefined && closeBraceIdx !== undefined) {
      const props = parseObjectProps(tokens, openBraceIdx, closeBraceIdx);
      const idProp = props.find((p) => p.key === "id") ?? props.find((p) => p.key === "name");
      if (idProp) {
        const raw = src.slice(idProp.valueStart, idProp.valueEnd).trim();
        if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) nodeId = raw.slice(1, -1);
      }
    }
    const loc = offsetToLineCol(lineStarts, t.start);
    sites.push({
      file: normFile, line: loc.line, col: loc.col, callId: `${normFile}:${loc.line}:${loc.col}:${callee}`, callee, nodeId,
      callStart: t.start, callEnd: tokens[closeParenIdx]!.end,
      optionsStart: openBraceIdx !== undefined ? tokens[openBraceIdx]!.start : undefined,
      optionsEnd: closeBraceIdx !== undefined ? tokens[closeBraceIdx]!.end : undefined, openBraceIdx, closeBraceIdx
    });
  }
  return { tokens, sites };
}

export function stampSourceProvenance(source: string, filePath: string, options: StampSourceProvenanceOptions = {}): StampSourceProvenanceResult {
  const cleanFile = normSlashes(assertNonEmpty(filePath, "filePath"));
  const { tokens, sites } = scanBuilderCalls(source, cleanFile, options.callees ?? DEFAULT_CALLEES);
  const edits: { offset: number; text: string }[] = [];
  if (options.injectProperty !== false) {
    for (const s of sites) {
      if (s.openBraceIdx === undefined || s.closeBraceIdx === undefined) continue;
      const payload = JSON.stringify({ file: s.file, line: s.line, col: s.col, callId: s.callId });
      edits.push({ offset: tokens[s.openBraceIdx]!.end, text: s.closeBraceIdx > s.openBraceIdx + 1 ? ` __studioProvenance: ${payload},` : ` __studioProvenance: ${payload} ` });
    }
  }
  edits.sort((a, b) => b.offset - a.offset);
  let code = source;
  for (const e of edits) code = code.slice(0, e.offset) + e.text + code.slice(e.offset);
  return { file: cleanFile, code, stamps: sites.map(({ openBraceIdx: _a, closeBraceIdx: _b, ...rest }) => rest) };
}

function formatTsLiteral(value: unknown, orig?: string): string {
  if (typeof value === "string") {
    const q = orig?.startsWith("'") ? "'" : '"';
    return `${q}${value.replaceAll("\\", "\\\\").replaceAll(q, `\\${q}`).replaceAll("\n", "\\n")}${q}`;
  }
  if (typeof value === "number") return String(cleanNum(value));
  if (typeof value === "boolean" || value === null) return String(value);
  if (Array.isArray(value)) return `[${value.map((v) => formatTsLiteral(v)).join(", ")}]`;
  if (typeof value === "object") {
    return `{ ${Object.entries(value as Record<string, unknown>).map(([k, v]) => `${/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k)}: ${formatTsLiteral(v)}`).join(", ")} }`;
  }
  return "undefined";
}

function resolveTarget(tokens: readonly TsToken[], openIdx: number, closeIdx: number, segments: readonly string[], allowAlias: boolean):
  { prop?: ParsedProp; containerOpenIdx: number; containerCloseIdx: number; finalKey: string } | null {
  let curOpen = openIdx, curClose = closeIdx;
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s]!, match = parseObjectProps(tokens, curOpen, curClose).find((p) => p.key === seg);
    if (s === segments.length - 1) return { prop: match, containerOpenIdx: curOpen, containerCloseIdx: curClose, finalKey: seg };
    if (!match) {
      if (s === 0 && allowAlias && (seg === "light" || seg === "camera" || seg === "material" || seg === "pcg")) return resolveTarget(tokens, curOpen, curClose, segments.slice(1), false);
      return null;
    }
    if (tokens[match.valOpenIdx]!.value === "{" && tokens[match.valCloseIdx]!.value === "}") { curOpen = match.valOpenIdx; curClose = match.valCloseIdx; continue; }
    let inner = -1;
    for (let k = match.valOpenIdx; k <= match.valCloseIdx; k++) if (tokens[k]!.value === "{") { inner = k; break; }
    const innerClose = inner >= 0 ? matchClose(tokens, inner, "{", "}") : -1;
    if (inner >= 0 && innerClose > inner && innerClose <= match.valCloseIdx) { curOpen = inner; curClose = innerClose; continue; }
    return null;
  }
  return null;
}

export function createUnifiedDiff(original: string, updated: string, filePath = "scene.ts", contextLines = 3): string {
  if (original === updated) return "";
  const normFile = normSlashes(filePath);
  const stripTrail = (s: string): string[] => (s.endsWith("\n") ? s.slice(0, -1).split("\n") : s.split("\n"));
  const a = stripTrail(original), b = stripTrail(updated), m = a.length, n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const ops: { kind: " " | "-" | "+"; line: string; oldNum: number; newNum: number }[] = [];
  for (let i = 0, j = 0; i < m || j < n; ) {
    const oldNum = i + 1, newNum = j + 1;
    if (i < m && j < n && a[i] === b[j]) { ops.push({ kind: " ", line: a[i]!, oldNum, newNum }); i++; j++; }
    else if (i < m && (j === n || dp[i + 1]![j]! >= dp[i]![j + 1]!)) { ops.push({ kind: "-", line: a[i]!, oldNum, newNum }); i++; }
    else { ops.push({ kind: "+", line: b[j]!, oldNum, newNum }); j++; }
  }
  const changed = ops.flatMap((o, idx) => (o.kind !== " " ? [idx] : []));
  if (changed.length === 0) return "";
  const hunks: [number, number][] = [];
  let hs = Math.max(0, changed[0]! - contextLines), he = Math.min(ops.length - 1, changed[0]! + contextLines);
  for (let c = 1; c < changed.length; c++) {
    const ns = Math.max(0, changed[c]! - contextLines), ne = Math.min(ops.length - 1, changed[c]! + contextLines);
    if (ns <= he + 1) he = Math.max(he, ne); else { hunks.push([hs, he]); hs = ns; he = ne; }
  }
  hunks.push([hs, he]);
  const lines = [`--- a/${normFile}`, `+++ b/${normFile}`];
  for (const [s, e] of hunks) {
    const slice = ops.slice(s, e + 1);
    lines.push(`@@ -${slice[0]!.oldNum},${slice.filter((o) => o.kind !== "+").length} +${slice[0]!.newNum},${slice.filter((o) => o.kind !== "-").length} @@`, ...slice.map((o) => `${o.kind}${o.line}`));
  }
  return `${lines.join("\n")}\n`;
}

export function applyScenePatchToTypeScript(source: string, patch: ScenePatch, options: ApplyScenePatchOptions = {}): ApplyScenePatchResult {
  validateScenePatch(patch);
  const filePath = normSlashes(options.filePath ?? patch.baseEntry ?? "scene.ts");
  const { tokens, sites } = scanBuilderCalls(source, filePath, options.callees ?? DEFAULT_CALLEES);
  const lineStarts = buildLineStarts(source), appliedOps: AppliedSourcePatchOp[] = [], skippedOps: SkippedSourcePatchOp[] = [];
  const splicesByRange = new Map<string, { start: number; end: number; replacement: string; op: AppliedSourcePatchOp }>();
  const inserts = new Map<number, { offset: number; byKey: Map<string, { line: string; op: AppliedSourcePatchOp }> }>();

  for (const op of patch.operations) {
    if (op.provenance) {
      const pf = normSlashes(op.provenance.file);
      if (pf !== filePath && !filePath.endsWith(`/${pf}`) && !pf.endsWith(`/${filePath}`)) { skippedOps.push({ nodeId: op.nodeId, propertyPath: op.propertyPath, reason: `different-file:${pf}` }); continue; }
    }
    const site = (op.provenance ? sites.find((s) => s.callId === op.provenance!.callId) ?? sites.find((s) => s.line === op.provenance!.line && s.col === op.provenance!.col) : undefined) ?? sites.find((s) => s.nodeId === op.nodeId);
    if (!site || site.openBraceIdx === undefined || site.closeBraceIdx === undefined) { skippedOps.push({ nodeId: op.nodeId, propertyPath: op.propertyPath, reason: "target-not-found" }); continue; }
    const res = resolveTarget(tokens, site.openBraceIdx, site.closeBraceIdx, op.propertyPath.split(".").filter(Boolean), true);
    if (!res) { skippedOps.push({ nodeId: op.nodeId, propertyPath: op.propertyPath, reason: "property-path-unresolvable" }); continue; }
    if (res.prop) {
      const beforeText = source.slice(res.prop.valueStart, res.prop.valueEnd), formatted = formatTsLiteral(op.value, beforeText);
      const replacement = res.prop.shorthand ? `${res.prop.key}: ${formatted}` : formatted;
      if (beforeText === replacement) continue;
      splicesByRange.set(`${res.prop.valueStart}:${res.prop.valueEnd}`, {
        start: res.prop.valueStart, end: res.prop.valueEnd, replacement,
        op: { nodeId: op.nodeId, propertyPath: op.propertyPath, line: offsetToLineCol(lineStarts, res.prop.valueStart).line, byteRange: [res.prop.valueStart, res.prop.valueEnd], beforeText, afterText: replacement, inserted: false }
      });
    } else {
      const openOff = tokens[res.containerOpenIdx]!.start, closeOff = tokens[res.containerCloseIdx]!.start;
      const nlAfterOpen = source.indexOf("\n", openOff);
      const indentMatch = nlAfterOpen !== -1 && nlAfterOpen < closeOff ? source.slice(nlAfterOpen + 1, closeOff).match(/^([ \t]+)\S/) : null;
      const baseIndent = source.slice(source.lastIndexOf("\n", openOff) + 1, openOff).match(/^([ \t]*)/)?.[1] ?? "";
      const indent = indentMatch ? indentMatch[1]! : `${baseIndent}  `;
      const keyLit = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(res.finalKey) ? res.finalKey : JSON.stringify(res.finalKey);
      const formatted = formatTsLiteral(op.value), bucket = inserts.get(res.containerCloseIdx) ?? { offset: closeOff, byKey: new Map() };
      bucket.byKey.set(res.finalKey, {
        line: `${indent}${keyLit}: ${formatted}`,
        op: { nodeId: op.nodeId, propertyPath: op.propertyPath, line: offsetToLineCol(lineStarts, closeOff).line, byteRange: [closeOff, closeOff], beforeText: "", afterText: `${keyLit}: ${formatted}`, inserted: true }
      });
      inserts.set(res.containerCloseIdx, bucket);
    }
  }

  const allSplices: { start: number; end: number; replacement: string }[] = [];
  for (const s of splicesByRange.values()) { allSplices.push({ start: s.start, end: s.end, replacement: s.replacement }); appliedOps.push(s.op); }
  for (const [closeIdx, bucket] of inserts.entries()) {
    const prev = tokens[closeIdx - 1], needsComma = prev !== undefined && prev.value !== "{" && prev.value !== ",";
    const lines = Array.from(bucket.byKey.values(), (v) => v.line);
    appliedOps.push(...Array.from(bucket.byKey.values(), (v) => v.op));
    const lineStart = source.lastIndexOf("\n", bucket.offset), closeIndent = lineStart >= 0 ? source.slice(lineStart + 1, bucket.offset) : "";
    const isMultiline = prev !== undefined && lineStart > prev.start;
    if (needsComma && prev!.end === bucket.offset) {
      allSplices.push({ start: bucket.offset, end: bucket.offset, replacement: `,\n${lines.join(",\n")}\n${closeIndent}` });
    } else {
      if (needsComma) allSplices.push({ start: prev!.end, end: prev!.end, replacement: "," });
      allSplices.push({ start: isMultiline ? lineStart + 1 : bucket.offset, end: bucket.offset, replacement: isMultiline ? `${lines.join(",\n")}\n${closeIndent}` : `\n${lines.join(",\n")}\n${closeIndent}` });
    }
  }

  allSplices.sort((a, b) => b.start - a.start || b.end - a.end);
  let patched = source;
  for (const s of allSplices) patched = patched.slice(0, s.start) + s.replacement + patched.slice(s.end);
  return { filePath, code: patched, changed: patched !== source, appliedOps, skippedOps, unifiedDiff: createUnifiedDiff(source, patched, filePath) };
}

// 4. High-Level `ViewportStudio` Controller & `studio.attach`
function getNested(obj: Record<string, unknown>, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split(".").filter(Boolean)) { if (!cur || typeof cur !== "object") return undefined; cur = (cur as Record<string, unknown>)[part]; }
  return cur;
}
function setNested(obj: Record<string, unknown>, path: string, val: unknown): void {
  const parts = path.split(".").filter(Boolean);
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) { const p = parts[i]!; if (!cur[p] || typeof cur[p] !== "object") cur[p] = {}; cur = cur[p] as Record<string, unknown>; }
  if (parts.length > 0) cur[parts[parts.length - 1]!] = cloneVal(val);
}

export class ViewportStudio {
  readonly commands: StudioCommandStack;
  private readonly baseEntry?: string;
  private readonly nodes = new Map<string, Record<string, unknown>>();
  private lookDevMode: StudioLookDevMode;
  private selectedNodeId: string | null = null;
  private gizmoMode: StudioGizmoMode = "translate";
  private gizmoSpace: StudioGizmoSpace = "world";

  constructor(options: ViewportStudioOptions = {}) {
    this.baseEntry = options.baseEntry;
    this.commands = new StudioCommandStack({ maxHistory: options.maxHistory, now: options.now });
    this.lookDevMode = validateLookDevMode(options.initialLookDevMode ?? "lit");
    if (options.nodes) for (const node of options.nodes) this.registerNode(node);
  }

  registerNode(node: StudioSceneNodeDescriptor): void {
    const id = assertNonEmpty(node.id, "node.id"), cloned = cloneVal(node) as unknown as Record<string, unknown>;
    if (!cloned.provenance && cloned.__studioProvenance) cloned.provenance = cloned.__studioProvenance;
    this.nodes.set(id, cloned);
  }
  unregisterNode(nodeId: string): boolean { if (this.selectedNodeId === nodeId) this.selectedNodeId = null; return this.nodes.delete(nodeId); }
  getNode(nodeId: string): StudioSceneNodeDescriptor | undefined { const raw = this.nodes.get(nodeId); return raw ? (cloneVal(raw) as unknown as StudioSceneNodeDescriptor) : undefined; }
  listNodes(): readonly StudioSceneNodeDescriptor[] { return Array.from(this.nodes.values(), (n) => cloneVal(n) as unknown as StudioSceneNodeDescriptor); }
  selectNode(nodeId: string | null): void { if (nodeId !== null && !this.nodes.has(nodeId)) throw new RangeError(`Cannot select unknown studio node "${nodeId}".`); this.selectedNodeId = nodeId; }
  getSelectedNodeId(): string | null { return this.selectedNodeId; }
  getGizmoState(): { readonly mode: StudioGizmoMode; readonly space: StudioGizmoSpace } { return { mode: this.gizmoMode, space: this.gizmoSpace }; }
  setGizmoState(mode: StudioGizmoMode, space: StudioGizmoSpace = this.gizmoSpace): void {
    if (!GIZMO_MODES.has(mode)) throw new RangeError(`Invalid gizmo mode "${String(mode)}".`);
    if (!GIZMO_SPACES.has(space)) throw new RangeError(`Invalid gizmo space "${String(space)}".`);
    this.gizmoMode = mode; this.gizmoSpace = space;
  }
  getLookDevMode(): StudioLookDevMode { return this.lookDevMode; }
  getLookDevConfig(): StudioLookDevShaderConfig { return getLookDevShaderConfig(this.lookDevMode); }
  setLookDevMode(mode: StudioLookDevMode, origin: StudioCommandOrigin = "human-inspector"): StudioLookDevShaderConfig {
    const valid = validateLookDevMode(mode), prev = this.lookDevMode;
    this.commands.execute({ kind: "lookdev", origin, label: `Set LookDev mode to ${valid}`, nodeId: "__viewport__", propertyPath: "lookDevMode", before: prev, after: valid, apply: () => { this.lookDevMode = valid; }, revert: () => { this.lookDevMode = prev; } });
    return getLookDevShaderConfig(valid);
  }
  inspectNode(nodeId: string): InspectorNodeSchema {
    const node = this.getNode(nodeId);
    if (!node) throw new RangeError(`Unknown studio node "${nodeId}".`);
    return buildInspectorSchema(node);
  }
  setProperty(nodeId: string, propertyPath: string, value: unknown, origin: StudioCommandOrigin = "human-inspector", label?: string): StudioCommand {
    const node = this.nodes.get(nodeId);
    if (!node) throw new RangeError(`Unknown studio node "${nodeId}".`);
    const before = cloneVal(getNested(node, propertyPath)), after = cloneVal(value);
    return this.commands.execute({
      kind: "property", origin, label: label ?? `Set ${nodeId}.${propertyPath}`, nodeId, propertyPath, before, after,
      provenance: (node.provenance ?? node.__studioProvenance) as StudioSourceProvenance | undefined,
      apply: () => setNested(node, propertyPath, after), revert: () => setNested(node, propertyPath, before)
    });
  }
  applyGizmoDrag(nodeId: string, drag: Omit<GizmoDragInput, "initial"> & { readonly initial?: GizmoTransformState }, origin: StudioCommandOrigin = "human-gizmo"): GizmoDragResult {
    const node = this.nodes.get(nodeId);
    if (!node) throw new RangeError(`Unknown studio node "${nodeId}".`);
    const initial: GizmoTransformState = drag.initial ?? { position: (node.position as StudioVec3 | undefined) ?? [0, 0, 0], rotation: (node.rotation as StudioVec3 | undefined) ?? [0, 0, 0], scale: (node.scale as StudioVec3 | undefined) ?? [1, 1, 1] };
    const result = evaluateGizmoDrag({ ...drag, initial });
    const prop = drag.mode === "translate" ? "position" : drag.mode === "rotate" ? "rotation" : "scale";
    const before = cloneVal(initial[prop]), after = cloneVal(result.transform[prop]);
    this.commands.execute({
      kind: "transform", origin, label: `${drag.mode} ${nodeId} (${drag.axis})`, nodeId, propertyPath: prop, before, after,
      provenance: (node.provenance ?? node.__studioProvenance) as StudioSourceProvenance | undefined,
      apply: () => setNested(node, prop, after), revert: () => setNested(node, prop, before)
    });
    return result;
  }
  dragSplineKnot(nodeId: string, splineName: string, knotIndex: number, nextPos: StudioVec3, origin: StudioCommandOrigin = "human-spline"): StudioCommand {
    const node = this.nodes.get(nodeId);
    if (!node) throw new RangeError(`Unknown studio node "${nodeId}".`);
    if (!Number.isInteger(knotIndex) || knotIndex < 0) throw new RangeError(`knotIndex must be an integer >= 0 (got ${String(knotIndex)}).`);
    const cleanPos = assertVec3(nextPos, "nextPos"), path = `splines.${assertNonEmpty(splineName, "splineName")}.${knotIndex}`;
    const before = cloneVal(getNested(node, path));
    return this.commands.execute({
      kind: "spline-knot", origin, label: `Drag spline knot ${splineName}[${knotIndex}]`, nodeId, propertyPath: path, before, after: cleanPos,
      provenance: (node.provenance ?? node.__studioProvenance) as StudioSourceProvenance | undefined,
      apply: () => setNested(node, path, cleanPos), revert: () => setNested(node, path, before)
    });
  }
  applyBrushDelta(nodeId: string, kind: "terrain-brush" | "foliage-brush", propertyPath: string, deltaRecord: Readonly<Record<string, unknown>>, origin: StudioCommandOrigin = "human-brush"): StudioCommand {
    const node = this.nodes.get(nodeId);
    if (!node) throw new RangeError(`Unknown studio node "${nodeId}".`);
    const before = cloneVal(getNested(node, propertyPath)), after = cloneVal(deltaRecord);
    return this.commands.execute({
      kind, origin, label: `${kind} ${nodeId}.${propertyPath}`, nodeId, propertyPath, before, after,
      provenance: (node.provenance ?? node.__studioProvenance) as StudioSourceProvenance | undefined,
      apply: () => setNested(node, propertyPath, after), revert: () => setNested(node, propertyPath, before)
    });
  }
  handleMcpAction(action: StudioMcpAction): StudioMcpActionResult {
    try {
      switch (action.action) {
        case "inspect": return { ok: true, action: action.action, data: this.inspectNode(action.nodeId) };
        case "set-property": return { ok: true, action: action.action, data: this.setProperty(action.nodeId, action.propertyPath, action.value, "agent-mcp", action.label) };
        case "gizmo-drag": return { ok: true, action: action.action, data: this.applyGizmoDrag(action.nodeId, action.drag, "agent-mcp") };
        case "set-lookdev": return { ok: true, action: action.action, data: this.setLookDevMode(action.mode, "agent-mcp") };
        case "undo": return { ok: true, action: action.action, data: this.commands.undo() };
        case "redo": return { ok: true, action: action.action, data: this.commands.redo() };
        case "export-patch": return { ok: true, action: action.action, data: this.exportScenePatch(action.baseEntry) };
      }
    } catch (err) { return { ok: false, action: action.action, error: (err as Error).message }; }
  }
  exportScenePatch(baseEntry?: string): ScenePatch { return this.commands.toScenePatch({ baseEntry: baseEntry ?? this.baseEntry }); }
  detach(): void { this.commands.clear(); this.nodes.clear(); this.selectedNodeId = null; }
}

export function attachViewportStudio(options: ViewportStudioOptions = {}): ViewportStudio { return new ViewportStudio(options); }

export const studio = {
  attach: attachViewportStudio,
  buildInspectorSchema,
  evaluateGizmoDrag,
  computeScreenSpaceGizmoScale,
  validateLookDevMode,
  getLookDevShaderConfig,
  stampSourceProvenance,
  applyScenePatchToTypeScript,
  parseScenePatch,
  serializeScenePatch,
  createUnifiedDiff,
  lookDevModes: STUDIO_LOOKDEV_MODES
} as const;
