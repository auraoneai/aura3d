#!/usr/bin/env node
// Independent offline converged Blender Cycles path-traced reference generator for WP24 (B01-B10).
//
// Implements the exact stdin/stdout JSON protocol of `tools/bench-vs-threejs/run-b-visuals.mjs:353-420`:
//   stdin  -> { seq, root, manifest }
//   stdout -> { generatorSha256, kind: "converged", convergence, frames }
//
// Also supports direct CLI invocation for standalone reference builds and local unit smoke tests:
//   node tools/bench-vs-threejs/visual/cycles-reference.mjs --seq-json <file> --root <dir> ...
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { validateReference } from "./validate.mjs";

const THIS_FILE = fileURLToPath(import.meta.url);
const VISUAL_DIR = resolve(THIS_FILE, "..");
const REPO_ROOT = resolve(VISUAL_DIR, "../../..");
const CYCLES_RENDER_PY = join(VISUAL_DIR, "cycles_render.py");
const DEFAULT_MANIFEST = JSON.parse(readFileSync(join(VISUAL_DIR, "manifest.json"), "utf8"));

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sha256Json = (value) => sha256(JSON.stringify(value));

/**
 * Resolve the headless Blender executable path (prefers explicit arg/env, then Homebrew macOS, then PATH).
 */
export function resolveBlenderBinary(explicitBin) {
  const candidates = [
    explicitBin,
    process.env.AURA3D_BLENDER_BIN,
    "/opt/homebrew/bin/blender",
    "/usr/local/bin/blender",
    "/usr/bin/blender",
    "blender"
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate.includes("/") && !existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8" });
    if (!probe.error && probe.status === 0 && /Blender\s+\d+/i.test(probe.stdout)) {
      const which = candidate.includes("/")
        ? realpathSync(candidate)
        : spawnSync("which", [candidate], { encoding: "utf8" }).stdout.trim() || candidate;
      const versionLine = probe.stdout.split(/\r?\n/).find((l) => /^Blender\s+/i.test(l))?.trim() ?? probe.stdout.trim();
      return { bin: which, versionLine, rawVersion: probe.stdout.trim() };
    }
  }
  throw new Error(
    "Headless Blender executable not found. Install Blender 4.2+/5.x or set AURA3D_BLENDER_BIN."
  );
}

/**
 * Compute an independent generatorSha256 bound to the exact Blender binary, version,
 * cycles_render.py, and cycles-reference.mjs (guaranteed distinct from Aura3D and Three.js).
 */
export function computeGeneratorSha256(blenderInfo = resolveBlenderBinary()) {
  const binPath = existsSync(blenderInfo.bin) ? realpathSync(blenderInfo.bin) : blenderInfo.bin;
  const binSha = existsSync(binPath) ? sha256(readFileSync(binPath)) : sha256(blenderInfo.rawVersion);
  const pySha = sha256(readFileSync(CYCLES_RENDER_PY));
  const mjsSha = sha256(readFileSync(THIS_FILE));
  return sha256(`${blenderInfo.versionLine}\0${binSha}\0${pySha}\0${mjsSha}`);
}

/**
 * Parse and enforce sample-doubling schedule guardrails.
 * Candidate runs ALWAYS require >= 512 base samples (512 -> 1024 -> 2048+).
 * Low-sample schedules (e.g. 8,16,32) are permitted ONLY when explicitly requested for local unit smoke tests.
 */
export function parseSampleSchedule(rawSamples, { allowLowSamples = false } = {}) {
  const source = rawSamples || process.env.AURA3D_CYCLES_SAMPLES || "512,1024,2048";
  const samples = String(source)
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  if (samples.length < 3) {
    throw new Error(`Sample schedule must contain at least 3 doubling checkpoints (got "${source}")`);
  }
  for (let i = 1; i < samples.length; i++) {
    if (samples[i] !== samples[i - 1] * 2) {
      throw new Error(`Sample schedule must double at every step (got ${samples.join(",")})`);
    }
  }
  const lowRequested = samples[0] < 512;
  const isCandidateRun = process.env.AURA3D_CANDIDATE_RUN === "1";
  const envAllowed = process.env.AURA3D_CYCLES_ALLOW_LOW_SAMPLES === "1";
  if (lowRequested) {
    if (isCandidateRun) {
      throw new Error(`Low sample schedule (${samples.join(",")}) is strictly forbidden during candidate runs`);
    }
    if (!allowLowSamples && !envAllowed) {
      throw new Error(
        `Sample schedule below 512 spp (${samples.join(",")}) requires explicit --allow-low-samples or AURA3D_CYCLES_ALLOW_LOW_SAMPLES=1`
      );
    }
  }
  return { samples, lowRequested };
}

function writeBinF32(binDir, name, typedArray) {
  const arr = typedArray instanceof Float32Array ? typedArray : Float32Array.from(typedArray);
  writeFileSync(join(binDir, name), Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
  return name;
}

/**
 * Partition feet on tbMeshyAngler.glb identically to `fixtures/B06/fixture.mjs:partitionFeet`
 * so Blender Cycles assigns material slot `Feet` -> mask ID 5 (`planted-foot`).
 */
function partitionAnglerFeet(bytes) {
  const data = new Uint8Array(bytes);
  const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const end = 20 + header.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(data.subarray(20, end)));
  const primitive = gltf.meshes[0].primitives[0];
  const binary = data.slice(end);
  const stream = (id, Type, size) => {
    const accessor = gltf.accessors[id];
    return new Type(binary.buffer, 8 + gltf.bufferViews[accessor.bufferView].byteOffset, accessor.count * size);
  };
  const joints = stream(primitive.attributes.JOINTS_0, Uint8Array, 4);
  const weights = stream(primitive.attributes.WEIGHTS_0, Float32Array, 4);
  const indices = stream(primitive.indices, Uint16Array, 1);
  const feet = gltf.skins[0].joints.map((i) => /^(Left|Right)(Foot|ToeBase)$/.test(gltf.nodes[i].name));
  const body = [];
  const foot = [];
  for (let i = 0; i < indices.length; i += 3) {
    let weight = 0;
    for (let v = i; v < i + 3; v++) {
      const base = indices[v] * 4;
      for (let k = base; k < base + 4; k++) if (feet[joints[k]]) weight += weights[k];
    }
    (weight > 1.5 ? foot : body).push(indices[i], indices[i + 1], indices[i + 2]);
  }
  if (!foot.length || !body.length) throw new Error("Empty B06 angler foot partition");
  indices.set(body);
  indices.set(foot, body.length);
  const original = gltf.accessors[primitive.indices];
  original.count = body.length;
  const footIndices = gltf.accessors.push({ ...original, byteOffset: body.length * 2, count: foot.length }) - 1;
  const material = gltf.materials.push({ ...gltf.materials[primitive.material], name: "Feet" }) - 1;
  gltf.meshes[0].primitives.push({ ...primitive, indices: footIndices, material });
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const padded = Math.ceil(json.length / 4) * 4;
  const output = new Uint8Array(20 + padded + binary.length);
  output.set(data.subarray(0, 20));
  const view = new DataView(output.buffer);
  view.setUint32(8, output.length, true);
  view.setUint32(12, padded, true);
  output.fill(32, 20, 20 + padded);
  output.set(json, 20);
  output.set(binary, 20 + padded);
  return output;
}

function packTransforms5(transforms) {
  const out = new Float32Array(transforms.length * 5);
  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    out[i * 5] = t.position[0];
    out[i * 5 + 1] = t.position[1];
    out[i * 5 + 2] = t.position[2];
    out[i * 5 + 3] = t.rotation?.[1] ?? 0;
    out[i * 5 + 4] = typeof t.scale === "number" ? t.scale : (t.scale?.[0] ?? 1);
  }
  return out;
}

function packInstancerMatricesTo5(matrices, count, originOffset = 0) {
  const out = new Float32Array(count * 5);
  for (let i = 0; i < count; i++) {
    const o = i * 16;
    out[i * 5] = matrices[o + 12] - originOffset;
    out[i * 5 + 1] = matrices[o + 13];
    out[i * 5 + 2] = matrices[o + 14] - originOffset;
    out[i * 5 + 3] = Math.atan2(matrices[o + 8], matrices[o + 10]);
    out[i * 5 + 4] = Math.hypot(matrices[o], matrices[o + 1], matrices[o + 2]);
  }
  return out;
}

function rebaseMatrixArray(matrices, count, originOffset) {
  if (!originOffset) return matrices;
  const copy = new Float32Array(matrices);
  for (let i = 0; i < count; i++) {
    copy[i * 16 + 12] -= originOffset;
    copy[i * 16 + 14] -= originOffset;
  }
  return copy;
}

/**
 * Translate any WP24 fixture (B01..B10) and sequence descriptor into the exact
 * deterministic JSON + binary scene specification consumed by `cycles_render.py`.
 */
export async function buildSceneSpec({
  seq,
  root,
  manifest = DEFAULT_MANIFEST,
  binDir,
  frameIndices,
  overrideSize
}) {
  const sceneMeta = manifest.scenes.find((s) => s.id === seq.id);
  if (!sceneMeta) throw new Error(`Unknown WP24 scene: ${seq.id}`);

  const fixturePath = join(VISUAL_DIR, "fixtures", seq.id, "fixture.mjs");
  const mod = await import(pathToFileURL(fixturePath).href);

  const dims = manifest.viewports[seq.viewport];
  if (!dims) throw new Error(`Unknown viewport: ${seq.viewport}`);
  const [vw, vh, dpr] = dims;
  const baseWidth = overrideSize ? overrideSize[0] : vw * dpr;
  const baseHeight = overrideSize ? overrideSize[1] : vh * dpr;
  const resizeWidth = overrideSize ? overrideSize[1] : (seq.resize?.[0] ?? vh * dpr);
  const resizeHeight = overrideSize ? overrideSize[0] : (seq.resize?.[1] ?? vw * dpr);

  const indices = frameIndices ?? Array.from({ length: manifest.frames }, (_, i) => i);
  const frameOpts = {
    loop: seq.loop,
    recipe: seq.recipe,
    width: baseWidth,
    height: baseHeight,
    resizeWidth,
    resizeHeight,
    seed: seq.seed,
    ...(seq.origin !== undefined ? { origin: seq.origin } : {})
  };

  // Compute exact cameraSha256 for every frame matching run-b-visuals.mjs:384-393
  // Note: when overrideSize is used ONLY in local smoke tests, baseWidth/baseHeight are passed through.
  const sampledStates = indices.map((index) => {
    const state = mod.sampleFrame(index, frameOpts);
    return { index, state, cameraSha256: sha256Json(state.camera) };
  });

  const keyframesInBatch = (manifest.keyframes ?? [0, 60, 120, 180, 239]).filter((k) => indices.includes(k));
  const convergenceFrames = keyframesInBatch.length ? keyframesInBatch : [indices[0]];

  let world;
  let lights = [];
  let backgroundMaskId = 0;
  let scene = {};
  let frames = [];

  if (seq.id === "B01") {
    const { coupe, slots, hoodSlot, segmentHood } = mod;
    const rawGlb = readFileSync(join(REPO_ROOT, coupe.path));
    const segBuf = segmentHood(rawGlb.buffer.slice(rawGlb.byteOffset, rawGlb.byteOffset + rawGlb.byteLength));
    const segPath = join(binDir, "coupe-segmented.glb");
    writeFileSync(segPath, Buffer.from(segBuf));

    const first = sampledStates[0].state;
    world = { mode: "studio_grey", background: first.background, envRadiance: 184 / 1024 };
    lights = first.panels.map((p) => ({ kind: "rectArea", ...p, target: first.camera.target }));
    const maskByMaterial = {
      [hoodSlot]: 1,
      [slots[1]]: 2,
      [slots[2]]: 3,
      [slots[3]]: 4,
      [slots[0]]: 0
    };
    scene = {
      glbPath: segPath,
      scale: mod.fixture.scale,
      paintSlot: slots[0],
      hoodSlot,
      trimSlot: slots[2],
      maskByMaterial
    };
    frames = sampledStates.map(({ index, state, cameraSha256 }) => ({
      index,
      width: state.width,
      height: state.height,
      time: state.time,
      historyReset: state.historyReset,
      camera: state.camera,
      cameraSha256,
      yaw: state.yaw,
      paint: state.paint,
      roughness: state.roughness,
      coat: state.coat,
      trim: state.trim,
      panels: state.panels
    }));
  } else if (seq.id === "B02") {
    const first = sampledStates[0].state;
    const { pieces, objectIds } = mod.projectedObjects(first, { captureMasks: true });
    world = { mode: "studio_grey", background: first.background, envRadiance: 184 / 1024 };
    lights = first.panels.map((p) => ({ kind: "rectArea", ...p, target: first.camera.target }));
    scene = {
      objects: pieces.map((piece) => ({
        name: piece.name,
        type: piece.type ?? "custom",
        position: piece.position,
        rotation: piece.rotation,
        size: piece.size,
        geometry: piece.geometry,
        props: { ...piece.props, kind: piece.kind },
        maskId: objectIds.get(piece.name) ?? 0
      }))
    };
    frames = sampledStates.map(({ index, state, cameraSha256 }) => ({
      index,
      width: state.width,
      height: state.height,
      time: state.time,
      historyReset: state.historyReset,
      camera: state.camera,
      cameraSha256,
      dof: state.dof,
      attenuationColor: "#d9a36e",
      attenuationDistance: 0.02
    }));
  } else if (seq.id === "B03") {
    const variant = seq.recipe === "isolation" ? "direct" : "reflection";
    // Build BOTH reflection and direct nodes so isolation can render primary (direct) + controls.reflection
    const reflScene = mod.buildScene({ ...frameOpts, captureMasks: true, variant: "reflection" });
    const directScene = mod.buildScene({ ...frameOpts, captureMasks: true, variant: "direct" });
    const maskIndex = (name) => (name ? sceneMeta.masks.indexOf(name) + 1 : 0);
    backgroundMaskId = maskIndex(reflScene.backgroundMask);
    world = { mode: "solid", background: reflScene.background, ambient: 0 };
    lights = reflScene.lamps.map((pos, i) => ({
      kind: "point",
      name: `lamp_${i}`,
      position: pos,
      energy: mod.fixture.lumens,
      color: "#ffffff",
      radius: 0.03
    }));

    const reflNames = new Set(reflScene.nodes.map((n) => n.name));
    const directNames = new Set(directScene.nodes.map((n) => n.name));
    const mergedNodes = [];
    for (const n of reflScene.nodes) {
      mergedNodes.push({
        ...n,
        maskId: maskIndex(n.mask),
        reflectionOnly: !directNames.has(n.name)
      });
    }
    for (const n of directScene.nodes) {
      if (!reflNames.has(n.name)) {
        mergedNodes.push({
          ...n,
          maskId: maskIndex(n.mask),
          directOnly: true
        });
      }
    }
    scene = { variant, nodes: mergedNodes };
    frames = sampledStates.map(({ index, state, cameraSha256 }) => ({
      index,
      width: state.width,
      height: state.height,
      time: state.time,
      historyReset: state.historyReset,
      camera: state.camera,
      cameraSha256,
      transforms: state.transforms
    }));
  } else if (seq.id === "B04") {
    const drawScene = mod.buildDrawScene(frameOpts);
    const { directionalIntensity } = await import(pathToFileURL(join(VISUAL_DIR, "fixtures/B04/daylight.mjs")).href);
    const maskIndex = (name) => (name ? sceneMeta.masks.indexOf(name) + 1 : 0);
    backgroundMaskId = maskIndex(drawScene.backgroundMask);
    world = { mode: "daylight_sky", background: drawScene.background };
    const first = sampledStates[0].state;
    lights = [{ kind: "directional", name: "sun", position: first.sun, target: [0, 0, 0], intensity: directionalIntensity, color: "#ffffff" }];

    const [ground, nearTrees, ...rest] = drawScene.nodes;
    const farTrees = rest.pop();
    const grassParts = rest;

    const nearBin = writeBinF32(binDir, "b04_near_trees.bin", packTransforms5(nearTrees.transforms));
    const farBin = writeBinF32(binDir, "b04_far_trees.bin", packTransforms5(farTrees.transforms));
    const grassBin = writeBinF32(binDir, "b04_grass.bin", packTransforms5(grassParts[0].transforms));

    scene = {
      hillside: {
        position: ground.position,
        size: ground.size,
        rotation: ground.rotation,
        color: ground.color,
        maskId: maskIndex("cascade-boundaries")
      },
      treeGlb: join(REPO_ROOT, mod.fixture.assets[0].path),
      nearTreesBin: nearBin,
      nearTreesIds: nearTrees.instanceIds,
      farTreesBin: farBin,
      farTreesIds: farTrees.instanceIds,
      farTreeMaskId: maskIndex("distant-trees"),
      grassBin,
      grassColor: grassParts[0].color,
      grassParts: grassParts.map((p) => ({
        name: p.name,
        positions: p.positions,
        maskId: maskIndex(p.mask)
      })),
      fogDensity: drawScene.fogDensity,
      windMps: drawScene.windMps
    };
    frames = sampledStates.map(({ index, state, cameraSha256 }) => ({
      index,
      width: state.width,
      height: state.height,
      time: state.time,
      historyReset: state.historyReset,
      camera: state.camera,
      cameraSha256,
      sun: state.sun
    }));
  } else if (seq.id === "B05") {
    const built = mod.buildScene(frameOpts);
    const { directionalIntensity } = await import(pathToFileURL(join(VISUAL_DIR, "fixtures/B04/daylight.mjs")).href);
    const maskIndex = (name) => (name ? sceneMeta.masks.indexOf(name) + 1 : 0);
    world = { mode: "daylight_sky", background: built.background };
    const first = sampledStates[0].state;
    lights = [{ kind: "directional", name: "sun", position: first.sun, target: [0, 0, 0], intensity: directionalIntensity, color: "#ffffff" }];
    scene = {
      absorption: built.absorption,
      water: built.water,
      nodes: built.nodes.map((n) => ({
        ...n,
        ...(n.asset ? { glbPath: join(REPO_ROOT, n.asset.path) } : {}),
        maskId: maskIndex(n.mask)
      }))
    };
    frames = sampledStates.map(({ index, state, cameraSha256 }) => ({
      index,
      width: state.width,
      height: state.height,
      time: state.time,
      historyReset: state.historyReset,
      camera: state.camera,
      cameraSha256,
      transforms: state.transforms
    }));
  } else if (seq.id === "B06") {
    const { bustBytes } = await import(pathToFileURL(join(VISUAL_DIR, "fixtures/B06/bust.mjs")).href);
    const built = mod.buildScene({ ...frameOpts, captureMasks: true, b06ShadowPass: "lit" });
    const anglerRaw = readFileSync(join(REPO_ROOT, mod.fixture.assets[0].path));
    const anglerPath = join(binDir, "angler-feet.glb");
    writeFileSync(anglerPath, partitionAnglerFeet(anglerRaw));
    const bustPath = join(binDir, "bust.glb");
    writeFileSync(bustPath, bustBytes());

    const first = sampledStates[0].state;
    world = { mode: "hemisphere", background: built.background, ambient: built.ambient, skyColor: "#ffffff", groundColor: "#58606b" };
    lights = [
      { kind: "directional", name: "sun", position: built.light, target: [0, 0, 0], intensity: built.intensity, color: "#fff5eb" },
      ...first.panels.map((p, i) => ({ kind: "rectArea", name: `panel_${i}`, ...p, target: first.camera.target }))
    ];

    const bustMaskMap = {};
    for (const [key, id] of built.objectIds.entries()) {
      if (key.startsWith("bust#material:")) bustMaskMap[key.slice("bust#material:".length)] = id;
    }
    const anglerMaskMap = { Feet: 5 };

    scene = {
      actors: [
        { key: "angler", glbPath: anglerPath, scale: 0.36, position: [-0.29, 0, 0], maskByMaterial: anglerMaskMap },
        { key: "bust", glbPath: bustPath, scale: 1.0, position: [0.25, 0, 0], maskByMaterial: bustMaskMap }
      ]
    };
    const shutterBatch = built.batches.find((b) => b.name === "shutter");
    frames = sampledStates.map(({ index, state, cameraSha256 }) => {
      built.update(index);
      return {
        index,
        width: state.width,
        height: state.height,
        time: state.time,
        historyReset: state.historyReset,
        camera: state.camera,
        cameraSha256,
        clip: state.clip,
        anglerPosition: state.position,
        shutterMatrix: Array.from(shutterBatch.matrices)
      };
    });
  } else if (seq.id === "B07") {
    const built = mod.buildScene({ ...frameOpts, captureMasks: true });
    world = { mode: "hemisphere", background: built.background, ambient: built.ambient, skyColor: "#ffffff", groundColor: "#58606b" };
    lights = [
      { kind: "directional", name: "sun", position: built.light, target: [0, 0, 0], intensity: built.intensity, color: "#fff5eb" },
      { kind: "point", name: "burst", position: [0, 2.12, 0], energy: 0, color: "#ff7020", radius: 0.08 }
    ];

    const staticNames = new Set(["occluder", "stage", "control"]);
    const staticBoxes = [
      { name: "occluder", position: [0, 2, 1.1], size: [1.3, 4, 0.1], color: "#25313d", unlit: false, maskId: 0 },
      { name: "stage", position: [0, -0.1, 0], size: [12, 0.2, 12], color: "#161621", unlit: false, maskId: 0 },
      { name: "control", position: [3.65, 1, 0], size: [0.5, 0.5, 0.5], color: "#777777", unlit: true, maskId: 4 }
    ];

    const particleNames = ["sparks", "smoke", "ribbons"];
    built.update(indices[0]);
    const particleBatches = particleNames.map((name) => {
      const b = built.batches.find((x) => x.name === name);
      const initBin = writeBinF32(binDir, `b07_${name}_init.bin`, b.matrices);
      return {
        name,
        shape: b.shape,
        color: b.color,
        opacity: b.opacity ?? 1.0,
        maskId: built.objectIds.get(name) ?? 0,
        initialBin: initBin
      };
    });

    scene = { staticBoxes, particleBatches };
    frames = sampledStates.map(({ index, state, cameraSha256 }) => {
      built.update(index);
      const particleBins = {};
      if (!state.stopped) {
        for (const name of particleNames) {
          const b = built.batches.find((x) => x.name === name);
          particleBins[name] = writeBinF32(binDir, `b07_${name}_f${index}.bin`, b.matrices);
        }
      }
      return {
        index,
        width: state.width,
        height: state.height,
        time: state.time,
        historyReset: state.historyReset,
        camera: state.camera,
        cameraSha256,
        burst: state.burst,
        stopped: state.stopped,
        source: state.source,
        light: state.light,
        particleBins
      };
    });
  } else if (seq.id === "B08") {
    const built = mod.buildScene(frameOpts);
    world = { mode: "hemisphere", background: built.background, ambient: built.ambient, skyColor: "#ffffff", groundColor: "#58606b" };
    lights = [
      { kind: "directional", name: "sun", position: built.light, target: [0, 0, 0], intensity: built.intensity, color: "#fff5eb" }
    ];

    built.update(indices[0]);
    const batchMeta = built.batches.map((b) => ({
      name: b.name,
      color: b.color,
      unlit: !!b.unlit,
      shadow: b.shadow ?? true,
      fixed: !!b.fixed,
      maskId: built.objectIds.get(b.name) ?? 0,
      initialBin: writeBinF32(binDir, `b08_${b.name}_init.bin`, b.matrices)
    }));

    const firstControls = built.controls(sampledStates[0].state);
    scene = {
      batches: batchMeta,
      hudRects: firstControls.hudRects,
      hudColors: firstControls.hud
    };
    frames = sampledStates.map(({ index, state, cameraSha256 }) => {
      built.update(index);
      const batchUpdates = {};
      for (const b of built.batches) {
        if (b.fixed) {
          batchUpdates[b.name] = { visible: b.visible ?? true };
        } else {
          batchUpdates[b.name] = {
            visible: b.visible ?? true,
            bin: writeBinF32(binDir, `b08_${b.name}_f${index}.bin`, b.matrices)
          };
        }
      }
      return {
        index,
        width: state.width,
        height: state.height,
        time: state.time,
        historyReset: state.historyReset,
        camera: state.camera,
        cameraSha256,
        batchUpdates
      };
    });
  } else if (seq.id === "B09") {
    const origin = seq.origin ?? 0;
    const built = mod.buildScene({ ...frameOpts, captureMasks: true, origin });
    world = { mode: "hemisphere", background: built.background, ambient: built.ambient, skyColor: "#ffffff", groundColor: "#58606b" };
    lights = [
      {
        kind: "directional",
        name: "sun",
        position: [built.light[0] - origin, built.light[1], built.light[2] - origin],
        target: [0, 0, -45],
        intensity: built.intensity,
        color: "#fff5eb"
      }
    ];

    built.update(indices[0]);
    const groundNames = new Set(["tiles", "tileSeams"]);
    const groundBatches = built.batches
      .filter((b) => groundNames.has(b.name))
      .map((b) => ({
        name: b.name,
        color: b.color,
        maskId: built.objectIds.get(b.name) ?? 0,
        bin: writeBinF32(binDir, `b09_${b.name}.bin`, rebaseMatrixArray(b.matrices, b.count, origin))
      }));

    const assetGlbs = Object.fromEntries(
      mod.fixture.assets.map((a) => [a.key, join(REPO_ROOT, a.path)])
    );
    const instBatches = built.batches.filter((b) => !groundNames.has(b.name));
    const instancers = instBatches.map((b) => ({
      name: b.name,
      asset: b.asset,
      maskId: built.objectIds.get(b.name) ?? 0,
      initialBin: writeBinF32(binDir, `b09_${b.name}_init.bin`, packInstancerMatricesTo5(b.matrices, b.count, origin))
    }));

    scene = { origin, groundBatches, assetGlbs, instancers };
    frames = sampledStates.map(({ index, state, cameraSha256 }) => {
      built.update(index);
      const instancerBins = {};
      for (const b of instBatches) {
        if (b.dirty !== false || b.name === "agents" || b.name === "farAgents") {
          instancerBins[b.name] = writeBinF32(
            binDir,
            `b09_${b.name}_f${index}.bin`,
            packInstancerMatricesTo5(b.matrices, b.count, origin)
          );
        }
      }
      // Camera rebased locally by `origin` for float32 BVH stability while preserving exact cameraSha256!
      const rebasedCamera = origin
        ? {
            ...state.camera,
            position: [state.camera.position[0] - origin, state.camera.position[1], state.camera.position[2] - origin],
            target: [state.camera.target[0] - origin, state.camera.target[1], state.camera.target[2] - origin]
          }
        : state.camera;
      return {
        index,
        width: state.width,
        height: state.height,
        time: state.time,
        historyReset: state.historyReset,
        camera: rebasedCamera,
        cameraSha256,
        instancerBins
      };
    });
  } else if (seq.id === "B10") {
    const b01 = await import(pathToFileURL(join(VISUAL_DIR, "fixtures/B01/fixture.mjs")).href);
    const mobilePath = root ? join(resolve(root), "models/vesper-gt/coupe-mobile.glb") : "";
    const glbPath = mobilePath && existsSync(mobilePath) ? mobilePath : join(REPO_ROOT, b01.coupe.path);
    const first = sampledStates[0].state;
    world = { mode: "studio_grey", background: first.background, envRadiance: 184 / 1024 };
    lights = [{ kind: "directional", name: "sun", position: [3, 6, 2], target: [0, 0, 0], intensity: 1.1, color: "#ffffff" }];
    const maskByMaterial = { [b01.slots[2]]: 4 };
    scene = {
      glbPath,
      scale: b01.fixture.scale,
      trimSlot: b01.slots[2],
      maskByMaterial,
      dpr: overrideSize ? (overrideSize[0] / 390) : dpr
    };
    frames = sampledStates.map(({ index, state, cameraSha256 }) => ({
      index,
      width: state.width,
      height: state.height,
      time: state.time,
      historyReset: state.historyReset,
      camera: state.camera,
      cameraSha256,
      trim: state.trim
    }));
  }

  return {
    id: seq.id,
    recipe: seq.recipe,
    loop: seq.loop,
    seed: seq.seed,
    viewport: seq.viewport,
    masks: sceneMeta.masks,
    backgroundMaskId,
    convergenceFrames,
    binDir,
    world,
    lights,
    scene,
    frames
  };
}

function bindFile(rootAbs, relPrefix, filename) {
  const relPath = join(relPrefix, filename).replaceAll("\\", "/");
  const absPath = join(rootAbs, relPath);
  if (!existsSync(absPath)) throw new Error(`Expected Cycles reference plane missing: ${absPath}`);
  const bytes = readFileSync(absPath);
  return { path: relPath, sha256: sha256(bytes) };
}

function bindLocalFile(seqDir, filename) {
  const absPath = join(seqDir, filename);
  const bytes = readFileSync(absPath);
  return { path: filename, sha256: sha256(bytes) };
}

/**
 * Generate (or reuse digest-verified cached) converged Blender Cycles reference for one sequence.
 */
export async function generateCyclesReference({
  seq,
  root,
  manifest = DEFAULT_MANIFEST,
  blenderBin,
  device = process.env.AURA3D_CYCLES_DEVICE || "auto",
  samples: rawSamples,
  maxSamples = Number(process.env.AURA3D_CYCLES_MAX_SAMPLES || 8192),
  allowLowSamples = false,
  frameIndices,
  overrideSize,
  force = process.env.AURA3D_CYCLES_FORCE === "1"
}) {
  const blenderInfo = resolveBlenderBinary(blenderBin);
  const generatorSha256 = computeGeneratorSha256(blenderInfo);
  const { samples, lowRequested } = parseSampleSchedule(rawSamples, { allowLowSamples });

  const sceneMeta = manifest.scenes.find((s) => s.id === seq.id);
  if (!sceneMeta) throw new Error(`Unknown scene ${seq.id}`);

  const isCandidateRun = process.env.AURA3D_CANDIDATE_RUN === "1";
  if ((frameIndices || overrideSize) && isCandidateRun) {
    throw new Error("Partial frameIndices or overrideSize is forbidden during candidate runs");
  }

  // Optional env overrides for local dev/smoke tests (blocked on candidate runs)
  let effectiveFrameIndices = frameIndices;
  if (!effectiveFrameIndices && process.env.AURA3D_CYCLES_FRAMES) {
    if (isCandidateRun) throw new Error("AURA3D_CYCLES_FRAMES is forbidden during candidate runs");
    effectiveFrameIndices = process.env.AURA3D_CYCLES_FRAMES.split(",").map((n) => Number(n.trim())).filter(Number.isInteger);
  }
  let effectiveSize = overrideSize;
  if (!effectiveSize && process.env.AURA3D_CYCLES_SIZE) {
    if (isCandidateRun) throw new Error("AURA3D_CYCLES_SIZE is forbidden during candidate runs");
    const [w, h] = process.env.AURA3D_CYCLES_SIZE.split("x").map(Number);
    if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w <= 0 || h <= 0) {
      throw new Error(`Invalid AURA3D_CYCLES_SIZE: ${process.env.AURA3D_CYCLES_SIZE}`);
    }
    effectiveSize = [w, h];
  }

  const rootAbs = resolve(root);
  const relPrefix = join("references", seq.id, seq.viewport, seq.recipe, seq.loop, String(seq.seed)).replaceAll("\\", "/");
  const seqDir = join(rootAbs, relPrefix);
  mkdirSync(seqDir, { recursive: true });

  // Fast verified cache reuse when resuming multi-sequence cloud GPU runs
  const cacheManifestPath = join(seqDir, "reference.json");
  if (!force && !effectiveFrameIndices && !effectiveSize && existsSync(cacheManifestPath)) {
    try {
      const cached = JSON.parse(readFileSync(cacheManifestPath, "utf8"));
      if (
        cached.kind === "converged" &&
        cached.generatorSha256 === generatorSha256 &&
        Array.isArray(cached.frames) &&
        cached.frames.length === manifest.frames
      ) {
        const reboundFrames = cached.frames.map((f) => {
          const rebind = (l) => bindFile(rootAbs, relPrefix, l.path);
          return {
            cameraSha256: f.cameraSha256,
            display: rebind(f.display),
            radiance: rebind(f.radiance),
            ids: rebind(f.ids),
            motionXY: rebind(f.motionXY),
            visibility: rebind(f.visibility),
            ...(seq.id === "B06" ? { normals: rebind(f.normals) } : {}),
            ...(Array.isArray(f.visibleIds) ? { visibleIds: f.visibleIds } : {}),
            ...(f.controls
              ? {
                  controls: Object.fromEntries(
                    Object.entries(f.controls).map(([k, v]) => [
                      k,
                      { display: rebind(v.display), radiance: rebind(v.radiance), ids: rebind(v.ids) }
                    ])
                  )
                }
              : {})
          };
        });
        const cachedRef = {
          kind: "converged",
          generatorSha256,
          convergence: cached.convergence,
          frames: reboundFrames
        };
        if (!lowRequested) validateReference(cachedRef, sceneMeta.masks, []);
        return cachedRef;
      }
    } catch {
      // Cache stale or incomplete — regenerate cleanly below
    }
  }

  const stagingDir = mkdtempSync(join(tmpdir(), `aura-cycles-${seq.id}-`));
  try {
    const spec = await buildSceneSpec({
      seq,
      root: rootAbs,
      manifest,
      binDir: stagingDir,
      frameIndices: effectiveFrameIndices,
      overrideSize: effectiveSize
    });
    const specPath = join(stagingDir, "spec.json");
    writeFileSync(specPath, JSON.stringify(spec));

    const pyArgs = [
      "--background",
      "--factory-startup",
      "--python-exit-code", "1",
      "--python", CYCLES_RENDER_PY,
      "--",
      "--spec", specPath,
      "--out", seqDir,
      "--samples", samples.join(","),
      "--max-samples", String(maxSamples),
      "--device", device,
      ...(lowRequested ? ["--allow-low-samples"] : [])
    ];

    const run = spawnSync(blenderInfo.bin, pyArgs, {
      encoding: "utf8",
      maxBuffer: 64 << 20
    });
    if (run.error) throw run.error;
    if (run.status !== 0) {
      throw new Error(
        `Blender Cycles render failed (exit ${run.status}) for ${seq.id}:\n${run.stderr || run.stdout}`
      );
    }

    const pyResultPath = join(seqDir, "cycles-result.json");
    if (!existsSync(pyResultPath)) {
      throw new Error(`Blender exited 0 but did not write ${pyResultPath}\n${run.stderr}`);
    }
    const pyResult = JSON.parse(readFileSync(pyResultPath, "utf8"));
    if (!Array.isArray(pyResult.frames) || pyResult.frames.length !== spec.frames.length) {
      throw new Error(`Cycles rendered ${pyResult.frames?.length ?? 0} frames, expected ${spec.frames.length}`);
    }

    const byIndex = new Map(spec.frames.map((f) => [f.index, f]));
    const rootBoundFrames = [];
    const localBoundFrames = [];

    for (const rendered of pyResult.frames) {
      const fspec = byIndex.get(rendered.index);
      if (!fspec) throw new Error(`Unexpected rendered frame index ${rendered.index}`);

      const bindBoth = (filename) => ({
        root: bindFile(rootAbs, relPrefix, filename),
        local: bindLocalFile(seqDir, filename)
      });

      const disp = bindBoth(rendered.display);
      const rad = bindBoth(rendered.radiance);
      const ids = bindBoth(rendered.ids);
      const mot = bindBoth(rendered.motionXY);
      const vis = bindBoth(rendered.visibility);
      const nrm = seq.id === "B06" ? bindBoth(rendered.normals) : null;

      const rootControls = {};
      const localControls = {};
      if (rendered.controls) {
        for (const [ctrlName, cfiles] of Object.entries(rendered.controls)) {
          const cd = bindBoth(cfiles.display);
          const cr = bindBoth(cfiles.radiance);
          const ci = bindBoth(cfiles.ids);
          rootControls[ctrlName] = { display: cd.root, radiance: cr.root, ids: ci.root };
          localControls[ctrlName] = { display: cd.local, radiance: cr.local, ids: ci.local };
        }
      }

      const rootEntry = {
        cameraSha256: fspec.cameraSha256,
        display: disp.root,
        radiance: rad.root,
        ids: ids.root,
        motionXY: mot.root,
        visibility: vis.root,
        ...(nrm ? { normals: nrm.root } : {}),
        ...(Array.isArray(rendered.visibleIds) ? { visibleIds: rendered.visibleIds } : {}),
        ...(Object.keys(rootControls).length ? { controls: rootControls } : {})
      };
      const localEntry = {
        cameraSha256: fspec.cameraSha256,
        display: disp.local,
        radiance: rad.local,
        ids: ids.local,
        motionXY: mot.local,
        visibility: vis.local,
        ...(nrm ? { normals: nrm.local } : {}),
        ...(Array.isArray(rendered.visibleIds) ? { visibleIds: rendered.visibleIds } : {}),
        ...(Object.keys(localControls).length ? { controls: localControls } : {})
      };
      rootBoundFrames.push(rootEntry);
      localBoundFrames.push(localEntry);
    }

    const reference = {
      generatorSha256,
      kind: "converged",
      convergence: pyResult.convergence,
      frames: rootBoundFrames
    };

    if (!lowRequested) {
      validateReference(reference, sceneMeta.masks, []);
    }

    // Also persist reference.json in seqDir (seqDir-relative paths) for --reference-dir reuse
    writeFileSync(
      cacheManifestPath,
      JSON.stringify(
        {
          generatorSha256,
          kind: "converged",
          blenderVersion: pyResult.blenderVersion,
          device: pyResult.device,
          elapsedSec: pyResult.elapsedSec,
          convergence: pyResult.convergence,
          frames: localBoundFrames
        },
        null,
        2
      )
    );

    return reference;
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      "seq-json": { type: "string" },
      root: { type: "string" },
      blender: { type: "string" },
      device: { type: "string" },
      samples: { type: "string" },
      "max-samples": { type: "string" },
      "frame-indices": { type: "string" },
      size: { type: "string" },
      "allow-low-samples": { type: "boolean", default: false },
      force: { type: "boolean", default: false }
    },
    strict: false
  });

  let seq;
  let root;
  let manifest = DEFAULT_MANIFEST;

  if (args["seq-json"]) {
    const payload = JSON.parse(readFileSync(resolve(String(args["seq-json"])), "utf8"));
    seq = payload.seq ?? payload;
    root = args.root ? resolve(String(args.root)) : resolve(payload.root ?? ".");
    manifest = payload.manifest ?? DEFAULT_MANIFEST;
  } else {
    const raw = await readStdin();
    if (!raw) throw new Error("Expected stdin JSON { seq, root, manifest } or --seq-json <path>");
    const payload = JSON.parse(raw);
    seq = payload.seq;
    root = payload.root;
    manifest = payload.manifest ?? DEFAULT_MANIFEST;
  }

  if (!seq?.id || !root) throw new Error("Missing required seq or root in reference request");

  const frameIndices = args["frame-indices"]
    ? String(args["frame-indices"]).split(",").map((s) => Number(s.trim())).filter(Number.isInteger)
    : undefined;
  const overrideSize = args.size
    ? String(args.size).split("x").map(Number)
    : undefined;

  const ref = await generateCyclesReference({
    seq,
    root,
    manifest,
    blenderBin: args.blender ? String(args.blender) : undefined,
    device: args.device ? String(args.device) : undefined,
    samples: args.samples ? String(args.samples) : undefined,
    maxSamples: args["max-samples"] ? Number(args["max-samples"]) : undefined,
    allowLowSamples: Boolean(args["allow-low-samples"]),
    frameIndices,
    overrideSize,
    force: Boolean(args.force)
  });

  process.stdout.write(JSON.stringify(ref) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error?.stack ?? String(error)) + "\n");
    process.exitCode = 1;
  });
}
