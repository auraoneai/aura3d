const samples = {
  AxesHelper: ["", "2.75"],
  PolarGridHelper: ["4, 6, 2, 9", "1, 0, 3, 5, 0x112244, 0x99ab54"],
  CameraHelper: ["new THREE.PerspectiveCamera()", "new THREE.PerspectiveCamera(61,1.8,0.25,83)"],
  BoxHelper: ["new THREE.Mesh(new THREE.BoxGeometry())", "new THREE.Mesh(new THREE.BoxGeometry(4,3,1)), 0x99abcd"],
  DirectionalLightHelper: ["new THREE.DirectionalLight(0x998877)", "new THREE.DirectionalLight(), 4, 0xab4488"],
  SpotLightHelper: ["new THREE.SpotLight(0x114499)", "new THREE.SpotLight(0xffff00,2,5,0.65), 0x121212"],
  PointLightHelper: ["new THREE.PointLight(0x448822)", "new THREE.PointLight(), 0.55, 0x882244"]
};

// Evaluate only literal fixtures defined above. Flatten the reference draw calls
// into world-space endpoint pairs including indexed wireframe triangle edges.
function endpoints(THREE, name, args) {
  const helper = Function("THREE", `return new THREE.${name}(${args})`)(THREE);
  helper.updateMatrixWorld(true);
  const result = [];
  helper.traverse(node => {
    if (!node.geometry) return;
    const { attributes, index } = node.geometry;
    const count = index?.count ?? attributes.position.count;
    const vertex = k => {
      const i = index ? index.getX(k) : k;
      const p = new THREE.Vector3().fromBufferAttribute(attributes.position, i).applyMatrix4(node.matrixWorld);
      const c = attributes.color ? new THREE.Color().fromBufferAttribute(attributes.color, i) : node.material.color;
      result.push(...p.toArray(), ...c.toArray());
    };
    if (node.material.wireframe) {
      for (let i = 0; i < count; i += 3) [i,i+1,i+1,i+2,i+2,i].forEach(vertex);
    } else {
      for (let i = 1; i < count; i += node.isLineSegments ? 2 : 1) {
        vertex(i-1);
        vertex(i);
      }
    }
  });
  helper.dispose();
  return result;
}

export const portCases = Object.fromEntries(Object.entries(samples).map(([name, inputs]) => [name, {
  three: ({ THREE }) => inputs.flatMap(args => endpoints(THREE, name, args)),
  aura: ({ emit, engine }) => inputs.flatMap(args => {
    const node = emit(name,args).toJSON();
    if (node.line !== "segments") throw new Error("Expected line segments");
    return node.positions.flatMap((p,i) => [...p, ...engine.parseAuraColor(node.colors[i]).slice(0,3)]);
  })
}]));
