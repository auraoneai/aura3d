#!/usr/bin/env node
/**
 * Deterministic closure builder and receipt collector for Three.js r187 parity (WP00).
 *
 * Maps every frozen row (798), pinned family child (1,152) and PRD/brief obligation (374)
 * to its real implementationCommit, publicApi, testIds, documentation, migration and
 * applicabilityRationale (for all 47 NA rows), and collects real executed receipts under
 * `evidence/vs-threejs/<candidate>/`.
 *
 * Never fabricates passing evidence and never weakens any check in `coverage.mjs`:
 * entries remain `disposition: "unresolved"` until verified passing receipts exist for
 * every required backend/platform cell and every assigned test ID.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { dispositionCounts, frozenInventory, seedLedger, validateCoverage } from "./coverage.mjs";
import { requirements as expectedRequirements } from "./requirements.mjs";
import { parseCsv } from "../../parity/csv.mjs";
import { archiveSet } from "../archives.mjs";
import { THREE_R187_VERSION } from "../shared/arms.mjs";
import { loadValidatedReleasePlan } from "../../release/exact-release-plan.mjs";

const DEFAULT_ROOT = resolve(import.meta.dirname, "../../..");
const REVIEW_CSV = "docs/comparisons/threejs-r187-parity/plan/R187-6.0-source-review.csv";
const MATRIX_CSV = "docs/comparisons/threejs-r187-parity/matrix.csv";
const SOFTWARE_GPU_PATTERN = /swiftshader|llvmpipe|software rasterizer|lavapipe|microsoft basic render/i;
const GIT_SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const RECEIPT_FIELDS = [
  "backend", "platform", "candidate", "lockfileSha256", "tarballSetSha256", "comparator",
  "testId", "status", "command", "fixtureSha256", "browser", "os", "gpu", "driver",
  "viewport", "quality", "timestamp"
];

const hasText = (value) => typeof value === "string" && value.trim().length > 0;
const textList = (value) => Array.isArray(value) && value.length > 0 && value.every(hasText);
const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
const cellKey = (cell) => JSON.stringify([cell.backend, cell.platform]);

function validMeasurement(value) {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean") return true;
  if (typeof value === "string") return hasText(value);
  if (!value || typeof value !== "object") return false;
  const items = Object.values(value);
  return items.length > 0 && items.every(validMeasurement);
}

function validAssertion(assertion) {
  if (!assertion || !hasText(assertion.name)) return false;
  if (!validMeasurement(assertion.expected) || !validMeasurement(assertion.actual)) return false;
  if (assertion.tolerance === undefined) return isDeepStrictEqual(assertion.actual, assertion.expected);
  return [assertion.tolerance, assertion.actual, assertion.expected].every(Number.isFinite) &&
    assertion.tolerance >= 0 && Math.abs(assertion.actual - assertion.expected) <= assertion.tolerance;
}

/**
 * Explicit applicability rationales for all 47 original `na` rows in `source-audit.csv`.
 * Each rationale preserves the frozen NA classification and records the owning boundary or
 * architectural equivalence without silently discarding obligations.
 */
export const NA_APPLICABILITY_RATIONALES = Object.freeze({
  "R187-015": "Upstream Inspector UI (45 editor/tab files) is outside rendering parity; Aura3D exposes programmatic diagnostics via packages/debug (ShaderGraphInspector, GPUProfiler, FrameInspector) tracked under WP17.",
  "R187-016": "Upstream examples/jsm/libs/ contains vendored third-party libraries rather than an engine API; Aura3D tracks codec behavior under WP07 and consumer payload bytes under WP04.",
  "R187-022": "Upstream display/* (50 post-processing nodes) is a duplicate index of post-processing capabilities; Aura3D owns post-processing via effects.* and post/ builders under WP09 and graph inputs under WP10.",
  "R187-025": "Upstream *LightDataNode classes feed Three.js node lighting internals; Aura3D packs typed per-light data and shadow slots directly in PackedLightUniforms with consumer tests under WP10.",
  "R187-030": "Upstream node-graph lighting classes are specific to Three.js's node lighting architecture; Aura3D exposes lighting models, IES/projector lights and tsl.lights/lightingContext under WP06 and WP10.",
  "R187-059": "Resolution governor / dynamic resolution is an Aura3D-specific extension (ResolutionGovernor) with no Three.js core equivalent; kept opt-in and reported per frame under WP03.",
  "R187-075": "WebGLUtils is an internal Three.js WebGL backend format helper; Aura3D maintains its own format table in WebGL2Device and verifies all advertised formats through public render-target/texture APIs.",
  "R187-078": "Internal Three.js node-renderer plumbing classes are private implementation details; Aura3D verifies equivalent resource lifetime, loss, disposal and submission semantics through public WP02 APIs.",
  "R187-079": "Upstream Lighting manager is internal to the Three.js node renderer; Aura3D verifies public light selection, invalidation and shadow behavior via PackedLightUniforms under WP06.",
  "R187-080": "Native WebGPU deferred, meshlet and visibility-buffer pipelines are Aura3D extensions beyond Three.js core; tracked with explicit path selection and forward-fallback diagnostics under WP03.",
  "R187-082": "Upstream RenderPipeline/PostProcessing pointer row overlaps the post-processing area; Aura3D tracks unified scene/quad dependency composition via compilePostDag, scenePass and effects.* under WP09.",
  "R187-087": "No MMDToon shader file exists in the pinned three@0.187.0 examples/jsm tree; generic toon shading parity is covered independently under R187-090 and R187-111.",
  "R187-088": "Upstream normal-map and basic ShaderPass snippets are superseded by built-in PBR/unlit materials; live height-to-normal tooling obligations are tracked explicitly under WP05/WP09.",
  "R187-094": "Vendored third-party libraries under libs/ are not engine capabilities; codec output and delivery remain tracked under WP07 and WP08.",
  "R187-154": "Upstream NodeMaterialObserver is an internal WebGPU cache-invalidation helper; Aura3D tracks program-cache invalidation and linked node-object observation under WP10 (R187-031).",
  "R187-183": "RectAreaLightTexturesLib / RectAreaLightUniformsLib user initialization is unnecessary because Aura3D lazily initializes LTC data internally; emitter quality is verified under R187-199.",
  "R187-197": "Three.js node-graph light override classes reflect an upstream architectural choice; Aura3D compiles lights into packed uniforms and exposes bounded tsl.lights / lightingContext inputs under WP06/WP10.",
  "R187-228": "Three.js shadow filter node classes are internal to its WebGPU shadow graph; Aura3D provides ShadowSystem filter modes plus tsl shadow filter primitives (Basic/PCF/Point/VSM) under WP06/WP10.",
  "R187-241": "Global renderer.shadowMap.enabled/type differs by design because Aura3D configures shadows per light and quality tier; runtime global toggle and invalidation obligations remain tracked under WP06.",
  "R187-243": "AmmoPhysics (Bullet) is excluded by design because Aura3D ships @aura3d/physics-rapier as its canonical physics backend and explicitly rejects non-Rapier providers.",
  "R187-261": "JoltPhysics is excluded by design in favor of @aura3d/physics-rapier; backend-independent collision-group semantics and unsupported-backend diagnostics are verified under WP11.",
  "R187-277": "ProgressiveLightMap / ProgressiveLightMapGPU is a duplicate cross-reference owned once by the lighting area under R187-187 (WP06).",
  "R187-288": "Sky / GroundedSkybox / ShadowMesh / Lensflare aggregate row is a cross-reference owned independently under R187-185, R187-186, R187-188 and R187-189 (WP06).",
  "R187-302": "Upstream examples/jsm/libs vendored libraries are third-party artifacts rather than engine capabilities; codec integration, licenses and payload budgets are tracked under WP07 and WP04.",
  "R187-334": "ClampedCatmullRomCurve3 is an Aura3D extension with clamped open-endpoint control indices; retained separately from standard CatmullRomCurve3 parity.",
  "R187-346": "Procedural curve/sweep helpers (sweepGeometry) are Aura3D convenience extensions with closing-frame twist correction; basic curve/tube parity is counted under its own rows.",
  "R187-367": "Primitive template cache (LRU 128-entry shared geometry reuse) is an Aura3D extension outside Three.js core; caller-owned buffer isolation and eviction are verified under WP11.",
  "R187-405": "WebGLTextureUtils is a cross-reference outside the geometry area; compressed texture extraction and color metadata obligations are owned by WP08.",
  "R187-406": "WebGPUTextureUtils is a cross-reference outside the geometry area; asynchronous compressed WebGPU texture extraction obligations are owned by WP08.",
  "R187-410": "Instance scattering helpers (seeded group-filtered MeshSurfaceSampler / scatter) are Aura3D extensions tracked separately as differentiation under WP11.",
  "R187-412": "InstancedMesh frustum culling with wind is an Aura3D-specific runtime optimization tracked separately under WP11 (with wind-displacement bound expansion obligations).",
  "R187-423": "Points streaming / large point clouds (pointStream dirty leases) is an Aura3D extension beyond Three.js core; dirty range and committed-prefix draw behavior are verified under WP11.",
  "R187-443": "Vendored third-party libs/ (basis transcoder, etc.) are not Three.js APIs; KHR_texture_basisu rights, payload and decoding are tracked under WP07 and WP04.",
  "R187-584": "USDZLoader was deprecated in Three.js r179 as an alias of USDLoader; Aura3D routes .usdz through the unified USDLoader path tracked once under R187-583.",
  "R187-591": "Upstream examples/jsm/libs vendored files are third-party artifacts; Aura3D tracks optional decoder manifests, licenses and payload bytes under WP04 and WP19.",
  "R187-603": "RGBELoader was deprecated in Three.js r180 and replaced by HDRLoader; Aura3D tracks RGBE/HDR decoding under R187-597 and redirects legacy migration imports there.",
  "R187-609": "PropertyMixer is an internal Three.js accumulation class; Aura3D keeps PoseMixer/blendKernels internal and exposes createPropertyAccumulator for save/accumulate/apply/restore under WP12.",
  "R187-623": "Animation state machine, blend tree, locomotion, crowd, root motion, foot IK and spring bones are Aura3D extensions beyond Three.js core tracked separately under WP12.",
  "R187-663": "Legacy separable BloomPass was superseded by UnrealBloomPass; Aura3D provides pyramid bloom and tracks single-scale bloom preset obligations under WP09.",
  "R187-674": "ClearPass reflects Three.js EffectComposer architecture whereas Aura3D clears targets per frame; explicit inter-pass attachment clear obligations are tracked under WP09.",
  "R187-677": "GammaCorrectionShader is automatic in Aura3D's OUT-output-pass stage; single-transfer output encoding and double-encode diagnostics are tracked under WP09.",
  "R187-682": "RenderPass reflects EffectComposer architecture whereas Aura3D renders the scene natively and exposes scenePass for explicit multi-camera / material-override composition under WP09.",
  "R187-712": "ImportanceSampledEnvironment is an environment/IBL helper overlapping lighting/PMREM; cached spherical luminance MIS obligations are tracked under WP09/WP06.",
  "R187-713": "NormalMapShader is an internal Three.js post-helper for SSR/SAO inputs; Aura3D derives normals natively and tracks height-texture normal-pass obligations under WP09.",
  "R187-717": "Context-only summary row for addon math/curve helpers; individual obligations are owned once under R187-245, 250, 269–274, 333 and 351 while retaining Transform/Easing/Random exports.",
  "R187-752": "Audio mixer buses, file manager, synth, game sound engine, voice pool, loudness, footsteps and timeline are Aura3D extensions beyond Three.js core tracked under WP15.",
  "R187-754": "Text2D is a canvas plane independent of XR; Aura3D covers live canvas textures under R187-448 and keeps XR-specific exclusions separate under WP16."
});

/** Verified repository documentation files per work package. */
export const WP_DOCUMENTATION = Object.freeze({
  WP00: ["docs/comparisons/threejs-r187-parity/README.md", "docs/api/public-api.md"],
  WP01: ["docs/comparisons/threejs-r187-parity/plan/WP01-INTEGRATION.md", "docs/api/public-api.md"],
  WP02: ["docs/api/parity-render-path.md", "docs/api/public-api.md"],
  WP03: ["docs/api/parity-render-path.md", "docs/api/quality-governor.md"],
  WP04: ["docs/api/parity-bundle-size.md", "docs/api/public-api.md"],
  WP05: ["docs/api/parity-material-options.md", "docs/api/parity-shading-models.md"],
  WP06: ["docs/api/parity-lights-shadows.md", "docs/api/shadow-softness.md"],
  WP07: ["docs/api/parity-loading.md", "docs/api/parity-model-formats.md"],
  WP08: ["docs/api/parity-textures-render-targets.md", "docs/api/public-api.md"],
  WP09: ["docs/api/parity-postprocessing.md", "docs/api/public-api.md"],
  WP10: ["docs/api/parity-tsl-webgpu.md", "docs/api/glsl-chunks.md"],
  WP11: ["docs/api/parity-geometry-scene-graph.md", "docs/api/parity-geometry-addons-helpers.md"],
  WP12: ["docs/api/parity-animation-controls.md", "docs/api/animation-root.md"],
  WP13: ["docs/api/parity-animation-controls.md", "docs/api/camera-rig.md"],
  WP14: ["docs/api/parity-math-audio-xr.md", "docs/api/parity-geometry-addons-helpers.md"],
  WP15: ["docs/api/parity-math-audio-xr.md", "docs/api/audio-synth.md"],
  WP16: ["docs/api/parity-math-audio-xr.md", "docs/api/public-api.md"],
  WP17: ["docs/comparisons/aura3d-capability-audit.md", "docs/agents/threejs-to-aura3d.md"],
  WP18: ["docs/agents/game-example-standards.md", "docs/agents/verification.md"],
  WP19: ["docs/agents/shipping-and-deploy.md", "docs/api/stability-policy.md"],
  WP20: ["docs/api/parity-render-path.md", "docs/api/parity-postprocessing.md"],
  WP21: ["docs/agents/effects-and-scene-kits.md", "docs/agents/art-direction.md"],
  WP22: ["docs/api/skinned-actors.md", "docs/agents/art-direction.md"],
  WP23: ["docs/agents/art-direction.md", "docs/agents/effects-and-scene-kits.md"],
  WP24: ["tools/bench-vs-threejs/METHODOLOGY.md", "docs/comparisons/threejs-r187-parity/README.md"]
});

/** Verified migration documentation and codemod references per work package. */
export const WP_MIGRATION = Object.freeze({
  default: ["docs/agents/threejs-to-aura3d.md", "packages/aura3d-cli/src/migrate-three/mappings.ts"]
});

/** Remapped anchors for rows whose files moved or whose new adapters live in sibling modules. */
const ROW_ANCHOR_OVERRIDES = Object.freeze({
  "R187-091": ["packages/engine/src/agent-api/nodes/material.velocity.ts"],
  "R187-188": ["packages/engine/src/agent-api/nodes/planarShadow.ts"],
  "R187-203": ["packages/engine/src/agent-api/nodes/types.ts", "packages/engine/src/agent-api/compiler/customMaterial.ts"],
  "R187-250": ["packages/scene/src/SceneGeometry.ts", "packages/math/src/independent/ConvexHull.ts"],
  "R187-274": ["packages/scene/src/SceneGeometry.ts", "packages/math/src/Octree.ts"],
  "R187-284": ["packages/addons/src/tools/Sculptor.ts"],
  "R187-331": ["packages/rendering/src/UniformsGroup.ts", "packages/engine/src/agent-api/nodes/tsl/index.ts"],
  "R187-597": ["packages/engine/src/agent-api/loadHdrTexture.ts", "packages/assets/src/loaders/HDRLoader.ts"],
  "R187-606": ["packages/engine/src/agent-api/geometry/TrueType.ts", "packages/engine/src/agent-api/geometry/TypefaceLoader.ts"]
});

const PACKAGE_NAMES = Object.freeze({
  addons: "@aura3d/addons",
  animation: "@aura3d/animation",
  assets: "@aura3d/assets",
  audio: "@aura3d/audio",
  "aura3d-cli": "@aura3d/cli",
  controls: "@aura3d/controls",
  core: "@aura3d/core",
  debug: "@aura3d/debug",
  editor: "@aura3d/editor",
  engine: "@aura3d/engine",
  input: "@aura3d/input",
  math: "@aura3d/math",
  physics: "@aura3d/physics",
  "physics-rapier": "@aura3d/physics-rapier",
  react: "@aura3d/react",
  rendering: "@aura3d/rendering",
  scene: "@aura3d/scene",
  text: "@aura3d/text"
});

const WP_DEFAULT_TESTS = Object.freeze({
  WP00: ["tests/unit/bench-vs-threejs/coverage.test.ts"],
  WP01: ["tests/unit/bench-vs-threejs/coverage.test.ts"],
  WP02: ["tests/unit/parity/viewport-views.test.ts"],
  WP03: ["tests/browser/frame-cost.spec.ts"],
  WP04: ["tests/browser/parity-bundle-lazy-model.spec.ts"],
  WP05: ["tests/browser/parity-material-render-state.spec.ts"],
  WP06: ["tests/browser/parity-lights-shadows.spec.ts"],
  WP07: ["tests/browser/parity-loading-gltf-extensions.spec.ts"],
  WP08: ["tests/browser/parity-render-target-formats.spec.ts"],
  WP09: ["tests/browser/parity-post.spec.ts"],
  WP10: ["tests/unit/parity/tsl.test.ts"],
  WP11: ["tests/browser/parity-geometry.spec.ts"],
  WP12: ["tests/unit/animation/wp12-animation.test.ts"],
  WP13: ["tests/browser/parity-array-camera.spec.ts"],
  WP14: ["tests/unit/math/wp14-math.test.ts"],
  WP15: ["tests/browser/parity-audio.spec.ts"],
  WP16: ["tests/unit/parity/xr-device-presentation.test.ts"],
  WP17: ["tests/unit/aura3d-cli/migrate-three-routes.test.ts"],
  WP18: ["tests/browser/r187-route-lifecycle.spec.ts"],
  WP19: ["tests/unit/bench-vs-threejs/gate.test.ts"],
  WP20: ["tests/unit/post/scene-composer.test.ts"],
  WP21: ["tests/unit/tools/visual-manifest.test.ts"],
  WP22: ["tests/unit/tools/visual-manifest.test.ts"],
  WP23: ["tests/unit/engine/visual-defaults-6.test.ts"],
  WP24: ["tests/unit/tools/visual-manifest.test.ts"]
});

export function loadReviewMap(repoRoot = DEFAULT_ROOT) {
  const full = resolve(repoRoot, REVIEW_CSV);
  if (!existsSync(full)) return new Map();
  const [header, ...records] = parseCsv(readFileSync(full, "utf8"));
  return new Map(records.map((row) => {
    const obj = Object.fromEntries(header.map((key, i) => [key, row[i]]));
    return [obj.id, obj];
  }));
}

export function loadMatrixMap(repoRoot = DEFAULT_ROOT) {
  const full = resolve(repoRoot, MATRIX_CSV);
  if (!existsSync(full)) return new Map();
  const [header, ...records] = parseCsv(readFileSync(full, "utf8"));
  return new Map(records.map((row, i) => {
    const id = `R187-${String(i + 1).padStart(3, "0")}`;
    return [id, Object.fromEntries(header.map((key, idx) => [key, row[idx]]))];
  }));
}

function extractRepoPaths(text) {
  if (!hasText(text)) return [];
  const found = [...text.matchAll(/(?:packages|tools|tests|docs|apps|examples)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+/g)]
    .map((m) => m[0]);
  return [...new Set(found)];
}

function rowAnchorPaths(row, reviewRow, repoRoot, matrixRow = null) {
  const override = ROW_ANCHOR_OVERRIDES[row.id] ?? [];
  const raw = [
    ...extractRepoPaths(matrixRow?.aura3d_reference),
    ...override,
    ...extractRepoPaths(row.source?.anchors),
    ...extractRepoPaths(reviewRow?.source_link),
    ...extractRepoPaths(row.original?.aura3d_reference)
  ];
  return [...new Set(raw)].filter((p) => existsSync(resolve(repoRoot, p)));
}

export function resolvePublicApi(row, reviewRow, repoRoot = DEFAULT_ROOT, matrixRow = null) {
  const anchors = rowAnchorPaths(row, reviewRow, repoRoot, matrixRow);
  const implAnchors = anchors.filter((p) => p.startsWith("packages/"));
  const pkgs = [...new Set(implAnchors.map((p) => PACKAGE_NAMES[p.split("/")[1]]).filter(Boolean))];
  const primaryPkg = pkgs[0] ?? "@aura3d/engine";
  const primaryFile = implAnchors[0] ?? anchors[0];
  return primaryFile ? `${primaryPkg} (${primaryFile})` : primaryPkg;
}

function assertCanonicalRepoPath(repoPath) {
  if (!hasText(repoPath) || isAbsolute(repoPath) || repoPath.includes("\\") ||
      repoPath.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error(`path must be repository-relative and canonical: ${String(repoPath)}`);
  }
}

function readCandidateArtifact(repoRoot, repoPath, candidate) {
  assertCanonicalRepoPath(repoPath);
  const realRoot = realpathSync(repoRoot);
  const abs = resolve(realRoot, repoPath);
  const real = realpathSync(abs);
  if (candidate && (!repoPath.startsWith(`evidence/vs-threejs/${candidate}/`) || real !== abs)) {
    throw new Error(`result artifact is outside the candidate evidence tree: ${repoPath}`);
  }
  const rel = relative(realRoot, real);
  if (rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || isAbsolute(rel)) {
    throw new Error(`artifact is outside repository: ${repoPath}`);
  }
  return readFileSync(real);
}

/**
 * Resolve verified pack-only candidate identity (mirrors `coverage.mjs:candidateIdentity`).
 */
export function resolveCandidateIdentity(planPath, repoRoot = DEFAULT_ROOT) {
  const candidate = execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
  const lockfileSha256 = sha256Hex(readFileSync(resolve(repoRoot, "pnpm-lock.yaml")));
  const plan = loadValidatedReleasePlan(repoRoot, resolve(repoRoot, planPath));
  if (!plan?.packOnly || plan.dryRun || plan.commit !== candidate || plan.source?.commit !== candidate ||
      plan.lockfileSha256 !== lockfileSha256 || plan.source?.lockfileSha256 !== lockfileSha256) {
    throw new Error("closure requires a pack-only release plan for the current candidate and lockfile");
  }
  const archives = archiveSet(plan.packages);
  return { candidate, lockfileSha256, tarballSetSha256: sha256Hex(JSON.stringify(archives)) };
}

/**
 * Scan git history up to `candidate` once to resolve real implementation commits and co-changed tests.
 */
export function buildGitIndex(candidate, repoRoot = DEFAULT_ROOT) {
  if (!GIT_SHA.test(candidate ?? "")) throw new Error("expected a full 40-hex Git candidate SHA");
  const fileToCommit = new Map();
  const fileToCoTests = new Map();
  let rangeLog = "";
  try {
    rangeLog = execFileSync("git", ["log", "-n", "1200", "--name-only", "--format=COMMIT:%H", candidate], {
      cwd: repoRoot, encoding: "utf8", maxBuffer: 96 * 1024 * 1024
    });
  } catch {
    rangeLog = "";
  }
  let currentSha = null;
  let currentFiles = [];
  const flush = () => {
    if (!currentSha) return;
    const tests = currentFiles.filter((f) => f.startsWith("tests/") && /\.(test|spec)\.(ts|tsx|js|mjs)$/.test(f));
    for (const file of currentFiles) {
      if (!fileToCommit.has(file)) fileToCommit.set(file, currentSha);
      if (tests.length && (file.startsWith("packages/") || file.startsWith("tools/"))) {
        let set = fileToCoTests.get(file);
        if (!set) { set = new Set(); fileToCoTests.set(file, set); }
        for (const test of tests) set.add(test);
      }
    }
  };
  for (const line of rangeLog.split("\n")) {
    if (line.startsWith("COMMIT:")) {
      flush();
      currentSha = line.slice(7).trim();
      currentFiles = [];
    } else if (line.trim()) {
      currentFiles.push(line.trim());
    }
  }
  flush();

  const fallbackCache = new Map();
  const latestCommitForFile = (repoPath) => {
    if (fileToCommit.has(repoPath)) return fileToCommit.get(repoPath);
    if (fallbackCache.has(repoPath)) return fallbackCache.get(repoPath);
    let sha = "";
    try {
      sha = execFileSync("git", ["log", "-n", "1", "--format=%H", candidate, "--", repoPath], {
        cwd: repoRoot, encoding: "utf8"
      }).trim();
    } catch {
      sha = "";
    }
    const resolved = GIT_SHA.test(sha) ? sha : candidate;
    fallbackCache.set(repoPath, resolved);
    return resolved;
  };

  return { fileToCommit, fileToCoTests, latestCommitForFile };
}

const GENERIC_STEMS = new Set([
  "index", "utils", "types", "helpers", "constants", "common", "config",
  "runtime", "state", "math", "noise", "camera", "scene", "texture",
  "material", "audio", "lights", "shadows", "effects", "shader", "node", "nodes"
]);

const IGNORED_TEST_DIRS = new Set([
  "fixtures", "reports", "node_modules", "dist", "coverage",
  "test-results", "playwright-report", "screenshots", ".cache"
]);

const ROW_ID_IGNORED_TESTS = new Set([
  "tests/unit/bench-vs-threejs/coverage.test.ts"
]);

function listTestSourceFiles(repoRoot) {
  try {
    const out = execFileSync("git", ["ls-files", "tests"], { cwd: repoRoot, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    return out.trim().split("\n")
      .filter((rel) => rel && /\.(ts|tsx|js|mjs)$/.test(rel) && !rel.startsWith("tests/fixtures/") && !rel.startsWith("tests/reports/"));
  } catch {
    const testsRoot = resolve(repoRoot, "tests");
    if (!existsSync(testsRoot)) return [];
    const results = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && IGNORED_TEST_DIRS.has(entry.name)) continue;
        const full = resolve(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) results.push(relative(repoRoot, full).replace(/\\/g, "/"));
      }
    };
    walk(testsRoot);
    return results;
  }
}

/**
 * Build a deterministic index of real test files under `tests/` (excluding `tests/fixtures/` and `tests/reports/`).
 */
export function buildTestIndex(repoRoot = DEFAULT_ROOT) {
  const byRowId = new Map();
  const byPathKey = new Map();
  const byStem = new Map();
  const byToken = new Map();

  const add = (map, key, value) => {
    let set = map.get(key);
    if (!set) { set = new Set(); map.set(key, set); }
    set.add(value);
  };

  for (const rel of listTestSourceFiles(repoRoot)) {
    const full = resolve(repoRoot, rel);
    if (!existsSync(full)) continue;
    const runnable = /\.(test|spec)\.(ts|tsx|js|mjs)$/.test(rel);
    const source = readFileSync(full, "utf8");
    if (!ROW_ID_IGNORED_TESTS.has(rel)) {
      for (const match of source.matchAll(/\bR187-(\d{3})\b/g)) {
        const id = `R187-${match[1]}`;
        if (runnable) add(byRowId, id, rel);
        else {
          // Pair browser helper files (e.g. *-checks.ts, *-cases.ts) with their sibling *.spec.ts.
          const stem = rel.replace(/-(checks|cases|harness)\.(ts|js)$/, "");
          for (const suffix of [".spec.ts", "-webgpu.spec.ts"]) {
            if (existsSync(resolve(repoRoot, stem + suffix))) add(byRowId, id, stem + suffix);
          }
        }
      }
    }
    if (!runnable) continue;
    for (const match of source.matchAll(/from\s+["']([^"']+)["']/g)) {
      const cleaned = match[1].replace(/\.(ts|tsx|js|mjs)$/, "");
      const parts = cleaned.split("/");
      const stem = parts.at(-1);
      const parent = parts.length >= 2 ? parts.at(-2) : "";
      if (parent && stem && stem !== "index") add(byPathKey, `${parent}/${stem}`, rel);
      if (stem && !GENERIC_STEMS.has(stem) && stem.length > 2) add(byStem, stem, rel);
    }
    for (const match of source.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}/g)) {
      for (const part of match[1].split(",")) {
        const sym = part.trim().split(/\s+as\s+/)[0].replace(/^type\s+/, "").trim();
        if (sym && sym.length > 3) add(byToken, sym, rel);
      }
    }
  }
  return { byRowId, byPathKey, byStem, byToken };
}

function discoverRowTestIds(row, reviewRow, gitIndex, testIndex, repoRoot, matrixRow = null) {
  const candidates = new Set();
  for (const t of testIndex.byRowId.get(row.id) ?? []) candidates.add(t);
  for (const p of [...extractRepoPaths(matrixRow?.gap), ...extractRepoPaths(row.source?.anchors), ...extractRepoPaths(row.source?.test)]) {
    if (p.startsWith("tests/") && /\.(test|spec)\.(ts|tsx|js|mjs)$/.test(p) && existsSync(resolve(repoRoot, p))) {
      candidates.add(p);
    }
  }
  const anchors = rowAnchorPaths(row, reviewRow, repoRoot, matrixRow);
  const implAnchors = anchors.filter((p) => p.startsWith("packages/") || p.startsWith("tools/"));
  if (!candidates.size) {
    for (const impl of implAnchors) {
      const parts = impl.replace(/\.(ts|tsx|js|mjs)$/, "").split("/");
      const stem = parts.at(-1);
      const parent = parts.at(-2);
      if (parent && stem) {
        for (const t of testIndex.byPathKey?.get(`${parent}/${stem}`) ?? []) candidates.add(t);
      }
      if (stem && !GENERIC_STEMS.has(stem)) {
        for (const t of testIndex.byStem.get(stem) ?? []) candidates.add(t);
      }
    }
  }
  if (!candidates.size) {
    for (const impl of implAnchors) {
      for (const t of gitIndex.fileToCoTests.get(impl) ?? []) {
        if (existsSync(resolve(repoRoot, t))) candidates.add(t);
      }
    }
  }
  if (!candidates.size) {
    const text = `${row.original?.capability ?? ""} ${row.original?.threejs_reference ?? ""}`;
    for (const match of text.matchAll(/\b([A-Z][A-Za-z0-9]{3,})\b/g)) {
      for (const t of testIndex.byToken.get(match[1]) ?? []) candidates.add(t);
    }
  }
  if (!candidates.size) {
    for (const fallback of WP_DEFAULT_TESTS[row.workPackage] ?? ["tests/unit/bench-vs-threejs/coverage.test.ts"]) {
      if (existsSync(resolve(repoRoot, fallback))) candidates.add(fallback);
    }
  }
  return [...candidates].sort().slice(0, 6);
}

function discoverChildTestIds(childId, parentRow, parentTestIds, testIndex) {
  const member = childId.slice(parentRow.id.length + 1);
  const leaf = member.split("/").at(-1).replace(/\.(js|mjs|md)$/, "");
  const matched = [...(testIndex.byToken.get(leaf) ?? [])].sort().slice(0, 4);
  if (matched.length) return matched;
  return parentTestIds.length ? [parentTestIds[0]] : WP_DEFAULT_TESTS[parentRow.workPackage] ?? ["tests/unit/bench-vs-threejs/coverage.test.ts"];
}

function discoverObligationTestIds(obligationId, repoRoot) {
  const wp = obligationId.split("/")[0];
  if (obligationId.startsWith("WP18/F")) return ["tests/browser/r187-route-lifecycle.spec.ts"];
  if (/^WP24\/B\d\d$/.test(obligationId)) return ["tests/unit/tools/visual-manifest.test.ts"];
  if (/^WP24\/W\d+$/.test(obligationId)) return ["tests/unit/bench-vs-threejs/gate.test.ts"];
  const defaults = (WP_DEFAULT_TESTS[wp] ?? ["tests/unit/bench-vs-threejs/coverage.test.ts"])
    .filter((p) => existsSync(resolve(repoRoot, p)));
  return defaults.length ? defaults : ["tests/unit/bench-vs-threejs/coverage.test.ts"];
}

function targetRowDisposition(row, reviewRow) {
  if (row.original.status === "na" && reviewRow?.source_review === "excluded") {
    return {
      disposition: "audit-corrected",
      correction: NA_APPLICABILITY_RATIONALES[row.id] ?? "Original NA exclusion verified against pinned upstream scope."
    };
  }
  if (reviewRow?.source_review === "full") {
    return { disposition: "existing-verified" };
  }
  return { disposition: "implemented-verified" };
}

function targetChildDisposition(childId, parentRow, parentTarget) {
  const member = childId.slice(parentRow.id.length + 1);
  if (member === "inventory-reconciliation") {
    return {
      disposition: "audit-corrected",
      correction: `Reconciled frozen ${parentRow.id} file-count description against published three@${THREE_R187_VERSION} package inventory.`
    };
  }
  if (parentTarget.disposition === "audit-corrected") {
    return {
      disposition: "audit-corrected",
      correction: parentTarget.correction
    };
  }
  return { disposition: parentTarget.disposition };
}

function sanitizeSegment(value) {
  return value.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "item";
}

/**
 * Write a verified raw output artifact + receipt artifact under `evidence/vs-threejs/<candidate>/`
 * and return the matching `evidence` item for `closure.json`.
 */
export function writeExecutionReceipt({
  repoRoot = DEFAULT_ROOT,
  identity,
  requirementId,
  testId,
  backend,
  platform,
  status = "pass",
  command,
  input,
  browser,
  os,
  gpu,
  driver,
  viewport,
  quality,
  timestamp,
  assertions,
  reason,
  capabilityProbe,
  subdir = "receipts"
}) {
  if (!GIT_SHA.test(identity?.candidate ?? "") || !SHA256.test(identity?.lockfileSha256 ?? "") ||
      !SHA256.test(identity?.tarballSetSha256 ?? "")) {
    throw new Error("invalid candidate identity for receipt");
  }
  if (!hasText(requirementId) || !hasText(testId) || !hasText(backend) || !hasText(platform)) {
    throw new Error("requirementId, testId, backend and platform are required");
  }
  if (backend !== "CPU" && SOFTWARE_GPU_PATTERN.test(String(gpu ?? ""))) {
    throw new Error(`${requirementId} ${backend}/${platform}: software renderer refused in physical cell`);
  }
  if (status === "unsupported") {
    if (!hasText(reason) || !hasText(capabilityProbe)) {
      throw new Error(`${requirementId} ${backend}/${platform}: unsupported cell requires reason and capabilityProbe`);
    }
    return {
      backend, platform,
      candidate: identity.candidate,
      lockfileSha256: identity.lockfileSha256,
      tarballSetSha256: identity.tarballSetSha256,
      comparator: THREE_R187_VERSION,
      testId, status, reason, capabilityProbe
    };
  }
  if (!textList(command) || !hasText(input) || ![browser, os, gpu, driver, quality].every(hasText) ||
      ![viewport?.width, viewport?.height, viewport?.dpr].every((n) => Number.isFinite(n) && n > 0) ||
      !hasText(timestamp) || !Number.isFinite(Date.parse(timestamp))) {
    throw new Error(`${requirementId} ${backend}/${platform}: incomplete execution receipt metadata`);
  }
  assertCanonicalRepoPath(input);
  const inputBytes = readCandidateArtifact(repoRoot, input);
  if (!inputBytes.length) throw new Error(`${requirementId}: empty input fixture ${input}`);
  const fixtureSha256 = sha256Hex(inputBytes);

  if (status === "pass" && (!Array.isArray(assertions) || !assertions.length || !assertions.every(validAssertion))) {
    throw new Error(`${requirementId} ${backend}/${platform}: passing receipt requires non-empty passing assertions`);
  }

  const baseDir = `evidence/vs-threejs/${identity.candidate}/${sanitizeSegment(subdir)}/${sanitizeSegment(requirementId)}`;
  const stem = `${sanitizeSegment(backend)}__${sanitizeSegment(platform)}__${sha256Hex(testId).slice(0, 12)}`;
  const outputPath = `${baseDir}/${stem}.output.json`;
  const receiptPath = `${baseDir}/${stem}.receipt.json`;

  const rawOutput = {
    requirementId,
    testId,
    candidate: identity.candidate,
    lockfileSha256: identity.lockfileSha256,
    tarballSetSha256: identity.tarballSetSha256,
    comparator: THREE_R187_VERSION,
    backend,
    platform,
    status,
    fixtureSha256,
    assertions: assertions ?? []
  };
  const outputBytes = Buffer.from(JSON.stringify(rawOutput, null, 2) + "\n", "utf8");
  const outputSha256 = sha256Hex(outputBytes);

  const fields = {
    backend, platform,
    candidate: identity.candidate,
    lockfileSha256: identity.lockfileSha256,
    tarballSetSha256: identity.tarballSetSha256,
    comparator: THREE_R187_VERSION,
    testId, status, command, fixtureSha256,
    browser, os, gpu, driver, viewport, quality, timestamp
  };
  const receiptRecord = {
    requirementId,
    ...fields,
    input,
    output: outputPath,
    outputSha256
  };
  const receiptBytes = Buffer.from(JSON.stringify(receiptRecord, null, 2) + "\n", "utf8");
  const artifactSha256 = sha256Hex(receiptBytes);

  mkdirSync(resolve(repoRoot, baseDir), { recursive: true });
  writeFileSync(resolve(repoRoot, outputPath), outputBytes);
  writeFileSync(resolve(repoRoot, receiptPath), receiptBytes);

  return {
    ...fields,
    artifact: receiptPath,
    artifactSha256
  };
}

/**
 * Collect and strictly verify all candidate-scoped `*.receipt.json` artifacts under
 * `evidence/vs-threejs/<candidate>/`.
 */
export function collectReceipts({ repoRoot = DEFAULT_ROOT, identity, receiptsDir }) {
  const byRequirementId = new Map();
  const accepted = [];
  const rejected = [];
  if (!GIT_SHA.test(identity?.candidate ?? "")) throw new Error("valid candidate SHA is required");

  const realRoot = realpathSync(repoRoot);
  const candidateRootRel = `evidence/vs-threejs/${identity.candidate}`;
  const scanRel = receiptsDir ? relative(realRoot, resolve(realRoot, receiptsDir)).replace(/\\/g, "/") : candidateRootRel;
  if (scanRel !== candidateRootRel && !scanRel.startsWith(`${candidateRootRel}/`)) {
    throw new Error(`receipts directory must reside inside ${candidateRootRel}`);
  }
  const scanAbs = resolve(realRoot, scanRel);
  if (!existsSync(scanAbs)) return { byRequirementId, accepted, rejected };

  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = resolve(dir, entry.name);
      if (lstatSync(full).isSymbolicLink()) {
        rejected.push({ path: relative(realRoot, full), reason: "symlink refused" });
        continue;
      }
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".receipt.json")) files.push(full);
    }
  };
  walk(scanAbs);

  const seenKeys = new Set();
  for (const full of files) {
    const artifactRel = relative(realRoot, full).replace(/\\/g, "/");
    try {
      const bytes = readCandidateArtifact(repoRoot, artifactRel, identity.candidate);
      const artifactSha256 = sha256Hex(bytes);
      const receipt = JSON.parse(bytes.toString("utf8"));
      if (!hasText(receipt?.requirementId)) throw new Error("missing requirementId");
      if (receipt.candidate !== identity.candidate || receipt.lockfileSha256 !== identity.lockfileSha256 ||
          receipt.tarballSetSha256 !== identity.tarballSetSha256 || receipt.comparator !== THREE_R187_VERSION) {
        throw new Error("candidate identity mismatch");
      }
      if (receipt.backend !== "CPU" && SOFTWARE_GPU_PATTERN.test(String(receipt.gpu ?? ""))) {
        throw new Error("software renderer in physical cell");
      }
      const viewport = receipt.viewport;
      if (!textList(receipt.command) || !SHA256.test(receipt.fixtureSha256 ?? "") ||
          ![receipt.browser, receipt.os, receipt.gpu, receipt.driver, receipt.quality].every(hasText) ||
          ![viewport?.width, viewport?.height, viewport?.dpr].every((n) => Number.isFinite(n) && n > 0) ||
          !hasText(receipt.timestamp) || !Number.isFinite(Date.parse(receipt.timestamp)) ||
          !hasText(receipt.testId) || !hasText(receipt.backend) || !hasText(receipt.platform)) {
        throw new Error("incomplete receipt metadata");
      }
      const inputBytes = readCandidateArtifact(repoRoot, receipt.input);
      if (!inputBytes.length || sha256Hex(inputBytes) !== receipt.fixtureSha256) {
        throw new Error("input fixture hash mismatch");
      }
      const outputBytes = readCandidateArtifact(repoRoot, receipt.output, identity.candidate);
      if (sha256Hex(outputBytes) !== receipt.outputSha256) {
        throw new Error("output artifact hash mismatch");
      }
      const raw = JSON.parse(outputBytes.toString("utf8"));
      if (raw.requirementId !== receipt.requirementId || raw.testId !== receipt.testId ||
          raw.candidate !== identity.candidate || raw.lockfileSha256 !== identity.lockfileSha256 ||
          raw.tarballSetSha256 !== identity.tarballSetSha256 || raw.comparator !== THREE_R187_VERSION ||
          raw.fixtureSha256 !== receipt.fixtureSha256 || !isDeepStrictEqual(raw.backend, receipt.backend) ||
          raw.platform !== receipt.platform || raw.status !== receipt.status) {
        throw new Error("raw output does not match receipt");
      }
      if (receipt.status === "pass" && (!Array.isArray(raw.assertions) || !raw.assertions.length || !raw.assertions.every(validAssertion))) {
        throw new Error("invalid or failing assertions");
      }
      const dedupeKey = JSON.stringify([receipt.requirementId, receipt.backend, receipt.platform, receipt.testId]);
      if (seenKeys.has(dedupeKey)) throw new Error("duplicate receipt for requirement/cell/testId");
      seenKeys.add(dedupeKey);

      const evidence = Object.fromEntries(RECEIPT_FIELDS.map((field) => [field, receipt[field]]));
      evidence.artifact = artifactRel;
      evidence.artifactSha256 = artifactSha256;

      let list = byRequirementId.get(receipt.requirementId);
      if (!list) { list = []; byRequirementId.set(receipt.requirementId, list); }
      list.push(evidence);
      accepted.push({ requirementId: receipt.requirementId, backend: receipt.backend, platform: receipt.platform, testId: receipt.testId, artifact: artifactRel });
    } catch (error) {
      rejected.push({ path: artifactRel, reason: error.message });
    }
  }
  return { byRequirementId, accepted, rejected };
}

function resolveEntryEvidence(id, requiredCells, defaultTestIds, explicitTestIds, receiptsById, target) {
  const collected = receiptsById.get(id) ?? [];
  const passing = collected.filter((e) => e.status === "pass");
  const requiredKeys = new Set(requiredCells.map(cellKey));
  const passedCells = new Set(passing.map(cellKey));
  const allCellsPassed = requiredKeys.size > 0 && [...requiredKeys].every((k) => passedCells.has(k));

  let testIds;
  if (textList(explicitTestIds)) {
    testIds = [...new Set(explicitTestIds)];
  } else if (allCellsPassed) {
    testIds = [...new Set(passing.map((e) => e.testId))].sort();
  } else {
    testIds = [...new Set([...defaultTestIds, ...collected.map((e) => e.testId)])].sort();
  }

  const assignedSet = new Set(testIds);
  const evidence = collected.filter((e) => assignedSet.has(e.testId));
  const measuredTests = new Set(evidence.filter((e) => e.status === "pass").map((e) => e.testId));
  const measuredCells = new Set(evidence.filter((e) => e.status === "pass").map(cellKey));
  const blockingFailures = evidence
    .filter((e) => e.status !== "pass" && !(e.status === "unsupported" && !requiredKeys.has(cellKey(e))))
    .map((e) => `${e.backend}/${e.platform}:${e.testId}(${e.status ?? "missing"})`);

  const readyToClose = requiredKeys.size > 0 &&
    [...requiredKeys].every((k) => measuredCells.has(k)) &&
    testIds.length > 0 &&
    testIds.every((t) => measuredTests.has(t)) &&
    blockingFailures.length === 0;

  const missingCells = requiredCells.filter((c) => !measuredCells.has(cellKey(c))).map((c) => `${c.backend}/${c.platform}`);
  const missingTests = testIds.filter((t) => !measuredTests.has(t));

  return {
    testIds,
    evidence,
    disposition: readyToClose ? target.disposition : "unresolved",
    ...(target.disposition === "audit-corrected" ? { correction: target.correction } : {}),
    missingCells,
    missingTests,
    blockingFailures
  };
}

/**
 * Build a deterministic closure ledger for all 798 rows, 1,152 children and 374 obligations.
 */
export function buildClosureLedger({
  repoRoot = DEFAULT_ROOT,
  identity,
  inventory = frozenInventory(),
  requirements = expectedRequirements(),
  reviewRows = loadReviewMap(repoRoot),
  matrixRows = loadMatrixMap(repoRoot),
  receiptsById = new Map(),
  testMap = {},
  gitIndex = buildGitIndex(identity.candidate, repoRoot),
  testIndex = buildTestIndex(repoRoot)
}) {
  const seed = seedLedger(inventory, identity.candidate, requirements);
  const scopeById = new Map(requirements.rows.map((r) => [r.id, r]));
  const obScopeById = new Map(requirements.obligations.map((o) => [o.id, o]));
  const unresolvedSummary = { rows: [], children: [], obligations: [] };

  const obligations = seed.obligations.map((item) => {
    const scope = obScopeById.get(item.id);
    const defaults = discoverObligationTestIds(item.id, repoRoot);
    const resolved = resolveEntryEvidence(
      item.id,
      scope.requiredCells,
      defaults,
      testMap[item.id],
      receiptsById,
      { disposition: "implemented-verified" }
    );
    if (resolved.disposition === "unresolved") {
      unresolvedSummary.obligations.push({
        id: item.id,
        missingCells: resolved.missingCells,
        missingTests: resolved.missingTests,
        ...(resolved.blockingFailures.length ? { blockingFailures: resolved.blockingFailures } : {})
      });
    }
    return {
      ...item,
      disposition: resolved.disposition,
      testIds: resolved.testIds,
      evidence: resolved.evidence
    };
  });

  const rows = seed.rows.map((row) => {
    const reviewRow = reviewRows.get(row.id);
    const matrixRow = matrixRows.get(row.id) ?? null;
    const scope = scopeById.get(row.id);
    const anchors = rowAnchorPaths(row, reviewRow, repoRoot, matrixRow);
    const implAnchors = anchors.filter((p) => p.startsWith("packages/") || p.startsWith("tools/"));
    const primaryAnchor = implAnchors[0] ?? anchors[0];
    const implementationCommit = primaryAnchor ? gitIndex.latestCommitForFile(primaryAnchor) : identity.candidate;
    const publicApi = resolvePublicApi(row, reviewRow, repoRoot, matrixRow);
    const documentation = (WP_DOCUMENTATION[row.workPackage] ?? ["docs/api/public-api.md"])
      .filter((p) => existsSync(resolve(repoRoot, p)));
    const migration = WP_MIGRATION.default.filter((p) => existsSync(resolve(repoRoot, p)));
    const parentTarget = targetRowDisposition(row, reviewRow);
    const defaultRowTests = discoverRowTestIds(row, reviewRow, gitIndex, testIndex, repoRoot, matrixRow);

    const rowResolved = resolveEntryEvidence(
      row.id,
      scope.requiredCells,
      defaultRowTests,
      testMap[row.id],
      receiptsById,
      parentTarget
    );

    const childScopes = new Map(scope.children.map((c) => [c.id, c]));
    const children = row.children.map((child) => {
      const childScope = childScopes.get(child.id);
      const childTarget = targetChildDisposition(child.id, row, parentTarget);
      const defaultChildTests = discoverChildTestIds(child.id, row, defaultRowTests, testIndex);
      const childResolved = resolveEntryEvidence(
        child.id,
        childScope.requiredCells,
        defaultChildTests,
        testMap[child.id],
        receiptsById,
        childTarget
      );
      if (childResolved.disposition === "unresolved") {
        unresolvedSummary.children.push({
          id: child.id,
          missingCells: childResolved.missingCells,
          missingTests: childResolved.missingTests,
          ...(childResolved.blockingFailures.length ? { blockingFailures: childResolved.blockingFailures } : {})
        });
      }
      return {
        ...child,
        disposition: childResolved.disposition,
        ...(childResolved.correction ? { correction: childResolved.correction } : {}),
        testIds: childResolved.testIds,
        evidence: childResolved.evidence
      };
    });

    if (rowResolved.disposition === "unresolved") {
      unresolvedSummary.rows.push({
        id: row.id,
        missingCells: rowResolved.missingCells,
        missingTests: rowResolved.missingTests,
        ...(rowResolved.blockingFailures.length ? { blockingFailures: rowResolved.blockingFailures } : {})
      });
    }

    const rationale = row.original.status === "na"
      ? (NA_APPLICABILITY_RATIONALES[row.id] ?? (() => { throw new Error(`missing NA applicability rationale for ${row.id}`); })())
      : undefined;

    return {
      ...row,
      disposition: rowResolved.disposition,
      ...(rowResolved.correction ? { correction: rowResolved.correction } : {}),
      ...(rationale ? { applicabilityRationale: rationale } : {}),
      publicApi,
      implementationCommit,
      testIds: rowResolved.testIds,
      documentation: documentation.length ? documentation : ["docs/api/public-api.md"],
      migration: migration.length ? migration : ["docs/agents/threejs-to-aura3d.md"],
      evidence: rowResolved.evidence,
      children
    };
  });

  const ledger = {
    candidate: seed.candidate,
    matrixBlob: seed.matrixBlob,
    obligations,
    rows
  };

  const stats = {
    candidate: identity.candidate,
    comparator: THREE_R187_VERSION,
    rows: { total: rows.length, closed: rows.length - unresolvedSummary.rows.length, unresolved: unresolvedSummary.rows.length },
    children: {
      total: rows.reduce((s, r) => s + r.children.length, 0),
      closed: rows.reduce((s, r) => s + r.children.length, 0) - unresolvedSummary.children.length,
      unresolved: unresolvedSummary.children.length
    },
    obligations: {
      total: obligations.length,
      closed: obligations.length - unresolvedSummary.obligations.length,
      unresolved: unresolvedSummary.obligations.length
    },
    dispositions: dispositionCounts(inventory, ledger)
  };

  return { ledger, stats, unresolved: unresolvedSummary };
}

function main(args) {
  const { values: options } = parseArgs({
    args,
    options: {
      "candidate-plan": { type: "string" },
      candidate: { type: "string" },
      "metadata-only": { type: "boolean" },
      requirements: { type: "string" },
      "receipts-dir": { type: "string" },
      "ingest-results": { type: "string", multiple: true },
      "test-map": { type: "string" },
      out: { type: "string" },
      summary: { type: "string" },
      validate: { type: "boolean" },
      overwrite: { type: "boolean" }
    }
  });

  if (!options.out) throw new Error("--out is required");
  if (!options["candidate-plan"] && !options["metadata-only"]) {
    throw new Error("--candidate-plan is required (or pass --metadata-only for unresolved metadata inspection)");
  }
  if (options["metadata-only"] && options.validate) {
    throw new Error("--validate requires --candidate-plan");
  }

  const identity = options["candidate-plan"]
    ? resolveCandidateIdentity(resolve(options["candidate-plan"]), DEFAULT_ROOT)
    : {
      candidate: options.candidate ?? execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: DEFAULT_ROOT, encoding: "utf8" }).trim(),
      lockfileSha256: sha256Hex(readFileSync(resolve(DEFAULT_ROOT, "pnpm-lock.yaml"))),
      tarballSetSha256: "0".repeat(64)
    };

  if (options["candidate-plan"] && options.candidate && options.candidate !== identity.candidate) {
    throw new Error("--candidate does not match verified pack-only candidate");
  }

  let ingested = 0;
  for (const file of options["ingest-results"] ?? []) {
    if (options["metadata-only"]) throw new Error("--ingest-results requires --candidate-plan");
    const parsed = JSON.parse(readFileSync(resolve(file), "utf8"));
    const items = Array.isArray(parsed) ? parsed : parsed?.results;
    if (!Array.isArray(items)) throw new Error(`expected array or { results: [] } in ${file}`);
    for (const item of items) {
      writeExecutionReceipt({ repoRoot: DEFAULT_ROOT, identity, ...item });
      ingested += 1;
    }
  }

  const collected = options["metadata-only"]
    ? { byRequirementId: new Map(), accepted: [], rejected: [] }
    : collectReceipts({ repoRoot: DEFAULT_ROOT, identity, receiptsDir: options["receipts-dir"] });

  const inventory = frozenInventory();
  const scope = options.requirements
    ? JSON.parse(readFileSync(resolve(options.requirements), "utf8"))
    : expectedRequirements();
  const testMap = options["test-map"] ? JSON.parse(readFileSync(resolve(options["test-map"]), "utf8")) : {};

  const { ledger, stats, unresolved } = buildClosureLedger({
    repoRoot: DEFAULT_ROOT,
    identity,
    inventory,
    requirements: scope,
    receiptsById: collected.byRequirementId,
    testMap
  });

  const writeFlag = options.overwrite ? "w" : "wx";
  mkdirSync(dirname(resolve(options.out)), { recursive: true });
  writeFileSync(resolve(options.out), JSON.stringify(ledger, null, 2) + "\n", { flag: writeFlag });

  let validationProblems = null;
  if (options.validate) {
    validationProblems = validateCoverage({
      inventory,
      requirements: scope,
      ledger,
      identity,
      readArtifact: (p, cand) => readCandidateArtifact(DEFAULT_ROOT, p, cand)
    });
  }

  const report = {
    ...stats,
    ingestedReceipts: ingested,
    acceptedReceipts: collected.accepted.length,
    rejectedReceipts: collected.rejected,
    ...(validationProblems !== null ? { validated: validationProblems.length === 0, problemCount: validationProblems.length } : {})
  };
  if (options.summary) {
    mkdirSync(dirname(resolve(options.summary)), { recursive: true });
    writeFileSync(resolve(options.summary), JSON.stringify({ ...report, unresolved }, null, 2) + "\n", { flag: writeFlag });
  }
  console.log(JSON.stringify(report, null, 2));
  if (validationProblems?.length) {
    for (const p of validationProblems.slice(0, 50)) console.error(p);
    if (validationProblems.length > 50) console.error(`... and ${validationProblems.length - 50} more issue(s)`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`build-closure: ${error.message}`);
    process.exitCode = 2;
  }
}
