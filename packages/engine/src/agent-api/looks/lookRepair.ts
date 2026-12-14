/** Per-view settings owned by a capture adapter. Only explicitly inferred fields are writable. */
export interface AuraLookSettings {
  readonly near?: number;
  readonly far?: number;
  readonly tangentSign?: number;
  readonly environmentIntensity?: number;
  readonly visible?: boolean;
  readonly outputTransfer?: "linear" | "srgb";
  readonly ambientOcclusion?: boolean;
  readonly controlGain?: number;
  readonly exposure?: number;
  readonly historyWeight?: number;
  readonly shadowResolution?: number;
}

export interface AuraLookObservation {
  readonly scenePath: string;
  readonly view: string | number;
  readonly seed: number;
  readonly settings: AuraLookSettings;
  readonly inferred: readonly (keyof AuraLookSettings)[];
  readonly intentionalDarkness?: boolean;
  /** Positive view-space depths of mandatory geometry. */
  readonly depth?: readonly [number, number];
  /** Sign computed from dot(cross(normal, tangent), bitangent). */
  readonly referenceSign?: -1 | 1;
  readonly ibl?: { readonly expected: number; readonly sampled: number; readonly bound: boolean };
  readonly expectedTriangles?: number;
  readonly drawnTriangles?: number;
  readonly unresolvedAsset?: string;
  readonly srgbEncodes?: number;
  readonly bakedAO?: boolean;
  readonly control?: { readonly input: number; readonly expectedDelta: number; readonly observedDelta: number };
  /** Matched control frame and capture, normalized over the same subject mask. */
  readonly mask?: {
    readonly blackFraction: number; readonly whiteFraction: number;
    readonly referenceExposure?: number;
    readonly referenceBlack: number; readonly referenceWhite: number;
    readonly trailError: number; readonly trailTolerance: number;
  };
  readonly shadowBudgetTexels?: number;
}

export type AuraLookPatch = {
  [K in keyof AuraLookSettings]-?: {
    readonly field: K;
    readonly before: NonNullable<AuraLookSettings[K]>;
    readonly after: NonNullable<AuraLookSettings[K]>;
  }
}[keyof AuraLookSettings];

export interface AuraLookFinding {
  readonly code: "look/clipping" | "look/tangent-sign" | "look/lost-ibl" | "look/missing-geometry"
    | "look/unresolved-asset" | "look/double-transfer" | "look/baked-ao-overlap" | "look/ineffective-control"
    | "look/crushed-shadows" | "look/white-clipping" | "look/temporal-trails" | "look/shadow-budget";
  readonly scenePath: string;
  readonly view: string | number;
  readonly seed: number;
  readonly severity: "warning" | "error";
  readonly confidence: "observed";
  readonly evidence: AuraLookObservation;
  readonly units: string;
  readonly expectedImpact: string;
  readonly repair: string;
  readonly patch?: AuraLookPatch;
  /** Estimated change in GPU storage. Null when the adapter must measure it. */
  readonly estimatedBytes: number | null;
}

export function diagnoseLook(o: AuraLookObservation): AuraLookFinding[] {
  const findings: AuraLookFinding[] = [];
  const s = o.settings;
  function add(code: AuraLookFinding["code"], units: string, expectedImpact: string, repair: string,
    patch?: AuraLookPatch, estimatedBytes: number | null = 0): void {
    const eligible = patch && o.inferred.includes(patch.field) && patch.before !== patch.after
      && (typeof patch.after !== "number" || Number.isFinite(patch.after));
    findings.push({
      code, scenePath: o.scenePath, view: o.view, seed: o.seed, evidence: o,
      severity: code === "look/missing-geometry" || code === "look/unresolved-asset" ? "error" : "warning",
      confidence: "observed", units, expectedImpact, repair, estimatedBytes,
      ...(eligible ? { patch } : {})
    });
  }
  if (o.depth && o.depth[0] > 0 && o.depth[1] >= o.depth[0]) {
    if (s.near !== undefined && s.near > o.depth[0]) {
      add("look/clipping", "world units", "foreground cut off", "Reduce camera near to 90% of minimum depth.",
        { field: "near", before: s.near, after: o.depth[0] * 0.9 });
    }
    if (s.far !== undefined && s.far < o.depth[1]) {
      add("look/clipping", "world units", "background cut off", "Extend camera far beyond maximum depth by 10%.",
        { field: "far", before: s.far, after: o.depth[1] * 1.1 });
    }
  }
  if (o.referenceSign !== undefined && s.tangentSign !== undefined && s.tangentSign !== o.referenceSign) {
    add("look/tangent-sign", "sign", "inverted normal map", "Restore tangent.w from the bitangent orientation.",
      { field: "tangentSign", before: s.tangentSign, after: o.referenceSign });
  }
  if (!o.intentionalDarkness && o.ibl && o.ibl.expected > 0 && (!o.ibl.bound || o.ibl.sampled <= 0)) {
    add("look/lost-ibl", "linear radiance", "black indirect light",
      o.ibl.bound ? "Restore probe intensity or inspect the linear probe texture." : "Bind the probe on this draw.",
      o.ibl.bound && s.environmentIntensity === 0 ? { field: "environmentIntensity", before: 0, after: 1 } : undefined, null);
  }
  if (o.unresolvedAsset) {
    add("look/unresolved-asset", "asset", "missing resource", `Resolve ${o.unresolvedAsset} in the asset manifest before rendering.`, undefined, null);
  } else if ((o.expectedTriangles ?? 0) > 0 && o.drawnTriangles === 0) {
    add("look/missing-geometry", "triangles", "missing subject", "Restore visibility and check the draw's culling bounds.",
      s.visible === false ? { field: "visible", before: false, after: true } : undefined, null);
  }
  if ((o.srgbEncodes ?? 0) > 1) {
    add("look/double-transfer", "sRGB encodes", "washed out color", "Leave exactly one sRGB encode at presentation.",
      s.outputTransfer === "srgb" && o.srgbEncodes === 2 ? { field: "outputTransfer", before: "srgb", after: "linear" } : undefined);
  }
  if (o.bakedAO && s.ambientOcclusion) {
    add("look/baked-ao-overlap", "AO layers", "double darkening", "Disable screen-space AO on the baked surface.",
      { field: "ambientOcclusion", before: true, after: false }, null);
  }
  if (o.control && Math.abs(o.control.input) > 0 && Math.abs(o.control.expectedDelta) > 0 && o.control.observedDelta === 0) {
    add("look/ineffective-control", "delta", "unresponsive input", "Restore the measured gain and verify the input binding.",
      s.controlGain === 0 ? { field: "controlGain", before: 0, after: o.control.expectedDelta / o.control.input } : undefined);
  }
  const m = o.mask;
  if (m) {
    const black = !o.intentionalDarkness && m.blackFraction > m.referenceBlack + 0.05;
    const white = m.whiteFraction > m.referenceWhite + 0.05;
    if (black) add("look/crushed-shadows", "pixel fraction", "lost shadow detail", "Match the reference exposure and recheck highlight detail.",
      !white && s.exposure !== undefined && m.referenceExposure !== undefined && m.referenceExposure > s.exposure ? { field: "exposure", before: s.exposure, after: m.referenceExposure } : undefined);
    if (white) add("look/white-clipping", "pixel fraction", "lost highlights", "Match the reference exposure and recheck shadow detail.",
      !black && s.exposure !== undefined && m.referenceExposure !== undefined && m.referenceExposure > 0 && m.referenceExposure < s.exposure ? { field: "exposure", before: s.exposure, after: m.referenceExposure } : undefined);
    if (m.trailError > m.trailTolerance) add("look/temporal-trails", "mask error", "ghosting", "Reject history at disocclusion.",
      s.historyWeight !== undefined ? { field: "historyWeight", before: s.historyWeight, after: 0 } : undefined);
  }
  if (o.shadowBudgetTexels && o.shadowBudgetTexels >= 1 && s.shadowResolution && s.shadowResolution ** 2 > o.shadowBudgetTexels) {
    const after = 2 ** Math.floor(Math.log2(Math.sqrt(o.shadowBudgetTexels)));
    add("look/shadow-budget", "texels", "excess shadow storage", "Fit the square depth map to the texel budget.",
      { field: "shadowResolution", before: s.shadowResolution, after }, 4 * (after ** 2 - s.shadowResolution ** 2));
  }
  return findings;
}

/** Immutable candidate. The caller scores both frames against the same clean control (lower error is better). */
export function repairLook(observation: AuraLookObservation, score: (settings: AuraLookSettings, seed: number) => number) {
  const original = observation.settings;
  const changes = diagnoseLook(observation).flatMap(f => f.patch ? [f.patch] : []);
  const candidate = { ...original };
  for (const patch of changes) Object.assign(candidate, { [patch.field]: patch.after });
  const before = changes.length ? score(Object.freeze({ ...original }), observation.seed) : undefined;
  const after = changes.length ? score(Object.freeze(candidate), observation.seed) : undefined;
  const accepted = before !== undefined && after !== undefined && Number.isFinite(before) && Number.isFinite(after) && after < before;
  return {
    settings: accepted ? candidate : original,
    patches: accepted ? changes : [],
    before, after, accepted,
    undo: () => original
  };
}
