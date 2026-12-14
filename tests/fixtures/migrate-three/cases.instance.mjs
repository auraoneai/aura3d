// Exercise both ends of the live range. Include a nonuniform scale and a
// negative translation so an accidental row/column transpose is observable.
function writes(mesh, slots, THREE) {
  const out = [];
  for (const i of slots) {
    const matrix = [2, 0, 0, 0, 0, 1 + i, 0, 0, 0, 0, 0.5, 0, -4 + i, 8, 3, 1];
    const color = [0.25, (i + 1) / 8, 0.75];
    mesh.setMatrixAt(i, THREE ? new THREE.Matrix4().fromArray(matrix) : matrix);
    mesh.setColorAt(i, THREE ? new THREE.Color(...color) : color);
  }
  for (const i of slots) {
    if (THREE) {
      const matrix = new THREE.Matrix4();
      const color = new THREE.Color();
      mesh.getMatrixAt(i, matrix);
      mesh.getColorAt(i, color);
      out.push(...matrix.elements, ...color.toArray().slice(0, 3));
    } else {
      out.push(...mesh.getMatrixAt(i), ...mesh.getColorAt(i).slice(0, 3));
    }
  }
  return out;
}

function batch(mesh, geometry, THREE) {
  const count = () => THREE ? mesh.instanceCount : mesh.count;
  const out = [count(), +mesh.sortObjects, +mesh.perObjectFrustumCulled];
  const id = mesh.addGeometry(geometry);
  const slots = [mesh.addInstance(id), mesh.addInstance(id)];
  out.push(id, ...slots, count(), ...writes(mesh, slots, THREE));
  mesh.deleteInstance(slots[0]);
  out.push(count());
  mesh.dispose();
  return out;
}

function instances(mesh, THREE) {
  const out = [mesh.count, ...writes(mesh, [0, mesh.count - 1], THREE)];
  mesh.count = 2;
  out.push(mesh.count);
  mesh.dispose();
  return out;
}

export const portCases = {
  InstancedMesh: {
    three: async ({ THREE }) => instances(new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 5), THREE),
    aura: async ({ emit, engine }) => instances(emit("InstancedMesh", "geo, mat, 5", { geo: "box", mat: engine.material.pbr({ color: "#ffffff" }) }))
  },
  BatchedMesh: {
    three: async ({ THREE }) => batch(new THREE.BatchedMesh(4, 128, 384, new THREE.MeshStandardMaterial()), new THREE.BoxGeometry(), THREE),
    aura: async ({ emit, engine }) => batch(emit("BatchedMesh", "4, 128, 384, mat", { mat: engine.material.pbr({ color: "#ffffff" }) }), "box")
  }
};
