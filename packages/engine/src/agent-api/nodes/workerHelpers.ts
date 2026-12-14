import type { AuraCameraPose } from "../../contracts/camera.js";
import type { AuraLiveHelper, AuraLiveHelperOptions } from "./liveHelpers.js";
import type { AuraApp, AuraVec3 } from "./types.js";

export type WorkerHelperSpec =
  | { readonly kind: "box" | "light" | "skeleton"; readonly target: string; readonly options: AuraLiveHelperOptions }
  | { readonly kind: "camera"; readonly options: AuraLiveHelperOptions; readonly aspect?: number };

export interface WorkerHelperFrame {
  readonly camera?: AuraCameraPose;
  readonly helpers?: readonly (readonly [id: string, positions: readonly AuraVec3[]])[];
}

export interface WorkerHelperBridge {
  mount(spec: WorkerHelperSpec): AuraLiveHelper;
  observeCamera(listener: () => void): () => void;
  camera(): AuraCameraPose | undefined;
}

const bridges = new WeakMap<object, WorkerHelperBridge>();
export function setWorkerHelperBridge(app: Pick<AuraApp, "nodes">, bridge: WorkerHelperBridge): void {
  bridges.set(app, bridge);
}
export function workerHelperBridge(app: Pick<AuraApp, "nodes">): WorkerHelperBridge | undefined {
  return bridges.get(app);
}
