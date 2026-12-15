import { instrument } from "./instrument.mjs";
import { unpackFoliage } from "./readback.mjs";
import { measureCascades, submittedCascades } from "./cascades.mjs";
import { foliageDraws, rootProbes } from "./foliage.mjs";
import { box, camera, loaders, measure, relativeError, requireSamples, shot, sunPosition } from "../B03/world.mjs";

export const fixture = {
  id: "B04", masks: ["grass-tips", "roots", "cascade-boundaries", "distant-trees", "sky"],
  assets: [{
    path: "apps/showcase-aura-links-3d/assets/idol/linksIdolClumpAlpine.glb",
    sha256: "11bac9a09c2ee4d5f495469280240add7598840e8408723d75ba7c8403fc9f4d",
    license: "LicenseRef-fal-idol-generated", bounds: [0.361,0.4,0.366],
    transform: "Base pivot at y=0, scale 10 to 18, yaw in radians"
  }],
  trees: 2048, blades: 100000, windMps: 3, visibilityM: 80,
  slope: 0.065, halfExtent: 128
};

// PCG-XSH-RR, sequence selector 187. Consume exactly four samples per
// placement in both renderer arms. Use integer arithmetic through rotation.
function pcg(seed) {
  if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError("Invalid PCG seed");
  let state = 0n;
  function next() {
    const old = state;
    state = BigInt.asUintN(64, old * 6364136223846793005n + 375n);
    const x = Number(BigInt.asUintN(32, ((old >> 18n) ^ old) >> 27n));
    const r = Number(old >> 59n);
    return ((x >>> r | x << ((-r) & 31)) >>> 0) / 4294967296;
  }
  next();
  state += BigInt(seed);
  next();
  return next;
}

// Visibility is the distance to two percent contrast in the matched exp2 fog.
export const fogDensity = Math.sqrt(-Math.log(0.02)) / fixture.visibilityM;
export function transmission(depth) {
  if (measure(depth, "depth") < 0) throw new RangeError("Negative view depth");
  return 0.02 ** ((depth / fixture.visibilityM) ** 2);
}

export function sampleFrame(index, options = {}) {
  const state = shot(index, options);
  const elevation = 35 - 27 * state.progress;
  const x = 20 * state.progress - 10 + state.cutOffset;
  return { ...state, camera: camera([x,2,0], [x,2.4,-38], 55),
    elevation, sun: sunPosition(elevation), windOffset: state.time * fixture.windMps };
}

export function buildScene(options = {}) {
  const next = pcg(options.seed ?? 1414);
  const transforms = (n, trees) => Array.from({ length: n }, () => {
    const x = (next() - 0.5) * 256;
    // A clear track along x at z=0 and extra density on the near grass strip.
    const z = trees ? -3 - 124 * next() : -128 * next() ** 2;
    return { position: [x, -fixture.slope * z, z], rotation: [0, 2 * Math.PI * next(), 0],
      scale: trees ? 10 + 8 * next() : 0.65 + 0.7 * next() };
  });
  const angle = Math.atan(fixture.slope);
  const nodes = [
    box("hillside", [0,-0.05*Math.cos(angle),-0.05*Math.sin(angle)],
      [256,0.1,256/Math.cos(angle)], "#517346", { rotation: [angle,0,0] }),
    { kind: "forest", name: "trees", asset: fixture.assets[0], transforms: transforms(fixture.trees, true) },
    { kind: "grass", name: "blades", color: "#7c9b3c", transforms: transforms(fixture.blades, false),
      positions: [0,0,0, 0.02,0.28,0, -0.008,0.35,0] }
  ];
  // Source populations precede the draw partition used by all three loaders.
  const maskGaps = {
    "grass-tips": "Requires blade-local height within the shared grass draw",
    roots: "Requires blade-local height within the shared grass draw",
    "cascade-boundaries": "Requires shadow split data at the projected receiver",
    "distant-trees": "Near and distant tree instances share a single draw"
  };
  return { id: fixture.id, masks: fixture.masks, maskGaps, backgroundMask: "sky", background: "#afcfdf", nodes, assets: fixture.assets, fogDensity,
    windMps: options.recipe === "isolation" ? 0 : fixture.windMps };
}

export function buildDrawScene(options = {}) {
  return foliageDraws(buildScene(options), sampleFrame(0, options).camera, fixture.visibilityM / 2);
}

export function controls(state, scene) {
  const probes = rootProbes(scene.nodes[2].transforms, state);
  return {
    viewDepthM: [0,20,40,60,80], transmittance: [0,20,40,60,80].map(transmission),
    windPhaseM: scene.windMps * state.time,
    roots: probes.map(p => p.rest), rootProbes: probes
  };
}

export function measureGates(observations) {
  let rootDriftMm = 0, transmittanceError = 0, shadowDiscontinuityPx = 0, lodHoles = 0;
  for (const o of requireSamples(observations, "exterior")) {
    for (const pair of requireSamples(o.roots, "root")) {
      if (pair.rest?.length !== 3 || pair.observed?.length !== 3) throw new Error("Expected xyz root samples");
      const offsets = [0,1,2].map(i => measure(pair.observed[i],"root") - measure(pair.rest[i],"rest"));
      rootDriftMm = Math.max(rootDriftMm, 1000 * Math.hypot(...offsets));
    }
    for (const { depth, observed } of requireSamples(o.fog, "fog")) {
      transmittanceError = Math.max(transmittanceError, relativeError(observed, transmission(depth)));
    }
    for (const edge of requireSamples(o.cascadeEdges, "cascade")) {
      shadowDiscontinuityPx = Math.max(shadowDiscontinuityPx,
        Math.abs(measure(edge.before, "edge") - measure(edge.after, "edge")));
    }
    const visible = new Set(requireSamples(o.visibleIds, "visible tree"));
    for (const id of requireSamples(o.expectedIds, "tree control")) if (!visible.has(id)) lodHoles++;
  }
  return { rootDriftMm, transmittanceError, shadowDiscontinuityPx, lodHoles };
}

const worlds = loaders(buildDrawScene, sampleFrame, controls);
export const { loadReference } = worlds;
export const loadComparator = (options = {}) => instrument("loadComparator", options, captureWorld, sampleFrame, controls);
export const loadAura = (options = {}) => instrument("loadAura", options, captureWorld, sampleFrame, controls);

// A normal capture still reports the unresolved mask. Activate the receiver
// pass only when the device supplies independent filtered shadow planes.
function captureWorld(loader, options) {
  const aura = loader === "loadAura";
  const submitted = aura ? context => submittedCascades(context.app) : options.readSubmittedCascades;
  if (typeof options.readCascadeVisibility !== "function" || !options.captureMasks ||
      !options.captureAttachments || (aura && !options.requestTargets) ||
      typeof submitted !== "function") return worlds[loader](options);
  let drawScene;
  const build = opts => {
    const scene = buildDrawScene(opts);
    scene.nodes[0].mask = "cascade-boundaries";
    delete scene.maskGaps["cascade-boundaries"];
    drawScene = scene;
    options.onDrawScene?.(scene);
    return scene;
  };
  let previous = 0;
  return loaders(build, sampleFrame, controls)[loader]({
    ...options,
    async captureAttachments(context) {
      const metadata = submitted(context);
      if (metadata.submissionFrameId <= previous) throw new Error("Stale B04 shadow submission");
      previous = metadata.submissionFrameId;
      const points = options.readFoliage && controls(context.frame, drawScene);
      const [capture, visibility, raw] = await Promise.all([
        options.captureAttachments(context),
        options.readCascadeVisibility(context, metadata),
        points && options.readFoliage(context, metadata, {
          rootIndices: points.rootProbes.map(p => p.index), depths: [...points.viewDepthM]
        })
      ]);
      if (submitted(context).submissionFrameId !== previous) {
        throw new Error("B04 frame changed during readback");
      }
      const { ids, cascadeEdges, bands, submissionFrameId } = measureCascades(
        context.frame, metadata, fixture, capture.ids, visibility
      );
      const foliage = points && unpackFoliage(raw, context.frame, submissionFrameId,
        points.rootProbes, points.viewDepthM, fixture.trees, ids);
      return { ...capture, ...(foliage && { foliage }), ids, cascadeEdges, cascadeBands: bands, shadowSubmission: submissionFrameId };
    }
  });
}
