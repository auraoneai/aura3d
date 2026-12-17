/**
 * Aura3D 6.4.1 — UE5 Pillar 6: Multi-Sense AI Perception (Vision + Hearing + Memory Decay),
 * EQS-Lite Environment Query System + Exclusive CoverLockRegistry,
 * Compiled Behavior Tree with UE5-Style Reactive Conditional Aborts ("self" | "lower-priority" | "both"),
 * and Backward-Chaining A* GOAP Planner with Dynamic Action Costs.
 *
 * Pure TypeScript, zero Three.js, zero WASM, zero top-level side effects.
 */

import type { NavMeshData, NavMeshQuery, NavVec3 } from "./NavMeshAndCrowds.js";

const EPS = 1e-6;
function assertPos(v: number, name: string): number {
  if (!Number.isFinite(v) || v <= 0) throw new RangeError(`${name} must be positive finite, got ${String(v)}.`);
  return v;
}
function assertNonNeg(v: number, name: string): number {
  if (!Number.isFinite(v) || v < 0) throw new RangeError(`${name} must be non-negative finite, got ${String(v)}.`);
  return v;
}
function assertFinite(v: number, name: string): number {
  if (!Number.isFinite(v)) throw new RangeError(`${name} must be finite, got ${String(v)}.`);
  return v;
}
function assertVec3(v: NavVec3, name: string): NavVec3 {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${name} must be a finite 3D tuple [x, y, z].`);
  }
  return [v[0], v[1], v[2]];
}
const dist3 = (a: NavVec3, b: NavVec3): number => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/* ========================================================================= */
/* 1. Multi-Sense AI Perception (VisionSensor, HearingSensor, MemoryRecord)  */
/* ========================================================================= */

export type OcclusionCallback = (from: NavVec3, to: NavVec3, targetId: string) => boolean;

export interface VisionSensorConfig {
  readonly range: number;
  readonly fovDeg: number;
  readonly eyeHeight?: number;
  readonly peripheralRange?: number;
  readonly isOccluded?: OcclusionCallback;
}

export interface VisionEvaluation {
  readonly visible: boolean;
  readonly distance: number;
  readonly angleDeg: number;
  readonly occluded: boolean;
}

export class VisionSensor {
  readonly range: number;
  readonly fovDeg: number;
  readonly eyeHeight: number;
  readonly peripheralRange: number;
  private readonly cosHalfFov: number;
  private readonly isOccluded: OcclusionCallback | undefined;

  constructor(config: VisionSensorConfig) {
    this.range = assertPos(config.range, "vision.range");
    if (!Number.isFinite(config.fovDeg) || config.fovDeg <= 0 || config.fovDeg > 360) {
      throw new RangeError(`vision.fovDeg must be in (0, 360], got ${String(config.fovDeg)}.`);
    }
    this.fovDeg = config.fovDeg;
    this.eyeHeight = assertFinite(config.eyeHeight ?? 0, "vision.eyeHeight");
    this.peripheralRange = assertNonNeg(config.peripheralRange ?? 0, "vision.peripheralRange");
    this.cosHalfFov = Math.cos((this.fovDeg * Math.PI) / 360);
    this.isOccluded = config.isOccluded;
  }

  canSee(observerPosition: NavVec3, observerForward: NavVec3, targetPosition: NavVec3, targetId = ""): VisionEvaluation {
    const obsPos = assertVec3(observerPosition, "observerPosition");
    const obsFwd = assertVec3(observerForward, "observerForward");
    const tgtPos = assertVec3(targetPosition, "targetPosition");
    const eye: NavVec3 = [obsPos[0], obsPos[1] + this.eyeHeight, obsPos[2]];
    const dx = tgtPos[0] - eye[0], dy = tgtPos[1] - eye[1], dz = tgtPos[2] - eye[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist > this.range) return { visible: false, distance: dist, angleDeg: 180, occluded: false };
    if (dist <= EPS) return { visible: true, distance: 0, angleDeg: 0, occluded: false };
    const fwdLen = Math.hypot(obsFwd[0], obsFwd[1], obsFwd[2]);
    if (fwdLen <= EPS) throw new RangeError("observerForward must be non-zero.");
    const dot = Math.max(-1, Math.min(1, (dx * obsFwd[0] + dy * obsFwd[1] + dz * obsFwd[2]) / (dist * fwdLen)));
    const angleDeg = (Math.acos(dot) * 180) / Math.PI;
    const inCone = this.fovDeg >= 360 || dot >= this.cosHalfFov - 1e-7 || dist <= this.peripheralRange;
    if (!inCone) return { visible: false, distance: dist, angleDeg, occluded: false };
    const occluded = this.isOccluded ? Boolean(this.isOccluded(eye, tgtPos, targetId)) : false;
    return { visible: !occluded, distance: dist, angleDeg, occluded };
  }
}

export interface HearingSensorConfig {
  readonly maxRange: number;
  readonly minAudibleLoudness?: number;
  readonly attenuationModel?: "linear" | "inverse-square";
}

export interface SoundStimulus {
  readonly sourceId: string;
  readonly position: NavVec3;
  readonly loudness: number;
  readonly radius?: number;
  readonly threatWeight?: number;
  readonly tags?: readonly string[];
}

export interface HearingEvaluation {
  readonly heard: boolean;
  readonly perceivedLoudness: number;
  readonly distance: number;
}

export class HearingSensor {
  readonly maxRange: number;
  readonly minAudibleLoudness: number;
  readonly attenuationModel: "linear" | "inverse-square";

  constructor(config: HearingSensorConfig) {
    this.maxRange = assertPos(config.maxRange, "hearing.maxRange");
    this.minAudibleLoudness = assertNonNeg(config.minAudibleLoudness ?? 0.1, "hearing.minAudibleLoudness");
    this.attenuationModel = config.attenuationModel ?? "linear";
  }

  evaluateSound(listenerPosition: NavVec3, sound: SoundStimulus): HearingEvaluation {
    const listener = assertVec3(listenerPosition, "listenerPosition");
    const pos = assertVec3(sound.position, "sound.position");
    const loudness = assertNonNeg(sound.loudness, "sound.loudness");
    const effectiveRange = Math.min(this.maxRange, sound.radius !== undefined ? assertPos(sound.radius, "sound.radius") : this.maxRange);
    const dist = dist3(listener, pos);
    if (dist > effectiveRange || loudness <= 0) return { heard: false, perceivedLoudness: 0, distance: dist };
    const perceived = this.attenuationModel === "inverse-square"
      ? loudness / (1 + (dist / Math.max(1, effectiveRange * 0.25)) ** 2)
      : loudness * Math.max(0, 1 - dist / effectiveRange);
    return { heard: perceived >= this.minAudibleLoudness, perceivedLoudness: perceived, distance: dist };
  }
}

export interface PerceptionObserverState { readonly position: NavVec3; readonly forward: NavVec3; }
export interface PerceptionTarget { readonly id: string; readonly position: NavVec3; readonly baseThreat?: number; readonly tags?: readonly string[]; }

export interface MemoryRecord {
  readonly targetId: string;
  readonly lastSensedPosition: NavVec3;
  readonly visible: boolean;
  readonly heard: boolean;
  readonly sense: "vision" | "hearing" | "both";
  readonly lastSensedTime: number;
  readonly age: number;
  readonly memorySpan: number;
  readonly threatScore: number;
  readonly tags: readonly string[];
}

export interface AiPerceptionOptions {
  readonly vision?: VisionSensorConfig;
  readonly hearing?: HearingSensorConfig;
  readonly memorySpan?: number;
}

interface MutableMemory {
  targetId: string; lastSensedPosition: NavVec3; visible: boolean; heard: boolean;
  sense: "vision" | "hearing" | "both"; lastSensedTime: number; age: number;
  memorySpan: number; peakThreat: number; threatScore: number; tags: readonly string[];
}

export class AiPerceptionSystem {
  readonly vision: VisionSensor | null;
  readonly hearing: HearingSensor | null;
  readonly memorySpan: number;
  private elapsedTime = 0;
  private readonly records = new Map<string, MutableMemory>();
  private readonly queuedSounds: SoundStimulus[] = [];

  constructor(options: AiPerceptionOptions = {}) {
    this.vision = options.vision ? new VisionSensor(options.vision) : null;
    this.hearing = options.hearing ? new HearingSensor(options.hearing) : null;
    this.memorySpan = assertPos(options.memorySpan ?? 8.0, "memorySpan");
  }

  get currentTime(): number { return this.elapsedTime; }

  reportSound(sound: SoundStimulus): void {
    assertVec3(sound.position, "sound.position");
    assertNonNeg(sound.loudness, "sound.loudness");
    this.queuedSounds.push(sound);
  }

  update(
    dt: number,
    observer: PerceptionObserverState,
    targets: readonly PerceptionTarget[] = [],
    sounds: readonly SoundStimulus[] = []
  ): readonly MemoryRecord[] {
    const stepDt = assertNonNeg(dt, "dt");
    const obsPos = assertVec3(observer.position, "observer.position");
    const obsFwd = assertVec3(observer.forward, "observer.forward");
    this.elapsedTime += stepDt;

    const seenNow = new Set<string>(), heardNow = new Set<string>();
    if (this.vision) {
      for (const tgt of targets) {
        const res = this.vision.canSee(obsPos, obsFwd, tgt.position, tgt.id);
        if (!res.visible) continue;
        seenNow.add(tgt.id);
        const threat = assertNonNeg(tgt.baseThreat ?? 1.0, "target.baseThreat") * (0.5 + 0.5 * (1 - clamp01(res.distance / this.vision.range)));
        const ex = this.records.get(tgt.id);
        if (ex) {
          ex.lastSensedPosition = [...tgt.position] as NavVec3; ex.visible = true; ex.heard = false; ex.sense = "vision";
          ex.lastSensedTime = this.elapsedTime; ex.age = 0; ex.peakThreat = Math.max(ex.threatScore, threat); ex.threatScore = ex.peakThreat;
          if (tgt.tags) ex.tags = [...tgt.tags];
        } else {
          this.records.set(tgt.id, {
            targetId: tgt.id, lastSensedPosition: [...tgt.position] as NavVec3, visible: true, heard: false, sense: "vision",
            lastSensedTime: this.elapsedTime, age: 0, memorySpan: this.memorySpan, peakThreat: threat, threatScore: threat, tags: tgt.tags ? [...tgt.tags] : []
          });
        }
      }
    }

    const allSounds = this.queuedSounds.length > 0 ? [...this.queuedSounds, ...sounds] : sounds;
    this.queuedSounds.length = 0;
    if (this.hearing) {
      for (const snd of allSounds) {
        const res = this.hearing.evaluateSound(obsPos, snd);
        if (!res.heard) continue;
        heardNow.add(snd.sourceId);
        const threat = res.perceivedLoudness * assertNonNeg(snd.threatWeight ?? 0.8, "sound.threatWeight");
        const ex = this.records.get(snd.sourceId), alsoSeen = seenNow.has(snd.sourceId);
        if (ex) {
          if (!alsoSeen) ex.lastSensedPosition = [...snd.position] as NavVec3;
          ex.heard = true; ex.sense = alsoSeen ? "both" : "hearing"; ex.lastSensedTime = this.elapsedTime; ex.age = 0;
          ex.peakThreat = Math.max(ex.threatScore, threat); ex.threatScore = ex.peakThreat;
          if (snd.tags) ex.tags = [...snd.tags];
        } else {
          this.records.set(snd.sourceId, {
            targetId: snd.sourceId, lastSensedPosition: [...snd.position] as NavVec3, visible: false, heard: true, sense: "hearing",
            lastSensedTime: this.elapsedTime, age: 0, memorySpan: this.memorySpan, peakThreat: threat, threatScore: threat, tags: snd.tags ? [...snd.tags] : []
          });
        }
      }
    }

    for (const [id, rec] of this.records.entries()) {
      if (seenNow.has(id) || heardNow.has(id)) continue;
      rec.visible = false; rec.heard = false; rec.age += stepDt;
      if (rec.age >= rec.memorySpan) this.records.delete(id);
      else rec.threatScore = rec.peakThreat * Math.max(0, 1 - rec.age / rec.memorySpan);
    }
    return this.getAllMemories();
  }

  getMemory(targetId: string): MemoryRecord | undefined { const r = this.records.get(targetId); return r ? this.snap(r) : undefined; }
  getAllMemories(): readonly MemoryRecord[] {
    return Array.from(this.records.values(), (r) => this.snap(r)).sort((a, b) => b.threatScore - a.threatScore || a.targetId.localeCompare(b.targetId));
  }
  getHighestThreat(): MemoryRecord | undefined { return this.getAllMemories()[0]; }
  clear(): void { this.records.clear(); this.queuedSounds.length = 0; }

  private snap(r: MutableMemory): MemoryRecord {
    return {
      targetId: r.targetId, lastSensedPosition: [...r.lastSensedPosition] as NavVec3, visible: r.visible, heard: r.heard,
      sense: r.sense, lastSensedTime: r.lastSensedTime, age: r.age, memorySpan: r.memorySpan, threatScore: r.threatScore, tags: [...r.tags]
    };
  }
}

/* ========================================================================= */
/* 2. EQS-Lite (queryEnvironment) + Exclusive CoverLockRegistry              */
/* ========================================================================= */

export interface EqsCoverCandidate { readonly id?: string; readonly position: NavVec3; readonly coverNormal?: NavVec3; readonly height?: number; readonly tags?: readonly string[]; }
export interface EqsCandidate { readonly id: string; readonly position: NavVec3; readonly coverNormal?: NavVec3; readonly height?: number; readonly tags: readonly string[]; }
export interface EqsScoredCandidate extends EqsCandidate { readonly score: number; readonly breakdown: Readonly<Record<string, number>>; }

export type EqsGeneratorSpec =
  | { readonly kind: "grid"; readonly center: NavVec3; readonly extentX: number; readonly extentZ: number; readonly spacing: number; readonly y?: number }
  | { readonly kind: "ring"; readonly center: NavVec3; readonly minRadius: number; readonly maxRadius: number; readonly rings: number; readonly pointsPerRing: number; readonly y?: number }
  | { readonly kind: "navmesh-points"; readonly navMesh: NavMeshData; readonly center?: NavVec3; readonly maxDistance?: number; readonly includeVertices?: boolean }
  | { readonly kind: "cover-points"; readonly points: readonly EqsCoverCandidate[] };

export type EqsFilterSpec =
  | { readonly kind: "distance"; readonly target: NavVec3; readonly min?: number; readonly max?: number }
  | { readonly kind: "line-of-sight"; readonly target: NavVec3; readonly expectVisible: boolean; readonly isOccluded: (from: NavVec3, to: NavVec3) => boolean }
  | { readonly kind: "cover-available"; readonly registry: CoverLockRegistry; readonly agentId?: string; readonly minSpacing?: number }
  | { readonly kind: "navmesh-reachable"; readonly query: NavMeshQuery; readonly origin: NavVec3; readonly maxPathCost?: number }
  | { readonly kind: "custom"; readonly predicate: (candidate: EqsCandidate) => boolean };

export type EqsScorerSpec =
  | { readonly kind: "distance"; readonly name?: string; readonly target: NavVec3; readonly weight: number; readonly prefer?: "closer" | "farther" | "ideal"; readonly idealDistance?: number; readonly maxDistance?: number }
  | { readonly kind: "line-of-sight"; readonly name?: string; readonly target: NavVec3; readonly weight: number; readonly preferVisible?: boolean; readonly isOccluded: (from: NavVec3, to: NavVec3) => boolean }
  | { readonly kind: "dot-to-threat"; readonly name?: string; readonly threatPosition: NavVec3; readonly referenceOrigin?: NavVec3; readonly weight: number; readonly prefer?: "facing-toward" | "facing-away" | "flanking" }
  | { readonly kind: "path-cost"; readonly name?: string; readonly query: NavMeshQuery; readonly origin: NavVec3; readonly maxCost?: number; readonly weight: number }
  | { readonly kind: "custom"; readonly name?: string; readonly weight: number; readonly score: (candidate: EqsCandidate) => number };

export interface EqsQuerySpec {
  readonly generator: EqsGeneratorSpec;
  readonly filters?: readonly EqsFilterSpec[];
  readonly scorers?: readonly EqsScorerSpec[];
  readonly lockRegistry?: CoverLockRegistry;
  readonly requesterId?: string;
  readonly lockTtlSeconds?: number;
}

export interface EqsQueryResult {
  readonly best: EqsScoredCandidate | null;
  readonly candidates: readonly EqsScoredCandidate[];
  readonly generatedCount: number;
  readonly filteredCount: number;
  readonly lockedCoverId: string | null;
}

interface CoverLockEntry { readonly coverId: string; readonly agentId: string; readonly position?: NavVec3; remainingTtl: number; }

export class CoverLockRegistry {
  readonly minAgentSpacing: number;
  private readonly locks = new Map<string, CoverLockEntry>();

  constructor(options: { readonly minAgentSpacing?: number } = {}) {
    this.minAgentSpacing = assertNonNeg(options.minAgentSpacing ?? 0, "minAgentSpacing");
  }
  get size(): number { return this.locks.size; }
  getOwner(coverId: string): string | undefined { return this.locks.get(coverId)?.agentId; }
  isLocked(coverId: string, excludeAgentId?: string): boolean {
    const e = this.locks.get(coverId);
    return e !== undefined && (excludeAgentId === undefined || e.agentId !== excludeAgentId);
  }
  isPositionBlocked(position: NavVec3, excludeAgentId?: string, minSpacing = this.minAgentSpacing): boolean {
    if (minSpacing <= 0) return false;
    const minSq = minSpacing * minSpacing;
    for (const e of this.locks.values()) {
      if ((excludeAgentId !== undefined && e.agentId === excludeAgentId) || !e.position) continue;
      if ((e.position[0] - position[0]) ** 2 + (e.position[1] - position[1]) ** 2 + (e.position[2] - position[2]) ** 2 < minSq) return true;
    }
    return false;
  }
  tryLock(coverId: string, agentId: string, position?: NavVec3, ttlSeconds = Infinity): boolean {
    if (!coverId || !agentId) throw new RangeError("coverId and agentId must be non-empty strings.");
    if (ttlSeconds !== Infinity) assertPos(ttlSeconds, "ttlSeconds");
    const pos = position ? assertVec3(position, "position") : undefined;
    const ex = this.locks.get(coverId);
    if ((ex && ex.agentId !== agentId) || (pos && this.isPositionBlocked(pos, agentId))) return false;
    for (const [k, v] of this.locks.entries()) if (v.agentId === agentId && k !== coverId) this.locks.delete(k);
    this.locks.set(coverId, { coverId, agentId, position: pos, remainingTtl: ttlSeconds });
    return true;
  }
  release(coverId: string, agentId?: string): boolean {
    const ex = this.locks.get(coverId);
    if (!ex || (agentId !== undefined && ex.agentId !== agentId)) return false;
    return this.locks.delete(coverId);
  }
  releaseAgent(agentId: string): number {
    let removed = 0;
    for (const [k, v] of this.locks.entries()) if (v.agentId === agentId) { this.locks.delete(k); removed++; }
    return removed;
  }
  tick(dt: number): void {
    const step = assertNonNeg(dt, "dt");
    for (const [k, e] of this.locks.entries()) {
      if (!Number.isFinite(e.remainingTtl)) continue;
      e.remainingTtl -= step;
      if (e.remainingTtl <= 0) this.locks.delete(k);
    }
  }
  clear(): void { this.locks.clear(); }
}

function generateEqsCandidates(spec: EqsGeneratorSpec): EqsCandidate[] {
  const out: EqsCandidate[] = [];
  if (spec.kind === "grid") {
    const c = assertVec3(spec.center, "grid.center"), ex = assertNonNeg(spec.extentX, "grid.extentX"), ez = assertNonNeg(spec.extentZ, "grid.extentZ");
    const sp = assertPos(spec.spacing, "grid.spacing"), y = spec.y !== undefined ? assertFinite(spec.y, "grid.y") : c[1];
    const nx = Math.floor((ex * 2) / sp), nz = Math.floor((ez * 2) / sp);
    for (let iz = 0, idx = 0; iz <= nz; iz++) {
      for (let ix = 0; ix <= nx; ix++) out.push({ id: `grid-${idx++}`, position: [c[0] - ex + ix * sp, y, c[2] - ez + iz * sp], tags: ["grid"] });
    }
  } else if (spec.kind === "ring") {
    const c = assertVec3(spec.center, "ring.center"), minR = assertNonNeg(spec.minRadius, "ring.minRadius"), maxR = assertPos(spec.maxRadius, "ring.maxRadius");
    if (maxR < minR) throw new RangeError("ring.maxRadius must be >= ring.minRadius.");
    const rings = Math.max(1, Math.floor(assertPos(spec.rings, "ring.rings"))), per = Math.max(1, Math.floor(assertPos(spec.pointsPerRing, "ring.pointsPerRing")));
    const y = spec.y !== undefined ? assertFinite(spec.y, "ring.y") : c[1];
    for (let r = 0, idx = 0; r < rings; r++) {
      const rad = rings === 1 ? maxR : minR + ((maxR - minR) * r) / (rings - 1);
      for (let p = 0; p < per; p++) {
        const a = (p / per) * Math.PI * 2;
        out.push({ id: `ring-${idx++}`, position: [c[0] + Math.cos(a) * rad, y, c[2] + Math.sin(a) * rad], tags: ["ring"] });
      }
    }
  } else if (spec.kind === "navmesh-points") {
    const c = spec.center ? assertVec3(spec.center, "navmesh.center") : undefined;
    const maxD = spec.maxDistance !== undefined ? assertPos(spec.maxDistance, "navmesh.maxDistance") : Infinity;
    for (const poly of spec.navMesh.polygons) {
      if (!c || dist3(c, poly.centroid) <= maxD) out.push({ id: `nav-poly-${poly.index}`, position: poly.centroid, tags: ["navmesh"] });
      if (spec.includeVertices) {
        poly.vertices.forEach((v, vi) => { if (!c || dist3(c, v) <= maxD) out.push({ id: `nav-vert-${poly.index}-${vi}`, position: v, tags: ["navmesh", "vertex"] }); });
      }
    }
  } else {
    spec.points.forEach((pt, i) => out.push({
      id: pt.id ?? `cover-${i}`, position: assertVec3(pt.position, `coverPoints[${i}].position`),
      coverNormal: pt.coverNormal ? assertVec3(pt.coverNormal, `coverPoints[${i}].coverNormal`) : undefined,
      height: pt.height, tags: pt.tags ? [...pt.tags] : ["cover"]
    }));
  }
  return out;
}

export function queryEnvironment(spec: EqsQuerySpec): EqsQueryResult {
  const generated = generateEqsCandidates(spec.generator);
  const filters = spec.filters ?? [], scorers = spec.scorers ?? [];
  scorers.forEach((s, i) => assertFinite(s.weight, `scorers[${i}].weight`));

  const filtered = generated.filter((cand) => filters.every((f) => {
    if (f.kind === "distance") {
      const d = dist3(cand.position, assertVec3(f.target, "filter.target"));
      return (f.min === undefined || d >= f.min) && (f.max === undefined || d <= f.max);
    }
    if (f.kind === "line-of-sight") return f.expectVisible !== Boolean(f.isOccluded(cand.position, assertVec3(f.target, "filter.target")));
    if (f.kind === "cover-available") return !f.registry.isLocked(cand.id, f.agentId) && !f.registry.isPositionBlocked(cand.position, f.agentId, f.minSpacing);
    if (f.kind === "navmesh-reachable") {
      const res = f.query.findPath(f.origin, cand.position);
      return res.found && (f.maxPathCost === undefined || res.cost <= f.maxPathCost);
    }
    return f.predicate(cand);
  }));

  const scored: EqsScoredCandidate[] = filtered.map((cand) => {
    const breakdown: Record<string, number> = {};
    let total = 0;
    scorers.forEach((sc, si) => {
      const key = sc.name ?? `${sc.kind}-${si}`;
      let raw = 0;
      if (sc.kind === "distance") {
        const d = dist3(cand.position, assertVec3(sc.target, "scorer.target")), maxD = assertPos(sc.maxDistance ?? 50, "scorer.maxDistance");
        const pref = sc.prefer ?? "closer";
        raw = pref === "closer" ? 1 - clamp01(d / maxD)
          : pref === "farther" ? clamp01(d / maxD)
          : 1 - clamp01(Math.abs(d - assertNonNeg(sc.idealDistance ?? maxD * 0.5, "scorer.idealDistance")) / maxD);
      } else if (sc.kind === "line-of-sight") {
        const vis = !sc.isOccluded(cand.position, assertVec3(sc.target, "scorer.target"));
        raw = (sc.preferVisible ?? true) ? (vis ? 1 : 0) : (vis ? 0 : 1);
      } else if (sc.kind === "dot-to-threat") {
        const th = assertVec3(sc.threatPosition, "scorer.threatPosition");
        const dx = th[0] - cand.position[0], dy = th[1] - cand.position[1], dz = th[2] - cand.position[2], tL = Math.hypot(dx, dy, dz);
        const ref: NavVec3 = cand.coverNormal ?? (sc.referenceOrigin
          ? [cand.position[0] - sc.referenceOrigin[0], cand.position[1] - sc.referenceOrigin[1], cand.position[2] - sc.referenceOrigin[2]]
          : [0, 0, 1]);
        const rL = Math.hypot(ref[0], ref[1], ref[2]);
        const dot = tL > EPS && rL > EPS ? (dx * ref[0] + dy * ref[1] + dz * ref[2]) / (tL * rL) : 0;
        const pref = sc.prefer ?? "facing-toward";
        raw = pref === "facing-toward" ? (dot + 1) * 0.5 : pref === "facing-away" ? (1 - dot) * 0.5 : 1 - Math.abs(dot);
      } else if (sc.kind === "path-cost") {
        const maxC = assertPos(sc.maxCost ?? 50, "scorer.maxCost"), pr = sc.query.findPath(sc.origin, cand.position);
        raw = pr.found ? 1 - clamp01(pr.cost / maxC) : 0;
      } else {
        raw = clamp01(assertFinite(sc.score(cand), `scorer[${key}]`));
      }
      const w = raw * sc.weight;
      breakdown[key] = w;
      total += w;
    });
    return { ...cand, score: total, breakdown };
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  let lockedCoverId: string | null = null;
  let best: EqsScoredCandidate | null = scored[0] ?? null;
  if (spec.lockRegistry && spec.requesterId) {
    best = null;
    for (const cand of scored) {
      if (spec.lockRegistry.tryLock(cand.id, spec.requesterId, cand.position, spec.lockTtlSeconds)) {
        lockedCoverId = cand.id; best = cand; break;
      }
    }
  }
  return { best, candidates: scored, generatedCount: generated.length, filteredCount: filtered.length, lockedCoverId };
}

/* ========================================================================= */
/* 3. Compiled Behavior Tree with UE5 Reactive Conditional Aborts            */
/* ========================================================================= */

export type BtStatus = "success" | "failure" | "running";
export type BtAbortMode = "none" | "self" | "lower-priority" | "both";

export class Blackboard {
  private readonly store = new Map<string, unknown>();
  private readonly listeners = new Map<string, Set<(value: unknown, previous: unknown) => void>>();

  constructor(initial?: Readonly<Record<string, unknown>>) {
    if (initial) for (const [k, v] of Object.entries(initial)) this.store.set(k, v);
  }
  get<T = unknown>(key: string): T | undefined { return this.store.get(key) as T | undefined; }
  has(key: string): boolean { return this.store.has(key); }
  keys(): string[] { return Array.from(this.store.keys()); }
  snapshot(): Record<string, unknown> { return Object.fromEntries(this.store.entries()); }
  set<T = unknown>(key: string, value: T): this {
    const prev = this.store.get(key);
    this.store.set(key, value);
    if (!Object.is(prev, value)) this.listeners.get(key)?.forEach((cb) => cb(value, prev));
    return this;
  }
  delete(key: string): boolean {
    const prev = this.store.get(key);
    if (!this.store.delete(key)) return false;
    this.listeners.get(key)?.forEach((cb) => cb(undefined, prev));
    return true;
  }
  subscribe(key: string, cb: (value: unknown, previous: unknown) => void): () => void {
    let set = this.listeners.get(key);
    if (!set) { set = new Set(); this.listeners.set(key, set); }
    set.add(cb);
    return () => { set?.delete(cb); };
  }
}

export interface BtTickContext { readonly dt: number; readonly elapsedTime: number; readonly blackboard: Blackboard; readonly data?: unknown; }
export interface BtUtilityChildSpec { readonly node: BtNodeSpec; readonly score: (ctx: BtTickContext) => number; }

export type BtNodeSpec =
  | { readonly kind: "action"; readonly name?: string; readonly run: (ctx: BtTickContext) => BtStatus; readonly onAbort?: (ctx: BtTickContext) => void }
  | { readonly kind: "condition"; readonly name?: string; readonly check: (ctx: BtTickContext) => boolean }
  | { readonly kind: "sequence"; readonly name?: string; readonly children: readonly BtNodeSpec[] }
  | { readonly kind: "selector"; readonly name?: string; readonly children: readonly BtNodeSpec[] }
  | { readonly kind: "parallel"; readonly name?: string; readonly policy?: "require-all" | "require-one"; readonly failurePolicy?: "require-one" | "require-all"; readonly children: readonly BtNodeSpec[] }
  | { readonly kind: "utility-selector"; readonly name?: string; readonly children: readonly BtUtilityChildSpec[] }
  | { readonly kind: "cooldown"; readonly name?: string; readonly duration: number; readonly child: BtNodeSpec }
  | { readonly kind: "inverter"; readonly name?: string; readonly child: BtNodeSpec }
  | { readonly kind: "repeater"; readonly name?: string; readonly count: number; readonly stopOnFailure?: boolean; readonly child: BtNodeSpec }
  | { readonly kind: "conditional-guard"; readonly name?: string; readonly condition: (ctx: BtTickContext) => boolean; readonly abortMode?: BtAbortMode; readonly child: BtNodeSpec };

export interface BtAbortEvent {
  readonly abortedNodeName: string;
  readonly triggeredByGuard: string;
  readonly mode: "self" | "lower-priority" | "utility-preempt" | "parallel-finish";
}

interface CompiledNode {
  readonly index: number; readonly kind: BtNodeSpec["kind"]; readonly name: string;
  readonly spec: BtNodeSpec; readonly childIndices: readonly number[];
  readonly utilityScorers?: readonly ((ctx: BtTickContext) => number)[];
}
interface NodeState { active: boolean; runningChildPos: number; readyAtTime: number; completedRepeats: number; parallelDone: BtStatus[]; }

export class BehaviorTree {
  private readonly nodes: CompiledNode[] = [];
  private readonly states: NodeState[] = [];
  private elapsedTime = 0;
  private lastTickStatus: BtStatus = "failure";
  private lastTickAborts: BtAbortEvent[] = [];

  constructor(root: BtNodeSpec) {
    this.compile(root);
    for (const node of this.nodes) {
      this.states.push({
        active: false, runningChildPos: -1, readyAtTime: -Infinity, completedRepeats: 0,
        parallelDone: node.kind === "parallel" ? new Array(node.childIndices.length).fill("running") : []
      });
    }
  }

  get nodeCount(): number { return this.nodes.length; }
  get lastStatus(): BtStatus { return this.lastTickStatus; }
  get lastAborts(): readonly BtAbortEvent[] { return this.lastTickAborts; }
  get activeNodeNames(): readonly string[] { return this.nodes.filter((_, i) => this.states[i]!.active).map((n) => n.name); }

  private compile(spec: BtNodeSpec): number {
    const index = this.nodes.length, name = spec.name ?? `${spec.kind}#${index}`;
    this.nodes.push({ index, kind: spec.kind, name, spec, childIndices: [] });
    let childIndices: number[] = [];
    let utilityScorers: ((ctx: BtTickContext) => number)[] | undefined;

    if (spec.kind === "sequence" || spec.kind === "selector" || spec.kind === "parallel") {
      if (!spec.children?.length) throw new RangeError(`BehaviorTree ${spec.kind} "${name}" requires at least one child.`);
      childIndices = spec.children.map((c) => this.compile(c));
    } else if (spec.kind === "utility-selector") {
      if (!spec.children?.length) throw new RangeError(`BehaviorTree utility-selector "${name}" requires at least one child.`);
      utilityScorers = spec.children.map((c) => c.score);
      childIndices = spec.children.map((c) => this.compile(c.node));
    } else if (spec.kind === "cooldown") {
      assertPos(spec.duration, `cooldown "${name}".duration`);
      childIndices = [this.compile(spec.child)];
    } else if (spec.kind === "inverter" || spec.kind === "conditional-guard") {
      childIndices = [this.compile(spec.child)];
    } else if (spec.kind === "repeater") {
      if (spec.count !== Infinity && (!Number.isInteger(spec.count) || spec.count < 1)) {
        throw new RangeError(`repeater "${name}".count must be an integer >= 1 or Infinity.`);
      }
      childIndices = [this.compile(spec.child)];
    } else if (spec.kind !== "action" && spec.kind !== "condition") {
      throw new RangeError(`Unsupported BehaviorTree node kind "${String((spec as { kind?: unknown }).kind)}".`);
    }
    this.nodes[index] = { index, kind: spec.kind, name, spec, childIndices, utilityScorers };
    return index;
  }

  private findLowerPriorityGuard(nodeIdx: number): CompiledNode | null {
    const node = this.nodes[nodeIdx]!;
    if (node.kind === "conditional-guard") {
      const m = (node.spec as Extract<BtNodeSpec, { kind: "conditional-guard" }>).abortMode ?? "none";
      if (m === "lower-priority" || m === "both") return node;
    }
    if (node.kind === "sequence" && node.childIndices.length > 0) return this.findLowerPriorityGuard(node.childIndices[0]!);
    if (node.kind === "cooldown" && this.elapsedTime >= this.states[nodeIdx]!.readyAtTime) return this.findLowerPriorityGuard(node.childIndices[0]!);
    if (node.kind === "repeater") return this.findLowerPriorityGuard(node.childIndices[0]!);
    return null;
  }

  private abortSubtree(nodeIdx: number, ctx: BtTickContext, mode: BtAbortEvent["mode"], guardName: string): void {
    const node = this.nodes[nodeIdx]!, st = this.states[nodeIdx]!;
    for (const cIdx of node.childIndices) if (this.states[cIdx]!.active) this.abortSubtree(cIdx, ctx, mode, guardName);
    if (st.active && node.kind === "action") {
      this.lastTickAborts.push({ abortedNodeName: node.name, triggeredByGuard: guardName, mode });
      (node.spec as Extract<BtNodeSpec, { kind: "action" }>).onAbort?.(ctx);
    }
    st.active = false; st.runningChildPos = -1; st.completedRepeats = 0; st.parallelDone.fill("running");
  }

  private tickNode(nodeIdx: number, ctx: BtTickContext): BtStatus {
    const node = this.nodes[nodeIdx]!, st = this.states[nodeIdx]!;
    switch (node.kind) {
      case "action": {
        const res = (node.spec as Extract<BtNodeSpec, { kind: "action" }>).run(ctx);
        st.active = res === "running";
        return res;
      }
      case "condition":
        st.active = false;
        return (node.spec as Extract<BtNodeSpec, { kind: "condition" }>).check(ctx) ? "success" : "failure";

      case "conditional-guard": {
        const sp = node.spec as Extract<BtNodeSpec, { kind: "conditional-guard" }>;
        const mode = sp.abortMode ?? "none", childIdx = node.childIndices[0]!;
        if (this.states[childIdx]!.active) {
          if ((mode === "self" || mode === "both") && !sp.condition(ctx)) {
            this.abortSubtree(childIdx, ctx, "self", node.name);
            st.active = false;
            return "failure";
          }
          const res = this.tickNode(childIdx, ctx);
          st.active = res === "running";
          return res;
        }
        if (!sp.condition(ctx)) { st.active = false; return "failure"; }
        const res = this.tickNode(childIdx, ctx);
        st.active = res === "running";
        return res;
      }

      case "selector": {
        let startPos = st.active && st.runningChildPos >= 0 ? st.runningChildPos : 0;
        if (st.active && startPos > 0) {
          for (let c = 0; c < startPos; c++) {
            const g = this.findLowerPriorityGuard(node.childIndices[c]!);
            if (g && (g.spec as Extract<BtNodeSpec, { kind: "conditional-guard" }>).condition(ctx)) {
              this.abortSubtree(node.childIndices[startPos]!, ctx, "lower-priority", g.name);
              startPos = c; break;
            }
          }
        }
        for (let i = startPos; i < node.childIndices.length; i++) {
          const res = this.tickNode(node.childIndices[i]!, ctx);
          if (res === "running") { st.active = true; st.runningChildPos = i; return "running"; }
          if (res === "success") { st.active = false; st.runningChildPos = -1; return "success"; }
        }
        st.active = false; st.runningChildPos = -1;
        return "failure";
      }

      case "sequence": {
        const startPos = st.active && st.runningChildPos >= 0 ? st.runningChildPos : 0;
        if (st.active && startPos > 0) {
          for (let c = 0; c < startPos; c++) {
            const g = this.findLowerPriorityGuard(node.childIndices[c]!);
            if (g && !(g.spec as Extract<BtNodeSpec, { kind: "conditional-guard" }>).condition(ctx)) {
              this.abortSubtree(node.childIndices[startPos]!, ctx, "lower-priority", g.name);
              st.active = false; st.runningChildPos = -1;
              return "failure";
            }
          }
        }
        for (let i = startPos; i < node.childIndices.length; i++) {
          const res = this.tickNode(node.childIndices[i]!, ctx);
          if (res === "running") { st.active = true; st.runningChildPos = i; return "running"; }
          if (res === "failure") { st.active = false; st.runningChildPos = -1; return "failure"; }
        }
        st.active = false; st.runningChildPos = -1;
        return "success";
      }

      case "parallel": {
        const sp = node.spec as Extract<BtNodeSpec, { kind: "parallel" }>;
        if (!st.active) st.parallelDone.fill("running");
        let succ = 0, fail = 0;
        for (let i = 0; i < node.childIndices.length; i++) {
          if (st.parallelDone[i] === "running") st.parallelDone[i] = this.tickNode(node.childIndices[i]!, ctx);
          if (st.parallelDone[i] === "success") succ++; else if (st.parallelDone[i] === "failure") fail++;
        }
        const n = node.childIndices.length;
        const failed = (sp.failurePolicy ?? "require-one") === "require-one" ? fail >= 1 : fail === n;
        const succeeded = (sp.policy ?? "require-all") === "require-one" ? succ >= 1 : succ === n;
        if (failed || succeeded) {
          for (const cIdx of node.childIndices) if (this.states[cIdx]!.active) this.abortSubtree(cIdx, ctx, "parallel-finish", node.name);
          st.parallelDone.fill("running"); st.active = false;
          return failed ? "failure" : "success";
        }
        st.active = true;
        return "running";
      }

      case "utility-selector": {
        const order = node.utilityScorers!.map((fn, pos) => ({ pos, score: assertFinite(fn(ctx), `utility-selector "${node.name}" score[${pos}]`) }))
          .sort((a, b) => b.score - a.score || a.pos - b.pos);
        const prevPos = st.active ? st.runningChildPos : -1;
        for (const { pos } of order) {
          const res = this.tickNode(node.childIndices[pos]!, ctx);
          if (res !== "failure") {
            if (prevPos >= 0 && pos !== prevPos) this.abortSubtree(node.childIndices[prevPos]!, ctx, "utility-preempt", node.name);
            st.active = res === "running"; st.runningChildPos = res === "running" ? pos : -1;
            return res;
          }
        }
        if (prevPos >= 0) this.abortSubtree(node.childIndices[prevPos]!, ctx, "utility-preempt", node.name);
        st.active = false; st.runningChildPos = -1;
        return "failure";
      }

      case "cooldown": {
        const sp = node.spec as Extract<BtNodeSpec, { kind: "cooldown" }>;
        if (!st.active && this.elapsedTime < st.readyAtTime) return "failure";
        const res = this.tickNode(node.childIndices[0]!, ctx);
        st.active = res === "running";
        if (res === "success") st.readyAtTime = this.elapsedTime + sp.duration;
        return res;
      }

      case "inverter": {
        const res = this.tickNode(node.childIndices[0]!, ctx);
        st.active = res === "running";
        return res === "running" ? "running" : res === "success" ? "failure" : "success";
      }

      case "repeater": {
        const sp = node.spec as Extract<BtNodeSpec, { kind: "repeater" }>;
        if (!st.active) st.completedRepeats = 0;
        const res = this.tickNode(node.childIndices[0]!, ctx);
        if (res === "running") { st.active = true; return "running"; }
        if (res === "failure" && (sp.stopOnFailure ?? true)) { st.active = false; st.completedRepeats = 0; return "failure"; }
        if (++st.completedRepeats >= sp.count) { st.active = false; st.completedRepeats = 0; return "success"; }
        st.active = true;
        return "running";
      }
    }
  }

  tick(dt: number, blackboard: Blackboard, data?: unknown): BtStatus {
    const stepDt = assertNonNeg(dt, "dt");
    this.elapsedTime += stepDt;
    this.lastTickAborts = [];
    this.lastTickStatus = this.tickNode(0, { dt: stepDt, elapsedTime: this.elapsedTime, blackboard, data });
    return this.lastTickStatus;
  }

  reset(blackboard?: Blackboard, data?: unknown): void {
    const ctx: BtTickContext = { dt: 0, elapsedTime: this.elapsedTime, blackboard: blackboard ?? new Blackboard(), data };
    if (this.states[0]?.active) this.abortSubtree(0, ctx, "self", "reset");
    for (const st of this.states) {
      st.active = false; st.runningChildPos = -1; st.readyAtTime = -Infinity; st.completedRepeats = 0; st.parallelDone.fill("running");
    }
    this.lastTickStatus = "failure"; this.lastTickAborts = [];
  }
}

/* ========================================================================= */
/* 4. Backward-Chaining A* GOAP Planner over Typed WorldState                */
/* ========================================================================= */

export type GoapValue = boolean | number | string;
export type GoapWorldState = Readonly<Record<string, GoapValue>>;

export interface GoapAction {
  readonly name: string;
  readonly preconditions: GoapWorldState;
  readonly effects: GoapWorldState;
  readonly cost: number | ((currentState: GoapWorldState, desiredSubgoal: GoapWorldState) => number);
  readonly isAvailable?: (currentState: GoapWorldState) => boolean;
}

export interface GoapPlanOptions { readonly maxIterations?: number; readonly maxPlanLength?: number; }
export interface GoapPlanResult {
  readonly found: boolean;
  readonly actions: readonly GoapAction[];
  readonly actionNames: readonly string[];
  readonly totalCost: number;
  readonly expandedNodes: number;
}

function unsatisfiedCount(desired: GoapWorldState, current: GoapWorldState): number {
  let n = 0;
  for (const [k, v] of Object.entries(desired)) if (current[k] !== v) n++;
  return n;
}

function stateSig(state: GoapWorldState): string {
  return Object.keys(state).sort().map((k) => `${k}=${typeof state[k]}:${String(state[k])}`).join("|");
}

interface GoapNode {
  readonly desired: GoapWorldState; readonly gCost: number; readonly fCost: number;
  readonly action: GoapAction | null; readonly parent: GoapNode | null; readonly depth: number; readonly sig: string;
}

export class GoapPlanner {
  private readonly list: GoapAction[] = [];

  constructor(actions: readonly GoapAction[] = []) {
    for (const a of actions) this.addAction(a);
  }
  get actions(): readonly GoapAction[] { return [...this.list]; }

  addAction(action: GoapAction): this {
    if (!action.name || typeof action.name !== "string") throw new RangeError("GoapAction.name must be a non-empty string.");
    if (this.list.some((a) => a.name === action.name)) throw new RangeError(`Duplicate GoapAction name "${action.name}".`);
    if (typeof action.cost === "number") assertNonNeg(action.cost, `GoapAction "${action.name}".cost`);
    else if (typeof action.cost !== "function") throw new RangeError(`GoapAction "${action.name}".cost must be a non-negative number or function.`);
    this.list.push(action);
    return this;
  }

  removeAction(name: string): boolean {
    const i = this.list.findIndex((a) => a.name === name);
    if (i < 0) return false;
    this.list.splice(i, 1);
    return true;
  }

  plan(currentState: GoapWorldState, goal: GoapWorldState, options: GoapPlanOptions = {}): GoapPlanResult {
    const maxIters = Math.max(1, Math.floor(assertPos(options.maxIterations ?? 4096, "maxIterations")));
    const maxLen = Math.max(1, Math.floor(assertPos(options.maxPlanLength ?? 32, "maxPlanLength")));
    if (unsatisfiedCount(goal, currentState) === 0) return { found: true, actions: [], actionNames: [], totalCost: 0, expandedNodes: 0 };

    const avail = this.list.filter((a) => !a.isAvailable || a.isAvailable(currentState));
    const hasDyn = avail.some((a) => typeof a.cost === "function");
    const minStatic = avail.reduce((m, a) => (typeof a.cost === "number" ? Math.min(m, a.cost) : m), Infinity);
    const hScale = hasDyn || !Number.isFinite(minStatic) ? 0 : minStatic;

    const startDesired: Record<string, GoapValue> = { ...goal };
    const startSig = stateSig(startDesired);
    const open: GoapNode[] = [{ desired: startDesired, gCost: 0, fCost: unsatisfiedCount(startDesired, currentState) * hScale, action: null, parent: null, depth: 0, sig: startSig }];
    const bestG = new Map<string, number>([[startSig, 0]]);
    let expandedNodes = 0;

    while (open.length > 0 && expandedNodes < maxIters) {
      let bestIdx = 0;
      for (let i = 1; i < open.length; i++) {
        const a = open[i]!, b = open[bestIdx]!;
        if (a.fCost < b.fCost - EPS || (Math.abs(a.fCost - b.fCost) <= EPS && a.depth < b.depth)) bestIdx = i;
      }
      const cur = open.splice(bestIdx, 1)[0]!;
      if ((bestG.get(cur.sig) ?? Infinity) + EPS < cur.gCost) continue;

      if (unsatisfiedCount(cur.desired, currentState) === 0) {
        const actions: GoapAction[] = [];
        for (let node: GoapNode | null = cur; node && node.action; node = node.parent) actions.push(node.action);
        return { found: true, actions, actionNames: actions.map((a) => a.name), totalCost: cur.gCost, expandedNodes };
      }
      if (cur.depth >= maxLen) continue;
      expandedNodes++;

      for (const act of avail) {
        let relevant = false, clobbers = false;
        for (const [dk, dv] of Object.entries(cur.desired)) {
          if (!Object.prototype.hasOwnProperty.call(act.effects, dk)) continue;
          if (act.effects[dk] !== dv) { clobbers = true; break; }
          relevant = true;
        }
        if (clobbers || !relevant) continue;

        const nextDesired: Record<string, GoapValue> = {};
        for (const [dk, dv] of Object.entries(cur.desired)) {
          if (!Object.prototype.hasOwnProperty.call(act.effects, dk)) nextDesired[dk] = dv;
        }
        let inconsistent = false;
        for (const [pk, pv] of Object.entries(act.preconditions)) {
          if (Object.prototype.hasOwnProperty.call(nextDesired, pk) && nextDesired[pk] !== pv) { inconsistent = true; break; }
          nextDesired[pk] = pv;
        }
        if (inconsistent) continue;

        const cost = typeof act.cost === "function" ? assertNonNeg(act.cost(currentState, cur.desired), `GoapAction "${act.name}".cost()`) : act.cost;
        const nextG = cur.gCost + cost, sig = stateSig(nextDesired);
        if (nextG >= (bestG.get(sig) ?? Infinity) - EPS) continue;
        bestG.set(sig, nextG);
        open.push({ desired: nextDesired, gCost: nextG, fCost: nextG + unsatisfiedCount(nextDesired, currentState) * hScale, action: act, parent: cur, depth: cur.depth + 1, sig });
      }
    }
    return { found: false, actions: [], actionNames: [], totalCost: Infinity, expandedNodes };
  }
}
