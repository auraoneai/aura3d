// Statically inspects each live Aura3D game or interactive example's real TypeScript source tree
// to extract truthful, per-route engineering context (module count, key files, detected Aura3D
// engine subsystems, and contextual documentation links) with zero fabricated claims.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const SKIP_DIRS = new Set(["node_modules", "dist", "tests", "assets", "__tests__"]);

const CAPABILITIES = [
  {
    id: "water",
    re: /\bworld\.water\s*\(|sampleBuoyancy\b|setWake\b/,
    name: "Sierra physical water",
    docHref: "/docs/webgpu-water-sky-fire-typescript",
    docTitle: "WebGPU water, sky & fire in TypeScript",
    describe: (title) =>
      `Physical wave spectrum, depth absorption, caustics, and surface reflections via world.water.`,
  },
  {
    id: "sky",
    re: /\bsky\.(?:hillaire|stylised|gradient|dayNight)\s*\(|\bworld\.clouds\s*\(|\beffects\.fire\s*\(/,
    name: "Physical sky & atmosphere",
    docHref: "/docs/webgpu-water-sky-fire-typescript",
    docTitle: "WebGPU water, sky & fire in TypeScript",
    describe: () =>
      `Atmospheric sky scattering and environment lighting.`,
  },
  {
    id: "physics",
    re: /\bphysics\.|\brapier\b|\bcreatePhysicsWorld\b|\bworldAsync\s*\(|\brigidBody\b/,
    name: "Rigid-body physics",
    docHref: "/docs/browser-3d-physics-rapier",
    docTitle: "Browser 3D physics with Rapier",
    describe: () =>
      `Rigid-body collision and contact resolution.`,
  },
  {
    id: "fixedStep",
    re: /\bcreateFixedStepLoop\b|\bfixedStep\b|\bFIXED_DT\b|\bFIXED_STEP\b|\b1\s*\/\s*60\b/,
    name: "Fixed 60 Hz simulation loop",
    docHref: "/docs/browser-3d-game-architecture",
    docTitle: "Browser 3D game architecture",
    describe: () =>
      `Fixed-timestep accumulator independent of 60/120/144 Hz display refresh.`,
  },
  {
    id: "post",
    re: /\blooks\.preset\s*\(|\blooks\.appOptions\s*\(|\beffects\.\w+\s*\(|\bbloom\b|\bgtao\b|\bssao\b/,
    name: "Lighting & post-processing",
    docHref: "/docs/browser-3d-post-processing-effects",
    docTitle: "Browser 3D post-processing effects",
    describe: () =>
      `Declarative look presets, AO, tone mapping, and bloom on WebGPU/WebGL2.`,
  },
  {
    id: "proceduralPbr",
    re: /\bmaterial\.(?:standard|physical|basic|carPaint|damascusSteel|asphalt|marble|bark|ceramicTile|wovenFabric|sandRipples|brick|metal|wood|glass|toon)\s*\(/,
    name: "Procedural PBR materials",
    docHref: "/docs/procedural-pbr-materials-no-textures",
    docTitle: "Procedural PBR materials without textures",
    describe: () =>
      `PBR metalness/roughness shading generated in code without external texture packs.`,
  },
  {
    id: "tsl",
    re: /\bShaderMaterial\b|\bnodeMaterial\b|\bcreateNodeMaterial\b|\bwgsl\b|\bglsl\b|\btsl\b/i,
    name: "Custom dual-backend shaders",
    docHref: "/docs/tsl-node-materials-webgpu-webgl2",
    docTitle: "Write one shader for WebGPU and WebGL2",
    describe: () =>
      `Custom shader passes targeting WebGPU and WebGL2.`,
  },
  {
    id: "instancing",
    re: /\binstances\.\w+|\bInstancedMesh\b|\bdistanceLod\b|\bgeometry\.merge\b/,
    name: "GPU instancing & batching",
    docHref: "/docs/instancing-lod-large-3d-scenes",
    docTitle: "Instancing and LOD for large 3D scenes",
    describe: () =>
      `Instanced meshes and geometry merging for low draw-call counts.`,
  },
  {
    id: "sculpt",
    re: /@aura3d\/engine\/sculpt|\bprimitives\.(?:extrude|lathe|tube|roundedBox|polyhedron)\b|\bsculptOrganic/,
    name: "Procedural TypeScript meshes",
    docHref: "/docs/procedural-3d-modeling-typescript",
    docTitle: "Procedural 3D modeling in TypeScript",
    describe: () =>
      `Multi-part 3D geometry built procedurally in TypeScript.`,
  },
  {
    id: "animation",
    re: /\bcreateHumanoidAnimator\b|\bAnimationController\b|\bsolveTwoBoneIk\b|\btwoBoneIk\b|\bskeleton\b|\bmorphTarget/i,
    name: "Animation & IK",
    docHref: "/docs/browser-3d-character-animation",
    docTitle: "Browser 3D character animation & IK",
    describe: () =>
      `Rigged motion and inverse kinematics synchronized with gameplay state.`,
  },
  {
    id: "audio",
    re: /\bcreateProceduralSfx\b|\bcreateCueBank\b|\bcreateToneLoop\b|\bAudioContext\b|\bwebkitAudioContext\b/,
    name: "Procedural Web Audio",
    docHref: "/docs/procedural-game-audio-web-audio",
    docTitle: "Procedural game audio with Web Audio",
    describe: () =>
      `Synthesized Web Audio sound effects with zero external audio-file downloads.`,
  },
  {
    id: "feel",
    re: /\bgameFeel\b|\bcreateImpactRig\b|\bScreenFx\b|\bhitStop\b|\bscreenShake\b|\bcameraShake\b/,
    name: "Game feel & camera rig",
    docHref: "/docs/game-feel-hit-stop-screen-shake",
    docTitle: "Game feel: hit stop, screen shake & camera rigs",
    describe: () =>
      `Hit stop, camera shake, and damped follow-camera tuning.`,
  },
  {
    id: "typedAssets",
    re: /\bmodel\s*\(\s*assets\.|\bdefineModelAssets\b|aura-assets/,
    name: "Typed GLB assets",
    docHref: "/docs/gltf-glb-asset-pipeline",
    docTitle: "glTF & GLB typed asset pipeline",
    describe: () =>
      `SHA-256 verified glTF/GLB assets imported through a typed manifest.`,
  },
  {
    id: "autoplay",
    re: /\breadAutoplayFlag\b|\bcreateAutoplayHarness\b|\binstallQaHooks\b|\bautoplay\b/,
    name: "Autoplay QA harness",
    docHref: "/docs/test-3d-scenes-in-ci",
    docTitle: "How to test 3D scenes in headless Chrome CI",
    describe: () =>
      `Deterministic ?autoplay=1 replay and headless Chrome QA hooks.`,
  },
  {
    id: "gameKit",
    re: /\bcreateGame\s*\(|\bgame\.(?:platformer|racing|fallingBlocks|fighting|racketSports)\b/,
    name: "Aura3D game kit",
    docHref: "/docs/templates",
    docTitle: "Aura3D starter templates & genre kits",
    describe: () =>
      `Session lifecycle, responsive HUD, keyboard/touch input, and restart state.`,
  },
];

const GENRE_CONTROLS = {
  racing: "Arrow keys or WASD to drive; Space for boost or drift where supported; touch on mobile.",
  sports: "Arrow keys or WASD to move and aim; Space or click/tap to swing or shoot; touch on mobile.",
  action: "WASD or Arrow keys to move; Space or click for attacks and abilities; R to restart.",
  platformer: "WASD or Arrow keys to move; Space to jump or dash; R to restart.",
  arcade: "Keyboard (WASD / Arrows / Space) or mouse and touch directly in the canvas.",
  example: "Drag to orbit, scroll to zoom, and use the scene controls in the viewport.",
};

function walkTs(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walkTs(full, out);
    else if (/\.(?:ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

function classifyModule(relPath) {
  const lower = relPath.toLowerCase();
  if (/physics|sim|collision|ball|car|motion|kinematics/.test(lower)) return "Physics and core simulation step";
  if (/shader|plume|water|sky|haze|vfx|particle|fx|lighting|look|material/.test(lower)) return "Rendering, materials, and visual effects";
  if (/audio|sfx|sound|music/.test(lower)) return "Procedural Web Audio sound cues";
  if (/hud|ui|menu|overlay|touch|input|control/.test(lower)) return "HUD state, player input, and controls";
  if (/ai|bot|autoplay|rival|enemy|qa/.test(lower)) return "AI opponent and automated ?autoplay=1 driver";
  if (/asset|model|mesh|sculpt|world|stage|track|court|arena|level|map/.test(lower)) return "3D world geometry, stage layout, and assets";
  if (/main\.tsx?$/.test(lower)) return "Application entry point, Aura3D lifecycle, and loop wiring";
  return "Gameplay systems and TypeScript scene modules";
}

const cache = new Map();

/**
 * Inspect an app folder under apps/<appFolder> (plus any examples/<ex> it imports)
 * and return deterministic, verified technical metadata for SEO/AEO enrichment.
 */
export function inspectAppTechContext(repoRoot, { appFolder, title, genre = "arcade", featuredSource = "" }) {
  const cacheKey = `${repoRoot}::${appFolder}::${title}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  const appSrcDir = join(repoRoot, "apps", appFolder, "src");
  const files = walkTs(appSrcDir);
  const exampleSlugs = new Set();
  let combined = "";
  let totalLines = 0;

  for (const file of files) {
    const text = readFileSync(file, "utf8");
    combined += "\n" + text;
    totalLines += text.split("\n").length;
    for (const m of text.matchAll(/examples\/([A-Za-z0-9-]+)\//g)) {
      exampleSlugs.add(m[1]);
    }
  }

  const extraFiles = [];
  for (const slug of exampleSlugs) {
    const exFiles = walkTs(join(repoRoot, "examples", slug));
    for (const file of exFiles) {
      const text = readFileSync(file, "utf8");
      combined += "\n" + text;
      totalLines += text.split("\n").length;
      extraFiles.push(file);
    }
  }

  const allFiles = [...files, ...extraFiles];
  const relFiles = allFiles
    .map((f) => relative(repoRoot, f).split(sep).join("/"))
    .sort((a, b) => a.localeCompare(b));

  // Pick up to 6 diverse, high-signal modules (prioritizing featuredSource first).
  const keyModules = [];
  const seenRoles = new Set();
  const addModule = (rel) => {
    if (!rel || keyModules.some((m) => m.path === rel)) return;
    const role = classifyModule(rel);
    keyModules.push({ path: rel, role });
    seenRoles.add(role);
  };
  if (featuredSource && existsSync(join(repoRoot, featuredSource))) addModule(featuredSource);
  for (const rel of relFiles) {
    if (keyModules.length >= 6) break;
    const role = classifyModule(rel);
    if (!seenRoles.has(role)) addModule(rel);
  }
  for (const rel of relFiles) {
    if (keyModules.length >= 6) break;
    addModule(rel);
  }

  // Strictly match capabilities actually present in source.
  const capabilities = CAPABILITIES.filter((cap) => cap.re.test(combined)).map((cap) => ({
    id: cap.id,
    name: cap.name,
    docHref: cap.docHref,
    docTitle: cap.docTitle,
    description: cap.describe(title),
  }));

  // Deduplicate top recommended documentation guides matching detected capabilities.
  const docLinks = [];
  const seenDocs = new Set();
  for (const cap of capabilities) {
    if (seenDocs.has(cap.docHref)) continue;
    seenDocs.add(cap.docHref);
    docLinks.push({ href: cap.docHref, title: cap.docTitle, reason: cap.name });
  }

  const result = {
    appFolder,
    moduleCount: relFiles.length,
    totalLines,
    keyModules,
    capabilities,
    docLinks: docLinks.slice(0, 5),
    controlsSummary: GENRE_CONTROLS[genre] ?? GENRE_CONTROLS.arcade,
  };
  cache.set(cacheKey, result);
  return result;
}
