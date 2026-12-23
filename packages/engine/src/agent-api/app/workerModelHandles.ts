/**
 * `handle.materials` and `handle.animation` of a model node on a worker app. The model is loaded in the worker, so the page
 * sends each call there and reads what the worker last reported: material lists when they change, animation state and the
 * bone sockets in use with every presented frame (one or two frames behind the page's own state).
 */
import type { AuraActorAnimationApi, AuraActorAnimationStateSnapshot, AuraBoneSocket } from "../../contracts/animation.js";
import type { AuraModelMaterialHandle, AuraResolvedMaterialInfo } from "../../contracts/materials.js";
import type { AuraRuntimeNodeRegistry } from "../nodes/types.js";
import { AuraWorkerError } from "./workerError.js";

/** `call` is a path below the handle (`materials.setEmissive`, `animation.ik.add`); `watch` asks for reports. */
export interface WorkerModelOp {
  readonly model: string;
  readonly call: string;
  readonly args: readonly unknown[];
  /** Names the release function a call returned, or the request a promise answers. */
  readonly token?: number;
}
export interface WorkerModelReport {
  readonly model: string;
  readonly materials?: { readonly names: readonly string[]; readonly variants: readonly string[]; readonly infos: readonly AuraResolvedMaterialInfo[] };
  readonly animation?: AuraActorAnimationStateSnapshot | null;
  readonly sockets?: readonly { readonly bone: string; readonly matrix: Float32Array | null; readonly bind?: Float32Array }[];
}
export interface WorkerModelResult { readonly token: number; readonly value?: unknown; readonly error?: { readonly code: string; readonly message: string } }

/** Calls whose promise the page awaits. */
const REQUESTS = new Set(["precompile", "materials.selectMaterialVariant", "animation.resolveAnimationClips", "animation.addClipsFrom"]);
const RELEASE = "release";
const WATCH_MATERIALS = "watch.materials";
const WATCH_ANIMATION = "watch.animation";
const WATCH_SOCKET = "watch.socket";
export const WORKER_MODEL_MEMBERS = new Set(["materials", "animation"]);

const IDENTITY = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);

/** Unique for the page: a late answer to a replaced scene's request must not settle a newer one. */
let token = 0;

/** `model` of a request to the worker's app itself (`app.precompile()`). */
export const WORKER_APP_MODEL = "";

export interface WorkerModelHandles {
  /** Call a member and await its result. */
  request<T>(id: string, call: string, args: readonly unknown[]): Promise<T>;
  member(id: string, name: string): AuraModelMaterialHandle | AuraActorAnimationApi;
  receive(reports: readonly WorkerModelReport[]): void;
  settle(result: WorkerModelResult): void;
  dispose(): void;
}

/** Page side. `queue` clones its op, so a value that cannot cross throws at the call. */
export function createWorkerModelHandles(queue: (op: WorkerModelOp) => void): WorkerModelHandles {
  type State = { materials?: WorkerModelReport["materials"]; animation?: AuraActorAnimationStateSnapshot | null; readonly sockets: Map<string, { matrix: Float32Array | null; bind?: Float32Array }>; readonly watched: Set<string>; materialHandle?: AuraModelMaterialHandle; animationHandle?: AuraActorAnimationApi };
  const states = new Map<string, State>();
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let disposed = false;
  const stateOf = (id: string): State => {
    let state = states.get(id);
    if (!state) states.set(id, state = { sockets: new Map(), watched: new Set() });
    return state;
  };
  const watch = (id: string, call: string, ...args: unknown[]): void => {
    const { watched } = stateOf(id);
    const key = `${call}\u0000${String(args[0] ?? "")}`;
    if (watched.has(key)) return;
    watched.add(key);
    queue({ model: id, call, args });
  };
  const send = (id: string, call: string, args: readonly unknown[]): void => queue({ model: id, call, args });
  const request = <T>(id: string, call: string, args: readonly unknown[]): Promise<T> => {
    if (disposed) return Promise.reject(new AuraWorkerError("Worker app is disposed.", "disposed"));
    const key = ++token;
    return new Promise<T>((resolve, reject) => {
      waiting.set(key, { resolve: resolve as (value: unknown) => void, reject });
      try { queue({ model: id, call, args, token: key }); }
      catch (error) { waiting.delete(key); reject(error as Error); }
    });
  };
  const held = (id: string, call: string, args: readonly unknown[]): (() => void) => {
    const key = ++token;
    queue({ model: id, call, args, token: key });
    let released = false;
    return () => { if (!released) { released = true; send(id, RELEASE, [key]); } };
  };
  const materialHandle = (id: string): AuraModelMaterialHandle => {
    const state = stateOf(id);
    return state.materialHandle ??= {
      materialNames: () => state.materials?.names ?? [],
      materialVariants: () => state.materials?.variants ?? [],
      setMaterialVariant: (name) => send(id, "materials.setMaterialVariant", [name]),
      selectMaterialVariant: (name) => request(id, "materials.selectMaterialVariant", [name]),
      setMaterialOverrides: (overrides) => send(id, "materials.setMaterialOverrides", [overrides]),
      inspectMaterials: () => state.materials?.infos ?? [],
      setEmissive: (target, color, intensity) => send(id, "materials.setEmissive", [target, color, intensity])
    } as AuraModelMaterialHandle;
  };
  const animationHandle = (id: string): AuraActorAnimationApi => {
    const state = stateOf(id);
    if (state.animationHandle) return state.animationHandle;
    const write = (target: Float32Array | undefined, source: Float32Array | null | undefined): Float32Array => {
      const out = target ?? new Float32Array(16);
      out.set(source ?? IDENTITY);
      return out;
    };
    const api: AuraActorAnimationApi = {
      crossFadeTo(...args) { send(id, "animation.crossFadeTo", args); return this; },
      playLayer(...args) { send(id, "animation.playLayer", args); return this; },
      stopLayer(...args) { send(id, "animation.stopLayer", args); return this; },
      pose: {
        setLocalRotation: (...args) => send(id, "animation.pose.setLocalRotation", args),
        clear: (...args) => send(id, "animation.pose.clear", args)
      },
      resolveAnimationClips: () => request(id, "animation.resolveAnimationClips", []),
      animationState: () => { watch(id, WATCH_ANIMATION); return state.animation ?? undefined; },
      socket(bone): AuraBoneSocket {
        watch(id, WATCH_SOCKET, bone);
        return {
          bone,
          worldMatrix: (out) => write(out, state.sockets.get(bone)?.matrix),
          bindWorldMatrix: (out) => write(out, state.sockets.get(bone)?.bind),
          get valid() { return Boolean(state.sockets.get(bone)?.matrix); }
        };
      },
      attach: (spec) => held(id, "animation.attach", [{ ...spec, target: typeof spec.target === "string" ? spec.target : spec.target.id }]),
      ik: { add: (spec: unknown) => held(id, "animation.ik.add", [spec]), clear: () => send(id, "animation.ik.clear", []) },
      springBones: { add: (spec: unknown) => held(id, "animation.springBones.add", [spec]), clear: () => send(id, "animation.springBones.clear", []) },
      addClipsFrom: (source, options) => request(id, "animation.addClipsFrom", [typeof (source as { readonly id?: unknown } | null)?.id === "string" ? (source as { readonly id: string }).id : source, ...(options ? [options] : [])])
    };
    return state.animationHandle = api;
  };
  return {
    request,
    member(id, name) {
      if (name === "materials") { watch(id, WATCH_MATERIALS); return materialHandle(id); }
      return animationHandle(id);
    },
    receive(reports) {
      for (const report of reports) {
        const state = states.get(report.model);
        if (!state) continue;
        if (report.materials) state.materials = report.materials;
        if (report.animation !== undefined) state.animation = report.animation;
        for (const { bone, matrix, bind } of report.sockets ?? []) {
          const previous = state.sockets.get(bone);
          state.sockets.set(bone, { matrix, ...(bind ?? previous?.bind ? { bind: bind ?? previous!.bind! } : {}) });
        }
      }
    },
    settle({ token: key, value, error }) {
      const entry = waiting.get(key);
      waiting.delete(key);
      if (error) entry?.reject(new AuraWorkerError(error.message, error.code, "recoverable"));
      else entry?.resolve(value);
    },
    dispose() {
      disposed = true;
      for (const entry of waiting.values()) entry.reject(new AuraWorkerError("Worker app is disposed.", "disposed"));
      waiting.clear();
      states.clear();
    }
  };
}

/** Presented frames between reads of a watched model's materials. */
const MATERIAL_SAMPLE_FRAMES = 15;

/** Worker side: runs the calls on the mounted app's handles and reports what the page watches. */
export function createWorkerModelReplayer(settle: (result: WorkerModelResult) => void) {
  type Watched = { materials: boolean; animation: boolean; readonly sockets: Map<string, AuraBoneSocket | undefined>; readonly bound: Set<string>; materialSignature?: string; animationSignature?: string };
  const watched = new Map<string, Watched>();
  const releases = new Map<number, () => void>();
  let frames = 0;
  const watchedOf = (id: string): Watched => {
    let entry = watched.get(id);
    if (!entry) watched.set(id, entry = { materials: false, animation: false, sockets: new Map(), bound: new Set() });
    return entry;
  };
  const handleOf = (nodes: AuraRuntimeNodeRegistry, id: string) => nodes.get(id) as unknown as { readonly materials?: AuraModelMaterialHandle; readonly animation?: AuraActorAnimationApi } | undefined;
  return {
    apply(nodes: AuraRuntimeNodeRegistry, op: WorkerModelOp, app?: object): void {
      const { model, call, args, token } = op;
      if (call === WATCH_MATERIALS) { watchedOf(model).materials = true; frames = 0; return; }
      if (call === WATCH_ANIMATION) { watchedOf(model).animation = true; return; }
      if (call === WATCH_SOCKET) { watchedOf(model).sockets.set(String(args[0]), undefined); return; }
      if (call === RELEASE) { const key = args[0] as number; releases.get(key)?.(); releases.delete(key); return; }
      const [member, ...path] = call.split(".");
      const run = (): unknown => {
        if (model === WORKER_APP_MODEL) {
          const method = REQUESTS.has(call) ? (app as Record<string, unknown> | undefined)?.[call] : undefined;
          if (typeof method !== "function") throw new AuraWorkerError(`app.${call}() is not available in the render worker.`, "invalid-patch", "recoverable");
          return (method as (...values: unknown[]) => unknown).apply(app, [...args]);
        }
        let owner = (handleOf(nodes, model) as Record<string, unknown> | undefined)?.[member!];
        if (!owner || !WORKER_MODEL_MEMBERS.has(member!)) throw new AuraWorkerError(`Runtime node ${model} has no ${member} in the render worker.`, "invalid-patch", "recoverable");
        for (const step of path.slice(0, -1)) owner = (owner as Record<string, unknown>)[step];
        const method = (owner as Record<string, unknown> | undefined)?.[path.at(-1)!];
        if (typeof method !== "function") throw new AuraWorkerError(`node.${call}() is not available in the render worker.`, "invalid-patch", "recoverable");
        return (method as (...values: unknown[]) => unknown).apply(owner, [...args]);
      };
      if (token !== undefined && REQUESTS.has(call)) {
        void new Promise((resolve) => { resolve(run()); }).then((value) => settle({ token, value: value === undefined ? undefined : structuredClone(value) }), (error: unknown) => settle({ token, error: {
          code: typeof (error as { code?: unknown } | null)?.code === "string" ? (error as { code: string }).code : "worker-model-call-failed",
          message: error instanceof Error ? error.message : String(error) } }));
        return;
      }
      const result = run();
      if (token !== undefined && typeof result === "function") releases.set(token, result as () => void);
    },
    /** What changed for the page since the last presented frame. */
    report(nodes: AuraRuntimeNodeRegistry): WorkerModelReport[] | undefined {
      if (watched.size === 0) return undefined;
      const sampleMaterials = frames++ % MATERIAL_SAMPLE_FRAMES === 0;
      const reports: WorkerModelReport[] = [];
      for (const [model, entry] of watched) {
        const handle = handleOf(nodes, model);
        if (!handle) continue;
        const report: { -readonly [K in keyof WorkerModelReport]: WorkerModelReport[K] } = { model };
        if (entry.materials && sampleMaterials && handle.materials) {
          const infos = handle.materials.inspectMaterials();
          const variants = handle.materials.materialVariants();
          const signature = JSON.stringify([infos, variants]);
          if (signature !== entry.materialSignature) {
            entry.materialSignature = signature;
            report.materials = { names: handle.materials.materialNames(), variants, infos: structuredClone(infos) };
          }
        }
        if (entry.animation && handle.animation) {
          const state = handle.animation.animationState() ?? null;
          const signature = JSON.stringify(state);
          if (signature !== entry.animationSignature) { entry.animationSignature = signature; report.animation = state; }
        }
        if (entry.sockets.size && handle.animation) {
          const sockets: { bone: string; matrix: Float32Array | null; bind?: Float32Array }[] = [];
          for (const [bone, known] of entry.sockets) {
            const socket = known ?? handle.animation.socket(bone);
            entry.sockets.set(bone, socket);
            if (!socket.valid) { sockets.push({ bone, matrix: null }); continue; }
            const bind = entry.bound.has(bone) ? undefined : new Float32Array(16);
            if (bind) { socket.bindWorldMatrix(bind); entry.bound.add(bone); }
            sockets.push({ bone, matrix: socket.worldMatrix(new Float32Array(16)), ...(bind ? { bind } : {}) });
          }
          report.sockets = sockets;
        }
        if (report.materials || report.animation !== undefined || report.sockets) reports.push(report);
      }
      return reports.length ? reports : undefined;
    },
    /** A replaced scene: the page's new mirror asks again. */
    reset(): void { watched.clear(); releases.clear(); frames = 0; }
  };
}
