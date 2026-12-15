import type { AuraExportMaterial, AuraExportNode, AuraExportScene } from "./ExportContext";
import { findUnsupportedExportProperties, throwIfExportAborted, traverseScene } from "./ExportContext";

export type Tint = readonly [number, number, number, number];

export function multiply(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out = new Array<number>(16);
  for (let column = 0; column < 4; column += 1) for (let row = 0; row < 4; row += 1) {
    let sum = 0;
    for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row]! * b[column * 4 + k]!;
    out[column * 4 + row] = sum;
  }
  return out;
}

export function instanceTint(colors: ArrayLike<number>, offset: number): Tint {
  const tint: Tint = [colors[offset]!, colors[offset + 1]!, colors[offset + 2]!, colors[offset + 3]!];
  if (!tint.every(Number.isFinite)) throw new RangeError("Instance colors must contain finite RGBA values");
  return tint;
}

export function tintedMaterial(material: AuraExportMaterial | undefined, tint: Tint, index: number): AuraExportMaterial {
  const [r, g, b, a] = material?.baseColor ?? [1, 1, 1, 1];
  return {
    ...material, name: `${(material?.name ?? "default").slice(0, 100)}_tint_${index}`,
    baseColor: [r * tint[0], g * tint[1], b * tint[2], a * tint[3]]
  };
}

export function staticWarnings(scene: AuraExportScene) {
  // Remove just the recognized instance fields before the generic loss scan.
  return findUnsupportedExportProperties({
    ...scene,
    nodes: scene.nodes.map((node) => {
      if (!node.instances || node.instances.streams) return node;
      const { instances, ...rest } = node;
      return rest;
    })
  });
}

/** Stream copies of the mesh only. Children inherit the node transform once. */
export function traverseInstances(
  scene: AuraExportScene,
  visitor: (node: AuraExportNode, index: number, world: readonly number[], tint?: Tint) => void,
  signal?: AbortSignal
): void {
  traverseScene(scene, (node, index, world) => {
    if (!node.instances) return visitor(node, index, world);
    const { transforms, colors } = node.instances;
    const count = transforms.length / 16;
    const path = `nodes[${index}].instances`;
    if (node.mesh === undefined || !Number.isSafeInteger(count) || count > 1_000_000) throw new RangeError(`${path} requires a mesh and complete instance matrices within the instance limit`);
    if (colors && colors.length !== count * 4) throw new RangeError(`${path}.colors requires one RGBA per instance`);
    for (let i = 0; i < count; i++) {
      throwIfExportAborted(signal);
      const local = transforms.slice(i * 16, i * 16 + 16);
      if (!local.every(Number.isFinite) || local[3] || local[7] || local[11] || local[15] !== 1) throw new RangeError(`${path}.transforms[${i}] must be finite and affine`);
      const matrix = multiply(world, local);
      if (!matrix.every(Number.isFinite)) throw new RangeError(`${path} produced a non-finite matrix`);
      const name = `${(node.name ?? scene.meshes?.[node.mesh]?.name ?? `mesh_${index}`).slice(0, 110)}-${i}`;
      visitor({ ...node, name }, index, matrix, colors && instanceTint(colors, i * 4));
    }
  }, signal);
}
