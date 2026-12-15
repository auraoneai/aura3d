import type { RenderItem } from "../contracts/renderItem";
import type { ShadowCasterVariantKey } from "../contracts/shadows";
import { customDepthShaderKeyOf } from "../DepthPass";
import type { AtlasTile } from "./ShadowAtlas";
import type { ShadowSystemLocalLight } from "./ShadowSystem";

type Snapshot = readonly unknown[];

// Copy matrix values because runtime handles update their arrays in place. Keep
// identity and revision for the buffers, never a reference to mutable draw data.
function rigidCaster(item: RenderItem, key: ShadowCasterVariantKey): Snapshot | undefined {
  const geometry = item.geometry;
  const material = item.material && "baseMaterial" in item.material ? item.material.baseMaterial : item.material;
  if (key.skinning || key.morphTargets || key.instanced || key.alphaTest || key.alphaHash ||
    Object.keys(key.features).length || item.skinning || item.shadowGeometry || item.instanceCount !== undefined ||
    item.onBeforeShadow || item.onAfterShadow || item.globalClipping || item.materialClipping || item.inheritedClipping?.length ||
    item.conditionalLine || (item as { multiDraw?: unknown }).multiDraw !== undefined ||
    (material as { clipping?: unknown } | undefined)?.clipping != null || customDepthShaderKeyOf(item.material, true) ||
    geometry.topology !== "triangles" || material?.disposed || geometry.disposed) return;
  const positions = geometry.getAttributeBuffer("position");
  if (positions.ownership === "borrowed") return;
  const indices = geometry.indexBuffer;
  return [
    geometry, positions, positions.revision, indices, indices?.revision,
    item.castShadow, item.drawRange?.start, item.drawRange?.count, material?.renderState.cullMode,
    material?.renderState.shadowCullMode, item.modelMatrix?.length, ...(item.modelMatrix ?? []),
    item.geometryMatrix?.length, ...(item.geometryMatrix ?? [])
  ];
}

function lightDepthSnapshot(light: ShadowSystemLocalLight | undefined): string {
  if (!light) return "";
  // Hash only fields that alter depth/moment rendering; ignore receiver-only overrides.
  return JSON.stringify([
    light.shadowIndex, light.kind, light.position, light.direction, light.range,
    light.outerAngleRadians, light.size, light.height, light.cubeBlock,
    light.near, light.far, light.focus, light.variance
  ]);
}

/** Compare only the casters reaching each light, including membership on both
 * sides of a seam. A changed layout requires a full atlas clear. Dynamic depth
 * programs have no general revision contract, so always redraw their lights. */
export class LocalShadowUpdates {
  private previous = new Map<number, Snapshot>();
  private layout?: string;

  reset(): void {
    this.previous.clear();
    this.layout = undefined;
  }

  dirty(generation: number | undefined, size: number, tiles: readonly AtlasTile[], lights: readonly ShadowSystemLocalLight[],
    casters: readonly (readonly RenderItem[])[], resolve: (item: RenderItem) => ShadowCasterVariantKey): Set<number> | undefined {
    const layout = JSON.stringify([generation, size, tiles.map(t => [t.lightIndex, t.face, t.scissor])]);
    const next = new Map<number, unknown[]>();
    const dirty = new Set<number>();
    const snapshots = new Map<RenderItem, Snapshot | undefined>();
    for (const [i, tile] of tiles.entries()) {
      const index = tile.lightIndex;
      if (dirty.has(index)) continue;
      const values = next.get(index) ?? [lightDepthSnapshot(lights.find(light => light.shadowIndex === index))];
      next.set(index, values);
      values.push(tile.face, ...tile.drawViewProjection, casters[i]!.length);
      for (const item of casters[i]!) {
        if (!snapshots.has(item)) snapshots.set(item, rigidCaster(item, resolve(item)));
        const data = snapshots.get(item);
        if (!data) {
          dirty.add(index);
          next.delete(index);
          break;
        }
        values.push(...data);
      }
    }
    for (const [index, values] of next) {
      const old = this.previous.get(index);
      if (!old || old.length !== values.length || values.some((v, i) => v !== old[i])) dirty.add(index);
    }
    const partial = this.layout === layout && dirty.size < lights.length;
    this.layout = layout;
    this.previous = next;
    return partial ? dirty : undefined;
  }
}
