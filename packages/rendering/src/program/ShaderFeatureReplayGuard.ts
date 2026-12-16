import type { ShaderFeature } from "../contracts/program";
import { unchangedStockRecord } from "../materials/stockRecord";

/** Capture original providers and all executable callback descriptors once. */
export function makeShaderFeatureReplayGuard(features: readonly ShaderFeature[]): (feature: ShaderFeature) => boolean {
  // The key and descriptor lists are flattened once: the guard runs for every active feature on every pass.
  const snapshot = (value: object) => {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    return { parent: Object.getPrototypeOf(value) as object | null, keys, before: keys.map((key) => Reflect.get(descriptors, key) as PropertyDescriptor) };
  };
  const unchanged = (value: object, saved: ReturnType<typeof snapshot>) => {
    if (Object.getPrototypeOf(value) !== saved.parent) return false;
    const keys = saved.keys;
    if (Reflect.ownKeys(value).length !== keys.length) return false;
    for (let index = 0; index < keys.length; index += 1) {
      const before = saved.before[index]!;
      const after = Object.getOwnPropertyDescriptor(value, keys[index]!);
      if (after === undefined || after.get || after.set || after.value !== before.value
        || after.writable !== before.writable || after.enumerable !== before.enumerable || after.configurable !== before.configurable) return false;
    }
    return true;
  };
  const snapshots = new Map(features.map((feature) => [feature, {
    feature: snapshot(feature), chunks: feature.chunks, chunkSnapshot: snapshot(feature.chunks),
    hooks: feature.hooks, hookSnapshot: snapshot(feature.hooks)
  }]));
  return (feature) => {
    const saved = snapshots.get(feature);
    if (!saved) return false;
    if (unchangedStockRecord(feature)) return true;
    return unchanged(feature, saved.feature)
      && unchanged(saved.chunks, saved.chunkSnapshot) && unchanged(saved.hooks, saved.hookSnapshot);
  };
}
