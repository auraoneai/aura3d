#!/usr/bin/env node
/**
 * Captures matched high-resolution plates for the aura3d.auraone.ai homepage split-screen hero:
 *   Left:  Three.js r187 (0.187.0) bare default renderer (no EffectComposer, no SSR, no GTAO,
 *          no PCSS, no bloom, no filmic grade, no TAA — exact same scene, camera, lights, HDRI, GLB).
 *   Right: Aura3D WebGPU out-of-the-box default (0 manual `effects.*` calls — GTAO, per-pixel
 *          roughness-aware SSR, PCSS contact-hardening shadows, HDR bloom, ACES filmic grade,
 *          and native WebGPU TAA all ON by default).
 *
 * Strictly isolated under tools/bench-vs-threejs/ (zero Three.js runtime bytes ever enter marketing/).
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..");
const req = createRequire(join(repoRoot, "package.json"));
const { chromium } = req("playwright");
const sharp = req("sharp");
const esbuild = req("esbuild");

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const THREE_VERSION = "0.187.0";
const WIDTH = 1440;
const HEIGHT = 810;

const VISUAL_OUT = "/tmp/aura614-visual/after";
const PREVIEWS_OUT = join(repoRoot, "marketing", "public", "previews");
mkdirSync(VISUAL_OUT, { recursive: true });
mkdirSync(PREVIEWS_OUT, { recursive: true });

const MODEL_PATH = join(repoRoot, "marketing", "public", "models", "ember-courier", "character.glb");
const HDRI_PATH = join(repoRoot, "marketing", "public", "hdri", "studio_small_08_1k.hdr");
if (!existsSync(MODEL_PATH)) throw new Error(`Missing hero GLB: ${MODEL_PATH}`);
if (!existsSync(HDRI_PATH)) throw new Error(`Missing hero HDRI: ${HDRI_PATH}`);

const sha256File = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const sha256Json = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

const MODEL_SHA256 = sha256File(MODEL_PATH);
const HDRI_SHA256 = sha256File(HDRI_PATH);

// Canonical matched scene specification shared identically by Three.js r187 and Aura3D WebGPU.
const CAMERA_SPEC = {
  width: WIDTH,
  height: HEIGHT,
  fov: 40,
  near: 0.09,
  far: 170,
  position: [1.96, 1.38, 3.36],
  target: [-0.08, 0.97, -0.32]
};

const LIGHTS_SPEC = {
  background: "#0b1721",
  hdri: { url: "/assets/studio.hdr", sha256: HDRI_SHA256, intensity: 0.36, rotation: 1.2 },
  hemisphere: { skyColor: "#5b8cc2", groundColor: "#0c141d", intensity: 0.32 },
  key: { position: [-3.0, 5.6, 3.5], target: [0, 1, -2], color: "#b8dcff", intensity: 1.55 },
  rim: { position: [4.2, 3.4, -4.5], target: [0, 1, 0], color: "#ff8c3a", intensity: 2.05 },
  points: [
    { position: [-1.65, 2.65, 2.2], color: "#a8dcff", intensity: 2.4, distance: 6.0 },
    { position: [1.65, 2.2, -0.9], color: "#ff8838", intensity: 2.9, distance: 5.0 }
  ]
};

const MATERIALS_SPEC = {
  floor: { color: "#0b1620", roughness: 0.08, metalness: 0.84, envMapIntensity: 0.5 },
  frame: { color: "#122631", roughness: 0.34, metalness: 0.62 },
  ledge: { color: "#2b434e", roughness: 0.32, metalness: 0.58 },
  black: { color: "#09151d", roughness: 0.36, metalness: 0.62 },
  crane: { color: "#82452e", roughness: 0.42, metalness: 0.48 },
  stripe: { color: "#bd7627", roughness: 0.24, metalness: 0.32 },
  roof: { color: "#1b323b", roughness: 0.44, metalness: 0.52 },
  gateAmber: { color: "#ff6614", emissive: "#ff4800", emissiveIntensity: 3.4, unlitEmissive: true },
  ice: { color: "#7ceaff", emissive: "#7ceaff", emissiveIntensity: 2.6, unlitEmissive: true },
  sodium: { color: "#ffb454", emissive: "#ffb454", emissiveIntensity: 2.8, unlitEmissive: true },
  red: { color: "#ff4428", emissive: "#ff4428", emissiveIntensity: 3.0, unlitEmissive: true },
  distant: { color: "#0d1c27", roughness: 0.92, metalness: 0.06 }
};

// Build exact deterministic geometry list (boxes + cylinders) so Three.js & Aura3D draw identical meshes.
function buildGeometryList() {
  const boxes = [];
  const cylinders = [];
  const box = (mat, x, y, z, w, h, d, roll = 0, yaw = 0, castShadow = false) => {
    boxes.push({ mat, pos: [x, y, z], size: [w, h, d], rot: [0, yaw, roll], castShadow });
  };
  const relays = [-5.8, -14.2, -22.6];

  // Sub-deck base + continuous wet metallic deck strips with crisp expansion seams (lean draw-call count).
  box("black", 0, -0.22, -12, 8.5, 0.36, 44);
  for (const side of [-1, 1]) {
    box("floor", side * 1.06, -0.05, -10, 2.08, 0.1, 34);
    box("frame", side * 3.12, -0.055, -10, 1.96, 0.11, 34);
    box("stripe", side * 2.28, 0.007, -10, 0.064, 0.014, 34);
    box("ledge", side * 4.11, 1.07, -10, 0.09, 0.08, 34);
    box("frame", side * 4.11, 0.46, -10, 0.055, 0.045, 34);
  }
  for (let i = 0; i < 8; i++) {
    const z = 4 - i * 4;
    box("black", 0, 0.001, z, 4.24, 0.004, 0.05);
    for (const side of [-1, 1]) {
      box("black", side * 4.11, 0.52, z, 0.09, 1.13, 0.12);
      box("ice", side * 3.75, 0.017, z - 1.0, 0.12, 0.02, 0.62);
    }
  }

  // Three glowing molten-orange relay signal gates receding down the wet deck.
  for (const [index, z] of relays.entries()) {
    for (const side of [-1, 1]) {
      box("black", side * 1.94, 0.16, z, 0.68, 0.32, 1.03, 0, 0, true);
      box("stripe", side * 1.94, 0.34, z, 0.52, 0.09, 0.88);
      box("frame", side * 1.94, 1.56, z, 0.26, 2.39, 0.41, 0, 0, true);
      box("gateAmber", side * 1.78, 1.55, z, 0.07, 2.12, 0.43);
      box("crane", side * 1.62, 2.95, z, 0.23, 1.0, 0.4, side * 0.71, 0, true);
      box("gateAmber", side * 1.5, 2.94, z + 0.21, 0.09, 0.88, 0.03, side * 0.71);
    }
    box("frame", 0, 3.28, z, 2.78, 0.25, 0.42, 0, 0, true);
    box("gateAmber", 0, 3.28, z + 0.225, 0.14 + index * 0.22, 0.14, 0.035);
    box("stripe", 0, 0.012, z, 3.3, 0.012, 0.12);
  }

  // Dockside refinery silos + red aviation beacons.
  for (let i = 0; i < 6; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * (9.5 + (i * 5) % 8);
    const z = 1 - Math.floor(i / 2) * 8.5;
    const radius = 1.2 + (i % 3) * 0.45;
    const top = 2.4 + (i * 3) % 5.5;
    cylinders.push({ mat: "roof", pos: [x, (top - 6) / 2, z], radius, height: top + 6 });
    box("red", x, top + 0.16, z, 0.12, 0.24, 0.12);
  }

  // Industrial ship-to-shore crane silhouette + distant skyline towers with warm sodium windows.
  for (const [x, z] of [[-17, -9], [16, -18]]) {
    const s = Math.sign(x);
    for (const ox of [-2, 2]) box("crane", x + ox, 3.4, z, 0.38, 13, 0.42, -ox * 0.05);
    box("crane", x, 9.7, z, 5, 0.5, 0.5);
    box("crane", x - s * 3.0, 11.2, z, 9.2, 0.34, 0.6, -s * 0.19);
    box("ice", x - s * 0.78, 10.9, z, 0.08, 0.74, 1.9);
  }
  for (let i = 0; i < 10; i++) {
    const x = (i - 4.5) * 6.8;
    const z = -42 - (i % 3) * 3.5;
    const h = 12 + (i * 7) % 15;
    const w = 3.8 + (i % 3) * 0.8;
    box("distant", x, h / 2 - 5, z, w, h, 3.8);
    if (i % 2 === 0) box("sodium", x - 0.6, h - 7.5, z + 1.95, 0.72, 0.26, 0.05);
    if (i % 3 === 0) box("sodium", x + 0.7, h - 9.8, z + 1.95, 0.62, 0.24, 0.05);
  }

  return { boxes, cylinders };
}

const GEOMETRY_SPEC = buildGeometryList();
const SCENE_SPEC = {
  version: "6.1.4-hero-split-v1",
  heroModel: { url: "/assets/courier.glb", sha256: MODEL_SHA256, scale: 1.92, position: [0, 0, 0], rotation: [0, 0, 0] },
  camera: CAMERA_SPEC,
  lights: LIGHTS_SPEC,
  materials: MATERIALS_SPEC,
  geometryCounts: { boxes: GEOMETRY_SPEC.boxes.length, cylinders: GEOMETRY_SPEC.cylinders.length }
};

const CAMERA_SHA256 = sha256Json(CAMERA_SPEC);
const SCENE_SPEC_SHA256 = sha256Json({ ...SCENE_SPEC, geometry: GEOMETRY_SPEC });

// Resolve isolated Three.js r187 installation (never inside repo node_modules or marketing/).
function ensureThreeR187Dir() {
  const candidates = [
    "/tmp/aura613/wave4-mac/bench-work",
    "/tmp/aura614-hero-three"
  ];
  for (const dir of candidates) {
    const pkgPath = join(dir, "node_modules", "three", "package.json");
    if (existsSync(pkgPath)) {
      const ver = JSON.parse(readFileSync(pkgPath, "utf8")).version;
      if (ver === THREE_VERSION) return dir;
    }
  }
  const work = "/tmp/aura614-hero-three";
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "package.json"), JSON.stringify({
    name: "aura614-hero-three-isolated",
    private: true,
    type: "module",
    dependencies: { three: THREE_VERSION }
  }, null, 2));
  const res = spawnSync("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts"], {
    cwd: work,
    encoding: "utf8"
  });
  if (res.status !== 0) throw new Error(`Failed installing three@${THREE_VERSION}:\n${res.stderr}`);
  return work;
}

const threeDir = ensureThreeR187Dir();
const workDir = mkdtempSync("/tmp/aura614-hero-build-");

try {
  // 1. Build isolated Three.js r187 bare-default bundle.
  const threeEntry = join(workDir, "three-entry.mjs");
  writeFileSync(threeEntry, `
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";

const SPEC = ${JSON.stringify({ ...SCENE_SPEC, geometry: GEOMETRY_SPEC })};

async function run() {
  const canvas = document.getElementById("c");
  // Bare Three.js r187 default renderer: default antialias (false), default NoToneMapping,
  // standard PCFShadowMap, zero EffectComposer / SSR / GTAO / PCSS / bloom / filmic grade / TAA.
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setPixelRatio(1);
  renderer.setSize(SPEC.camera.width, SPEC.camera.height, false);
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SPEC.lights.background);

  const camera = new THREE.PerspectiveCamera(
    SPEC.camera.fov,
    SPEC.camera.width / SPEC.camera.height,
    SPEC.camera.near,
    SPEC.camera.far
  );
  camera.position.set(...SPEC.camera.position);
  camera.lookAt(...SPEC.camera.target);

  const hdr = await new HDRLoader().loadAsync(SPEC.lights.hdri.url);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(hdr).texture;
  scene.environmentIntensity = SPEC.lights.hdri.intensity;
  scene.environmentRotation.y = SPEC.lights.hdri.rotation;
  hdr.dispose();
  pmrem.dispose();

  const hemi = new THREE.HemisphereLight(
    SPEC.lights.hemisphere.skyColor,
    SPEC.lights.hemisphere.groundColor,
    SPEC.lights.hemisphere.intensity
  );
  scene.add(hemi);

  const key = new THREE.DirectionalLight(SPEC.lights.key.color, SPEC.lights.key.intensity);
  key.position.set(...SPEC.lights.key.position);
  key.target.position.set(...SPEC.lights.key.target);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 0.5, far: 45 });
  key.shadow.bias = -0.0005;
  scene.add(key, key.target);

  const rim = new THREE.DirectionalLight(SPEC.lights.rim.color, SPEC.lights.rim.intensity);
  rim.position.set(...SPEC.lights.rim.position);
  rim.target.position.set(...SPEC.lights.rim.target);
  scene.add(rim, rim.target);

  for (const pt of SPEC.lights.points) {
    const p = new THREE.PointLight(pt.color, pt.intensity, pt.distance);
    p.position.set(...pt.position);
    scene.add(p);
  }

  const mats = {};
  for (const [k, m] of Object.entries(SPEC.materials)) {
    if (m.unlitEmissive) {
      mats[k] = new THREE.MeshStandardMaterial({
        color: m.color,
        emissive: m.emissive,
        emissiveIntensity: m.emissiveIntensity,
        roughness: 0.35,
        metalness: 0.0
      });
    } else {
      mats[k] = new THREE.MeshStandardMaterial({
        color: m.color,
        roughness: m.roughness,
        metalness: m.metalness,
        ...(m.envMapIntensity !== undefined ? { envMapIntensity: m.envMapIntensity } : {})
      });
    }
  }

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  for (const b of SPEC.geometry.boxes) {
    const mesh = new THREE.Mesh(boxGeo, mats[b.mat]);
    mesh.position.set(...b.pos);
    mesh.scale.set(...b.size);
    mesh.rotation.set(...b.rot);
    mesh.castShadow = Boolean(b.castShadow);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
  for (const c of SPEC.geometry.cylinders) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(c.radius, c.radius, c.height, 24), mats[c.mat]);
    mesh.position.set(...c.pos);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  const gltf = await new GLTFLoader().loadAsync(SPEC.heroModel.url);
  const hero = gltf.scene;
  hero.scale.setScalar(SPEC.heroModel.scale);
  hero.position.set(...SPEC.heroModel.position);
  hero.rotation.set(...SPEC.heroModel.rotation);
  hero.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });
  scene.add(hero);

  // Seek idle clip at t=0 if present for exact pose parity.
  if (gltf.animations && gltf.animations.length > 0) {
    const idle = gltf.animations.find((a) => /idle/i.test(a.name)) || gltf.animations[0];
    const mixer = new THREE.AnimationMixer(hero);
    mixer.clipAction(idle).play();
    mixer.update(0);
  }

  renderer.render(scene, camera);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  renderer.render(scene, camera);

  const info = renderer.info.render;
  window.__HERO_READY = {
    engine: "three",
    version: THREE.REVISION,
    backend: "webgl2",
    drawCalls: info.calls,
    triangles: info.triangles
  };
}
run().catch((err) => { window.__HERO_ERROR = String(err?.stack || err); console.error(err); });
`);

  const threeBundlePath = join(workDir, "three-bundle.js");
  await esbuild.build({
    entryPoints: [threeEntry],
    bundle: true,
    format: "esm",
    outfile: threeBundlePath,
    nodePaths: [join(threeDir, "node_modules")],
    target: "es2022"
  });

  // 2. Build Aura3D 6.1.4 WebGPU default bundle (ZERO manual effects.* calls!).
  const aliasText = readFileSync(join(repoRoot, "vite.aliases.generated.ts"), "utf8");
  const aliasPairs = [...aliasText.matchAll(/\[\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\]/g)]
    .map((m) => [m[1], resolve(repoRoot, m[2])])
    .sort((a, b) => b[0].length - a[0].length);

  const auraAliasPlugin = {
    name: "aura-workspace-aliases",
    setup(build) {
      build.onResolve({ filter: /^@aura3d\// }, (args) => {
        for (const [key, target] of aliasPairs) {
          if (args.path === key) return { path: target };
        }
        return null;
      });
    }
  };

  const auraEntry = join(workDir, "aura-entry.ts");
  writeFileSync(auraEntry, `
import {
  camera, createAnimationController, createAuraApp, defineAuraAssets, environments, lights, material, model, primitives, scene
} from "@aura3d/engine";

const SPEC = ${JSON.stringify({ ...SCENE_SPEC, geometry: GEOMETRY_SPEC })};

const assets = defineAuraAssets({
  courier: { type: "model", format: "glb", url: SPEC.heroModel.url, hash: "sha256-" + SPEC.heroModel.sha256,
    metadata: { animations: ["idle", "walk", "run", "jump"] } },
  studio: { type: "texture", format: "hdr", url: SPEC.lights.hdri.url, hash: "sha256-" + SPEC.lights.hdri.sha256 }
} as const);

async function run() {
  const canvas = document.getElementById("c") as HTMLCanvasElement;
  canvas.width = SPEC.camera.width;
  canvas.height = SPEC.camera.height;

  const mats: Record<string, ReturnType<typeof material.pbr>> = {};
  for (const [k, m] of Object.entries(SPEC.materials) as [string, any][]) {
    if (m.unlitEmissive) {
      mats[k] = material.emissive({ color: m.color, emissive: m.emissive, emissiveIntensity: m.emissiveIntensity });
    } else {
      mats[k] = material.pbr({
        color: m.color,
        roughness: m.roughness,
        metalness: m.metalness,
        ...(m.envMapIntensity !== undefined ? { envMapIntensity: m.envMapIntensity } : {})
      });
    }
  }

  // ZERO manual effects.* calls — 100% pure Aura3D out-of-the-box WebGPU defaults:
  // GTAO + roughness-aware per-pixel SSR + PCSS contact-hardening shadows + HDR bloom + ACES filmic grade + native WebGPU TAA!
  const s = scene()
    .background(SPEC.lights.background)
    .camera(camera.perspective({
      position: SPEC.camera.position as [number, number, number],
      target: SPEC.camera.target as [number, number, number],
      fov: SPEC.camera.fov,
      near: SPEC.camera.near,
      far: SPEC.camera.far
    }))
    .add(environments.hdri({ name: "studio", texture: assets.studio, background: false, intensity: SPEC.lights.hdri.intensity, rotation: SPEC.lights.hdri.rotation }))
    .add(lights.hemisphere({ skyColor: SPEC.lights.hemisphere.skyColor, groundColor: SPEC.lights.hemisphere.groundColor, intensity: SPEC.lights.hemisphere.intensity }))
    .add(lights.key({
      position: SPEC.lights.key.position as [number, number, number],
      target: SPEC.lights.key.target as [number, number, number],
      color: SPEC.lights.key.color,
      intensity: SPEC.lights.key.intensity
    }))
    .add(lights.directional({
      position: SPEC.lights.rim.position as [number, number, number],
      target: SPEC.lights.rim.target as [number, number, number],
      color: SPEC.lights.rim.color,
      intensity: SPEC.lights.rim.intensity
    }))
    .add(model(assets.courier, { name: "courier", scaleMode: "world", castShadow: true, receiveShadow: true })
      .scale(SPEC.heroModel.scale)
      .runtime({ id: "courier" }));

  for (const [idx, pt] of (SPEC.lights.points as any[]).entries()) {
    s.add(lights.point({ name: "pt-" + idx, position: pt.position, color: pt.color, intensity: pt.intensity, distance: pt.distance }));
  }

  for (const [idx, b] of (SPEC.geometry.boxes as any[]).entries()) {
    s.add(
      primitives.box({ name: "b-" + idx, size: b.size, material: mats[b.mat], castShadow: Boolean(b.castShadow), receiveShadow: true })
        .position(b.pos[0], b.pos[1], b.pos[2])
        .rotate(b.rot[0], b.rot[1], b.rot[2])
    );
  }
  for (const [idx, c] of (SPEC.geometry.cylinders as any[]).entries()) {
    s.add(
      primitives.cylinder({ name: "cyl-" + idx, size: [c.radius * 2, c.height, c.radius * 2], params: { radialSegments: 24 }, material: mats[c.mat], castShadow: false, receiveShadow: true })
        .position(c.pos[0], c.pos[1], c.pos[2])
    );
  }

  const app = createAuraApp(canvas, {
    scene: s,
    renderer: { backend: "webgpu" },
    pixelRatio: 1
  });

  await app.readyStrict({ stage: "first-frame" });
  const courier = app.nodes.require("courier");
  const controller = createAnimationController({
    id: "hero-idle", clipRegistry: assets.courier, requiredClips: ["idle"], suppressRootMotion: true
  });
  controller.bindRuntimeNode(courier, { id: "hero-body", defaultClipId: "idle", applyPose: false });
  controller.play("idle", { loop: true });
  controller.update(0);

  // Let TAA history + HDRI + GLB settle cleanly and measure frame times.
  const dts: number[] = [];
  let last = performance.now();
  await new Promise<void>((resolveReady) => {
    let n = 0;
    function tick(now: number) {
      const dt = now - last;
      last = now;
      if (n >= 15 && dt > 0 && dt < 250) dts.push(dt);
      n++;
      if (n >= 75) { resolveReady(); return; }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });

  dts.sort((a, b) => a - b);
  const diag = app.diagnostics();
  (window as any).__HERO_READY = {
    engine: "aura3d",
    backend: diag.backend,
    drawCalls: diag.drawCalls,
    triangles: diag.triangles ?? 0,
    fps: diag.fps,
    medianMs: Math.round((dts[Math.floor(dts.length / 2)] ?? 0) * 100) / 100,
    p95Ms: Math.round((dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))] ?? 0) * 100) / 100,
    errors: diag.errors,
    visualDefaults: diag.visualDefaults ? {
      effective: diag.visualDefaults.effective,
      antiAlias: diag.visualDefaults.antiAlias,
      ssrMaterialGuides: diag.visualDefaults.ssrMaterialGuides,
      runtimeQualityPolicy: diag.visualDefaults.runtimeQualityPolicy
    } : null
  };
}
run().catch((err) => { (window as any).__HERO_ERROR = String((err as Error)?.stack || err); console.error(err); });
`);

  const auraBundlePath = join(workDir, "aura-bundle.js");
  await esbuild.build({
    entryPoints: [auraEntry],
    bundle: true,
    format: "esm",
    outfile: auraBundlePath,
    plugins: [auraAliasPlugin],
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' }
  });

  // 3. Spin up ephemeral static HTTP server for both pages and shared exact assets.
  const htmlShell = (scriptUrl) => `<!doctype html>
<html><head><meta charset="utf-8"><link rel="icon" href="data:,"><style>
html,body{margin:0;padding:0;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:#0b1721}
canvas{display:block;width:${WIDTH}px;height:${HEIGHT}px}
</style></head><body><canvas id="c" width="${WIDTH}" height="${HEIGHT}"></canvas><script type="module" src="${scriptUrl}"></script></body></html>`;

  const server = createServer((reqHttp, res) => {
    const pathname = (reqHttp.url || "/").split("?")[0];
    if (pathname === "/three.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(htmlShell("/three-bundle.js"));
      return;
    }
    if (pathname === "/aura.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(htmlShell("/aura-bundle.js"));
      return;
    }
    const map = {
      "/three-bundle.js": [threeBundlePath, "application/javascript; charset=utf-8"],
      "/aura-bundle.js": [auraBundlePath, "application/javascript; charset=utf-8"],
      "/assets/courier.glb": [MODEL_PATH, "model/gltf-binary"],
      "/assets/studio.hdr": [HDRI_PATH, "application/octet-stream"]
    };
    const hit = map[pathname];
    if (hit) {
      res.writeHead(200, { "Content-Type": hit[1] });
      res.end(readFileSync(hit[0]));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  async function capturePage(urlPath, outPng) {
    const profileDir = mkdtempSync("/tmp/aura614-hero-prof-");
    const consoleErrors = [];
    const pageErrors = [];
    const httpErrors = [];
    let ctx;
    try {
      ctx = await chromium.launchPersistentContext(profileDir, {
        executablePath: CHROME,
        headless: true,
        viewport: { width: WIDTH, height: HEIGHT },
        deviceScaleFactor: 1,
        args: [
          "--headless=new",
          "--enable-unsafe-webgpu",
          "--ignore-gpu-blocklist",
          "--use-angle=metal"
        ]
      });
      const page = ctx.pages()[0] || await ctx.newPage();
      page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
      page.on("pageerror", (err) => pageErrors.push(String(err.message)));
      page.on("response", (res) => { if (res.status() >= 400) httpErrors.push(`${res.status()} ${res.url()}`); });

      await page.goto(`${origin}${urlPath}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForFunction(() => Boolean(window.__HERO_READY || window.__HERO_ERROR), undefined, { timeout: 45_000 });
      const err = await page.evaluate(() => window.__HERO_ERROR || null);
      if (err) throw new Error(`Hero page ${urlPath} failed: ${err}`);
      const meta = await page.evaluate(() => window.__HERO_READY);
      await page.screenshot({ path: outPng, type: "png" });
      return { meta, consoleErrors, pageErrors, httpErrors };
    } finally {
      if (ctx) await ctx.close().catch(() => {});
      rmSync(profileDir, { recursive: true, force: true });
    }
  }

  const threePng = join(VISUAL_OUT, "hero-split-three-r187.png");
  const auraPng = join(VISUAL_OUT, "hero-split-aura-614.png");
  const splitPng = join(VISUAL_OUT, "hero-split-50-50.png");

  const threeResult = await capturePage("/three.html", threePng);
  const auraResult = await capturePage("/aura.html", auraPng);
  server.close();

  // Build 50/50 split visual check image (left Three.js r187, right Aura3D WebGPU, crisp 2px divider).
  const halfW = Math.floor(WIDTH / 2);
  const leftHalf = await sharp(threePng).extract({ left: 0, top: 0, width: halfW, height: HEIGHT }).toBuffer();
  const rightHalf = await sharp(auraPng).extract({ left: halfW, top: 0, width: WIDTH - halfW, height: HEIGHT }).toBuffer();
  const divider = await sharp({ create: { width: 2, height: HEIGHT, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0.9 } } }).png().toBuffer();
  await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background: { r: 11, g: 23, b: 33, alpha: 1 } } })
    .composite([
      { input: leftHalf, left: 0, top: 0 },
      { input: rightHalf, left: halfW, top: 0 },
      { input: divider, left: halfW - 1, top: 0 }
    ])
    .png()
    .toFile(splitPng);

  // Export compressed WebP plates under marketing/public/previews/ (strictly <= 100 KB for primary poster!).
  async function writeWebpSet(srcPng, prefix) {
    const out = {};
    const specs = [
      ["480w", 480, 270, 82, `${prefix}-480.webp`],
      ["960w", 960, 540, 84, `${prefix}.webp`],
      ["1440w", 1440, 810, 85, `${prefix}@2x.webp`]
    ];
    for (const [key, w, h, q, file] of specs) {
      const dest = join(PREVIEWS_OUT, file);
      await sharp(srcPng).resize(w, h).webp({ quality: q, effort: 6 }).toFile(dest);
      out[key] = { path: `/previews/${file}`, bytes: statSync(dest).size };
    }
    return out;
  }

  const auraPlates = await writeWebpSet(auraPng, "hero-split-aura");
  const threePlates = await writeWebpSet(threePng, "hero-split-three");

  const receipt = {
    generatedAt: new Date().toISOString(),
    threeVersion: THREE_VERSION,
    cameraSha256: CAMERA_SHA256,
    sceneSpecSha256: SCENE_SPEC_SHA256,
    modelSha256: MODEL_SHA256,
    hdriSha256: HDRI_SHA256,
    viewport: { width: WIDTH, height: HEIGHT },
    three: threeResult,
    aura: auraResult,
    plates: { aura: auraPlates, three: threePlates },
    visualCheckPngs: { threePng, auraPng, splitPng }
  };

  const receiptPath = join(VISUAL_OUT, "hero-split-receipt.json");
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt, null, 2));
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
