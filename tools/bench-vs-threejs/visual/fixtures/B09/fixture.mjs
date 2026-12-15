import { pairedOrigins } from "./submissions.mjs";
import { traceScaleFrame } from "./telemetry.mjs";
import { projectedIds, batch, compare, distance, frameInfo, list, loaders, number, pcg32, pose } from "../B06/paired.mjs";

const prototype = (key, sha256) => ({
  key, path: "apps/showcase-cross-hop/assets/idol/" + key + ".glb", sha256,
  license: "fal.ai speridlabs/idol/max commercial-use output, see " + key + ".idol.json",
  transform: "Y-up, grounded, native scale"
});

export const fixture = {
  id: "B09", masks: ["visible-ids", "distant-motion", "tile-seams"], "telemetry": ["upload-spans", "shadow-draws"],
  assets: [
    prototype("hopBoxTruck", "0f27b90d66de2ae65a446071b4ab2c65a7504411f36fea26d7c18f5d03b686ba"),
    prototype("hopBush", "3c01bb478f44c1b8c3caebfa8eb7f1f1cf7e94370e116a4683cda155a11c50a6")
  ],
  variants: [{ origin: 0 }, { origin: 10_000 }], editFractions: [0, 0.01, 1]
};
const count = 10_000;

export function sampleFrame(index, options = {}) {
  const origin = options.origin ?? 0;
  if (![0, 10_000].includes(origin)) throw new RangeError("B09 requires either 0 or 10000 m translation");
  const z = origin + 60 - 60 * index / 239;
  const camera = { position: [origin, 9, z], target: [origin, 5, z - 45], fov: 60, far: 2000 };
  return { ...frameInfo(index, options, camera), origin,
    edits: options.recipe === "isolation" || index < 80 ? 0 : index < 160 ? 100 : count };
}

// Keep the original 64 full tiles for timing. For visual capture, partition
// each tile at 0.25 m on both sides of every internal join. No extra surface,
// overlapping faces on top, or border strips around the outside of the grid.
function ground(origin, visual) {
  const make = (name, n) => batch(name, n, "#70796c", { fixed: true, shadow: false });
  const bodies = make("tiles", 64);
  const seams = visual && make("tileSeams", 4 * 7 * 8);
  let next = 0;
  for (let i = 0; i < 64; i++) {
    const col = i % 8, row = Math.floor(i / 8);
    const x = origin + (col - 4) * 32, z = origin + (1 - row) * 32;
    const left = visual && col > 0 ? 0.25 : 0, right = visual && col < 7 ? 0.25 : 0;
    const back = visual && row < 7 ? 0.25 : 0, front = visual && row > 0 ? 0.25 : 0;
    const width = 32 - left - right, depth = 32 - back - front;
    const center = x + left + width / 2;
    pose(bodies.matrices, i, center, -0.1, z + back + depth / 2, width, 0.2, depth);
    if (left) pose(seams.matrices, next++, x + left / 2, -0.1, z + 16, left, 0.2, 32);
    if (right) pose(seams.matrices, next++, x + 32 - right / 2, -0.1, z + 16, right, 0.2, 32);
    if (back) pose(seams.matrices, next++, center, -0.1, z + back / 2, width, 0.2, back);
    if (front) pose(seams.matrices, next++, center, -0.1, z + 32 - front / 2, width, 0.2, front);
  }
  return visual ? [bodies, seams] : [bodies];
}

// The edit set grows monotonically, so every tick is also reproducible by direct seek.
export function buildScene(options = {}) {
  const random = pcg32(options.seed);
  const origin = sampleFrame(0, options).origin;
  const tiles = ground(origin, options.captureMasks === true);
  // Group the first 1% separately. Static cohorts get no updates when their bytes are unchanged.
  const groups = [], locations = new Float64Array(count * 3);
  for (const [start, length, asset] of [[0, 100, "hopBoxTruck"], [100, 1900, "hopBoxTruck"], [2000, 8000, "hopBush"]]) {
    groups.push(batch("batch" + start, length, "#ffffff", { asset, start }));
  }
  for (let i = 0; i < count; i++) {
    // Interleave the first 100 IDs over all tiles. The last row extends into the far field.
    const cell = (i * 2327) % count, j = i * 3;
    locations[j] = origin + (cell%100 - 49.5) * 2.5 + (random() - 0.5)*0.2;
    locations[j+1] = origin + 62 - Math.floor(cell/100) * 2.55 - (cell >= 9900 ? 1200 : 0);
    locations[j+2] = random() * Math.PI * 2;
  }
  // Only split the draw for ID capture. The timed workload retains its single
  // agent draw. Both paths use exactly the same 100 transforms in order.
  const agents = batch("agents", 100, "#ffffff", { asset: "hopBoxTruck" });
  const agentDraws = options.captureMasks === true ? [
    {...agents, name:"farAgents", count:10, matrices:agents.matrices.subarray(0,160)},
    {...agents, count:90, matrices:agents.matrices.subarray(160)}
  ] : [agents];
  let last = -1;
  function update(index) {
    const state = sampleFrame(index, options);
    for (const group of groups) {
      group.dirty = last < 0 || index !== last && (group.start < state.edits || group.start < sampleFrame(last, options).edits);
      if (!group.dirty) continue;
      for (let k = 0; k < group.count; k++) {
        const i = group.start + k, j = i*3;
        const yaw = locations[j+2] + (i < state.edits ? 0.6 * (index - (i < 100 ? 79 : 159))/60 : 0);
        pose(group.matrices, k, locations[j], 0, locations[j+1], 1, 1, 1, yaw);
      }
    }
    for (let i = 0; i < agents.count; i++) {
      const z = i < 10 ? -800 - i*60 : 42 - i*2;
      pose(agents.matrices, i, origin + Math.sin(i * 5) * 13 + state.time * 3, 0, origin + z, 1, 1, 1, Math.PI/2);
    }
    last = index;
    return state;
  }
  function controls(state) {
    // Independent double-precision center projection. Include only definitely in-frustum centers.
    const { position: eye, target, fov, near, far } = state.camera;
    const [dx,dy,dz] = target.map((x,k) => x-eye[k]);
    const len = Math.hypot(dx,dy,dz), flat = Math.hypot(dx,dz);
    const focal = state.height / (2*Math.tan(fov*Math.PI/360));
    const points = [];
    for (let i = 0; i < count; i++) {
      const x = locations[i*3]-eye[0], y = (i < 2000 ? 0.48 : 0.23)-eye[1], z = locations[i*3+1]-eye[2];
      const depth = (x*dx + y*dy + z*dz)/len;
      if (depth <= near || depth >= far) continue;
      const u = state.width/2 + focal * (z*dx - x*dz)/(flat*depth);
      const v = state.height/2 - focal * (y*flat - dy*(x*dx + z*dz)/flat)/(len*depth);
      if (u>=0 && u<state.width && v>=0 && v<state.height) points.push({id:i+1, xy:[u,v]});
    }
    return { points, editedIds: state.edits ? [[1,state.edits]] : [], agentCount: 100 };
  }
  // Upload spans and shadow draws are telemetry, never fabricated pixel IDs.
  const objectIds = projectedIds(fixture, {
    ...(options.captureMasks === true ? {"distant-motion":["farAgents"], "tile-seams":["tileSeams"]} : {}),
    "visible-ids": groups.map(b => b.name)
  });
  return { objectIds, masks:fixture.masks, assets: fixture.assets, batches: [...groups, ...agentDraws, ...tiles], background: "#99c8dd",
    ambient: 1.1, intensity: 2.4, shadowCenter: [origin,0,origin-45], light: [origin+100,170,origin+35], extent: 145, depth: 410,
    update, controls };
}

export function measureGates(o) {
  const expected = list(o.expectedVisibleIds, "expectedVisibleIds"), actual = new Set(list(o.submittedIds, "submittedIds"));
  const drift = compare(o.rebasedPixels, o.localPixels, "rebase", (a,b) => distance(a,b,2));
  const telemetry = o.telemetry ?? o;
  if (telemetry.unknownWrites) throw new Error("unverified vertex uploads");
  const uploaded = list(telemetry.uploads, "uploads").reduce((n, sample) => {
    const bytes = number(sample.bytes, "upload bytes"), changed = number(sample.changedBytes, "changed bytes");
    if (!Number.isSafeInteger(bytes) || !Number.isSafeInteger(changed) || changed > bytes) throw new Error("invalid upload span");
    return n + (bytes > 0 && changed === 0 ? 1 : 0);
  }, 0);
  const draws = number(o.legacyForestDraws, "forest draws");
  if (!Number.isSafeInteger(draws) || !draws) throw new Error("missing legacy forest submission");
  return { falseCulls: Array.from(expected).filter(id => !actual.has(id)).length,
    rebaseDriftPx: drift.reduce((a,b) => Math.max(a,b)), unchangedUploads: uploaded, legacyForestDraws: draws };
}

const paired = loaders(buildScene);
export const { loadReference } = paired;
export const loadAura = async (options = {}) => pairedOrigins(paired.loadAura, options, buildScene, traceScaleFrame);
export const loadComparator = async (options = {}) => pairedOrigins(paired.loadComparator, options, buildScene, traceScaleFrame);
export async function loadPair(options = {}) {
  const aura = await loadAura({ ...options, ...options.auraOptionsForPair });
  try {
    const comparator = await loadComparator({ ...options, ...options.comparatorOptionsForPair });
    return { aura, comparator, dispose() { try { aura.dispose(); } finally { comparator.dispose(); } } };
  } catch (error) { aura.dispose(); throw error; }
}
