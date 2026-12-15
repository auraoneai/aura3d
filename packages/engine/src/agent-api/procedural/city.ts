import type { InstancedMeshFactory } from "../nodes/batchedState.js";
import type { AuraInstancedMeshHandle } from "../nodes/instancedMesh.js";
import type { AuraColor, AuraMaterialSpec } from "../nodes/types.js";
import { composeGeometry, type ComposePart } from "./compose.js";
import { sweepGeometry } from "./sweep.js";
import { assertInt, type ProceduralColor, type ProceduralGeometry, type ProceduralVec3 } from "./types.js";

const glass: ProceduralColor = [0.13, 0.3, 0.45, 1];
const dark: ProceduralColor = [0.055, 0.065, 0.085, 1];

function blocks() {
  const cube = sweepGeometry({
    path: [[0, -0.5, 0], [0, 0.5, 0]], steps: 1,
    profile: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]
  });
  return (position: ProceduralVec3, scale: ProceduralVec3, color: ProceduralColor = [1, 1, 1, 1]): ComposePart =>
    ({ geometry: cube, position, scale, color });
}

/** Grounded, +Z facing sedan. White body panels receive the instance tint. */
export function createAuraCarGeometry(): ProceduralGeometry {
  const box = blocks();
  const wheel = sweepGeometry({ path: [[-0.12, 0, 0], [0.12, 0, 0]], radius: 0.33, steps: 1 });
  const parts: ComposePart[] = [
    box([0, 0.69, 0], [1.78, 0.62, 4.2]),
    box([0, 1.25, -0.18], [1.55, 0.5, 2.25], glass),
    box([0, 1.54, -0.18], [1.62, 0.08, 2.31])
  ];
  for (const x of [-0.86, 0.86]) {
    for (const z of [-1.34, 1.34]) parts.push({ geometry: wheel, position: [x, 0.33, z], color: dark });
    parts.push(box([x * 0.75, 0.8, 2.11], [0.34, 0.16, 0.04], [1, 0.92, 0.62, 1]));
    parts.push(box([x * 0.75, 0.8, -2.11], [0.34, 0.16, 0.04], [1, 0.08, 0.02, 1]));
  }
  return composeGeometry(parts);
}

/** Grounded, +Z facing pedestrian with separately shaded limbs and clothing. */
export function createAuraPedestrianGeometry(): ProceduralGeometry {
  const box = blocks();
  const parts: ComposePart[] = [
    box([0, 1.14, 0], [0.42, 0.64, 0.26]),
    box([0, 1.61, 0], [0.26, 0.3, 0.25], [0.8, 0.52, 0.32, 1]),
    box([0, 1.76, -0.02], [0.28, 0.09, 0.26], dark)
  ];
  for (const s of [-1, 1]) {
    parts.push(box([s * 0.11, 0.45, 0], [0.17, 0.74, 0.22], dark));
    parts.push(box([s * 0.11, 0.05, 0.04], [0.18, 0.1, 0.32], dark));
    parts.push(box([s * 0.27, 1.09, 0], [0.12, 0.7, 0.18]));
  }
  return composeGeometry(parts);
}

/** A single skyscraper mesh with inset glazing behind horizontal spandrels and vertical mullions. */
export function createAuraSkyscraperGeometry(floors = 12, bays = 5): ProceduralGeometry {
  assertInt(floors, "floors", 1);
  assertInt(bays, "bays", 1);
  const box = blocks(), h = floors * 3.4, w = bays * 3;
  const parts = [box([0, h / 2, 0], [w, h, w], glass)];
  for (let i = 0; i <= floors; i++) {
    parts.push(box([0, Math.max(0.24, i * 3.4), 0], [w + 0.26, 0.48, w + 0.26]));
  }
  for (let i = 0; i <= bays; i++) {
    const p = 3 * i - w / 2;
    parts.push(box([p, h / 2, 0], [0.16, h, w + 0.18]));
    parts.push(box([0, h / 2, p], [w + 0.18, h, 0.16]));
  }
  return composeGeometry(parts);
}

export interface AuraCityInstance {
  readonly id: string;
  /** Reuse geometry and material references to group matching instances. */
  readonly geometry: ProceduralGeometry;
  readonly material?: AuraMaterialSpec;
  readonly matrix: Float32Array | readonly number[];
  readonly color?: AuraColor;
}

export interface AuraCityInstances {
  readonly meshes: readonly AuraInstancedMeshHandle[];
  locate(id: string): { readonly mesh: AuraInstancedMeshHandle; readonly index: number };
  setMatrix(id: string, matrix: AuraCityInstance["matrix"]): void;
  setColor(id: string, color: AuraColor): void;
  dispose(): void;
}

function validateMatrix(matrix: AuraCityInstance["matrix"]): void {
  if (matrix.length !== 16 || !matrix.every(Number.isFinite)) throw new RangeError("city matrix requires 16 finite elements");
}

/**
 * Pass instances.mesh as the factory. Add each returned mesh to the scene once.
 * IDs remain bound to the same slots for this population's lifetime.
 */
export function createAuraCityInstances(population: readonly AuraCityInstance[], meshFactory: InstancedMeshFactory): AuraCityInstances {
  const groups = new Map<ProceduralGeometry, Map<AuraMaterialSpec | undefined, AuraCityInstance[]>>();
  const ids = new Set<string>();
  for (const item of population) {
    if (!item.id || ids.has(item.id)) throw new RangeError("city instance IDs must be nonempty and unique");
    ids.add(item.id);
    validateMatrix(item.matrix);
    let materials = groups.get(item.geometry);
    if (!materials) groups.set(item.geometry, materials = new Map());
    let group = materials.get(item.material);
    if (!group) materials.set(item.material, group = []);
    group.push(item);
  }
  const meshes: AuraInstancedMeshHandle[] = [];
  const slots = new Map<string, ReturnType<AuraCityInstances["locate"]>>();
  function locate(id: string) {
    const slot = slots.get(id);
    if (!slot) throw new RangeError("unknown city instance ID");
    return slot;
  }
  function dispose() {
    slots.clear();
    for (const mesh of meshes) mesh.dispose();
    meshes.length = 0;
  }
  try {
    for (const [geometry, materials] of groups) {
      for (const [material, group] of materials) {
        const mesh = meshFactory(geometry, material, group.length);
        meshes.push(mesh);
        group.forEach(({ id, matrix, color }, index) => {
          mesh.setMatrixAt(index, matrix);
          if (color !== undefined) mesh.setColorAt(index, color);
          slots.set(id, Object.freeze({ mesh, index }));
        });
      }
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    meshes, locate, dispose,
    setMatrix(id, matrix) {
      validateMatrix(matrix);
      const { mesh, index } = locate(id);
      mesh.setMatrixAt(index, matrix);
    },
    setColor(id, color) {
      const { mesh, index } = locate(id);
      mesh.setColorAt(index, color);
    }
  };
}
