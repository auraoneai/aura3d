/**
 * runbook.ts — production runbook + slideshow-risk analysis (Part III, P3-WP-11).
 *
 * The runbook is the fixed order an episode moves through:
 *   brief → storyboard → proof → render → compose → review → publish
 * Each stage names the artifacts it needs, the artifacts it leaves behind (project-relative path
 * patterns; `*` matches within one path segment), and its success criteria. `computeRunbookStatus`
 * turns "which files exist + what they say" into the current stage, what is missing, and the
 * next command. It is pure: callers inject the file listing and a JSON reader.
 *
 * Slideshow risk: a shot is flagged when nothing moves — the camera rail travels less than 2 % of
 * the subject distance, no 3D explainer beat plays over it, no character walks more than 0.1 m,
 * and at most one overlay appears. If flagged shots cover more than 30 % of the runtime the plan
 * will render as stills with slow pans, and the gate fails (advisory in preview).
 */
import type { EpisodeDocument, RunbookStageId, RunbookState, ShotCameraRailSpec, ShotSpec, Vec3 } from "./episode-document";

export type RunbookStage = RunbookStageId;

export interface RunbookStageSpec {
  readonly stage: RunbookStage;
  readonly requires: readonly string[];
  readonly produces: readonly string[];
  readonly success: readonly string[];
}

export const RUNBOOK_STAGES: readonly RunbookStage[] = ["brief", "storyboard", "proof", "render", "compose", "review", "publish"];

export const RUNBOOK_PATHS = {
  document: "dist/scene/working.document.json",
  proof: "dist/episodes/proof/proof.json",
  plates: "dist/episodes/scene/plate-manifest*.json",
  editorial: "dist/episodes/editorial/editorial-summary.json",
  review: "dist/episodes/review/*.json",
  qc: "dist/episodes/broadcast/qc.json",
  youtube: "dist/episodes/broadcast/youtube-manifest.json"
} as const;

/** The default runbook. Success criteria name the QC gates / records that prove each stage. */
export const DEFAULT_RUNBOOK: readonly RunbookStageSpec[] = [
  {
    stage: "brief",
    requires: [],
    produces: [RUNBOOK_PATHS.document],
    success: ["working document exists and validates"]
  },
  {
    stage: "storyboard",
    requires: [RUNBOOK_PATHS.document],
    produces: [RUNBOOK_PATHS.document],
    success: ["≥ 2 shots", "editorial overlays present", "dialogue lines present", "slideshowRisk (pre-compose) not failing"]
  },
  {
    stage: "proof",
    requires: [RUNBOOK_PATHS.document],
    produces: [RUNBOOK_PATHS.proof],
    success: ["proof.json realGpuVerified"]
  },
  {
    stage: "render",
    requires: [RUNBOOK_PATHS.document, RUNBOOK_PATHS.proof],
    produces: [RUNBOOK_PATHS.plates],
    success: ["realGpuProvenance (plate-manifest realGpuVerified)"]
  },
  {
    stage: "compose",
    requires: [RUNBOOK_PATHS.plates],
    produces: [RUNBOOK_PATHS.editorial],
    success: ["editorial-summary.json written", "slideshowRisk", "textSafety"]
  },
  {
    stage: "review",
    requires: [RUNBOOK_PATHS.editorial],
    produces: [RUNBOOK_PATHS.review],
    success: ["review approved (no blocking markers)"]
  },
  {
    stage: "publish",
    requires: [RUNBOOK_PATHS.qc],
    produces: [RUNBOOK_PATHS.youtube],
    success: ["broadcast QC passed (all gates incl. slopLint, slideshowRisk)", "youtube-manifest.json written"]
  }
];

export const RUNBOOK_NEXT_COMMAND: Readonly<Record<RunbookStage, string>> = {
  brief: 'pnpm scene new --prompt "<your episode>"',
  storyboard: "pnpm scene storyboard --script narration.txt",
  proof: "pnpm scene proof",
  render: "pnpm scene render --export-plates --require-real-gpu",
  compose: "pnpm scene compose",
  review: "pnpm scene review",
  publish: "pnpm scene qc && pnpm scene publish --dry-run"
};

// ---------------------------------------------------------------------------
// Pattern matching
// ---------------------------------------------------------------------------
function patternRe(pattern: string): RegExp {
  const body = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join("[^/]*");
  return new RegExp(`^${body}$`);
}

/** Project-relative files matching `pattern` (forward slashes). */
export function matchArtifacts(pattern: string, files: readonly string[]): string[] {
  const re = patternRe(pattern);
  return files.map((f) => f.replace(/\\/g, "/").replace(/^\.\//, "")).filter((f) => re.test(f)).sort();
}

// ---------------------------------------------------------------------------
// Slideshow risk (pure)
// ---------------------------------------------------------------------------
export const SLIDESHOW_RAIL_FRACTION = 0.02;
export const SLIDESHOW_CHARACTER_MOVE_M = 0.1;
export const SLIDESHOW_MAX_OVERLAYS = 1;
export const SLIDESHOW_FAIL_FRACTION = 0.3;

export interface SlideshowShotRisk {
  readonly shotId: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly railDisplacement: number;
  readonly subjectDistance: number;
  readonly cameraStatic: boolean;
  readonly explainer3d: boolean;
  readonly characterMotion: boolean;
  readonly overlayCount: number;
  readonly flagged: boolean;
}

export interface SlideshowRiskReport {
  readonly aspect: "16:9" | "9:16";
  readonly runtimeSec: number;
  readonly flaggedSec: number;
  readonly flaggedFraction: number;
  readonly failed: boolean;
  readonly shots: readonly SlideshowShotRisk[];
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function overlapSec(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

function railFor(shot: ShotSpec, aspect: "16:9" | "9:16"): { rail: ShotCameraRailSpec | undefined; subject: Vec3 } {
  if (aspect === "9:16" && shot.cameraPortrait) {
    return { rail: shot.cameraPortrait.rail ?? shot.cameraRail, subject: shot.cameraPortrait.cameraSubject ?? shot.cameraSubject };
  }
  return { rail: shot.cameraRail, subject: shot.cameraSubject };
}

function primaryAspect(doc: EpisodeDocument): "16:9" | "9:16" {
  return doc.editorial?.aspectRatios?.[0] === "9:16" ? "9:16" : "16:9";
}

/**
 * Camera travel over the shot: rail position change, plus the arc swept by an aim change
 * (look-at travel scaled to the subject distance) and a zoom (FOV change as a share of distance),
 * so a pure pan or push-in counts as movement.
 */
function railTravel(rail: ShotCameraRailSpec | undefined, subject: Vec3): { travel: number; subjectDistance: number } {
  if (!rail) return { travel: 0, subjectDistance: 0 };
  const subjectDistance = (dist(rail.from, rail.lookAtFrom ?? subject) + dist(rail.to, rail.lookAtTo ?? subject)) / 2;
  let travel = dist(rail.from, rail.to);
  if (rail.lookAtFrom && rail.lookAtTo) travel = Math.max(travel, dist(rail.lookAtFrom, rail.lookAtTo));
  if (typeof rail.fovFrom === "number" && typeof rail.fovTo === "number" && rail.fovFrom > 0) {
    travel = Math.max(travel, (Math.abs(rail.fovTo - rail.fovFrom) / rail.fovFrom) * subjectDistance);
  }
  return { travel, subjectDistance };
}

function characterMoves(doc: EpisodeDocument, shot: ShotSpec): boolean {
  for (const cb of doc.blocking ?? []) {
    for (const sb of cb.shots) {
      if (sb.shotId !== shot.shotId) continue;
      const pts = sb.waypoints.map((w) => w.position);
      for (let i = 0; i < pts.length; i += 1) {
        for (let j = i + 1; j < pts.length; j += 1) if (dist(pts[i]!, pts[j]!) > SLIDESHOW_CHARACTER_MOVE_M) return true;
      }
    }
  }
  return false;
}

/** Per-shot slideshow analysis for one aspect (default: the document's primary aspect). */
export function analyzeSlideshowRisk(doc: EpisodeDocument, aspect: "16:9" | "9:16" = primaryAspect(doc)): SlideshowRiskReport {
  const shots = [...(doc.shots ?? [])].sort((a, b) => a.startTime - b.startTime);
  const overlays = doc.editorial?.overlays ?? [];
  const beats = doc.explainer3d ?? [];
  const risks: SlideshowShotRisk[] = shots.map((s) => {
    const { rail, subject } = railFor(s, aspect);
    const { travel, subjectDistance } = railTravel(rail, subject);
    const cameraStatic = !rail || subjectDistance <= 0 ? true : travel < SLIDESHOW_RAIL_FRACTION * subjectDistance;
    const explainer3d = beats.some((b) => overlapSec(s.startTime, s.endTime, b.startSec, b.endSec) > 0);
    const characterMotion = characterMoves(doc, s);
    const overlayCount = overlays.filter((o) => overlapSec(s.startTime, s.endTime, o.startSec, o.endSec) > 0).length;
    const flagged = cameraStatic && !explainer3d && !characterMotion && overlayCount <= SLIDESHOW_MAX_OVERLAYS;
    return {
      shotId: s.shotId,
      startTime: s.startTime,
      endTime: s.endTime,
      railDisplacement: Math.round(travel * 1000) / 1000,
      subjectDistance: Math.round(subjectDistance * 1000) / 1000,
      cameraStatic,
      explainer3d,
      characterMotion,
      overlayCount,
      flagged
    };
  });
  const runtimeSec = risks.reduce((a, r) => a + Math.max(0, r.endTime - r.startTime), 0);
  const flaggedSec = risks.filter((r) => r.flagged).reduce((a, r) => a + Math.max(0, r.endTime - r.startTime), 0);
  const flaggedFraction = runtimeSec > 0 ? flaggedSec / runtimeSec : 0;
  return {
    aspect,
    runtimeSec: Math.round(runtimeSec * 1000) / 1000,
    flaggedSec: Math.round(flaggedSec * 1000) / 1000,
    flaggedFraction: Math.round(flaggedFraction * 1000) / 1000,
    failed: flaggedFraction > SLIDESHOW_FAIL_FRACTION,
    shots: risks
  };
}

/** Worst slideshow risk across every aspect the episode ships. */
export function analyzeSlideshowRiskAllAspects(doc: EpisodeDocument): SlideshowRiskReport {
  const aspects = [...new Set((doc.editorial?.aspectRatios ?? []).filter((a) => a === "16:9" || a === "9:16"))];
  const reports = (aspects.length > 0 ? aspects : [primaryAspect(doc)]).map((a) => analyzeSlideshowRisk(doc, a));
  return reports.reduce((worst, r) => (r.flaggedFraction > worst.flaggedFraction ? r : worst), reports[0]!);
}

// ---------------------------------------------------------------------------
// Status (pure)
// ---------------------------------------------------------------------------
export interface RunbookStatusInput {
  /** Project-relative files that exist (forward slashes). */
  readonly files: readonly string[];
  /** The working document (null when there is none / it does not parse). */
  readonly doc: EpisodeDocument | null;
  /** Reads a project-relative JSON file (returns null when unreadable). */
  readonly readJson?: (path: string) => unknown;
  readonly runbook?: readonly RunbookStageSpec[];
}

export interface RunbookStageStatus {
  readonly stage: RunbookStage;
  readonly done: boolean;
  readonly missing: readonly string[];
  readonly failedCriteria: readonly string[];
  readonly found: readonly string[];
  /** Marked complete in `doc.runbookState` (used when no file evidence is checkable). */
  readonly marked: boolean;
}

export interface RunbookStatus {
  /** First stage that is not done (null when every stage is done). */
  readonly current: RunbookStage | null;
  readonly stages: readonly RunbookStageStatus[];
  readonly missing: readonly string[];
  readonly failedCriteria: readonly string[];
  readonly nextCommand: string | null;
  readonly slideshowRisk: SlideshowRiskReport | null;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
}

function stageCriteria(stage: RunbookStage, input: RunbookStatusInput, found: Record<string, string[]>, slideshow: SlideshowRiskReport | null): string[] {
  const failed: string[] = [];
  const read = (p: string): Record<string, unknown> | null => asRecord(input.readJson?.(p) ?? null);
  const doc = input.doc;
  switch (stage) {
    case "brief":
      if (!doc) failed.push("working document missing or unreadable");
      break;
    case "storyboard":
      if (!doc) break;
      if ((doc.shots?.length ?? 0) < 2) failed.push("fewer than 2 shots");
      if ((doc.editorial?.overlays?.length ?? 0) === 0) failed.push("no editorial overlays");
      if ((doc.dialogue?.lines?.length ?? 0) === 0) failed.push("no dialogue lines");
      if (slideshow?.failed) failed.push(`slideshowRisk: ${(slideshow.flaggedFraction * 100).toFixed(0)}% of runtime would play as stills`);
      break;
    case "proof": {
      const p = found[RUNBOOK_PATHS.proof]?.[0];
      const rec = p ? read(p) : null;
      if (p && input.readJson && rec?.realGpuVerified !== true) failed.push("proof.json is not real-GPU verified");
      break;
    }
    case "render": {
      const manifests = found[RUNBOOK_PATHS.plates] ?? [];
      if (manifests.length > 0 && input.readJson && !manifests.some((m) => read(m)?.realGpuVerified === true)) {
        failed.push("no plate manifest is real-GPU verified");
      }
      break;
    }
    case "compose":
      if (slideshow?.failed) failed.push(`slideshowRisk: ${(slideshow.flaggedFraction * 100).toFixed(0)}% of runtime flagged`);
      break;
    case "review": {
      const reviews = found[RUNBOOK_PATHS.review] ?? [];
      if (reviews.length > 0 && input.readJson) {
        const approved = reviews.some((r) => {
          const rec = read(r);
          if (!rec) return false;
          const markers = Array.isArray(rec.markers) ? (rec.markers as { blocking?: boolean; resolvedBy?: string }[]) : [];
          return rec.approved === true || (rec.firstWord === "ship" && !markers.some((m) => m.blocking && !m.resolvedBy));
        });
        if (!approved) failed.push("no approved review");
      }
      break;
    }
    case "publish": {
      const qc = matchArtifacts(RUNBOOK_PATHS.qc, input.files)[0];
      if (qc && input.readJson && read(qc)?.passed !== true) failed.push("broadcast QC has not passed");
      break;
    }
  }
  return failed;
}

/** Current stage, missing artifacts and next command for a project. */
export function computeRunbookStatus(input: RunbookStatusInput): RunbookStatus {
  const runbook = input.runbook ?? DEFAULT_RUNBOOK;
  const state: RunbookState | undefined = input.doc?.runbookState;
  const slideshow = input.doc && (input.doc.shots?.length ?? 0) > 0 ? analyzeSlideshowRiskAllAspects(input.doc) : null;
  const stages: RunbookStageStatus[] = runbook.map((spec) => {
    const found: Record<string, string[]> = {};
    const missing: string[] = [];
    for (const pattern of [...spec.requires, ...spec.produces]) {
      if (found[pattern]) continue;
      const hits = matchArtifacts(pattern, input.files);
      found[pattern] = hits;
      if (hits.length === 0) missing.push(pattern);
    }
    const failedCriteria = stageCriteria(spec.stage, input, found, slideshow);
    const marked = state?.completed?.includes(spec.stage) === true;
    return {
      stage: spec.stage,
      done: missing.length === 0 && failedCriteria.length === 0,
      missing: [...new Set(missing)],
      failedCriteria,
      found: [...new Set(Object.values(found).flat())].sort(),
      marked
    };
  });
  const currentIdx = stages.findIndex((s) => !s.done);
  const current = currentIdx >= 0 ? stages[currentIdx]! : null;
  return {
    current: current?.stage ?? null,
    stages,
    missing: current?.missing ?? [],
    failedCriteria: current?.failedCriteria ?? [],
    nextCommand: current ? RUNBOOK_NEXT_COMMAND[current.stage] : null,
    slideshowRisk: slideshow
  };
}

/** Pure update of `doc.runbookState` marking `stage` complete. */
export function markRunbookStage(doc: EpisodeDocument, stage: RunbookStage, opts: { readonly at?: string; readonly note?: string } = {}): EpisodeDocument {
  const prev = doc.runbookState;
  const completed = RUNBOOK_STAGES.filter((s) => s === stage || prev?.completed?.includes(s));
  return {
    ...doc,
    runbookState: {
      completed,
      updatedAt: opts.at ?? new Date().toISOString(),
      ...(prev?.notes || opts.note ? { notes: { ...(prev?.notes ?? {}), ...(opts.note ? { [stage]: opts.note } : {}) } } : {})
    }
  };
}

/** Human-readable status block for `scene status`. */
export function formatRunbookStatus(status: RunbookStatus): string {
  const lines: string[] = [];
  for (const s of status.stages) {
    const mark = s.done ? "done" : s.stage === status.current ? "NOW " : "    ";
    lines.push(`  [${mark}] ${s.stage}${s.marked && !s.done ? " (marked complete, evidence missing)" : ""}`);
  }
  lines.unshift(status.current ? `stage: ${status.current}` : "stage: complete (every runbook stage has its artifacts)");
  if (status.missing.length > 0) lines.push(`missing: ${status.missing.join(", ")}`);
  for (const c of status.failedCriteria) lines.push(`not met: ${c}`);
  if (status.slideshowRisk) {
    const r = status.slideshowRisk;
    lines.push(`slideshow risk (${r.aspect}): ${(r.flaggedFraction * 100).toFixed(0)}% of runtime flagged${r.failed ? " — FAIL (> 30%)" : ""}`);
  }
  if (status.nextCommand) lines.push(`next: ${status.nextCommand}`);
  return lines.join("\n");
}
