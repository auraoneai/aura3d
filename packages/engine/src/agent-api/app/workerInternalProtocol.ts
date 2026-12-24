/**
 * What a `createAuraApp({ worker })` page and the packaged render worker exchange beyond the published protocol
 * (workerProtocol.ts, whose types stay as released). The runtime casts between the two where a published signature is
 * implemented.
 */
import type { AuraDegradation } from "../../contracts/compiler.js";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import type { ShaderFailureRecord } from "@aura3d/rendering";
import type { AuraCreateAppOptions, AuraRendererDiagnosticReport } from "../nodes/types.js";
import type { AuraRendererInfo } from "../nodes/types/runtime.js";
import type { WorkerModelOp, WorkerModelReport, WorkerModelResult } from "./workerModelHandles.js";
import type { AuraWorkerAppCall, AuraWorkerNodePatchOp } from "./workerPatch.js";
import type { AuraWorkerFrameResult, AuraWorkerRequest, AuraWorkerResponse } from "./workerProtocol.js";
import type { WorkerRenderSourceOp } from "./workerRenderSource.js";
import type { AuraWorkerRendererOptions } from "./workerRuntime.js";

/**
 * The `createAuraApp` options the worker's app mounts with, as plain data. Functions, the scene, the target, assets and
 * the options the page keeps for itself (input, loop, physics, worker) are not part of it.
 */
export type WorkerAppOptions = Partial<Pick<AuraCreateAppOptions,
  "renderer" | "output" | "quality" | "performanceQuality" | "effects" | "lighting" | "pixelRatio" | "resize" | "strict" | "compat"
  | "plainLook" | "preserveDrawingBuffer" | "accessibility">>;

/** App members replayed in the worker, besides the published `WORKER_APP_CALLS`. */
export const WORKER_APP_MEMBER_CALLS = [
  "setPerformanceQuality", "setOutputOverlay", "setPixelRatio", "setClearColor", "cutCamera",
  "quality.set", "quality.lock", "quality.unlock", "quality.forceRenderScale"
] as const;
export type WorkerAppCall = AuraWorkerAppCall | (typeof WORKER_APP_MEMBER_CALLS)[number];

export type WorkerNodePatchOp =
  | AuraWorkerNodePatchOp
  | { readonly app: WorkerAppCall; readonly args: readonly unknown[] }
  /** Uniform values the page wrote in place on a custom material of the scene (`forceField.hit()`). */
  | { readonly uniforms: number; readonly values: Readonly<Record<string, unknown>> }
  /** A call on a world builder's handle (`grass.stamp`, `trail.stampTireRut`), replayed on the worker's record. */
  | { readonly record: string; readonly call: string; readonly args: readonly unknown[] }
  /** A call on `handle.materials` / `handle.animation`, or a request to report their state. */
  | WorkerModelOp
  /** The draws of a page `attachRootRenderSource` this frame. */
  | { readonly renderSource: WorkerRenderSourceOp };

type InitRequest = Extract<AuraWorkerRequest, { type: "init" }>;
export type WorkerRequest =
  | Exclude<AuraWorkerRequest, { type: "init" | "patch" }>
  /** `app`: the page's app options, mounted by the worker's app. `pageUrl`: for renderer switches in its query and relative asset URLs. */
  | (InitRequest & { readonly app?: WorkerAppOptions; readonly pageUrl?: string })
  | {
      readonly type: "patch"; readonly id: number; readonly ops: readonly WorkerNodePatchOp[];
      /** A paused app ran `step()`: draw these seconds, up to this app time in milliseconds, in the next display callback. */
      readonly step?: WorkerPageStep;
    };

export interface WorkerPageStep { readonly deltaSeconds: number; readonly time: number }

export interface WorkerFrameResult extends AuraWorkerFrameResult {
  /** `app.info` of the worker's app after this frame. */
  readonly info?: AuraRendererInfo;
  /** The worker app's warnings and errors, sent when their number changed. */
  readonly messages?: { readonly warnings: readonly string[]; readonly errors: readonly string[] };
  readonly tier?: AuraQualityTier;
  /** What the worker's renderer did with post-processing and the environment, sent about once a second when it changed. */
  readonly report?: Pick<AuraRendererDiagnosticReport, "postprocess" | "environment">;
}

export type WorkerResponse =
  | AuraWorkerResponse
  /** Watched model materials, animation state and sockets, after a presented frame. */
  | { readonly type: "model-state"; readonly id: 0; readonly reports: readonly WorkerModelReport[] }
  /** The outcome of an awaited model call. */
  | { readonly type: "model-result"; readonly id: 0; readonly result: WorkerModelResult }
  /** A degradation the worker's app reported, for the page's `onDegradation`. */
  | { readonly type: "degradation"; readonly id: 0; readonly degradation: AuraDegradation }
  /** A shader the worker's app could not compile, for the page's `onShaderError`. */
  | { readonly type: "shader-failure"; readonly id: 0; readonly failure: ShaderFailureRecord };

/** `createWorkerRenderer` options of a `createAuraApp({ worker })` page. */
export interface WorkerAppRendererOptions extends AuraWorkerRendererOptions {
  /** The app options the page passes on; the worker mounts its app with them. */
  readonly app?: WorkerAppOptions;
  /** Reports and answers for `handle.materials` / `handle.animation` (workerModelHandles.ts). */
  readonly onModelState?: (reports: readonly WorkerModelReport[]) => void;
  readonly onModelResult?: (result: WorkerModelResult) => void;
  readonly onShaderFailure?: (failure: ShaderFailureRecord) => void;
  readonly onDegradation?: (degradation: AuraDegradation) => void;
}
