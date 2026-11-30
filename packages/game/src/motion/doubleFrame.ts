/**
 * One skinned or static mesh drawn this frame, for {@link detectSharedSkeleton}. Leave `skeletonId` out for
 * meshes without a skeleton.
 */
export interface DrawEntry {
  readonly meshId: string;
  readonly skeletonId?: string;
}

/** One suspected cause of a doubled or ghosted character. */
export interface DoubleFrameFinding {
  readonly kind: "shared-skeleton" | "coincident-model" | "double-blend";
  /** Readable sentence naming what was found, suitable for a log or a test failure message. */
  readonly detail: string;
  /** The mesh ids, instance ids or layer names involved. */
  readonly ids: readonly string[];
}

/** Combined result of {@link checkDoubleFrame}. `ok` is true when there are no findings. */
export interface DoubleFrameReport {
  readonly ok: boolean;
  readonly findings: readonly DoubleFrameFinding[];
}

/**
 * Two skinned meshes bound to one skeleton in the same frame draw the pose twice.
 * Returns one finding per skeleton that drives more than one distinct mesh id; entries without a `skeletonId` are ignored.
 * @example
 * ```ts
 * import { detectSharedSkeleton } from "@aura3d/engine/game";
 *
 * const findings = detectSharedSkeleton([
 *   { meshId: "hero-body", skeletonId: "hero-rig" },
 *   { meshId: "hero-body-lod1", skeletonId: "hero-rig" },
 *   { meshId: "crate" }
 * ]);
 * console.log(findings[0]?.detail); // "skeleton hero-rig drives 2 meshes"
 * ```
 */
export function detectSharedSkeleton(draws: readonly DrawEntry[]): DoubleFrameFinding[] {
  const bySkeleton = new Map<string, string[]>();
  for (const d of draws) {
    if (d.skeletonId === undefined) continue;
    const list = bySkeleton.get(d.skeletonId) ?? [];
    if (!list.includes(d.meshId)) list.push(d.meshId);
    bySkeleton.set(d.skeletonId, list);
  }
  const out: DoubleFrameFinding[] = [];
  for (const [skeleton, meshes] of bySkeleton) {
    if (meshes.length > 1) out.push({ kind: "shared-skeleton", detail: `skeleton ${skeleton} drives ${meshes.length} meshes`, ids: meshes });
  }
  return out;
}

/**
 * One placed copy of a model, for {@link detectCoincidentModels}. `modelId` identifies the source model and
 * `position` is in world metres.
 */
export interface ModelInstance {
  readonly id: string;
  readonly modelId: string;
  readonly position: readonly [number, number, number];
}

/**
 * Two instances of the same model at nearly the same place read as a ghost or doubled player.
 * Compares every pair, so cost grows with the square of the instance count. `epsilon` is the distance in metres
 * at or below which two instances count as overlapping (default 0.08).
 * @example
 * ```ts
 * import { detectCoincidentModels } from "@aura3d/engine/game";
 *
 * const findings = detectCoincidentModels([
 *   { id: "player", modelId: "runner", position: [0, 0, 0] },
 *   { id: "player-ghost", modelId: "runner", position: [0.02, 0, 0] }
 * ]);
 * console.log(findings[0]?.ids); // ["player", "player-ghost"]
 * ```
 */
export function detectCoincidentModels(instances: readonly ModelInstance[], epsilon = 0.08): DoubleFrameFinding[] {
  const out: DoubleFrameFinding[] = [];
  for (let i = 0; i < instances.length; i += 1) {
    for (let j = i + 1; j < instances.length; j += 1) {
      const a = instances[i]!;
      const b = instances[j]!;
      if (a.modelId !== b.modelId) continue;
      const d = Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1], a.position[2] - b.position[2]);
      if (d <= epsilon) out.push({ kind: "coincident-model", detail: `${a.id} and ${b.id} (${a.modelId}) are ${d.toFixed(3)} m apart`, ids: [a.id, b.id] });
    }
  }
  return out;
}

/**
 * One animation layer as currently applied to a character, for {@link detectDoubleBlend}. `blendMode` defaults
 * to `"override"`.
 */
export interface AnimLayer {
  readonly name: string;
  readonly clip: string;
  readonly weight: number;
  readonly blendMode?: "override" | "additive";
}

/**
 * Override layers summing past 1, or one clip applied on two layers, give the doubled look.
 * Layers with a weight of 0.001 or less are ignored. Additive layers are left out of the weight sum but still count
 * toward the same-clip check.
 * @example
 * ```ts
 * import { detectDoubleBlend } from "@aura3d/engine/game";
 *
 * const findings = detectDoubleBlend([
 *   { name: "base", clip: "run", weight: 1 },
 *   { name: "upper", clip: "aim", weight: 0.5 }
 * ]);
 * console.log(findings[0]?.detail); // "override layers sum to 1.500"
 * ```
 */
export function detectDoubleBlend(layers: readonly AnimLayer[]): DoubleFrameFinding[] {
  const out: DoubleFrameFinding[] = [];
  const active = layers.filter((l) => l.weight > 1e-3);
  const overrideSum = active.filter((l) => (l.blendMode ?? "override") === "override").reduce((s, l) => s + l.weight, 0);
  if (overrideSum > 1.001) out.push({ kind: "double-blend", detail: `override layers sum to ${overrideSum.toFixed(3)}`, ids: active.map((l) => l.name) });
  const byClip = new Map<string, string[]>();
  for (const l of active) byClip.set(l.clip, [...(byClip.get(l.clip) ?? []), l.name]);
  for (const [clip, names] of byClip) {
    if (names.length > 1) out.push({ kind: "double-blend", detail: `clip ${clip} is applied on ${names.length} layers`, ids: names });
  }
  return out;
}

/**
 * Runs the three double-draw detectors ({@link detectSharedSkeleton}, {@link detectCoincidentModels},
 * {@link detectDoubleBlend}) over whichever inputs you supply and merges their findings. Pure; use it in a test or
 * a debug overlay when a character looks ghosted or doubled.
 * @example
 * ```ts
 * import { checkDoubleFrame } from "@aura3d/engine/game";
 *
 * const report = checkDoubleFrame({
 *   draws: [{ meshId: "hero-body", skeletonId: "hero-rig" }],
 *   instances: [{ id: "player", modelId: "runner", position: [0, 0, 0] }],
 *   layers: [{ name: "base", clip: "run", weight: 1 }, { name: "aim", clip: "aim", weight: 0.4, blendMode: "additive" }]
 * });
 * if (!report.ok) console.warn(report.findings.map((finding) => finding.detail).join("; "));
 * ```
 */
export function checkDoubleFrame(input: { readonly draws?: readonly DrawEntry[]; readonly instances?: readonly ModelInstance[]; readonly layers?: readonly AnimLayer[]; readonly epsilon?: number }): DoubleFrameReport {
  const findings = [
    ...detectSharedSkeleton(input.draws ?? []),
    ...detectCoincidentModels(input.instances ?? [], input.epsilon),
    ...detectDoubleBlend(input.layers ?? [])
  ];
  return { ok: findings.length === 0, findings };
}
