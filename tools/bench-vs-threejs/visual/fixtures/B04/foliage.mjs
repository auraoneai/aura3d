// The B04 camera translates parallel to X. Its forward direction and the
// view depths of all tree pivots therefore stay constant through both loops.
function basis({ position, target, fov }) {
  const dy = target[1] - position[1], dz = target[2] - position[2];
  if (target[0] !== position[0] || !(dz < 0)) throw new Error("B04 requires a lateral track");
  const norm = Math.hypot(dy, dz);
  return { sin: dy / norm, cos: -dz / norm, tan: Math.tan(fov * Math.PI / 360) };
}

function depth([, y, z], [, cy, cz], { sin, cos }) {
  return (y - cy) * sin - (z - cz) * cos;
}

// Partition the authored triangle at 25% and 80% height. The two middle
// triangles write depth with ID zero. Shared endpoints stay in blade-local
// coordinates so wind bends coincident edges identically across all draws.
function partitionBlade(blade) {
  const p = blade.positions;
  const root = p.slice(0, 3), shoulder = p.slice(3, 6), tip = p.slice(6, 9);
  const at = (vertex, y) => vertex.map((v, i) => i === 1 ? y : v * y / vertex[1]);
  const lowLeft = at(tip, tip[1] / 4), lowRight = at(shoulder, tip[1] / 4);
  const highLeft = at(tip, shoulder[1]);
  const part = (suffix, mask, ...vertices) => ({
    ...blade, name: blade.name + "-" + suffix, mask, positions: vertices.flat()
  });
  return [
    part("base", "roots", root, lowRight, lowLeft),
    part("mid-a", undefined, lowLeft, lowRight, shoulder),
    part("mid-b", undefined, lowLeft, shoulder, highLeft),
    part("tip", "grass-tips", highLeft, shoulder, tip)
  ];
}

// Every arm, including isolation, consumes these batches even when not
// reading back IDs. Retain original PCG indices for independent LOD probes.
export function foliageDraws(scene, camera, distantDepth) {
  const [ground, trees, blade] = scene.nodes;
  const view = basis(camera);
  const near = { ...trees, transforms: [], instanceIds: [] };
  const far = { ...trees, name: trees.name + "-far", mask: "distant-trees", transforms: [], instanceIds: [] };
  trees.transforms.forEach((transform, index) => {
    const group = depth(transform.position, camera.position, view) >= distantDepth ? far : near;
    group.transforms.push(transform);
    group.instanceIds.push(index);
  });
  if (!near.transforms.length || !far.transforms.length) throw new Error("Empty B04 tree depth band");
  return {
    ...scene, nodes: [ground, near, ...partitionBlade(blade), far],
    maskGaps: { "cascade-boundaries": scene.maskGaps["cascade-boundaries"] }
  };
}

// Analytic rest locations, never observations of visibility or drift.
// Pixel coordinates use top-left origin, continuous edges and half-pixel
// centers. Reproject after cuts and changes to the render dimensions.
export function rootProbes(transforms, { camera, width, height }, count = 128) {
  const view = basis(camera);
  const focal = 0.5 * height / view.tan;
  const [cx, cy, cz] = camera.position;
  const samples = [];
  for (let index = 0; index < transforms.length && samples.length < count; index++) {
    const rest = transforms[index].position;
    const d = depth(rest, camera.position, view);
    if (!(d > camera.near && d < camera.far)) continue;
    const x = width / 2 + focal * (rest[0] - cx) / d;
    const y = height / 2 - focal * ((rest[1] - cy) * view.cos + (rest[2] - cz) * view.sin) / d;
    if (x >= 0 && x < width && y >= 0 && y < height) samples.push({ index, rest, pixel: [x, y], depth: d });
  }
  if (samples.length !== count) throw new Error("Insufficient projected B04 roots");
  return samples;
}
