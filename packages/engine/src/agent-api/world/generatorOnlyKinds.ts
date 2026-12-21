// Generator-only builders: `world.*`, `weather.*`, `effects.*` and related helpers
// whose result is simulation state, geometry buffers or a spec for the caller to
// mount, not a scene node. No compile handler exists for these kinds, so
// `scene().add(...)` and `group(...)` reject their descriptors (marked here) with
// an actionable error instead of the compiler silently dropping them.

import { AURA_GENERATOR_ONLY } from "../nodes/generatorOnly.js";

const GENERATOR_ONLY_KINDS: Readonly<Record<string, string>> = {
  "world-clouds": "world.clouds(...) returns a cloud-deck description (`.spec`) and no scene renderer draws it",
  waterfall: "world.waterfall(...) returns geometry and shaders on `.handle` (`.handle.geometry`, `.handle.shaderSources`, `.handle.uniformValues(t)`)",
  "waterfall-volumetric": "world.waterfallVolumetric(...) returns geometry and shaders on `.handle`",
  "interactive-grass": "world.interactiveGrass(...) returns a grass simulation on `.handle` (stamp, mow, step, clipmap, shader sources)",
  "procedural-city": "world.city(...) returns a city layout (`.layout`: roads, lots, bridges, traffic lanes)",
  "osm-city": "world.osmCity(...) returns a streaming handle (`.handle.mountBinary(bytes)`)",
  "world-underwater": "world.underwater(...) returns a biome simulation on `.handle`",
  "living-tree": "world.livingTree(...) returns a proxy mesh (`.mesh`) and wind physics (`.physics`)",
  "living-foliage-rustle": "world.foliageRustle(...) returns a rustle controller on `.handle`",
  "lod-octahedral-impostor": "lod.octahedralImpostor(...) returns an impostor bake on `.handle`",
  paintSurface: "world.paintSurface(...) returns a paint field on `.handle`",
  groundTrail: "world.groundTrail(...) returns a deformation field on `.handle`",
  tireTrails: "effects.tireTrails(...) returns a ribbon on `.handle` (`.handle.geometryBuffers()`, `.handle.shaderSpec()`)",
  volumetricTornado: "effects.tornado(...) returns a vortex on `.handle` (`.handle.shaderSpec()`, `.handle.sampleVortexForce(...)`)",
  occludedRain: "weather.rain(...) returns a rain field on `.handle` (`.handle.step(dt)`, `.handle.shaderSpec()`)",
  "aura-world-terrain-dem": "world.terrainDem(...) returns a DEM loader spec (`.loadFromBytes(bytes)`)",
  "aura-world-snapshot": "world.snapshot(...) returns a checkpoint record",
  "aura-world-restore": "world.restore(...) returns a restore record",
  "aura-world-reset-deformations": "world.resetDeformations(...) returns a reset report",
  "aura-world-layers": "world.layers(...) returns a layer command",
  "aura-camera-takes": "camera.takes(...) returns a take registry",
  "aura-articulated-prefab": "prefabs.articulated(...) returns a rig whose mountable group is `.node`"
};

/** The explanation for a generator-only kind, or `undefined` when the kind can be a scene node. */
export function generatorOnlyKindMessage(kind: unknown): string | undefined {
  return typeof kind === "string" && Object.prototype.hasOwnProperty.call(GENERATOR_ONLY_KINDS, kind)
    ? GENERATOR_ONLY_KINDS[kind]
    : undefined;
}

/**
 * Mark `descriptor` (in place, non-enumerable) when its kind is generator-only, so `scene().add` and `group`
 * reject it with an explanation. Other kinds are returned untouched.
 */
export function markGeneratorOnly<T extends object>(descriptor: T): T {
  const what = generatorOnlyKindMessage((descriptor as { readonly kind?: unknown }).kind);
  if (what !== undefined && !Object.prototype.hasOwnProperty.call(descriptor, AURA_GENERATOR_ONLY)) {
    Object.defineProperty(descriptor, AURA_GENERATOR_ONLY, {
      value:
        `${what}; it is not a scene node, so nothing would be drawn. Add the nodes you build from it instead ` +
        "(for example geometry.custom(...) or instances.custom(...) with its geometry and a material).",
      enumerable: false
    });
  }
  return descriptor;
}
