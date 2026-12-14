// Include stream lengths and material boundaries so reordering or accidentally
// joining an index buffer to an adjacent attribute cannot pass by coincidence.
function streams(positions, normals, uv, indices, groups) {
  const buffers = [positions, normals, uv, indices ?? [], (groups ?? []).flatMap(g => [g.start, g.count, g.materialIndex])];
  return buffers.flatMap(data => [data.length, ...data]);
}
const profile = [{ x: 0.1, y: -1 }, { x: 0.8, y: 0.2 }, { x: 0.65, y: 0.4 }, { x: 0, y: 1.7 }];
const vertices = [1, 2, 0, 0, 2, 3, -1, -1, 0, -1, 0, -1];
const indices = [0, 1, 2, 1, 3, 2];
const samples = {
  BoxGeometry: [[2, 3, 4, 2, 3, 4], [1.5, 0.25]],
  PlaneGeometry: [[2, 4, 3, 2], [5, 1.25]],
  SphereGeometry: [[1.5, 6, 5], [0.7, 5, 4, 0.3, 3.5, 0.2, 1.7]],
  CylinderGeometry: [[0.4, 1, 2, 6, 3], [0, 1, 1, 5, 2, true, 0.2, 2.8], [1, 0, 2, 4]],
  CapsuleGeometry: [[0.75, 2, 3, 7, 4], [2, 0, 1, 4]],
  TorusGeometry: [[2, 0.3, 6, 10], [1.5, 0.5, 5, 7, 2.8, 0.3, 1.5]],
  TorusKnotGeometry: [[1, 0.3, 16, 5, 3, 5], [2.5, 0.12, 10, 4]],
  LatheGeometry: [[profile, 8, 0.1, 4.1], [undefined, 6]],
  PolyhedronGeometry: [[vertices, indices, 2], [vertices, indices, 1, 2]],
  TetrahedronGeometry: [[1.3], [0.8, 3]],
  OctahedronGeometry: [[1], [2, 2]],
  IcosahedronGeometry: [[2.5], [1.7, 1]],
  DodecahedronGeometry: [[0.8], [1.2, 2]]
};

export const portCases = Object.fromEntries(Object.entries(samples).map(([name, probes]) => [name, {
  three: async ({ THREE }) => probes.flatMap(args => {
    const { attributes, index, groups } = new THREE[name](...args);
    return streams(attributes.position.array, attributes.normal.array, attributes.uv.array, index?.array, groups);
  }),
  aura: async ({ emit }) => probes.flatMap(args => {
    const raw = args.map(value => value === profile ? "profile" : value === vertices ? "vertices" : value === indices ? "indices" : String(value)).join(", ");
    const spec = emit(name, raw, { profile, vertices, indices });
    return streams(spec.positions, spec.normals, spec.uvs, spec.indices, spec.groups);
  })
}]));
