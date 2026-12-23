/** The scene modules of a render worker (workerSceneModules.ts supplies them), looked up without importing them. */
import type { cloneSkinned } from "../characters/clone.js";
import { AuraWorkerError } from "./workerError.js";

/** A world builder that keeps a record its compile handler reads, by node kind. */
export interface WorkerRecordModule {
  readonly get: (id: string) => object | null | undefined;
  readonly build: (options: never) => unknown;
}

export interface WorkerSceneModules {
  readonly records: Readonly<Record<string, () => Promise<WorkerRecordModule>>>;
  readonly cloneSkinned: () => Promise<typeof cloneSkinned>;
}

/** The kinds `WorkerSceneModules.records` covers, known here so a worker without them can say so. */
export const WORKER_RECORD_KINDS: ReadonlySet<string> = new Set(["interactive-grass", "groundTrail", "paintSurface", "tireTrails", "volumetricTornado", "occludedRain", "living-tree"]);

let provided: WorkerSceneModules | undefined;

export function provideWorkerSceneModules(modules: WorkerSceneModules): void { provided = modules; }

export function workerSceneModules(what: string): WorkerSceneModules {
  if (!provided) throw new AuraWorkerError(`${what} needs the packaged render worker; create it with createWorkerRendererWorker() from "@aura3d/engine/worker".`, "worker-unsupported", "recoverable");
  return provided;
}
