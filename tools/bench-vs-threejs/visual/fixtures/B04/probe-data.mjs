// Match uploaded float translations rather than assuming the culler retains
// the original instance order or that the two tree draws have adjacent IDs.
const key = (x,z) => Math.fround(x) + "/" + Math.fround(z);
export function treeMap(scene) {
  const map = new Map();
  for (const n of scene.nodes.filter(n => n.kind === "forest")) {
    n.transforms.forEach(({ position: [x,,z] }, i) => {
      const k = key(x,z);
      if (map.has(k)) throw new Error("B04 duplicate tree pivot");
      map.set(k, n.instanceIds[i] + 1);
    });
  }
  return map;
}

export function decodeProbes({ color, roots, origins }, scene, frame, metadata, { rootIndices, depths }) {
  const { width, height } = frame;
  if (metadata.fits.length !== 2 || depths.length !== 5 || depths.some((v,i) => v !== 20*i) ||
      roots.length !== origins.length || color.length !== width*height*4) throw new Error("Invalid B04 tap dimensions");
  const trees = treeMap(scene);
  const treeIds = new Uint32Array(width*height);
  const planes = [0,1].map(index => ({ index, visibility: new Float32Array(width*height).fill(NaN) }));
  const transmission = new Float32Array(5).fill(NaN);
  for (let row=0; row<height; row++) {
    for (let x=0; x<width; x++) {
      const src = 4*(row*width+x), dest = (height-row-1)*width+x;
      if (color[src+3] === 1) {
        planes[0].visibility[dest] = color[src];
        planes[1].visibility[dest] = color[src+1];
        transmission[x%5] = color[src+2];
      } else if (color[src+3] === 2) {
        const id = trees.get(key(color[src], color[src+2]));
        if (!id) throw new Error("B04 unknown submitted tree pivot");
        treeIds[dest] = id;
      }
    }
  }
  const requested = new Map(rootIndices.map((index,i) => {
    const [x,,z] = scene.nodes[2].transforms[index].position;
    return [key(x,z), i];
  }));
  const rootXYZ = new Float32Array(3*rootIndices.length).fill(NaN);
  for (let p=0; p<origins.length; p+=4) {
    if (origins[p+3] !== 1 || roots[p+3] !== 1) continue;
    const i = requested.get(key(origins[p],origins[p+2]));
    if (i !== undefined) rootXYZ.set(roots.subarray(p,p+3),3*i);
  }
  if (!rootXYZ.every(Number.isFinite) || !transmission.every(Number.isFinite)) throw new Error("B04 incomplete native probes");
  return { frame, submissionFrameId: metadata.submissionFrameId, origin: "top-left", planes, treeIds, transmission, rootXYZ };
}
