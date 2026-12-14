const styles = {
  LineBasicMaterial: { color: 0x123456, linewidth: 1 },
  LineDashedMaterial: { color: "#987654", dashSize: 2, gapSize: 0.75 },
  LineMaterial: { color: "#234567", worldUnits: true, linewidth: 3, dashed: true, dashSize: 2, gapSize: 3, dashOffset: -1 },
  SpriteMaterial: { color: 0x778899, rotation: -0.625, sizeAttenuation: false },
  PointsMaterial: { color: 0x123456, size: 7.5, sizeAttenuation: false, alphaTest: 0.3, transparent: true }
};
const positions = [-1, 0.3, 0, 1, 2, 0, 4, 2.5, 3, 6, 2, -1];
const wideGeometry = { Line2: "LineGeometry", LineSegments2: "LineSegmentsGeometry" };
const types = { Line: "LineBasicMaterial", LineSegments: "LineBasicMaterial", LineLoop: "LineBasicMaterial",
  Points: "PointsMaterial", Sprite: "SpriteMaterial", Line2: "LineMaterial", LineSegments2: "LineMaterial" };

function styleValues(name, value, aura) {
  const result = [aura ? parseInt((value.color ?? value.material.color).slice(1), 16) : value.color.getHex()];
  for (const key of Object.keys(styles[name])) {
    if (key === "color") continue;
    if (key === "linewidth" && name === "LineBasicMaterial" && aura) result.push(value.width ?? 1);
    else result.push(+value[aura ? ({ linewidth: "width", rotation: "spriteRotation" })[key] ?? key : key]);
  }
  return result;
}

function vertices(geometry, type) {
  if (!type) return [...geometry.getAttribute("position").array];
  const start = geometry.getAttribute("instanceStart");
  const end = geometry.getAttribute("instanceEnd");
  const result = [];
  for (let i = 0; i < start.count; i++) {
    if (!i || type === "LineSegmentsGeometry") result.push(start.getX(i), start.getY(i), start.getZ(i));
    result.push(end.getX(i), end.getY(i), end.getZ(i));
  }
  return result;
}

export const portCases = {};
for (const name of [...Object.keys(styles), ...Object.keys(types), ...Object.values(wideGeometry)]) {
  const material = types[name] ?? name;
  const wide = wideGeometry[name];
  const inputs = styles[material];
  const set = `.setPositions(${JSON.stringify(positions)})`;
  portCases[name] = {
    async three({ THREE, addon }) {
      const resolve = async key => THREE[key] ?? (await addon("lines/" + key + ".js"))[key];
      const C = await resolve(name);
      if (name.endsWith("Geometry")) return vertices(new C().setPositions(positions), name);
      const mat = new (await resolve(material))(inputs);
      if (name === material) return styleValues(name, mat, false);
      if (name === "Sprite") {
        const sprite = new C(mat);
        return [...sprite.center.toArray(), ...styleValues(material, sprite.material, false)];
      }
      const geometry = wide ? new (await resolve(wide))().setPositions(positions)
        : new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      const node = new C(geometry, mat);
      return [...vertices(node.geometry, wide), ...styleValues(material, node.material, false)];
    },
    async aura({ emit }) {
      if (name.endsWith("Geometry")) return emit(name, set).flat();
      const args = JSON.stringify(inputs);
      if (name === material) return styleValues(name, emit(name, args), true);
      const mat = `new THREE.${material}(${args})`;
      if (name === "Sprite") {
        const sprite = emit(name, mat).toJSON();
        return [...sprite.center, ...styleValues(material, sprite, true)];
      }
      const geometry = wide ? `new THREE.${wide}()${set}`
        : `new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(${JSON.stringify(positions)}, 3))`;
      const node = emit(name, geometry + ", " + mat).toJSON();
      return [...node.positions.flat(), ...styleValues(material, node, true)];
    }
  };
}
