import type { AuraAssetRef } from "./nodes/types.js";
import {
  createGameAssetReadinessManifest,
  createGameAssetValidationIssue,
  gameAssetValidationContractVersion,
  validateGameAssetReadiness,
  type GameAssetReadinessManifest,
  type GameAssetValidationIssue,
  type GameAssetValidationPolicy,
  type GameAssetValidationReport,
  type GameAssetValidationStatus
} from "./GameAssetValidation.js";
import {
  collectCharacterAssemblyAssets,
  validateCharacterAssemblyPlan,
  type CharacterAssemblyPlan,
  type CharacterAssemblyValidationPolicy,
  type CharacterAssemblyValidationReport
} from "./CharacterAssembly.js";

/**
 * States that a route (a page or game URL path) uses a set of typed model assets, so the evidence report can list the
 * routes of each asset. `purpose` is a free-text note such as "player character".
 */
export interface AssetEvidenceRouteUsage {
  readonly route: string;
  readonly assets: readonly AuraAssetRef<"model">[];
  readonly purpose?: string | undefined;
}

/**
 * A screenshot offered as proof that assets render on a route. `path` or `hash` makes it count as evidence;
 * `reviewed` records that a person looked at it, and a reviewed screenshot with a `hash` is what
 * `requireReviewedScreenshot` asks for. `nonBlank`, `width` and `height` are carried through and not checked.
 */
export interface AssetEvidenceScreenshot {
  readonly id: string;
  readonly route?: string | undefined;
  readonly path?: string | undefined;
  readonly hash?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly nonBlank?: boolean | undefined;
  readonly reviewed?: boolean | undefined;
}

/**
 * The per-asset part of an evidence report: the asset, its validation status, its manifest and validation report, the
 * routes that use it, whether provenance, a thumbnail and bounds are present, and the issues raised for it.
 */
export interface AssetEvidenceAssetSummary<TAsset extends AuraAssetRef<"model"> = AuraAssetRef<"model">> {
  readonly asset: TAsset;
  readonly assetId: TAsset["id"];
  readonly status: GameAssetValidationStatus;
  readonly manifest?: GameAssetReadinessManifest<TAsset> | undefined;
  readonly validation?: GameAssetValidationReport<TAsset> | undefined;
  readonly routes: readonly string[];
  readonly hasProvenance: boolean;
  readonly hasThumbnail: boolean;
  readonly hasBounds: boolean;
  readonly animationClips: number;
  readonly issues: readonly GameAssetValidationIssue[];
}

/**
 * The result of `collectAssetEvidence`: every typed model asset with its validation, the character-assembly reports,
 * route usage, screenshots, a count summary and the combined issue list. Plain data, safe to write to a JSON file.
 */
export interface AssetEvidenceReport {
  readonly kind: "aura-asset-evidence-report";
  /** The validation contract version the report was produced with (`gameAssetValidationContractVersion`). */
  readonly contractId: string;
  /** The caller's timestamp, copied from the input. The function never reads the clock. */
  readonly generatedAt?: string | undefined;
  readonly assets: readonly AssetEvidenceAssetSummary[];
  readonly validations: readonly GameAssetValidationReport[];
  readonly assemblies: readonly CharacterAssemblyValidationReport[];
  readonly routeUsage: readonly AssetEvidenceRouteUsage[];
  readonly screenshots: readonly AssetEvidenceScreenshot[];
  /**
   * Counts over the whole report. `status` is `"fail"` with any error issue, `"warn"` with only warnings, else
   * `"pass"`; it reflects validation issues only and not the extra publish rules behind `publishReady`.
   */
  readonly summary: {
    readonly status: GameAssetValidationStatus;
    readonly typedAssets: number;
    readonly readyAssets: number;
    readonly failingAssets: number;
    readonly missingManifests: number;
    readonly approvedProvenance: number;
    readonly thumbnails: number;
    readonly boundedAssets: number;
    readonly characterAssemblies: number;
    readonly readyAssemblies: number;
    readonly screenshotEvidence: number;
    readonly reviewedScreenshots: number;
    readonly errors: number;
    readonly warnings: number;
  };
  /** Validation and assembly issues, plus the missing-reviewed-screenshot error when that was required. */
  readonly issues: readonly GameAssetValidationIssue[];
  /**
   * Result of `evaluateAssetEvidencePublishReadiness` on this report. Call that function to get the issues behind a
   * `false`, because the publish rules it adds are not in `issues`.
   */
  readonly publishReady: boolean;
}

/**
 * Input of `collectAssetEvidence`. Every field is optional; assets are gathered from `assets`, `manifests`,
 * `validations`, `assemblies` and `routeUsage` and de-duplicated by id.
 */
export interface CollectAssetEvidenceInput {
  readonly assets?: readonly AuraAssetRef<"model">[] | undefined;
  /**
   * Readiness manifests you already have. An asset without one gets a default manifest built from its metadata. Clip
   * names listed in that metadata carry no duration and fail the clip-duration check, so pass a manifest with
   * durations for an animated asset.
   */
  readonly manifests?: readonly GameAssetReadinessManifest[] | undefined;
  /** Validation reports you already have. An asset without one is validated here with `validationPolicy`. */
  readonly validations?: readonly GameAssetValidationReport[] | undefined;
  /** Policy for the validations run here. Default: the permissive default policy of `validateGameAssetReadiness`. */
  readonly validationPolicy?: GameAssetValidationPolicy | undefined;
  /** Character assembly plans to validate here with `assemblyPolicy`. */
  readonly assemblies?: readonly CharacterAssemblyPlan[] | undefined;
  /** Character assembly reports you already have. */
  readonly assemblyReports?: readonly CharacterAssemblyValidationReport[] | undefined;
  readonly assemblyPolicy?: CharacterAssemblyValidationPolicy | undefined;
  readonly routeUsage?: readonly AssetEvidenceRouteUsage[] | undefined;
  readonly screenshots?: readonly AssetEvidenceScreenshot[] | undefined;
  /** When true, adds an error unless one screenshot has both `reviewed: true` and a `hash`. Default false. */
  readonly requireReviewedScreenshot?: boolean | undefined;
  /** Timestamp string copied to the report. */
  readonly generatedAt?: string | undefined;
}

/**
 * Returns the report it is given, unchanged. It exists to type-check a hand-written or imported report literal
 * against `AssetEvidenceReport` while keeping its literal types; it validates nothing at run time.
 *
 * @example
 * import { collectAssetEvidence, defineAssetEvidenceReport } from "@aura3d/engine/devtools";
 *
 * const committed = defineAssetEvidenceReport({
 *   ...collectAssetEvidence({}),
 *   generatedAt: "2026-11-30T12:00:00Z"
 * });
 * console.log(committed.kind, committed.generatedAt);
 */
export function defineAssetEvidenceReport<const TReport extends AssetEvidenceReport>(report: TReport): TReport {
  return report;
}

/**
 * Builds one evidence report for a set of typed model assets: it creates a default manifest for any asset without
 * one, validates every manifest that has no validation report, validates character assemblies, and counts provenance,
 * thumbnails, bounds and screenshots. Pure and synchronous: it loads no file and reads only the metadata on the asset
 * refs and the data you pass. `publishReady` is false when there is any error, no asset at all, or an asset without
 * provenance or bounds.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { collectAssetEvidence } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({
 *   robot: { url: "/models/robot.glb", sha256: "9f".repeat(32), bounds: [0.8, 1.8, 0.6], sizeBytes: 412000, license: "CC0-1.0" }
 * });
 * const report = collectAssetEvidence({
 *   assets: [assets.refs.robot],
 *   routeUsage: [{ route: "/arena", assets: [assets.refs.robot], purpose: "player character" }],
 *   screenshots: [{ id: "arena-first-frame", route: "/arena", path: "evidence/arena.png", hash: "sha256-ab12", reviewed: true }],
 *   requireReviewedScreenshot: true
 * });
 * console.log(report.summary.status, report.publishReady); // "warn" true
 * for (const issue of report.issues) console.log(issue.severity, issue.code, issue.message);
 */
export function collectAssetEvidence(input: CollectAssetEvidenceInput): AssetEvidenceReport {
  const manifests = [...(input.manifests ?? [])];
  const validations = [
    ...(input.validations ?? []),
    ...manifests
      .filter((manifest) => !(input.validations ?? []).some((report) => report.asset.id === manifest.asset.id))
      .map((manifest) => validateGameAssetReadiness(manifest, input.validationPolicy))
  ];
  const assemblyReports = [
    ...(input.assemblyReports ?? []),
    ...(input.assemblies ?? []).map((plan) => validateCharacterAssemblyPlan(plan, input.assemblyPolicy))
  ];
  const assets = uniqueAssets([
    ...(input.assets ?? []),
    ...manifests.map((manifest) => manifest.asset),
    ...validations.map((validation) => validation.asset),
    ...assemblyReports.flatMap((report) => collectCharacterAssemblyAssets(report.plan)),
    ...(input.routeUsage ?? []).flatMap((usage) => usage.assets)
  ]);

  for (const asset of assets) {
    if (!manifests.some((manifest) => manifest.asset.id === asset.id)) {
      manifests.push(createGameAssetReadinessManifest(asset));
    }
  }

  const completedValidations = [
    ...validations,
    ...manifests
      .filter((manifest) => !validations.some((validation) => validation.asset.id === manifest.asset.id))
      .map((manifest) => validateGameAssetReadiness(manifest, input.validationPolicy))
  ];
  const issues: GameAssetValidationIssue[] = [
    ...completedValidations.flatMap((validation) => validation.issues),
    ...assemblyReports.flatMap((report) => report.issues)
  ];

  const routeUsage = input.routeUsage ?? [];
  const screenshots = input.screenshots ?? [];
  if (input.requireReviewedScreenshot && !screenshots.some((screenshot) => screenshot.reviewed && screenshot.hash)) {
    issues.push(
      createGameAssetValidationIssue(
        "error",
        "screenshot.reviewed-missing",
        "At least one reviewed screenshot with a hash is required for asset publish evidence."
      )
    );
  }

  const assetSummaries = assets.map((asset): AssetEvidenceAssetSummary => {
    const manifest = manifests.find((candidate) => candidate.asset.id === asset.id);
    const validation = completedValidations.find((candidate) => candidate.asset.id === asset.id);
    const assetIssues = validation?.issues ?? [
      createGameAssetValidationIssue("warning", "asset.validation-missing", `No validation report exists for asset "${asset.id}".`, {
        assetId: asset.id
      })
    ];
    const routes = routeUsage.filter((usage) => usage.assets.some((routeAsset) => routeAsset.id === asset.id)).map((usage) => usage.route);
    return {
      asset,
      assetId: asset.id,
      status: validation?.summary.status ?? "missing",
      manifest,
      validation,
      routes,
      hasProvenance: Boolean(manifest?.provenance),
      hasThumbnail: Boolean(manifest?.thumbnail?.url || manifest?.thumbnail?.path),
      hasBounds: Boolean(manifest?.bounds),
      animationClips: manifest?.animations?.length ?? 0,
      issues: assetIssues
    };
  });

  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;
  const readyAssets = assetSummaries.filter((asset) => asset.status === "pass" || asset.status === "warn").length;
  const readyAssemblies = assemblyReports.filter((report) => report.ready).length;
  const report: AssetEvidenceReport = {
    kind: "aura-asset-evidence-report",
    contractId: gameAssetValidationContractVersion,
    generatedAt: input.generatedAt,
    assets: assetSummaries,
    validations: completedValidations,
    assemblies: assemblyReports,
    routeUsage,
    screenshots,
    summary: {
      status: errors > 0 ? "fail" : warnings > 0 ? "warn" : "pass",
      typedAssets: assets.length,
      readyAssets,
      failingAssets: assetSummaries.filter((asset) => asset.status === "fail").length,
      missingManifests: assetSummaries.filter((asset) => !asset.manifest).length,
      approvedProvenance: manifests.filter((manifest) => manifest.provenance?.approvalStatus === "approved").length,
      thumbnails: manifests.filter((manifest) => manifest.thumbnail?.url || manifest.thumbnail?.path).length,
      boundedAssets: manifests.filter((manifest) => Boolean(manifest.bounds)).length,
      characterAssemblies: assemblyReports.length,
      readyAssemblies,
      screenshotEvidence: screenshots.filter((screenshot) => Boolean(screenshot.hash || screenshot.path)).length,
      reviewedScreenshots: screenshots.filter((screenshot) => screenshot.reviewed).length,
      errors,
      warnings
    },
    issues,
    publishReady: false
  };
  return {
    ...report,
    publishReady: evaluateAssetEvidencePublishReadiness(report).ready
  };
}

/**
 * Applies the publish rules to an evidence report and returns `ready` with the full issue list: the report's own
 * issues plus an error when there are no assets, when an asset failed validation, has no provenance or has no bounds,
 * or when a character assembly is not ready, and a warning for an asset without a thumbnail. `ready` is true when no
 * issue is an error. The report is not modified.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { collectAssetEvidence, evaluateAssetEvidencePublishReadiness } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({ crate: { url: "/models/crate.glb", sha256: "1a".repeat(32) } });
 * const report = collectAssetEvidence({ assets: [assets.refs.crate] });
 * const readiness = evaluateAssetEvidencePublishReadiness(report);
 * console.log(readiness.ready); // false: the asset declares no bounds
 * for (const issue of readiness.issues.filter((entry) => entry.severity === "error")) {
 *   console.error(issue.code, issue.message); // "asset.bounds-missing" ...
 * }
 */
export function evaluateAssetEvidencePublishReadiness(report: AssetEvidenceReport): {
  readonly ready: boolean;
  readonly issues: readonly GameAssetValidationIssue[];
} {
  const issues: GameAssetValidationIssue[] = [...report.issues];
  if (report.assets.length === 0) {
    issues.push(createGameAssetValidationIssue("error", "assets.empty", "No typed model assets were included in evidence."));
  }
  for (const asset of report.assets) {
    if (asset.status === "fail" || asset.status === "missing") {
      issues.push(
        createGameAssetValidationIssue(
          "error",
          "asset.not-ready",
          `Asset "${asset.assetId}" is not ready; status is "${asset.status}".`,
          { assetId: asset.assetId }
        )
      );
    }
    if (!asset.hasProvenance) {
      issues.push(
        createGameAssetValidationIssue("error", "asset.provenance-missing", `Asset "${asset.assetId}" has no provenance.`, {
          assetId: asset.assetId
        })
      );
    }
    if (!asset.hasThumbnail) {
      issues.push(
        createGameAssetValidationIssue("warning", "asset.thumbnail-missing", `Asset "${asset.assetId}" has no thumbnail.`, {
          assetId: asset.assetId
        })
      );
    }
    if (!asset.hasBounds) {
      issues.push(
        createGameAssetValidationIssue("error", "asset.bounds-missing", `Asset "${asset.assetId}" has no bounds.`, {
          assetId: asset.assetId
        })
      );
    }
  }
  for (const assembly of report.assemblies) {
    if (!assembly.ready) {
      issues.push(
        createGameAssetValidationIssue(
          "error",
          "assembly.not-ready",
          `Character assembly "${assembly.summary.exportName}" is not ready.`
        )
      );
    }
  }
  return {
    ready: !issues.some((issue) => issue.severity === "error"),
    issues
  };
}

/**
 * The same function as `collectAssetEvidence` under a second name: it builds an evidence report from typed model
 * assets, manifests, validations, route usage and screenshots, without loading any file.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { createAssetEvidenceReport } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({
 *   robot: { url: "/models/robot.glb", sha256: "9f".repeat(32), bounds: [0.8, 1.8, 0.6], license: "CC0-1.0" }
 * });
 * const report = createAssetEvidenceReport({ assets: [assets.refs.robot], generatedAt: new Date().toISOString() });
 * console.log(JSON.stringify(report.summary, null, 2));
 */
export const createAssetEvidenceReport = collectAssetEvidence;
/**
 * The same function as `collectAssetEvidence` under a game-facing name. Pass the model assets a game uses and the
 * routes that use them to get one report with per-asset validation and a publish verdict.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { collectGameAssetEvidence } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({
 *   kart: { url: "/models/kart.glb", sha256: "3c".repeat(32), bounds: [1.2, 0.8, 2.1], license: "CC-BY-4.0" },
 *   track: { url: "/models/track.glb", sha256: "7d".repeat(32), bounds: [120, 6, 90], license: "CC-BY-4.0" }
 * });
 * const evidence = collectGameAssetEvidence({
 *   routeUsage: [{ route: "/games/drift-kart", assets: [assets.refs.kart, assets.refs.track] }]
 * });
 * for (const asset of evidence.assets) console.log(asset.assetId, asset.status, asset.routes.join(", "));
 */
export const collectGameAssetEvidence = collectAssetEvidence;

function uniqueAssets(assets: readonly AuraAssetRef<"model">[]): readonly AuraAssetRef<"model">[] {
  const byId = new Map<string, AuraAssetRef<"model">>();
  for (const asset of assets) {
    if (!byId.has(asset.id)) byId.set(asset.id, asset);
  }
  return [...byId.values()];
}

/**
 * The asset evidence functions grouped under one name: `collect` builds a report for typed model assets and
 * `evaluatePublishReadiness` says whether that report allows publishing and why not.
 */
export const assetEvidence = {
  /**
   * Returns the report unchanged; a typing helper for a report literal (`defineAssetEvidenceReport`). No run-time
   * check.
   *
   * @example
   * import { assetEvidence } from "@aura3d/engine/devtools";
   *
   * const committed = assetEvidence.defineReport({ ...assetEvidence.collect({}), generatedAt: "2026-11-30T12:00:00Z" });
   * console.log(committed.kind, committed.assets.length);
   */
  defineReport: defineAssetEvidenceReport,
  /**
   * Builds an evidence report for typed model assets (`collectAssetEvidence`): default manifests, validation,
   * character assemblies, route usage, screenshots and a publish verdict. Synchronous; loads no file.
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { assetEvidence } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({
   *   robot: { url: "/models/robot.glb", sha256: "9f".repeat(32), bounds: [0.8, 1.8, 0.6], license: "CC0-1.0" }
   * });
   * const report = assetEvidence.collect({ assets: [assets.refs.robot] });
   * console.log(report.summary.typedAssets, report.summary.warnings, report.publishReady);
   */
  collect: collectAssetEvidence,
  /**
   * The same function as `collect`, named for game code (`collectGameAssetEvidence`).
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { assetEvidence } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({ kart: { url: "/models/kart.glb", sha256: "3c".repeat(32), bounds: [1.2, 0.8, 2.1] } });
   * const evidence = assetEvidence.collectGame({ routeUsage: [{ route: "/games/drift-kart", assets: [assets.refs.kart] }] });
   * console.log(evidence.assets[0]?.routes); // ["/games/drift-kart"]
   */
  collectGame: collectGameAssetEvidence,
  /**
   * The same function as `collect` (`createAssetEvidenceReport`).
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { assetEvidence } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({ robot: { url: "/models/robot.glb", sha256: "9f".repeat(32), bounds: [0.8, 1.8, 0.6] } });
   * const report = assetEvidence.createReport({ assets: [assets.refs.robot], generatedAt: new Date().toISOString() });
   * console.log(report.generatedAt, report.summary.status);
   */
  createReport: createAssetEvidenceReport,
  /**
   * Applies the publish rules to a report (`evaluateAssetEvidencePublishReadiness`) and returns `ready` plus every
   * issue, including the rule failures that are not in `report.issues`.
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { assetEvidence } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({ crate: { url: "/models/crate.glb", sha256: "1a".repeat(32) } });
   * const { ready, issues } = assetEvidence.evaluatePublishReadiness(assetEvidence.collect({ assets: [assets.refs.crate] }));
   * if (!ready) console.error(issues.filter((issue) => issue.severity === "error").map((issue) => issue.code));
   */
  evaluatePublishReadiness: evaluateAssetEvidencePublishReadiness
} as const;
