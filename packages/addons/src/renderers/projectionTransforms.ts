/** A reusable local-to-parent transform. Shared ancestors are sampled once per frame. */
export interface ProjectionTransform {
  readonly localMatrix: ArrayLike<number> | (() => ArrayLike<number>);
  readonly parent?: ProjectionTransform;
  readonly visible?: boolean;
}

interface WorldTransform { matrix: number[]; visible: boolean }

export function createTransformResolver() {
  const resolved = new Map<ProjectionTransform, WorldTransform>();
  return (node: ProjectionTransform): WorldTransform => {
    const chain = new Set<ProjectionTransform>();
    let ancestor: ProjectionTransform | undefined = node;
    while (ancestor && !resolved.has(ancestor)) {
      if (chain.has(ancestor)) throw new Error("Cycle in projection transform hierarchy.");
      chain.add(ancestor);
      ancestor = ancestor.parent;
    }
    let world = ancestor && resolved.get(ancestor);
    for (const current of [...chain].reverse()) {
      const local = affine(typeof current.localMatrix === "function" ? current.localMatrix() : current.localMatrix, "localMatrix");
      world = {
        matrix: world ? multiply(world.matrix, local) : local,
        visible: (world?.visible ?? true) && current.visible !== false
      };
      resolved.set(current, world);
    }
    return world!;
  };
}

export function affine(value: ArrayLike<number>, name: string): number[] {
  const m = matrix(value, name);
  if (m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1) throw new RangeError(name + " must be affine.");
  return m;
}

export function matrix(value: ArrayLike<number>, name: string): number[] {
  if (value.length !== 16) throw new RangeError(`${name} must contain 16 column-major values.`);
  const result = Array.from(value);
  if (!result.every(Number.isFinite)) throw new RangeError(`${name} must contain finite values.`);
  return result;
}

export function multiply(a: readonly number[], b: readonly number[]): number[] {
  const result = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) result[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return result;
}
