/**
 * Scalar-volume leases for the C-36 compiler (moved verbatim from compiler/compileScene.ts):
 * asset requests, integrity-checked acquisition, per-device volume renderers, frame draws
 * and the cleanup tracker that lets disposal await released volume assets.
 */
import type { VolumeFrameLease, VolumeRenderer, WebGPUScalarVolumeRenderer } from "@aura3d/rendering/volumetrics";
import type { RenderDevice } from "@aura3d/rendering";
import type { mergeAssetRequestOptions as MergeAssetRequestOptionsFn } from "@aura3d/assets/runtime";
import type { AssetIntegrity, AssetLoadRequest } from "@aura3d/assets/browser";
import type { ScalarVolumeAsset } from "@aura3d/assets/importers";
import type { AuraScalarVolumeNode } from "../nodes/scalarVolume.js";
import { validateScalarVolumeNode } from "../nodes/scalarVolume.js";
import type { AuraRuntimeNodeRegistry } from "../nodes/types.js";
import { createAssetProvenance } from "../diagnostics.js";
import type { RuntimeScalarVolumeDraw } from "./runtimeDraws.js";
import { sourceSceneNodeOf, worldTransformOf } from "./sceneGraph.js";
import { runtimeNodeEffectiveVisibility, runtimeNodeHandleForSceneNode, runtimeNodeQueryState } from "../runtimeNodeQuerySeam.js";
import { localMatrixOf, multiplyMat4Into } from "../sceneGraph.js";
import { canonicalSplatDigest, sameSplatIntegrity } from "./splatIntegrity.js";
import type { MountSceneCompileContext } from "./compileScene.js";

export interface VolumeCleanupTracker {
  readonly pending: Set<Promise<void>>;
  readonly failures: unknown[];
}

export function createVolumeCleanupTracker(): VolumeCleanupTracker {
  return { pending: new Set(), failures: [] };
}

export function releaseVolumeAsset(tracker: VolumeCleanupTracker, release: () => void | Promise<void>): void {
  const pending = release();
  if (!pending) return;
  const observed = Promise.resolve(pending).catch((error: unknown) => { tracker.failures.push(error); });
  tracker.pending.add(observed);
  void observed.then(() => { tracker.pending.delete(observed); });
}

export async function awaitVolumeCleanup(tracker: VolumeCleanupTracker): Promise<void> {
  while (tracker.pending.size) await Promise.all([...tracker.pending]);
  if (tracker.failures.length) throw new AggregateError(tracker.failures, "Scalar volume asset cleanup failed");
}

export type DeviceVolumeRenderer = VolumeRenderer | WebGPUScalarVolumeRenderer;

export interface VolumeLease {
  readonly node: AuraScalarVolumeNode;
  readonly ready: Promise<void>;
  readonly acquired: boolean;
  readonly renderer: DeviceVolumeRenderer | undefined;
  readonly dataToLocal: Float32Array | undefined;
  dispose(): void;
}

/** Apply the app and manifest transport policies without weakening either. */
export function scalarVolumeRequest(node: AuraScalarVolumeNode, ctx: MountSceneCompileContext, signal: AbortSignal, mergeOptions: typeof MergeAssetRequestOptionsFn): AssetLoadRequest {
  const asset = node.asset;
  if (createAssetProvenance(asset).source !== "typed-aura-assets-manifest") {
    throw new Error("Scalar volumes require a typed asset with an admitted SHA-256 hash and provenance");
  }
  const digests = [asset.hash, asset.sha256].filter((value): value is string => value !== undefined).map(canonicalSplatDigest);
  if (digests.some((digest) => digest !== digests[0])) throw new Error("Conflicting asset SHA-256 digests");
  const integrities = [asset.integrity, asset.request?.integrity, ctx.request?.integrity].filter((value): value is AssetIntegrity => value !== undefined);
  if (integrities.some((integrity) => canonicalSplatDigest(integrity.digest) !== digests[0])) throw new Error("Asset hash does not match its integrity metadata");
  if (integrities.some((integrity) => !sameSplatIntegrity(integrities[0]!, integrity))) throw new Error("Request integrity conflicts with the admitted asset");
  const assetOrigins = asset.request?.allowedOrigins;
  const appOrigins = ctx.request?.allowedOrigins;
  const allowedOrigins = assetOrigins && appOrigins ? assetOrigins.filter((origin) => appOrigins.includes(origin)) : assetOrigins ?? appOrigins;
  const assetBytes = asset.request?.maxBytes;
  const appBytes = ctx.request?.maxBytes;
  const maxBytes = assetBytes !== undefined && appBytes !== undefined ? Math.min(assetBytes, appBytes) : assetBytes ?? appBytes;
  if (asset.request?.expectedUrl && ctx.request?.expectedUrl && asset.request.expectedUrl !== ctx.request.expectedUrl) throw new Error("Conflicting asset expected URLs");
  const integrity = integrities[0] ?? { version: 1 as const, digest: digests[0]! };
  const options = mergeOptions(asset.request, ctx.request);
  return {
    ...options, url: asset.url, format: asset.format.toLowerCase(), signal,
    ...(allowedOrigins ? { allowedOrigins: [...allowedOrigins] } : {}),
    ...(maxBytes !== undefined ? { maxBytes } : {}),
    expectedUrl: ctx.request?.expectedUrl ?? asset.request?.expectedUrl ?? asset.url,
    integrity: { ...integrity, ...(integrity.dependencies ? { dependencies: { ...integrity.dependencies } } : {}), requireDependencies: true }
  };
}

/** Reject malformed custom adapter results before allocating native resources. */
export function scalarVolumeAssetData(asset: ScalarVolumeAsset, maxVoxels: number | undefined): { readonly data: ScalarVolumeAsset["data"]; readonly dimensions: [number, number, number]; readonly dataToLocal: Float32Array } {
  if (!asset || asset.kind !== "scalar-volume" || !Array.isArray(asset.dimensions) || asset.dimensions.length !== 3) {
    throw new TypeError("Scalar volume adapter returned an invalid asset");
  }
  const dimensions = [...asset.dimensions] as [number, number, number];
  let count = 1;
  for (const dimension of dimensions) {
    if (!Number.isSafeInteger(dimension) || dimension < 2 || count > Math.floor((maxVoxels ?? 16_777_216) / dimension)) {
      throw new RangeError("Scalar volume dimensions exceed the voxel budget or are invalid");
    }
    count *= dimension;
  }
  const data = asset.data;
  if (!(data instanceof Int8Array || data instanceof Uint8Array || data instanceof Int16Array || data instanceof Uint16Array || data instanceof Float32Array) || data.length !== count) {
    throw new TypeError("Scalar volume samples must match the dimensions and use a supported type");
  }
  for (const value of data) if (!Number.isFinite(value)) throw new RangeError("Scalar volume samples must be finite");
  if (!(asset.dataToLocal instanceof Float32Array) || asset.dataToLocal.length !== 16 || !asset.dataToLocal.every(Number.isFinite)) {
    throw new RangeError("Scalar volume transform must contain 16 finite float32 values");
  }
  const matrix = Float32Array.from(asset.dataToLocal);
  if (matrix[3] !== 0 || matrix[7] !== 0 || matrix[11] !== 0 || matrix[15] !== 1) throw new RangeError("Scalar volume transform must be affine");
  const rows = Array.from({ length: 3 }, (_, row) => Array.from({ length: 6 }, (_, column) =>
    column < 3 ? matrix[column * 4 + row]! : Number(column - 3 === row)));
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = row;
    const scale = rows[pivot]![column]!;
    if (!Number.isFinite(scale) || Math.abs(scale) < 1e-15) throw new RangeError("Scalar volume transform must be invertible");
    [rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!];
    for (let entry = 0; entry < 6; entry++) rows[column]![entry] = rows[column]![entry]! / scale;
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = rows[row]![column]!;
      for (let entry = 0; entry < 6; entry++) rows[row]![entry] = rows[row]![entry]! - factor * rows[column]![entry]!;
    }
  }
  for (const row of rows) for (const value of row.slice(3)) if (!Number.isFinite(Math.fround(value))) throw new RangeError("Scalar volume inverse transform exceeds float32 range");
  return { data, dimensions, dataToLocal: matrix };
}

/** One node owns its parsed data and native renderer until removal or teardown. */
export function createVolumeLease(node: AuraScalarVolumeNode, ctx: MountSceneCompileContext, cleanup: VolumeCleanupTracker): VolumeLease {
  const controller = new AbortController();
  const parent = ctx.request?.signal;
  const abort = (): void => controller.abort(parent?.reason);
  if (parent?.aborted) abort();
  else parent?.addEventListener("abort", abort, { once: true });
  let renderer: DeviceVolumeRenderer | undefined;
  let dataToLocal: Float32Array | undefined;
  let releaseAsset: (() => void | Promise<void>) | undefined;
  let acquired = false;
  let disposed = false;
  const ready = (async () => {
    validateScalarVolumeNode(node);
    const device = (ctx.renderer as { readonly device?: RenderDevice } | undefined)?.device;
    if (!device || (device.kind !== "webgl2" && device.kind !== "webgpu")) throw new Error("SCALAR_VOLUME_BACKEND_UNSUPPORTED: WebGL2 or WebGPU is required");
    const [{ ScalarVolumeLoader }, { VolumeRenderer, WebGPUScalarVolumeRenderer }, { LoadContext, mergeAssetRequestOptions }] = await Promise.all([
      import("../lazy/assetsImportersLazy.js"), import("@aura3d/rendering/volumetrics"), import("../lazy/assetsFetchLazy.js")
    ]);
    if (controller.signal.aborted || disposed) throw controller.signal.reason ?? new Error("Scalar volume load cancelled");
    const request = scalarVolumeRequest(node, ctx, controller.signal, mergeAssetRequestOptions);
    const metadata = node.asset.formatMetadata
      ? { ...node.asset.formatMetadata, ...(node.asset.formatMetadata.source ? { source: { ...node.asset.formatMetadata.source } } : {}) }
      : undefined;
    const context = new LoadContext({ signal: controller.signal, ...mergeAssetRequestOptions({}, request) });
    let asset: ScalarVolumeAsset;
    let release: (() => void | Promise<void>) | undefined;
    let created: DeviceVolumeRenderer | undefined;
    try {
      if (metadata?.adapter) {
        if (!ctx.formatRegistry) throw new Error(`SCALAR_VOLUME_ADAPTER_REQUIRED: ${metadata.adapter}`);
        const selection = { format: request.format, formatMetadata: metadata, abortCleanup: "settled" as const };
        const selected = ctx.formatRegistry.select(request, selection);
        if (metadata.version !== undefined && !selected.validateLoadedAsset) throw new Error("SCALAR_VOLUME_VERSION_UNVERIFIED");
        const lease = await ctx.formatRegistry.load<ScalarVolumeAsset>(request, context, selection);
        asset = lease.asset;
        release = () => lease.dispose();
      } else {
        if (metadata?.version !== undefined) throw new Error("SCALAR_VOLUME_VERSION_UNVERIFIED");
        if (metadata?.mediaType !== undefined) throw new Error("SCALAR_VOLUME_MEDIA_TYPE_UNSUPPORTED");
        if (metadata?.source && metadata.source.conversion !== "offline") throw new Error("SCALAR_VOLUME_PROVENANCE_UNSUPPORTED");
        const loader = new ScalarVolumeLoader({ maxVoxels: node.maxVoxels });
        asset = await loader.load(request, context);
        release = () => loader.dispose(asset);
      }
      if (controller.signal.aborted || disposed) throw controller.signal.reason ?? new Error("Scalar volume load cancelled");
      const checked = scalarVolumeAssetData(asset, node.maxVoxels);
      const options = {
        dimensions: checked.dimensions, data: checked.data, domain: node.domain, transfer: node.transfer, sampleGraph: node.sampleGraph, program: node.program,
        clipPlanes: node.clipPlanes, density: node.density, sampleCount: node.sampleCount, maxVoxels: node.maxVoxels
      };
      created = device.kind === "webgpu" ? new WebGPUScalarVolumeRenderer(device, options) : VolumeRenderer.fromDevice(device, options);
      if (controller.signal.aborted || disposed) throw controller.signal.reason ?? new Error("Scalar volume load cancelled");
      renderer = created;
      dataToLocal = checked.dataToLocal;
      releaseAsset = release;
      acquired = true;
    } catch (error) {
      const failures: unknown[] = [error];
      try { created?.dispose(); } catch (cleanupError) { failures.push(cleanupError); }
      if (release) try { releaseVolumeAsset(cleanup, release); } catch (cleanupError) { failures.push(cleanupError); }
      if (failures.length > 1) throw new AggregateError(failures, "Scalar volume acquisition and cleanup failed");
      throw error;
    }
  })().finally(() => parent?.removeEventListener("abort", abort));
  // A disposed scene must wait for a cancelled acquisition and its cleanup.
  const observedReady = ready.then(() => undefined, (error: unknown) => {
    const code = (error as { readonly code?: unknown } | null)?.code;
    if (disposed && (code === "FORMAT_ABORT_CLEANUP_FAILED" || code === "FORMAT_ABORT_LOAD_FAILED")) cleanup.failures.push(error);
  });
  cleanup.pending.add(observedReady);
  void observedReady.then(() => { cleanup.pending.delete(observedReady); });
  return {
    node, ready,
    get acquired() { return acquired; },
    get renderer() { return renderer; },
    get dataToLocal() { return dataToLocal; },
    dispose() {
      if (disposed) return;
      disposed = true;
      controller.abort();
      parent?.removeEventListener("abort", abort);
      const ownedRenderer = renderer;
      const ownedAsset = releaseAsset;
      renderer = undefined; releaseAsset = undefined; dataToLocal = undefined; acquired = false;
      const failures: unknown[] = [];
      try { ownedRenderer?.dispose(); } catch (error) { failures.push(error); }
      if (ownedAsset) try { releaseVolumeAsset(cleanup, ownedAsset); } catch (error) { failures.push(error); }
      if (failures.length) throw new AggregateError(failures, "Scalar volume cleanup failed");
    }
  };
}

export function scalarVolumeWorldBounds(modelMatrix: Float32Array): RuntimeScalarVolumeDraw["worldBounds"] {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let corner = 0; corner < 8; corner++) {
    const x = (corner & 1) ? 1 : 0, y = (corner & 2) ? 1 : 0, z = (corner & 4) ? 1 : 0;
    for (let axis = 0; axis < 3; axis++) {
      const value = modelMatrix[axis]! * x + modelMatrix[4 + axis]! * y + modelMatrix[8 + axis]! * z + modelMatrix[12 + axis]!;
      if (!Number.isFinite(value)) throw new RangeError("Scalar volume world bounds must be finite");
      min[axis] = Math.min(min[axis]!, value); max[axis] = Math.max(max[axis]!, value);
    }
  }
  for (let axis = 0; axis < 3; axis++) {
    const epsilon = Math.max(1, Math.abs(min[axis]!), Math.abs(max[axis]!)) * 1e-6;
    min[axis] -= epsilon; max[axis] += epsilon;
  }
  return { min, max };
}

export function scalarVolumeDraws(leases: Iterable<VolumeLease>, runtime: AuraRuntimeNodeRegistry | undefined, device: RenderDevice,
  frameLeases: Set<VolumeFrameLease>): RuntimeScalarVolumeDraw[] {
  const draws: RuntimeScalarVolumeDraw[] = [];
  const acquired = new Map<DeviceVolumeRenderer, VolumeFrameLease>();
  for (const lease of leases) {
    const { node, renderer, dataToLocal } = lease;
    if (!lease.acquired || !renderer || !dataToLocal) continue;
    const source = sourceSceneNodeOf(node) ?? node;
    const handle = node.runtime?.id ? runtime?.get(node.runtime.id) : runtimeNodeHandleForSceneNode(runtime, source);
    if (handle ? !runtimeNodeEffectiveVisibility(handle) : node.visible === false) continue;
    const world = handle ? runtimeNodeQueryState(handle)?.worldMatrix : worldTransformOf(node)?.matrix;
    const root = world ? Float32Array.from(world) : localMatrixOf(node, new Float32Array(16));
    const modelMatrix = new Float32Array(16);
    multiplyMat4Into(modelMatrix, root, dataToLocal);
    if (!modelMatrix.every(Number.isFinite)) throw new RangeError("Scalar volume model matrix must be finite");
    const layerValue = handle?.layers.mask ?? node.layers ?? 1;
    const frustumCulled = handle?.frustumCulled ?? node.frustumCulled ?? true;
    const renderOrder = handle?.renderOrder ?? node.renderOrder ?? 0;
    if (!Number.isInteger(layerValue) || layerValue < -0x80000000 || layerValue > 0xffffffff || !Number.isFinite(renderOrder) || typeof frustumCulled !== "boolean") {
      throw new RangeError("Invalid scalar volume layer, culling, or render order");
    }
    let frameLease = acquired.get(renderer);
    if (!frameLease) {
      frameLease = renderer.acquireFrameLease(device);
      acquired.set(renderer, frameLease);
      frameLeases.add(frameLease);
    }
    draws.push({ renderer, frameLease, modelMatrix, worldBounds: scalarVolumeWorldBounds(modelMatrix), layerMask: layerValue >>> 0,
      frustumCulled, renderOrder, mode: node.mode ? { ...node.mode } : { type: "raymarch" } });
  }
  return draws;
}
