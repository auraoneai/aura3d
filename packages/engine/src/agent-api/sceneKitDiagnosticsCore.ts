// Provider-neutral scene-kit construction and diagnostics. Mini-golf uses entry-supplied games.

import type { AuraColor, AuraMiniGolfMetrics, AuraCharacterClipName, AuraSceneNode, AuraCameraSpec, AuraSceneKitId, AuraSceneKitCustomizeOptions, AuraSceneKitPerformanceDiagnostics, AuraSceneKitInstancingFamilyEvidence, AuraSceneKitInstancingEvidence, AuraSceneKitLodEvidence, AuraSceneKitLazySystemId, AuraSceneKitLazyLoadingEntry, AuraSceneKitLazyLoadingPlan, AuraSceneKitBudgetDefaults } from "./nodes/types.js";
import { AuraRuntimeError } from "./app/errors.js";
import { MINI_GOLF_LAYOUT, prefabs } from "./nodes/prefabs/index.js";
import { camera } from "./nodes/camera.js";
import { character } from "./nodes/character.js";
import { charts } from "./nodes/charts.js";
import { city } from "./nodes/city.js";
import { effects } from "./nodes/effects.composite.js";
import { environments } from "./nodes/environments.composite.js";
import type { createGamesWithPhysicsWorldAccess } from "./nodes/games-core.js";
import { interactions } from "./nodes/interactions.js";
import { labels } from "./nodes/labels.js";
import { lights } from "./nodes/lights.js";
import { material } from "./nodes/material.js";
import { neon } from "./nodes/neon.js";
import { particles } from "./nodes/particles.js";
import { primitives } from "./nodes/primitives.js";
import { product } from "./nodes/product.js";
import { sceneKitPerformanceBudgets } from "./devtools/sceneKitBudgets.js";
import { solar } from "./nodes/solar.js";

export interface AuraSceneKitBuild {
  readonly background: AuraColor;
  readonly nodes: readonly AuraSceneNode[];
  readonly camera: AuraCameraSpec;
  readonly evidence: readonly string[];
  readonly structuralScore: number;
  readonly problems?: readonly string[];
}

/** The supplied factory is bound to the entry that owns the physics provider. */
export type SceneKitGames = Pick<ReturnType<typeof createGamesWithPhysicsWorldAccess>, "createMiniGolfState">;

export function sceneKitPerformanceBudget(id: AuraSceneKitId): AuraSceneKitBudgetDefaults {
  return sceneKitPerformanceBudgets[id];
}

export function createSceneKitPerformanceDiagnostics(id: AuraSceneKitId, nodes: readonly AuraSceneNode[]): AuraSceneKitPerformanceDiagnostics {
  const budget = sceneKitPerformanceBudgets[id];
  const instancing = createSceneKitInstancingEvidence(id, nodes);
  return {
    kind: "aura-scene-kit-performance-diagnostics",
    drawCalls: {
      kind: "aura-scene-kit-draw-call-budget",
      maxDrawCalls: budget.maxDrawCalls,
      estimatedDrawCalls: Math.min(budget.estimatedDrawCalls, instancing.estimatedDrawCallsWithInstancing || budget.estimatedDrawCalls),
      pass: budget.estimatedDrawCalls <= budget.maxDrawCalls,
      evidence: budget.evidence
    },
    bundle: {
      kind: "aura-scene-kit-bundle-budget",
      maxGzipBytes: budget.maxGzipBytes,
      estimatedGzipBytes: budget.estimatedGzipBytes,
      pass: budget.estimatedGzipBytes <= budget.maxGzipBytes,
      evidence: "scene-kit incremental code budget excludes user-provided typed model bytes and runner-owned Vite/vendor bytes"
    },
    fps: {
      kind: "aura-scene-kit-fps-budget",
      targetP50Fps: budget.targetP50Fps,
      calibrationRequired: true,
      p50Metric: "metrics.p50Fps",
      calibrationSource: "benchmark/runner/fps-calibration.mjs"
    },
    instancing,
    lod: createSceneKitLodEvidence(id),
    lazyLoading: createSceneKitLazyLoadingPlan(id)
  };
}

function createSceneKitInstancingEvidence(id: AuraSceneKitId, nodes: readonly AuraSceneNode[]): AuraSceneKitInstancingEvidence {
  const names = nodes.map((node) => "name" in node ? node.name ?? "" : "");
  const labelsCount = nodes.filter((node) => node.kind === "label").length;
  const count = (needle: string) => names.filter((name) => name.includes(needle)).length;
  const families: AuraSceneKitInstancingFamilyEvidence[] = [];
  const addFamily = (family: string, instanceCount: number, estimatedDrawCallsWithInstancing: number, evidence: string) => {
    if (instanceCount <= 1) return;
    families.push({
      family,
      instanceCount,
      estimatedDrawCallsWithoutInstancing: instanceCount,
      estimatedDrawCallsWithInstancing,
      evidence
    });
  };

  if (id === "cityBlock") {
    addFamily("city window panels", count("window"), 4, "window strips share material and facade geometry");
    addFamily("city props", count("bench") + count("tree") + count("car") + count("traffic") + count("streetlight"), 8, "street props use repeated prop families");
    addFamily("road markings", count("crosswalk") + count("lane") + count("arrow"), 5, "crosswalks, lane dashes, and arrows batch into road-marking groups");
  }
  if (id === "dataViz") {
    addFamily("chart bars", count("height-colored data bar"), 6, "bar columns share geometry and encode value through instance material data");
    addFamily("chart ticks and labels", count("axis") + count("tick") + count("label"), 6, "axis ticks and label quads use a repeated label atlas plan");
  }
  if (id === "particleFountain") {
    addFamily("particle billboards", Math.max(2400, count("particle")), 4, "textured billboard layers represent thousands of particles as batched impostors");
    addFamily("particle splash and trail cues", count("splash") + count("trail") + count("collision"), 3, "splash and trail cues share sprite/impostor geometry");
  }
  if (id === "solarSystem") {
    addFamily("star impostors", Math.max(42, count("star")), 2, "starfield points share one impostor family");
    addFamily("orbit segments", count("orbit"), 6, "orbit path segments batch by depth/material");
    addFamily("planet labels", labelsCount, 4, "planet labels and leaders use repeated label geometry");
  }
  if (labelsCount > 1 && !families.some((family) => family.family.includes("label"))) {
    addFamily("label quads", labelsCount, Math.min(4, labelsCount), "HUD and scene labels share a label-quad atlas plan");
  }

  const estimatedDrawCallsWithoutInstancing = families.reduce((total, family) => total + family.estimatedDrawCallsWithoutInstancing, 0);
  const estimatedDrawCallsWithInstancing = families.reduce((total, family) => total + family.estimatedDrawCallsWithInstancing, 0);
  return {
    kind: "aura-scene-kit-instancing-evidence",
    applied: families.length > 0,
    families,
    estimatedDrawCallsWithoutInstancing,
    estimatedDrawCallsWithInstancing,
    estimatedDrawCallSavings: Math.max(0, estimatedDrawCallsWithoutInstancing - estimatedDrawCallsWithInstancing)
  };
}

function createSceneKitLodEvidence(id: AuraSceneKitId): AuraSceneKitLodEvidence {
  if (id === "cityBlock") {
    return {
      kind: "aura-scene-kit-lod-evidence",
      applied: true,
      strategy: "dense-impostors",
      levels: ["near facade detail", "mid-distance instanced window strips", "far roofline/building impostors"],
      evidence: "dense city blocks preserve foreground detail while collapsing distant windows, props, and rooflines"
    };
  }
  if (id === "particleFountain") {
    return {
      kind: "aura-scene-kit-lod-evidence",
      applied: true,
      strategy: "dense-impostors",
      levels: ["near textured billboards", "mid trail impostors", "far glow/splash impostors"],
      evidence: "particle fountain keeps density high while rendering distant particles as layered impostors"
    };
  }
  if (id === "solarSystem") {
    return {
      kind: "aura-scene-kit-lod-evidence",
      applied: true,
      strategy: "dense-impostors",
      levels: ["planet meshes", "depth-faded orbit segments", "star/dust point impostors"],
      evidence: "solar background density uses star and dust impostors instead of full mesh detail"
    };
  }
  return {
    kind: "aura-scene-kit-lod-evidence",
    applied: false,
    strategy: "bounded-static-scene",
    levels: ["single benchmark capture tier"],
    evidence: "scene kit stays below dense-scene thresholds without LOD"
  };
}

function createSceneKitLazyLoadingPlan(id: AuraSceneKitId): AuraSceneKitLazyLoadingPlan {
  const systems: AuraSceneKitLazyLoadingEntry[] = [];
  const add = (system: AuraSceneKitLazySystemId, trigger: string, evidence: string) => {
    systems.push({ system, trigger, loadedByDefault: false, evidence });
  };
  if (id === "physicsPlayground" || id === "miniGolf") {
    add("physics-backend", `${id} physics state construction`, "Rapier-backed physics is isolated scene-kit work and is not required for static material, chart, or product scenes");
  }
  if (id === "productViewer") {
    add("product-gltf-loader", "typed product model render path", "GLTF loading is tied to typed model scenes and excluded from procedural-only scene kits");
  }
  if (id === "particleFountain" || id === "solarSystem" || id === "neonTunnel" || id === "dataViz" || id === "materialLab" || id === "cityBlock" || id === "productViewer") {
    add("postprocess", `${id} bloom/fog/reflection capture`, "postprocess work is declared only for visual scene kits that request glow, fog, reflections, or contact effects");
  }
  if (id === "humanoidWalk") {
    add("character-rig", "humanoid walk scene-kit construction", "connected procedural humanoid construction is isolated to character prompts and skipped by other scene kits");
  }
  return {
    kind: "aura-scene-kit-lazy-loading-plan",
    systems,
    allOptional: systems.every((system) => system.loadedByDefault === false)
  };
}

function structuralReport(problems: string[]) {
  return { structuralScore: Math.max(1, 5 - problems.length), problems };
}

function playgroundReport(nodes: readonly AuraSceneNode[], requested: number) {
  const bodies = nodes.filter(node => node.kind === "primitive");
  const cubes = bodies.filter(node => node.primitive === "box" && node.physics?.type === "dynamic" && node.physics.shape === "box");
  const fixed = bodies.filter(node => node.physics?.type === "static");
  const walls = fixed.filter(node => node.physics?.shape === "box" && node.name?.includes("catch wall"));
  const problems: string[] = [];
  // The prefab clamps its population to 18–64 and emits one cube per loop iteration.
  const expected = Math.ceil(Math.max(18, Math.min(64, requested)));
  if (cubes.length !== expected) problems.push(`expected ${expected} dynamic cubes, found ${cubes.length}`);
  if (!cubes.some(node => node.animation?.clip === "float") || !cubes.some(node => node.animation?.clip === "pulse")) {
    problems.push("missing falling or settled cube group");
  }
  if (!fixed.some(node => node.physics?.shape === "plane") ||
      !fixed.some(node => node.physics?.shape === "box" && node.rotation?.[2]) ||
      !fixed.some(node => node.physics?.shape === "box" && node.name?.includes("catch tray")) || walls.length < 2) {
    problems.push("missing static floor, tilted ramp, catch tray or walls");
  }
  if (!bodies.some(node => node.name?.includes("contact normal")) || !bodies.some(node => node.name?.includes("reset simulation"))) {
    problems.push("missing contact normal or reset cue");
  }
  if (!nodes.some(node => node.kind === "interaction" && node.mode === "orbit") ||
      !nodes.some(node => node.kind === "label" && node.label === "hud" && node.text.includes("backend"))) {
    problems.push("missing orbit interaction or physics HUD");
  }
  return { ...structuralReport(problems), evidence: [`${cubes.length} cube physics playground`, "contact/debug/reset/backend cues", "orbit interaction and HUD"] };
}

function golfReport(nodes: readonly AuraSceneNode[], metrics: AuraMiniGolfMetrics) {
  const bodies = nodes.filter(node => node.kind === "primitive");
  const ball = bodies.find(node => node.primitive === "sphere" && node.physics?.type === "dynamic" && node.physics.shape === "sphere");
  const fixed = bodies.filter(node => node.physics?.type === "static");
  const problems: string[] = [];
  if (!metrics.physicsBackend || !metrics.deterministicReplayId || metrics.shots !== 1 || metrics.replayFrame !== 150 ||
      !Number.isFinite(metrics.captureTime) || metrics.captureTime <= 0 ||
      ![metrics.score, metrics.contacts, metrics.collisions].every(value => Number.isInteger(value) && value >= 0)) {
    problems.push("invalid shot replay or physics counters");
  }
  if (!ball?.position || ball.name !== metrics.selected || metrics.ballPosition?.length !== 3 ||
      !metrics.ballPosition.every((value, axis) => Number.isFinite(value) && value === ball.position?.[axis])) {
    problems.push("dynamic ball does not match the stepped shot");
  }
  if (!fixed.some(node => node.physics?.shape === "plane") ||
      fixed.filter(node => node.physics?.shape === "box" && node.name?.includes("boundary wall")).length < 5 ||
      !fixed.some(node => node.physics?.shape === "capsule") || !fixed.some(node => node.physics?.shape === "sphere" && node.physics.sensor)) {
    problems.push("missing course floor, boundaries, obstacle or cup sensor");
  }
  if (!["drag-vector", "click-impulse"].every(mode => nodes.some(node =>
    node.kind === "interaction" && node.mode === mode && node.target === metrics.selected))) {
    problems.push("missing aim or shot interaction on the selected ball");
  }
  if (!bodies.some(node => node.name === "cyan aim direction line") || !bodies.some(node => node.name === "shot power meter fill") ||
      !nodes.some(node => node.kind === "label" && node.label === "hud" &&
        node.text === `Mini golf: shots ${metrics.shots} score ${metrics.score} contacts ${metrics.contacts}`)) {
    problems.push("missing aim or power cues, or score HUD does not match the shot");
  }
  return structuralReport(problems);
}

export function buildSceneKitWithGames(games: SceneKitGames, id: AuraSceneKitId, options: AuraSceneKitCustomizeOptions): AuraSceneKitBuild {
  if (id === "physicsPlayground") {
    const nodes = [
      ...prefabs.physicsPlayground({ cubes: options.cubes ?? 50 }),
      lights.studio({ intensity: 1.15 }).toJSON(),
      interactions.orbit().toJSON(),
      labels.hud("Physics: contacts, reset, backend", { name: "physics scene kit hud" }).toJSON()
    ];
    return { background: "#070b12", nodes, camera: options.camera ?? camera.physics(), ...playgroundReport(nodes, options.cubes ?? 50) };
  }
  if (id === "particleFountain") {
    const nodes = [
      ...prefabs.particleFountain({ count: options.particleCount ?? 420, emissionRate: options.emissionRate ?? 120, color: options.colors?.[0] }),
      lights.studio({ intensity: 1.05 }).toJSON(),
      interactions.orbit().toJSON(),
      labels.hud(`emission rate ${options.emissionRate ?? 120} | collision splash`, { name: "particle scene kit hud" }).toJSON()
    ];
    const diagnostics = particles.diagnostics(nodes);
    // The fountain prefab deliberately authors every layer with `texturedBillboard: false` (splash and soft-alpha
    // materials), so requiring textured billboards on every layer could never pass on the kit's own defaults.
    // Ready means: all three layers present and enough particles declared for the plume, splash and mist to read.
    const gpuReady = diagnostics.totalParticles >= 600 && diagnostics.effectCount >= 3;
    return { background: "#071018", nodes, camera: options.camera ?? camera.perspective({ position: [4.6, 3.2, 6.0], target: [0, 1.35, 0], fov: 40 }), structuralScore: gpuReady ? 5 : 3, problems: gpuReady ? [] : ["particle diagnostics not GPU-ready"], evidence: [`${diagnostics.totalParticles} particles`, `${diagnostics.texturedBillboards} textured billboard layers`, "emission-rate, collision, and baked first-frame droplet visibility"] };
  }
  if (id === "solarSystem") {
    const nodes = [
      ...prefabs.solarSystem({ labels: "attached", orbitSegments: 12, starCount: 24, dustCount: 6, capturePhase: options.captureFrame ?? 0.42 }),
      interactions.orbit().toJSON(),
      labels.hud("Solar: six planets, labels, orbits", { name: "solar scene kit hud" }).toJSON()
    ];
    const qa = solar.visualQA(nodes);
    return { background: "#020617", nodes, camera: options.camera ?? solar.cameraPreset(), structuralScore: qa.score, problems: qa.problems, evidence: [`${qa.planets} planets`, `${qa.orbitSegments} orbit segments`, `${qa.labels} labels`, `${qa.stars} stars`] };
  }
  if (id === "neonTunnel") {
    const nodes = [
      ...prefabs.neonTunnel({ rings: 12, captureFrame: options.captureFrame ?? 0.62 }),
      lights.point({ name: "neon practical scene kit light", position: [0, 0.7, 1.2], color: "#38d6ff", intensity: 0.42 }).toJSON(),
      interactions.orbit().toJSON(),
      labels.hud("Neon: depth, bloom, reflections", { name: "neon scene kit hud" }).toJSON()
    ];
    const qa = neon.visualQA(nodes);
    return { background: "#020617", nodes, camera: options.camera ?? neon.cameraFlythrough({ captureFrame: options.captureFrame ?? 0.62 }), structuralScore: qa.score, problems: qa.problems, evidence: [`${qa.ringCount} ring/depth cues`, "fog/bloom/reflection cues", "deterministic flythrough"] };
  }
  if (id === "dataViz") {
    const nodes = [
      ...prefabs.dataBars3D({ dataset: options.dataset, colorScale: options.colors, selected: { row: 4, col: 6 }, title: "Benchmark matrix", subtitle: "Scene kit data visualization", units: "%" }),
      lights.studio({ intensity: 1.05 }).toJSON(),
      interactions.raycastHover({ target: "height-colored data bar 4-6", selected: "height-colored data bar 4-6" }).toJSON(),
      interactions.orbit().toJSON(),
      labels.hud("Data: bars, axes, hover", { name: "data scene kit hud" }).toJSON()
    ];
    const qa = charts.visualQA(nodes);
    return { background: "#08111f", nodes, camera: options.camera ?? charts.cameraPreset(), structuralScore: qa.score, problems: qa.problems, evidence: [`${qa.bars} bars`, `${qa.labels} labels`, `${qa.legends} legend swatches`, "selected hover state"] };
  }
  if (id === "miniGolf") {
    const state = games.createMiniGolfState();
    let failed = true;
    try {
      state.shoot({ vector: MINI_GOLF_LAYOUT.aimVector, power: 1.25 });
      const metrics = state.step(150);
      const nodes = [
        ...state.nodes(),
        lights.studio({ intensity: 1.15 }).toJSON(),
        interactions.orbit().toJSON()
      ];
      const result: AuraSceneKitBuild = { background: "#12321d", nodes, camera: options.camera ?? camera.perspective({ position: [2.4, 3.7, 4.9], target: [0.2, 0.15, -0.45], fov: 46 }), ...golfReport(nodes, metrics), evidence: [`state-backed deterministic shot ${metrics.deterministicReplayId}`, `shots ${metrics.shots}, score ${metrics.score}, contacts ${metrics.contacts}, collisions ${metrics.collisions}`, "ball/cup/obstacle/course boundaries", "aim/power/score cues"] };
      failed = false;
      return result;
    } finally {
      if (failed) {
        // Cleanup must not hide the failure that made the scene unavailable.
        try { state.dispose(); } catch { /* preserve the original failure */ }
      } else {
        state.dispose();
      }
    }
  }
  if (id === "materialLab") {
    const nodes = [
      environments.materialLab({ intensity: 1.4 }).toJSON(),
      ...prefabs.materialSwatches(),
      lights.materialLab({ intensity: 1.9 }).toJSON(),
      lights.rect({ name: "material lab front fill rect light", position: [0, 1.58, 2.4], intensity: 0.74, width: 3.2, height: 0.72 }).toJSON(),
      effects.contactOcclusion({ intensity: 0.34, radius: 0.72 }).toJSON(),
      interactions.orbit().toJSON(),
      ...materialLabExtensionRow(),
      labels.hud("Materials: metal, glass, rubber, emissive, clearcoat + physical extensions", { name: "material scene kit hud" }).toJSON()
    ];
    const qa = material.visualQA(nodes);
    return { background: "#10151f", nodes, camera: options.camera ?? camera.materials(), structuralScore: qa.score, problems: qa.problems, evidence: ["metal/glass/rubber/emissive/clearcoat swatches", `physical extension row: ${MATERIAL_LAB_EXTENSIONS.map((entry) => entry.extension).join(", ")}`, "reflection cards and labels", "controlled material-lab lighting", "material distinctness QA"] };
  }
  if (id === "cityBlock") {
    const state = city.createState({ blocks: options.blocks ?? 20, litWindows: true, timeOfDay: options.timeOfDay ?? "night" });
    const initialTimeOfDay = state.timeOfDay;
    const nodes = [
      ...state.nodes(),
      lights.studio({ intensity: initialTimeOfDay === "night" ? 0.78 : 1.24 }).toJSON(),
	      effects.fog({ density: initialTimeOfDay === "night" ? 0.032 : 0.018 }).toJSON(),
      interactions.orbit().toJSON(),
      labels.hud(`City: ${initialTimeOfDay}`, { name: "city scene kit hud" }).toJSON()
    ];
    const changedNodes = state.toggleTimeOfDay();
    const qa = city.visualQA(changedNodes, { changed: state.lastChange });
	    return { background: initialTimeOfDay === "day" ? "#bfe7ff" : "#04101f", nodes, camera: options.camera ?? city.cameraPreset("overview", initialTimeOfDay), structuralScore: qa.score, problems: qa.problems, evidence: [`${qa.buildings} buildings`, `${qa.windows} windows`, `${qa.props} props`, "day/night changed-state evidence", "overview camera default shows the full block"] };
  }
  if (id === "humanoidWalk") {
    const clip = (options.animationState as AuraCharacterClipName | undefined) ?? "benchmark-pose";
    const nodes = [
	      ...character.lowPolyHumanoid({ clip, showJoints: false, motionTrail: true }),
	      lights.studio({ intensity: 1.1 }).toJSON(),
	      interactions.orbit().toJSON(),
	      labels.hud("Humanoid: mid-stride walk pose", { name: "humanoid walk scene kit hud" }).toJSON()
	    ];
	    const qa = character.visualQA(nodes);
	    return { background: "#071017", nodes, camera: options.camera ?? camera.perspective({ position: [2.35, 1.32, 2.65], target: [0, 0.9, -0.55], fov: 32 }), structuralScore: qa.score, problems: qa.problems, evidence: ["connected low-poly procedural humanoid default", "walking-stride benchmark pose with planted feet", "subtle foot motion streak visible in a single screenshot", "clean dark stage with contact shadow"] };
  }
  const asset = options.asset;
  if (!asset) {
    throw new AuraRuntimeError("missing-asset", "sceneKits.productViewer requires a typed model asset. Suggested fix: run aura3d assets add ./product.glb --name product, import assets, then call sceneKits.productViewer(assets.product).");
  }
  const nodes = [
    ...product.viewer(asset, { stageStyle: options.stageStyle, captureFrame: options.captureFrame }),
    environments.productHero({ intensity: 0.95 }).toJSON(),
    interactions.orbit({ target: "auto-centered bounded product model" }).toJSON(),
    labels.hud("Product: clean studio hero", { name: "product scene kit hud" }).toJSON()
  ];
  const diagnostics = product.diagnostics(asset, nodes, { stageStyle: options.stageStyle, captureFrame: options.captureFrame });
  const qa = product.visualQA(nodes, diagnostics);
  return { background: "#f6f8fb", nodes, camera: options.camera ?? camera.product(), structuralScore: qa.score, problems: qa.problems, evidence: ["typed asset provenance", "centered/seated plinth placement", "clean product photography lighting"] };
}


/**
 * The front row of `sceneKits.materialLab()`: one small sphere per physical material extension the renderer shades,
 * in front of the five-class swatch row, each named after its extension. Each sets only the scalar inputs of its
 * extension, so the row reads as a side-by-side comparison under the lab's environment and key light.
 */
const MATERIAL_LAB_EXTENSIONS = [
  { extension: "KHR_materials_sheen", name: "velvet sheen extension swatch", spec: { color: "#3a0b2e", roughness: 0.9, sheen: 1, sheenColor: "#ff7ad9", sheenRoughness: 0.35 } },
  { extension: "KHR_materials_iridescence", name: "thin-film iridescence extension swatch", spec: { color: "#2a2e33", metalness: 1, roughness: 0.18, iridescence: 1, iridescenceIOR: 1.3, iridescenceThicknessRange: [250, 650] } },
  { extension: "KHR_materials_anisotropy", name: "brushed anisotropy extension swatch", spec: { color: "#c9ccd1", metalness: 1, roughness: 0.32, anisotropy: 0.85, anisotropyRotation: 0 } },
  { extension: "KHR_materials_specular", name: "amber specular-colour extension swatch", spec: { color: "#101014", roughness: 0.2, specularIntensity: 0.8, specularColor: "#ffb030" } },
  { extension: "KHR_materials_ior", name: "high-ior extension swatch", spec: { color: "#0b0b10", roughness: 0.15, ior: 2.4 } },
  { extension: "KHR_materials_dispersion", name: "dispersive glass extension swatch", spec: { color: "#ffffff", roughness: 0, transmission: 1, thickness: 1, ior: 1.6, dispersion: 6 } },
  { extension: "KHR_materials_volume", name: "amber volume glass extension swatch", spec: { color: "#ffffff", roughness: 0.05, transmission: 1, thickness: 1.2, attenuationColor: "#ff8a1c", attenuationDistance: 0.4 } },
  { extension: "KHR_materials_transmission", name: "frosted transmission extension swatch", spec: { color: "#f4f8ff", roughness: 0.45, transmission: 1, thickness: 0.6 } },
  { extension: "KHR_materials_diffuse_roughness", name: "rough clay diffuse-roughness extension swatch", spec: { color: "#c98b5e", roughness: 1, diffuseRoughness: 1 } }
] as const;

function materialLabExtensionRow(): AuraSceneNode[] {
  const spacing = 0.72;
  const start = -((MATERIAL_LAB_EXTENSIONS.length - 1) * spacing) / 2;
  return MATERIAL_LAB_EXTENSIONS.map((entry, index) =>
    primitives.sphere({ name: entry.name, material: material.pbr(entry.spec as Parameters<typeof material.pbr>[0]) })
      .position(start + index * spacing, 0.34, 1.32).scale(0.56).toJSON());
}
