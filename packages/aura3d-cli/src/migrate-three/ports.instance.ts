export const ports: Record<string, { target: string; engineImport: string; note: string }> = {
  InstancedMesh: {
    target: "instances.mesh", engineImport: "instances",
    note: "Use a migrated geometry spec and single material. All slots begin live. Write column-major matrices and linear RGB arrays with setMatrixAt/setColorAt."
  },
  BatchedMesh: {
    target: "batched.mesh", engineImport: "batched",
    note: "Preserves instance, vertex and index budgets for a single material. Add native geometry specs before allocating instances."
  }
};

const reference = /^(?!(?:undefined|null|NaN|Infinity|true|false)$)[$a-zA-Z_][\w$]*(?:\.[$a-zA-Z_][\w$]*)*$/;
const capacity = (value: string): boolean => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

export function emitPort(construct: string, args: string): string | null {
  const params = args.split(",").map(value => value.trim());
  if (construct === "InstancedMesh" && params.length === 3) {
    const [geometry, material, count] = params;
    if (!reference.test(geometry!) || !reference.test(material!) || !capacity(count!)) return null;
    return `instances.mesh(${geometry}, ${material}, ${count})`;
  }
  if (construct === "BatchedMesh" && params.length >= 2 && params.length <= 4) {
    const [instances, vertices, indices, material] = params;
    if (!capacity(instances!) || !capacity(vertices!)) return null;
    const maxIndices = indices === undefined || indices === "undefined" ? String(Number(vertices) * 2) : indices;
    if (!capacity(maxIndices) || (material !== undefined && !reference.test(material))) return null;
    const surface = material === undefined ? "" : `, material: ${material}`;
    return `batched.mesh({ maxInstances: ${instances}, maxVertices: ${vertices}, maxIndices: ${maxIndices}${surface} })`;
  }
  // InstancedBufferGeometry allows arbitrary attribute layouts. A live
  // matrix/color store alone cannot stand in for that mutable geometry.
  return null;
}
