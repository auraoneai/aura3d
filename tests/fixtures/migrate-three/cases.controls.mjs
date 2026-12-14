// Compare native camera output and scene transforms in common coordinates.
// Only the isolated golden generator calls the reference arm.
const pose = (camera) => {
  camera.position.set(1.25, 2, 5);
  camera.lookAt(-1, 0, 0.5);
  camera.updateMatrixWorld(true);
  return [...camera.matrixWorld.elements, ...camera.matrixWorldInverse.elements];
};
function projection(camera, perspective) {
  const out = [...camera.projectionMatrix.elements, ...pose(camera)];
  camera.zoom = 1.4;
  if (perspective) camera.filmOffset = 1.125;
  camera.updateProjectionMatrix();
  out.push(...camera.projectionMatrix.elements, ...camera.projectionMatrixInverse.elements);
  camera.setViewOffset(1200, 800, 120, 320, 400, 300);
  out.push(...camera.projectionMatrix.elements);
  camera.clearViewOffset();
  out.push(...camera.projectionMatrix.elements);
  if (perspective) {
    camera.setFocalLength(55);
    out.push(camera.fov, camera.getEffectiveFOV(), camera.getFocalLength(), camera.aspect, ...camera.projectionMatrix.elements);
  }
  return out;
}
function hierarchy(parent, child) {
  parent.position.set(2, -3, 5);
  parent.scale.set(3, 2, 1);
  child.position.set(-4, 1, 0.5);
  parent.add(child);
  parent.updateMatrixWorld(true);
  const out = [+!!parent.isGroup, +parent.isObject3D, parent.children.length, +(child.parent === parent), ...child.matrixWorld.elements];
  parent.position.x -= 4;
  child.position.z = 3;
  parent.updateMatrixWorld(true);
  parent.remove(child);
  return [...out, ...child.matrixWorld.elements, parent.children.length, +(child.parent == null)];
}
function masks(a, b) {
  const out = [a.mask];
  a.set(31);
  b.enable(27);
  out.push(a.mask, +a.test(b));
  a.enable(27);
  out.push(a.mask, +a.test(b));
  a.toggle(27);
  a.disable(31);
  out.push(a.mask);
  a.enableAll();
  out.push(a.mask, +a.isEnabled(17));
  a.disableAll();
  return [...out, a.mask, +a.isEnabled(0)];
}
function stereo(pair, main, native) {
  pose(main);
  const out = [];
  for (const [aspect, separation] of [[1, 0.064], [0.5, 0.091]]) {
    pair.aspect = aspect;
    pair.eyeSep = separation;
    pair.update(main);
    for (const camera of [pair.cameraL, pair.cameraR]) {
      if (!native) camera.updateMatrixWorld(true);
      const projection = native ? camera.projectionMatrix : camera.projectionMatrix.elements;
      const world = native ? camera.transform.worldMatrix : camera.matrixWorld.elements;
      out.push(camera.layers.mask, ...projection, ...world);
    }
  }
  return out;
}
function arrayViews(pair, native) {
  const out = [+pair.isArrayCamera, pair.cameras.length];
  const eyes = native ? pair.views() : pair.cameras.map((camera) => ({ camera, viewport: camera.viewport }));
  for (const { camera, viewport } of eyes) {
    out.push(camera.fov, viewport.x, viewport.y, viewport.width, viewport.height, ...camera.projectionMatrix.elements);
  }
  return out;
}
const navigators = ["OrbitControls", "MapControls", "TrackballControls"];
function navigate(name, create, camera) {
  camera.position.set(3, 4, 7);
  const controls = create(camera);
  const out = [+controls.enabled, controls.minDistance, controls.zoomSpeed];
  if (name !== "TrackballControls") {
    controls.saveState();
    controls.autoRotate = true;
    controls.autoRotateSpeed = 4;
    controls.update(0.5);
    controls.autoRotate = false;
    out.push(controls.getDistance(), controls.getPolarAngle(), controls.getAzimuthalAngle());
  }
  controls.maxDistance = 6;
  controls.update();
  out.push(...camera.position.toArray());
  controls.maxDistance = Infinity;
  controls.reset();
  return [...out, ...camera.position.toArray(), ...camera.up.toArray()];
}

// Line traversal order can differ. Compare the complete undirected segment
// multiset, including endpoint colors in a common packed sRGB representation.
function segments(vertices) {
  const compare = (a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  };
  const lines = [];
  for (let i = 0; i < vertices.length; i += 2) lines.push([vertices[i], vertices[i + 1]].sort(compare).flat());
  return lines.sort(compare).flat();
}
function auraLines(builder) {
  const node = builder.toJSON();
  return segments(node.positions.map((p, i) => [...p, Number.parseInt(node.colors[i].slice(1), 16)]));
}
function referenceLines(THREE, helper) {
  helper.updateMatrixWorld(true);
  const { attributes, index } = helper.geometry;
  const count = index?.count ?? attributes.position.count;
  const vertices = Array.from({ length: count }, (_, j) => {
    const i = index ? index.getX(j) : j;
    const point = new THREE.Vector3().fromBufferAttribute(attributes.position, i).applyMatrix4(helper.matrixWorld);
    const color = attributes.color ? new THREE.Color().fromBufferAttribute(attributes.color, i) : helper.material.color;
    return [...point.toArray(), color.getHex()];
  });
  helper.dispose();
  return segments(vertices);
}

export const portCases = {
  PerspectiveCamera: {
    three: async ({ THREE }) => [[], [73, 1.25, 0.2, 77], [42, 0.6]].flatMap((p) => projection(new THREE.PerspectiveCamera(...p), true)),
    aura: async ({ emit }) => ["", "73, 1.25, 0.2, 77", "42, 0.6"].flatMap((args) => projection(emit("PerspectiveCamera", args), true))
  },
  OrthographicCamera: {
    three: async ({ THREE }) => [[], [-3, 9, 7, -2, 0, 88]].flatMap((p) => projection(new THREE.OrthographicCamera(...p), false)),
    aura: async ({ emit }) => ["", "-3, 9, 7, -2, 0, 88"].flatMap((args) => projection(emit("OrthographicCamera", args), false))
  },
  Layers: {
    three: async ({ THREE }) => masks(new THREE.Layers(), new THREE.Layers()),
    aura: async ({ emit }) => masks(emit("Layers", ""), emit("Layers", ""))
  },
  ...Object.fromEntries(["Group", "Object3D"].map((name) => [name, {
    three: async ({ THREE }) => hierarchy(new THREE[name](), new THREE.Object3D()),
    aura: async ({ emit }) => hierarchy(emit(name, ""), emit("Object3D", ""))
  }])),
  StereoCamera: {
    three: async ({ THREE }) => stereo(new THREE.StereoCamera(), new THREE.PerspectiveCamera(55, 1.6), false),
    aura: async ({ emit }) => stereo(emit("StereoCamera", ""), emit("PerspectiveCamera", "55, 1.6"), true)
  },
  ArrayCamera: {
    three: async ({ THREE }) => {
      const cameras = [47, 71].map((fov, i) => {
        const camera = new THREE.PerspectiveCamera(fov);
        camera.viewport = new THREE.Vector4(300 * i, 0, 300, 260);
        return camera;
      });
      return arrayViews(new THREE.ArrayCamera(cameras), false);
    },
    aura: async ({ emit }) => {
      const cameras = [47, 71].map((fov, i) => {
        const camera = emit("PerspectiveCamera", String(fov));
        camera.setViewport({ x: 300 * i, y: 0, width: 300, height: 260 });
        return camera;
      });
      return arrayViews(emit("ArrayCamera", "cameras", { cameras }), true);
    }
  },
  ...Object.fromEntries(navigators.map((name) => [name, {
    three: async ({ THREE, addon }) => {
      const Controls = (await addon("controls/" + name + ".js"))[name];
      return navigate(name, (camera) => new Controls(camera), new THREE.PerspectiveCamera());
    },
    aura: async ({ emit }) => navigate(name, (camera) => emit(name, "camera", { camera }), emit("PerspectiveCamera", ""))
  }])),
  GridHelper: {
    three: async ({ THREE }) => [[], [12, 4, 0x115599, 0x99dd44], [9, 3]].flatMap((p) => referenceLines(THREE, new THREE.GridHelper(...p))),
    aura: async ({ emit }) => ["", "12, 4, 0x115599, 0x99dd44", "9, 3"].flatMap((args) => auraLines(emit("GridHelper", args)))
  },
  Box3Helper: {
    three: async ({ THREE }) => {
      const box = new THREE.Box3(new THREE.Vector3(-4, 0, 3), new THREE.Vector3(3, 7, 8));
      return [undefined, 0x12ab34].flatMap((color) => referenceLines(THREE, new THREE.Box3Helper(box, color)));
    },
    aura: async ({ emit }) => {
      const box = { min: { x: -4, y: 0, z: 3 }, max: { x: 3, y: 7, z: 8 } };
      return ["box", "box, 0x12ab34"].flatMap((args) => auraLines(emit("Box3Helper", args, { box })));
    }
  }
};
