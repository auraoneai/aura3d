import { SCENE_INPUT_TYPES, TslNode, op, toNode, tslError, type TslInput, type TslSceneInput } from "./ir.js";

const input = (name: TslSceneInput): TslNode => new TslNode(SCENE_INPUT_TYPES[name], { k: "builtin", name });

/** Read one fragment-local light. Missing slots provide zero radiance and full visibility. */
function sceneLight(slot: number) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= 64) return tslError("invalid-tsl-graph", "sceneLight slot must be an integer in 0..63");
  return {
    /** Unit vector from the surface toward the light, in world space. */
    direction: input(`sceneLightDirection${slot}`),
    /** Linear intensity after distance and cone attenuation, before shadows or N·L. */
    radiance: input(`sceneLightRadiance${slot}`),
    /** Shadow transmission, including enabled contact and atlas shadows. */
    visibility: input(`sceneLightVisibility${slot}`)
  } as const;
}

const shadowPositionWorld = new TslNode("vec3", { k: "builtin", name: "positionWorld" });

function scalar(value: TslInput): TslNode {
  const node = toNode(value);
  return node.type === "float" ? node : tslError("tsl-type-mismatch", "Expected scalar lighting input");
}

function getDistanceAttenuation(distance: TslInput, range: TslInput = 0, decay: TslInput = 2): TslNode {
  const d = scalar(distance).max(0.0001), cutoff = scalar(range);
  const falloff = d.div(cutoff.max(0.0001)).pow(4).oneMinus().saturate();
  const scale = op("select", op("greaterThan", cutoff, 0), falloff, 1);
  return scale.mul(scale).div(d.pow(scalar(decay)).max(1));
}

function BasicShadowFilter(receiverDepth: TslInput, depth: TslInput): TslNode {
  return scalar(receiverDepth).step(scalar(depth));
}

/** Equal-weight PCF over already sampled depths in the receiver's space. */
function PCFShadowFilter(receiverDepth: TslInput, depths: readonly TslInput[]): TslNode {
  if (!depths.length || depths.length > 32) return tslError("invalid-tsl-graph", "PCF requires 1..32 depth samples");
  return depths.map(depth => BasicShadowFilter(receiverDepth, depth)).reduce((a, b) => a.add(b)).div(depths.length);
}

const pointDepth = (offset: TslInput, range: TslInput): TslNode => {
  const delta = toNode(offset);
  if (delta.type !== "vec3") return tslError("tsl-type-mismatch", "Expected a point-light offset vector");
  return delta.length().div(scalar(range).max(0.0001));
};

const sceneLightCount = input("sceneLightCount");

export const tslLighting = {
  /** Number of selected slots at this fragment, after the renderer's budget and fallback policy. */
  sceneLightCount,
  /** Sum only selected responses. The static maximum should match the renderer's cluster budget. */
  clusteredLights(maximum: number, response: (light: ReturnType<typeof sceneLight>, slot: number) => TslInput): TslNode {
    if (!Number.isInteger(maximum) || maximum < 1 || maximum > 64) return tslError("invalid-tsl-graph", "clusteredLights maximum must be in 1..64");
    const terms = Array.from({ length: maximum }, (_, slot) => {
      const contribution = toNode(response(sceneLight(slot), slot));
      if (contribution.type !== "vec3") return tslError("tsl-type-mismatch", "clusteredLights response must be vec3");
      return op("select", sceneLightCount.greaterThan(slot), contribution, [0, 0, 0]);
    });
    return terms.reduce((sum, term) => sum.add(term));
  },
  /** Query an existing cluster packet by bottom-left pixel coordinate and window depth. */
  clusterDiagnostics(packet: import("@aura3d/rendering").ClusteredForwardLightingDiagnostics, x: number, y: number, depth = 0) {
    if (![x, y, depth].every(Number.isFinite) || x < 0 || y < 0 || x >= packet.viewportWidth || y >= packet.viewportHeight || depth < 0 || depth > 1) {
      return tslError("invalid-tsl-graph", "clusterDiagnostics requires a pixel inside the viewport and depth in 0..1");
    }
    if (packet.depthSlices === undefined || packet.selectedIds === undefined || packet.droppedPerCluster === undefined) {
      return tslError("invalid-tsl-graph", "clusterDiagnostics requires a packet with depth slices, light IDs and dropped counts");
    }
    const slice = Math.min(Math.floor(depth * packet.depthSlices), packet.depthSlices - 1);
    const index = (slice * packet.gridHeight + Math.floor(y / 64)) * packet.gridWidth + Math.floor(x / 64);
    return {
      index, selectedIds: packet.selectedIds[index]!, count: packet.indexedPerCluster[index]!,
      requested: packet.requestedPerCluster[index]!, overflow: packet.droppedPerCluster[index]!,
      fallback: packet.fallbackPolicy
    } as const;
  },
  /** Query cosine-integrated irradiance in the grid attached with app.lighting.attachIndirect. */
  lightProbeGrid(world: TslInput = shadowPositionWorld, normal: TslInput = new TslNode("vec3", { k: "builtin", name: "normalWorld" })): TslNode {
    return op("lightProbeGrid", world, normal);
  },
  sceneLight, shadowPositionWorld, getDistanceAttenuation, BasicShadowFilter, PCFShadowFilter,
  /** Radial depth taps are normalized by the point-light range. */
  BasicPointShadowFilter(offset: TslInput, range: TslInput, depth: TslInput): TslNode {
    return BasicShadowFilter(pointDepth(offset, range), depth);
  },
  PointShadowFilter(offset: TslInput, range: TslInput, depths: readonly TslInput[]): TslNode {
    return PCFShadowFilter(pointDepth(offset, range), depths);
  },
  /** Cantelli bound using the mean and standard deviation stored by Aura3D. */
  VSMShadowFilter(receiver: TslInput, mean: TslInput, deviation: TslInput, bleed: TslInput = 0): TslNode {
    const distance = scalar(receiver).sub(scalar(mean)).max(0);
    const variance = scalar(deviation).mul(deviation).max(1e-8);
    const cutoff = scalar(bleed).clamp(0, 0.99);
    return variance.div(variance.add(distance.mul(distance))).sub(cutoff).div(cutoff.oneMinus()).saturate();
  },
  /** Visibility at this fragment for a shadow-casting directional light slot. */
  cascadeVisibility(slot = 0): TslNode { return sceneLight(slot).visibility; },
  /** Read the renderer's filtered transmission for the selected scene light. */
  shadow(slot: number): TslNode { return sceneLight(slot).visibility; },
  /** Use the native point receiver on the selected point-light slot. */
  pointShadow(slot: number, strength: TslInput = 1): TslNode {
    return sceneLight(slot).visibility.oneMinus().mul(scalar(strength).saturate()).oneMinus();
  },
  /** Evaluate an authored point light using the same attenuation as the forward renderer. */
  directPointLight(position: TslInput, color: TslInput, range: TslInput = 0, decay: TslInput = 2, world: TslInput = shadowPositionWorld) {
    if ([position, color, world].some(value => toNode(value).type !== "vec3")) return tslError("tsl-type-mismatch", "Expected point-light position, linear color and surface as vec3");
    const delta = toNode(position).sub(world), distance = delta.length();
    return { direction: delta.div(distance.max(0.0001)), radiance: toNode(color).mul(getDistanceAttenuation(distance, range, decay)) };
  },
  /** The environment terms stay independent of direct light and visibility. */
  lightingContext() {
    return { ambient: input("sceneAmbient"), diffuse: input("sceneDiffuse"), specular: input("sceneSpecular"), light: sceneLight };
  },
  /** Bounded graph expansion. The response supplies its own visibility and cosine weighting. */
  lights(count: number, response: (light: ReturnType<typeof sceneLight>, slot: number) => TslInput): TslNode {
    if (!Number.isInteger(count) || count < 1 || count > 64) return tslError("invalid-tsl-graph", "lights count must be an integer in 1..64");
    let sum: TslNode | undefined;
    for (let slot = 0; slot < count; slot++) {
      const value = toNode(response(sceneLight(slot), slot));
      if (value.type !== "vec3") return tslError("tsl-type-mismatch", "lights response must be vec3");
      sum = sum ? op("add", sum, value) : value;
    }
    return sum!;
  },
  /** Scene ambient and hemisphere diffuse illumination, scaled by 1/π. */
  sceneAmbient: input("sceneAmbient"),
  /** Diffuse environment and irradiance volumes, excluding ambient, scaled by 1/π. */
  sceneDiffuse: input("sceneDiffuse"),
  /** Mirror reflection from the scene environment and local probes. */
  sceneSpecular: input("sceneSpecular"),
  /** Apply a scalar AO map channel or uniform to just the authored indirect light. */
  ambientOcclusion(indirect: TslInput, occlusion: TslInput, strength: TslInput = 1): TslNode {
    const color = toNode(indirect), ao = toNode(occlusion), weight = toNode(strength);
    if (color.type !== "vec3" || ao.type !== "float" || weight.type !== "float") {
      return tslError("tsl-type-mismatch", "ambientOcclusion expects vec3 indirect light, float AO and float strength");
    }
    return op("mul", color, op("mix", 1, op("clamp", ao, 0, 1), op("clamp", weight, 0, 1)));
  }
};
