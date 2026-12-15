import { box, camera, count, loaders, relativeError, requireSamples, shot } from "./world.mjs";

export const fixture = {
  id: "B03", masks: ["corners", "contact", "off-screen-chair", "red-bounce", "window", "portal"],
  assets: [], variants: ["baked", "direct", "gi", "reflection"],
  dimensions: [8, 3, 6], window: [2, 2], lumens: 500
};

const lamps = [-2, 2].flatMap(x => [-1.5, 1.5].map(z => [x, 2.7, z]));
const wall = "#d1cbc0", mirrorZ = -3;
const chairParts = [
  ["seat", [0, 0.47, 0], [0.64, 0.08, 0.62]],
  ["back", [0, 0.87, 0.28], [0.64, 0.8, 0.07]],
  ...[-1, 1].flatMap(x => [-1, 1].map(z => ["leg" + x + "/" + z, [x * 0.26, 0.22, z * 0.23], [0.06, 0.44, 0.06]]))
];

// A virtual image behind an open aperture is the exact planar reflection of
// these axis-aligned objects. It retains objects unavailable to screen traces.
export function sampleFrame(index, options = {}) {
  const state = shot(index, options);
  const u = state.progress;
  const angle = -Math.PI / 2 * Math.min(1, Math.max(0, (index - 90) / 30));
  const chairX = 0.2 + 1.6 * Math.sin(index / 239 * Math.PI);
  const transforms = {
    door: { position: [-3.8 + 0.65 * Math.cos(angle), 1.1, -3 - 0.65 * Math.sin(angle)], rotation: [0, angle, 0] }
  };
  for (const [part, [x,y,z]] of chairParts) {
    transforms["chair-" + part] = { position: [chairX + x, y, 2.56 + z] };
    transforms["virtual-" + part] = { position: [chairX + x, y, 2 * mirrorZ - 2.56 - z] };
  }
  // Pan from the east opening to the swinging door, keeping the reflected
  // seat in view. The dolly path and vertical field of view stay fixed.
  const blend = (start, end) => {
    const t = Math.min(1, Math.max(0, (index - start) / (end - start)));
    return t * t * (3 - 2 * t);
  };
  const aim = 0.5 + u + 2.2 * (1 - blend(20, 84)) - 2.05 * blend(60, 104) * (1 - blend(125, 175));
  return { ...state, camera: camera([2 * u - state.cutOffset, 1.6, 2 - 4 * u], [aim, 1.1, -3], 60), transforms };
}

// One diffuse bounce from the red wall to a neutral vertical receiver at
// [0,1,0]. Integrate emitted radiance and both cosines over equal-area patches.
export function redBounce(divisions = 48) {
  if (!Number.isInteger(divisions) || divisions <= 0) throw new RangeError("Invalid quadrature order");
  let sum = 0;
  for (let iy = 0; iy < divisions; iy++) for (let iz = 0; iz < divisions; iz++) {
    const y = 3 * (iy + 0.5) / divisions, z = 6 * (iz + 0.5) / divisions - 3;
    let incident = 0;
    for (const [lx,ly,lz] of lamps) {
      const r = Math.hypot(lx + 4, ly - y, lz - z);
      incident += fixture.lumens / (4 * Math.PI) * (lx + 4) / (r ** 3);
    }
    const r2 = 16 + (y - 1) ** 2 + z ** 2;
    sum += incident * 0.65 / Math.PI * 16 / (r2 * r2);
  }
  return sum * 18 / divisions ** 2;
}

// Approximate a Lambertian wall with virtual point emitters. Use a single
// preintegrated patch for the baked control, and a spatial grid for GI.
// The 48x48 oracle above never consults this discretization.
function bounceLights(variant) {
  if (variant === "direct") return [];
  const columns = variant === "baked" ? 1 : 4;
  const rows = variant === "baked" ? 1 : 2;
  const patches = [];
  for (let y = 0; y < rows; y++) for (let z = 0; z < columns; z++) {
    const position = [-3.998, 3*(y + 0.5)/rows, 6*(z + 0.5)/columns - 3];
    const facing = 4 / Math.hypot(4, position[1]-1, position[2]);
    const area = 18 / (columns * rows);
    let sum = 0;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      const py = position[1] + ((i+0.5)/6 - 0.5) * 3 / rows;
      const pz = position[2] + ((j+0.5)/6 - 0.5) * 6 / columns;
      for (const [lx,ly,lz] of lamps) {
        const d = Math.hypot(lx+4, ly-py, lz-pz);
        sum += 500 / (4*Math.PI) * (lx+4) / d**3;
      }
    }
    patches.push({ position, intensity: sum / 36 * area * facing * 0.65 / Math.PI });
  }
  return patches;
}

// Visual-only surface subdivision. Keep the original box centres, face
// normals and bounds. Each triangle occurs in one draw, so depth occlusion
// decides coverage without coplanar overlays or a screen-space proxy.
function partitionBox(node, split) {
  const groups = new Map();
  const half = node.size.map(n => n / 2);
  for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const quad = (mask, u0 = -half[u], u1 = half[u], v0 = -half[v], v1 = half[v]) => {
      if (!groups.has(mask)) groups.set(mask, { positions: [], normals: [], uvs: [], indices: [] });
      const { positions, normals, uvs, indices } = groups.get(mask);
      const start = positions.length / 3;
      for (const [a,b] of [[u0,v0],[u1,v0],[u1,v1],[u0,v1]]) {
        const point = [0,0,0], normal = [0,0,0];
        point[axis] = sign * half[axis];
        normal[axis] = sign;
        point[u] = a;
        point[v] = b;
        positions.push(...point);
        normals.push(...normal);
        uvs.push(a / node.size[u] + 0.5, b / node.size[v] + 0.5);
      }
      for (const index of sign > 0 ? [0,1,2,0,2,3] : [0,2,1,0,3,2]) indices.push(start + index);
    };
    split(axis, sign, quad);
  }
  return Array.from(groups, ([mask, geometry]) => ({
    kind: "surface", name: mask ? node.name + "-" + mask : node.name, position: node.position,
    color: node.color, mask, geometry
  }));
}

function roomSurfaces(nodes, variant) {
  const steps = nodes.filter(n => n.name.startsWith("step-"));
  const bounds = axis => [
    Math.min(...steps.map(n => n.position[axis] - n.size[axis] / 2)),
    Math.max(...steps.map(n => n.position[axis] + n.size[axis] / 2))
  ];
  const [left,right] = bounds(0), [near,far] = bounds(2);
  const band = 0.12; // metres of exposed floor next to an actual seam
  // The right step edge and mirror jamb coincide at x=3.6. Use the same
  // coordinate for both to avoid a zero-width sliver after float32 upload.
  const cuts = [-4, -4+band, -3.8, -2.5, -2, left-band, left, right, right+band, 4-band, 4];
  const zs = [-3, -3+band, near-band, near, far, far+band, 3-band, 3];
  return nodes.flatMap(node => {
    // Neutral vertical faces looking directly at the red wall. This image
    // region is distinct from the analytic lux probe at [0,1,0].
    if (steps.includes(node)) return partitionBox(node, (axis, sign, quad) =>
      quad(axis === 0 && sign < 0 ? "red-bounce" : undefined));
    if (node.name !== "floor") return node;
    return partitionBox(node, (axis, sign, quad) => {
      if (axis !== 1 || sign !== 1) return quad();
      // For +Y the two cyclic axes are Z and X. Omit the openings at
      // the portal and the reflected continuation of the floor.
      for (let i = 1; i < cuts.length; i++) for (let j = 1; j < zs.length; j++) {
        const x = (cuts[i-1] + cuts[i]) / 2, z = (zs[j-1] + zs[j]) / 2;
        const northWall = x < -3.8 || (x > -2.5 && x < -2) || x > right || (variant !== "reflection" && x > -2);
        const corner = Math.abs(x) > 4-band || z > 3-band || (z < -3+band && northWall);
        const contact = x > left-band && x < right+band && z > near-band && z < far+band &&
          !(x > left && x < right && z > near && z < far);
        quad(corner ? "corners" : contact ? "contact" : undefined, zs[j-1], zs[j], cuts[i-1], cuts[i]);
      }
    });
  });
}

export function buildScene(options = {}) {
  const variant = options.variant ?? (options.recipe === "isolation" ? "direct" : "reflection");
  if (!fixture.variants.includes(variant)) throw new RangeError("Unknown B03 light variant");
  // North wall: door/portal at -3.8…-2.5, mirror at -2…3.6.
  // East wall: 2 m square opening centred at (4,1.5,0).
  const nodes = [
    box("floor", [0,-0.05,0], [8,0.1,6], "#b3aca0"),
    box("ceiling", [0,3.05,0], [8,0.1,6], wall),
    box("red", [-4.05,1.5,0], [0.1,3,6], "#d32b24"),
    box("back", [0,1.5,3.05], [8,3,0.1], wall),
    box("window-sill", [4.05,0.25,0], [0.1,0.5,6], wall),
    box("window-lintel", [4.05,2.75,0], [0.1,0.5,6], wall),
    ...[-2,2].map(z => box("window-" + z, [4.05,1.5,z], [0.1,2,2], wall)),
    box("portal-left", [-3.9,1.5,-3.05], [0.2,3,0.1], wall),
    box("portal-lintel", [-3.15,2.6,-3.05], [1.3,0.8,0.1], wall),
    box("portal-right", [-2.25,1.5,-3.05], [0.5,3,0.1], wall),
    // The oblique shot sees the return walls before the back of the passage.
    // Keep the reveals in the opaque wall and label only the room beyond.
    ...[-3.85,-2.45].map(x => box("portal-return-" + x, [x,1.1,-4.575], [0.1,2.2,2.95], "#385768", { mask: "portal" })),
    box("portal-ceiling", [-3.15,2.25,-4.575], [1.3,0.1,2.95], "#486577", { mask: "portal" }),
    box("portal-ground", [-3.15,-0.05,-4.525], [1.3,0.1,3.05], "#293140", { mask: "portal" }),
    box("portal-end", [-3.15,1.1,-6.1], [1.3,2.2,0.1], "#457080", { mask: "portal" }),
    box("door", [-3.15,1.1,-3], [1.3,2.2,0.06], "#976342", { dynamic: true }),
    box("mirror-right", [3.8,1.5,-3.05], [0.4,3,0.1], wall),
    box("mirror-frame", [0.8,2.85,-3.05], [5.6,0.3,0.1], "#483735"),
    ...Array.from({ length: 4 }, (_, i) => box("step-" + i, [2.9,0.09*(i+1),1-0.42*i], [1.4,0.18*(i+1),0.42], "#878787"))
  ];
  const initial = sampleFrame(0, options).transforms;
  for (const [part,,size] of chairParts) {
    for (const prefix of variant === "reflection" ? ["chair-", "virtual-"] : ["chair-"]) {
      const name = prefix + part;
      nodes.push(box(name, initial[name].position, size, "#326771", {
        dynamic: true, ...(prefix === "virtual-" ? { mask: "off-screen-chair" } : {})
      }));
    }
  }
  if (variant === "reflection") {
    // Close the mirror recess separately so its side rays cannot see the
    // passage or the sky. No shared coplanar floor with the portal.
    nodes.push(box("virtual-floor", [0.8,-0.05,-6], [5.6,0.1,6], "#b3aca0"),
      box("virtual-ceiling", [0.8,3.05,-6], [5.6,0.1,6], wall),
      box("virtual-west", [-2.05,1.5,-6.05], [0.1,3,5.9], "#d32b24"),
      box("virtual-east", [3.65,1.5,-6.05], [0.1,3,5.9], wall),
      box("virtual-back-wall", [0.8,1.5,-9.05], [5.6,3,0.1], wall));
  } else nodes.push(box("mirror-off", [0.8,1.35,-3.05], [5.6,2.7,0.1], wall));
  const capture = options.captureMasks === true || !!options.requestTargets;
  const maskGaps = {
    ...(capture ? {} : {
      corners: "Intersections occupy only a subset of each wall draw",
      contact: "Contact patches share the floor with unshadowed pixels",
      "red-bounce": "The neutral receivers share the step draws"
    }),
    ...(variant === "reflection" ? {} : { "off-screen-chair": "Planar reflection disabled" })
  };
  return { id: fixture.id, masks: fixture.masks, maskGaps, variant, backgroundMask: "window", background: "#c8e5ff", nodes: capture ? roomSurfaces(nodes, variant) : nodes, lamps, indirect: bounceLights(variant), assets: fixture.assets };
}

export function controls(state) {
  const [cx,cy,cz] = state.camera.position;
  const [x,y,z] = state.transforms["chair-seat"].position;
  const t = (mirrorZ - cz) / (2 * mirrorZ - z - cz);
  return { reflectedSeatAtPlane: [cx + (x - cx) * t, cy + (y - cy) * t, mirrorZ], redBounceLux: redBounce() };
}

export function measureGates(observations) {
  let bounceError = 0, depthLeakFraction = 0, missingChair = 0;
  const reference = redBounce();
  for (const o of requireSamples(observations, "room")) {
    bounceError = Math.max(bounceError, relativeError(o.redBounceLux, reference));
    const pixels = count(o.edgePixels, "edge");
    const leaks = count(o.leakedPixels, "leak");
    if (!pixels || leaks > pixels) throw new RangeError("Invalid edge counts");
    depthLeakFraction = Math.max(depthLeakFraction, leaks / pixels);
    if (!count(o.chairPixels, "planar chair")) missingChair++;
  }
  return { bounceError, depthLeakFraction, missingChair };
}

export const { loadAura, loadComparator, loadReference } = loaders(buildScene, sampleFrame, controls);

// Compare a rendered object-ID plane to an independent, registered reference
// in the same row order. Count both sides of each four-connected boundary
// once. Keep interior and exterior errors separate from the edge denominator.
export function measureOpenings(state, observed, reference) {
  const { width, height } = state;
  if (![width,height].every(n => Number.isSafeInteger(n) && n > 0) ||
      ![observed,reference].every(ids => ids instanceof Uint32Array && ids.length === width * height) ||
      observed.buffer === reference.buffer) throw new RangeError("Expected separate registered ID planes");
  const windowId = fixture.masks.indexOf("window") + 1, portalId = fixture.masks.indexOf("portal") + 1;
  const zone = id => id === windowId || id === portalId ? id : 0;
  const counts = () => ({ visible: 0, expected: 0, missing: 0, outside: 0 });
  const window = counts(), portal = counts(), regions = { [windowId]: window, [portalId]: portal };
  let edgePixels = 0, leakedPixels = 0, chairPixels = 0;
  const chairId = fixture.masks.indexOf("off-screen-chair") + 1;
  for (let i = 0; i < reference.length; i++) {
    if (reference[i] > fixture.masks.length || observed[i] > fixture.masks.length) throw new RangeError("Unknown B03 ID");
    const actual = zone(observed[i]), expected = zone(reference[i]);
    if (observed[i] === chairId) chairPixels++;
    if (actual) regions[actual].visible++;
    if (expected) regions[expected].expected++;
    if (actual !== expected) {
      if (actual) regions[actual].outside++;
      if (expected) regions[expected].missing++;
    }
    const x = i % width;
    if ((x && zone(reference[i-1]) !== expected) ||
        (x+1 < width && zone(reference[i+1]) !== expected) ||
        (i >= width && zone(reference[i-width]) !== expected) ||
        (i+width < reference.length && zone(reference[i+width]) !== expected)) {
      edgePixels++;
      if (actual !== expected) leakedPixels++;
    }
  }
  return { window, portal, edgePixels, leakedPixels, chairPixels };
}
