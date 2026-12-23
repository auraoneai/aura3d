/**
 * Real-GPU verification route for the world systems that mount through `scene().add(...)`.
 *   ?case=waterfall-volumetric | interactive-grass | procedural-city | osm-city | world-underwater | living-tree
 *        | living-foliage-rustle | lod-octahedral-impostor-near | lod-octahedral-impostor-far | aura-world-terrain-dem
 *        | articulated-prefab | forest-lod-near | forest-lod-mid | forest-lod-far | waterfall | waterfall-volumetric-occluded
 *        | paint-surface | ground-trail-snow | tire-trails | tornado | tornado-near | occluded-rain | default-* (default flags)
 *        | default-terrain | default-grass | default-biome | default-time-of-day | default-scatter
 *        | default-env-outdoor | default-env-room | default-env-space | default-env-underwater
 *          (the default-* cases use no qualityRebuild flags: world/looks lanes are default-on)
 *        | biome-night-city-post | soft-particles | prompt-cinematic-rain | look-backdrop | deferred-world-pos
 *   &appqr=<list> passes `qualityRebuild: { flags: list.split(",") }` to createAuraApp (app options, not the URL flag)
 *   &backend=webgl2|webgpu (default webgl2; no fallback)
 * Sets `data-aura3d-ready="true"` on <body> on the first frame after `app.ready()` and exposes `window.__diag()`.
 * Nothing is fetched at render: OSM and DEM data are built in this file.
 */
import { camera, createAuraApp, lights, lod, looks, material, prefabs, primitives, scene, world } from "@aura3d/engine";
import { encodeDemBin, encodeOsmCityBinary } from "@aura3d/rendering/world";
import { compilePromptPlan, defineAuraAssets, definePromptPlan, effects, environments, group, weather } from "@aura3d/engine";

type Vec3 = [number, number, number];
const q = new URLSearchParams(location.search);
const which = q.get("case") ?? "interactive-grass";
const backend = (q.get("backend") === "webgpu" ? "webgpu" : "webgl2") as "webgl2" | "webgpu";
const w = window as unknown as Record<string, unknown>;
w.__v = { status: "boot", case: which, backend };

const ground = (size: number, color = "#5d6a45", y = 0) =>
  primitives.plane({ name: "ground", size: [size, 1, size], position: [0, y, 0], material: material.pbr({ color, roughness: 0.95 }) });
const sun = (elevationDeg = 40, azimuthDeg = 35, intensity = 3) => lights.sun({ elevationDeg, azimuthDeg, intensity });
const view = (position: Vec3, target: Vec3, fov = 55, far = 4000) => camera.perspective({ position, target, fov, far } as never);

/** Per-frame hooks a case registers (animated actors driving trample / rustle). */
const frameHooks: ((app: unknown, t: number) => void)[] = [];

function moveActor(id: string, path: (t: number) => Vec3) {
  frameHooks.push((app, t) => {
    const handle = (app as { nodes: { get(id: string): { setPosition(x: number, y: number, z: number): unknown } | undefined } }).nodes.get(id);
    const p = path(t);
    handle?.setPosition(p[0], p[1], p[2]);
  });
}

/** A chrome sphere and a rough plinth lit only by the environment (no sun), so the environment's IBL is what shows. */
function envCase(env: unknown) {
  return scene()
    .add(env as never)
    .add(primitives.sphere({ name: "chrome", size: [1.6, 1.6, 1.6], position: [-1.1, 1, 0], material: material.pbr({ color: "#ffffff", metallic: 1, roughness: 0.08 }) }))
    .add(primitives.box({ name: "plinth", size: [1.4, 1.4, 1.4], position: [1.2, 0.7, 0], material: material.pbr({ color: "#c8c8c8", roughness: 0.55 }) }))
    .add(ground(30, "#5a5a5a"))
    .camera(view([0, 2, 6], [0, 0.9, 0], 50));
}

// The GLBs reference `Textures/colormap.png` next to themselves; `public/assets/Textures` ships it beside the built files.
const kenneyTree = () => (defineAuraAssets({
  tree: { type: "model", format: "glb", url: new URL("../../assets/library/environments/nature/kenney-mini-forest-tree.glb", import.meta.url).pathname, hash: "sha256-0075d5059c1ea855fecc1dba3c6262c3a01924c50b971ddde2eb8b0b5a62851a",
    integrity: { version: 1, digest: "sha256-0075d5059c1ea855fecc1dba3c6262c3a01924c50b971ddde2eb8b0b5a62851a", dependencies: { "Textures/colormap.png": "sha256-319f1087d8ed50a8794f9a8179f64671d5595f2365fdf3e47ec2d4eb74dba20f" }, requireDependencies: true } }
} as never) as unknown as { tree: never }).tree;

const cases: Record<string, () => ReturnType<typeof scene>> = {
  "waterfall-volumetric": () => scene()
    .add(world.waterfallVolumetric({ id: "verify-fall", width: 6, height: 12, depth: 2.5 }).position(0, 0, -8))
    .add(primitives.box({ name: "cliff", size: [14, 13, 3], position: [0, 6.5, -11], material: material.pbr({ color: "#4a4640", roughness: 0.9 }) }))
    .add(lights.sun({ elevationDeg: 25, azimuthDeg: 180, intensity: 3 }))
    .add(ground(200, "#2e3a30"))
    .camera(view([0, 5, 10], [0, 5, -7], 50)),

  "interactive-grass": () => {
    // A ball rolls a circle through the meadow; the trail it presses must stay bent behind it.
    moveActor("roller", (t) => [Math.cos(t * 0.8) * 4, 0.4, Math.sin(t * 0.8) * 4]);
    return scene()
      .add(world.interactiveGrass({ id: "verify-grass", count: 60000, radius: 10, wind: 0.6, wildflowers: true, trampleBy: ["roller"], trampleRadius: 0.9 }))
      .add(primitives.sphere({ name: "roller", size: [0.8, 0.8, 0.8], position: [4, 0.4, 0], material: material.pbr({ color: "#c0392b", roughness: 0.5 }) }).runtime({ id: "roller" }))
      .add(sun(45, 30))
      .add(ground(60, "#3c4a28"))
      .camera(view([0, 6, 11], [0, 0, 0], 55));
  },

  "procedural-city": () => scene()
    .add(world.city({ id: "verify-city", seed: 4, size: 120 }))
    .add(sun(38, 40))
    .camera(view([95, 70, 95], [0, 5, 0], 50)),

  "osm-city": () => {
    const bytes = encodeOsmCityBinary({
      buildings: [
        { id: 1, footprint: [[0, 0], [12, 0], [12, 4], [4, 4], [4, 10], [0, 10]], height: 18, archetype: "office" },
        { id: 2, footprint: [[20, 0], [28, 0], [28, 8], [20, 8]], height: 9, pitchedRoof: true, archetype: "residential", interiors: false },
        { id: 3, footprint: [[0, 20], [6, 20], [6, 26], [0, 26]], height: 30, baseElevation: 2, archetype: "tower" }
      ],
      trees: [{ x: 16, z: 14, height: 7, species: "oak" }, { x: 18, z: 18, height: 9, species: "pine" }]
    } as never);
    return scene()
      .add(world.osmCity(bytes, { id: "verify-osm" }))
      .add(sun(40, 35))
      .add(ground(200, "#6d6d66"))
      .camera(view([45, 35, 50], [12, 6, 12], 50));
  },

  "world-underwater": () => scene()
    .add(world.underwater({ id: "verify-reef", waterHeight: 0, kelp: 48, bubbles: 96, plankton: 180, marineLife: { fishBoids: 40, manta: 3 }, seed: 7 }))
    .add(lights.sun({ elevationDeg: 70, azimuthDeg: 20, intensity: 3 }))
    .camera(view([0, -6, 14], [0, -10, 0], 60)),

  "living-tree": () => scene()
    .add(world.livingTree({ id: "verify-living-tree", species: "oak", wind: [6, 1.5] }))
    .add(sun(40, 30))
    .add(ground(80))
    .camera(view([7, 4, 10], [0, 3, 0], 55)),

  "living-foliage-rustle": () => {
    moveActor("brusher", (t) => [Math.sin(t * 1.6) * 2.2, 0.9, 0.2]);
    return scene()
      .add(world.foliageRustle("bush", { id: "verify-rustle", interactors: ["brusher"], bendRadius: 2.4 }))
      .add(primitives.sphere({ name: "brusher", size: [0.5, 0.5, 0.5], position: [2, 0.9, 0.2], material: material.pbr({ color: "#2e86de" }) }).runtime({ id: "brusher" }))
      .add(sun(40, 30))
      .add(ground(40))
      .camera(view([0, 2.5, 6], [0, 1, 0], 55));
  },

  "lod-octahedral-impostor-near": () => scene()
    .add(lod.octahedralImpostor("oak", { views: 64, tileResolution: 32, lodDistance: 25 }))
    .add(sun(40, 30))
    .add(ground(200))
    .camera(view([6, 4, 10], [0, 3, 0], 55)),

  "lod-octahedral-impostor-far": () => scene()
    .add(lod.octahedralImpostor("oak", { views: 64, tileResolution: 32, lodDistance: 25 }))
    .add(sun(40, 30))
    .add(ground(400))
    .camera(view([0, 8, 60], [0, 3, 0], 20)),

  "aura-world-terrain-dem": () => {
    const n = 129;
    const elevations = new Float32Array(n * n);
    for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) {
      const x = c / (n - 1) - 0.5, z = r / (n - 1) - 0.5;
      elevations[r * n + c] = 1200 + 900 * Math.exp(-((x * x + z * z) / 0.04)) + 120 * Math.sin(x * 22) * Math.cos(z * 17) + 260 * Math.max(0, x - z);
    }
    let min = Infinity, max = -Infinity;
    for (const e of elevations) { min = Math.min(min, e); max = Math.max(max, e); }
    const dem = encodeDemBin({ width: n, height: n, elevations, minElevation: min, maxElevation: max, boundsMeters: [4000, 4000], source: "verify" } as never);
    return scene()
      .add(world.terrainDem({ dem, verticalExaggeration: 1.2, autoBiome: "alpine" }) as never)
      .add(sun(30, 120))
      .camera(view([2600, 2200, 2600], [0, 400, 0], 50, 20000));
  },

  "articulated-prefab": () => {
    const mecha = prefabs.articulated({ archetype: "mecha", seed: 3 });
    mecha.setJointAngle("head_yaw", 0.4);
    return scene()
      .add(mecha)
      .add(sun(40, 30))
      .add(ground(60, "#777"))
      .camera(view([6, 4, 8], [0, 2, 0], 50));
  },

  "forest-lod-near": () => scene()
    .add(world.forest({ id: "verify-forest", count: 800, bounds: { min: [-150, -150], max: [150, 150] }, seed: 5 }))
    .add(sun(40, 30))
    .add(ground(1200))
    .camera(view([0, 3, 0], [20, 2, 20], 65)),

  "forest-lod-far": () => scene()
    .add(world.forest({ id: "verify-forest", count: 800, bounds: { min: [-150, -150], max: [150, 150] }, seed: 5 }))
    .add(sun(40, 30))
    .add(ground(1200))
    .camera(view([0, 40, 450], [0, 0, 0], 55)),

  "forest-lod-mid": () => {
    // From the forest edge the view spans 0..300 m: hero, simplified and impostor trees in one frame, switching per tree.
    return scene()
      .add(world.forest({ id: "verify-forest", count: 800, bounds: { min: [-150, -150], max: [150, 150] }, seed: 5 }))
      .add(sun(40, 30))
      .add(ground(1200))
      .camera(view([0, 8, 140], [0, 4, 0], 55));
  },

  // ---- Default flags (audit rows 10/11/34): no qualityRebuild flags anywhere in this route. ----
  "default-terrain": () => scene()
    .add(world.terrain({
      id: "verify-dflt-terrain", size: [256, 256], origin: [-128, 0, -128], heightScale: 56, height: { kind: "procedural", seed: 11 },
      layers: [{ name: "grass-meadow", preset: "grass-meadow" }, { name: "rock-cliff", preset: "rock-cliff" }, { name: "snow", preset: "snow" }]
    } as never))
    .add(sun(35, 40))
    .camera(view([0, 60, 150], [0, 8, 0], 55, 2000)),

  "default-grass": () => scene()
    .add(world.grass({ id: "verify-dflt-grass", heightAt: (x: number, z: number) => 0.4 * Math.sin(x * 0.15) * Math.cos(z * 0.12), bounds: { min: [-30, -30], max: [30, 30] }, tipColor: "#a8d860" } as never))
    .add(ground(120, "#3c4a28", -0.2))
    .add(sun(40, 30))
    .camera(view([0, 3, 12], [0, 0, 0], 55)),

  "default-biome": () => scene()
    .add(world.biome("golden-hour"))
    .add(primitives.box({ name: "plinth", size: [2, 2, 2], position: [0, 1, 0], material: material.pbr({ color: "#b0b4b8", roughness: 0.6 }) }))
    .add(ground(80, "#6b6a5a"))
    .camera(view([5, 3, 8], [0, 1, 0], 50)),

  "default-time-of-day": () => scene()
    .add(world.biome("outdoor-day"))
    .add(world.timeOfDay({ id: "verify-dflt-tod", hour: 17.5, mode: "arc", maxElevationDeg: 55 }))
    .add(primitives.box({ name: "pillar", size: [1, 4, 1], position: [0, 2, 0], material: material.pbr({ color: "#d8d2c4", roughness: 0.7 }) }))
    .add(ground(80, "#6b6a5a"))
    .camera(view([6, 4, 10], [0, 1.5, 0], 50)),

  "default-scatter": () => {
    const plan = world.scatter({
      id: "verify-dflt-scatter", seed: 9,
      surface: { kind: "area", shape: { kind: "polygon", points: [[-25, -25], [25, -25], [25, 25], [-25, 25]] }, y: 0 },
      layers: [{ assets: [{ asset: kenneyTree(), scale: [2.5, 4] }], density: 3, minDistance: 2.5 }]
    } as never);
    return scene()
      .add(plan.node as never)
      .add(ground(120, "#4d5a33"))
      .add(sun(40, 30))
      .camera(view([0, 18, 45], [0, 2, 0], 55));
  },

  "default-env-outdoor": () => envCase(environments.outdoor({ biome: "golden-hour" } as never)),
  "default-env-room": () => envCase(environments.room({ colorTemperatureK: 2700 } as never)),
  "default-env-space": () => envCase(environments.space()),
  "default-env-underwater": () => envCase(environments.underwater()),

  // Generator-only builders made addable (waterfall, paint, ground trail, tire trails, tornado, occluded rain).
  "waterfall": () => scene()
    .add(world.waterfall({ id: "verify-curtain", width: 4, height: 8, flowSpeed: 1.2 }).position(0, 0, -6))
    .add(primitives.box({ name: "cliff", size: [10, 9, 2], position: [0, 4.5, -8.2], material: material.pbr({ color: "#4a4640", roughness: 0.9 }) }))
    // A boulder through the plunge pool: the foam and curtain base must fade softly against it (scene depth).
    .add(primitives.sphere({ name: "boulder", size: [1.6, 1.2, 1.6], position: [0.8, 0.3, -4.4], material: material.pbr({ color: "#5a5650", roughness: 0.85 }) }))
    .add(lights.sun({ elevationDeg: 30, azimuthDeg: 160, intensity: 3 }))
    .add(ground(120, "#2e3a30"))
    .camera(view([0, 4, 6], [0, 3.5, -6], 55)),

  "waterfall-volumetric-occluded": () => scene()
    // A rock half inside the volume box: the march must stop at it and fade over depthSoftFade (no hard cut).
    .add(world.waterfallVolumetric({ id: "verify-fall-rock", width: 6, height: 12, depth: 2.5 }).position(0, 0, -8))
    .add(primitives.box({ name: "cliff", size: [14, 13, 3], position: [0, 6.5, -11], material: material.pbr({ color: "#4a4640", roughness: 0.9 }) }))
    .add(primitives.sphere({ name: "rock", size: [3, 2.4, 3], position: [1.2, 1.2, -6.8], material: material.pbr({ color: "#57524b", roughness: 0.9 }) }))
    .add(lights.sun({ elevationDeg: 35, azimuthDeg: 200, intensity: 3 }))
    .add(ground(200, "#2e3a30"))
    .camera(view([0, 5, 10], [0, 5, -7], 50)),

  "paint-surface": () => {
    moveActor("painter", (t) => [Math.cos(t * 0.9) * 5, 0.4, Math.sin(t * 1.3) * 4]);
    return scene()
      .add(world.paintSurface({ id: "verify-paint", width: 16, depth: 16, resolution: 256, splatBy: [{ node: "painter", team: 1, radius: 0.9 }] }))
      .add(primitives.sphere({ name: "painter", size: [0.8, 0.8, 0.8], position: [5, 0.4, 0], material: material.pbr({ color: "#ff3b7f", roughness: 0.4 }) }).runtime({ id: "painter" }))
      .add(sun(55, 30))
      .add(ground(60, "#606870", -0.01))
      .camera(view([0, 11, 12], [0, 0, 0], 50));
  },

  "ground-trail-snow": () => {
    moveActor("walker", (t) => [Math.cos(t * 0.6) * 5, 0.5, Math.sin(t * 0.6) * 5]);
    moveActor("sled", (t) => [-6 + ((t * 2.5) % 12), 0.2, -2]);
    return scene()
      .add(world.groundTrail({ id: "verify-snow", mode: "snow", span: 32, resolution: 512, trampleBy: ["walker"], rutsBy: ["sled"], footprintRadius: 0.22 }))
      .add(primitives.capsule({ name: "walker", size: [0.5, 1, 0.5], position: [5, 0.5, 0], material: material.pbr({ color: "#2f5d8a" }) }).runtime({ id: "walker" }))
      .add(primitives.box({ name: "sled", size: [0.7, 0.3, 1.4], position: [-6, 0.2, -2], material: material.pbr({ color: "#9b3b2b" }) }).runtime({ id: "sled" }))
      .add(sun(25, 40))
      .camera(view([0, 7, 11], [0, 0, 0], 50));
  },

  "tire-trails": () => {
    // A car drifting around a circle: rear wheels slide sideways (yaw offset), so measured slip lays dark marks.
    const wheelPath = (side: number) => (t: number): Vec3 => {
      const a = t * 0.9;
      return [Math.cos(a) * (6 + side * 0.8), 0.02, Math.sin(a) * (6 + side * 0.8)];
    };
    moveActor("wheel-l", wheelPath(-1));
    moveActor("wheel-r", wheelPath(1));
    return scene()
      .add(effects.tireTrails({ id: "verify-tires", wheels: [{ node: "wheel-l", surface: "tarmac", slip: 0.9 }, { node: "wheel-r", surface: "tarmac", slip: 0.9 }] }))
      .add(primitives.sphere({ name: "wheel-l", size: [0.3, 0.3, 0.3], position: [5.2, 0.02, 0], material: material.pbr({ color: "#111" }) }).runtime({ id: "wheel-l" }))
      .add(primitives.sphere({ name: "wheel-r", size: [0.3, 0.3, 0.3], position: [6.8, 0.02, 0], material: material.pbr({ color: "#111" }) }).runtime({ id: "wheel-r" }))
      .add(sun(50, 30))
      .add(ground(60, "#8a8a85"))
      .camera(view([0, 14, 12], [0, 0, 0], 50));
  },

  "tornado": () => scene()
    .add(effects.tornado({ id: "verify-tornado", position: [0, 0, -40], height: 40, baseRadius: 3, topRadius: 14, debrisCount: 240 }))
    .add(lights.sun({ elevationDeg: 25, azimuthDeg: 120, intensity: 2.5 }))
    .add(ground(400, "#5b5a42"))
    .camera(view([0, 6, 25], [0, 16, -40], 60, 1000)),

  "tornado-near": () => scene()
    // The funnel fills the frame (its cost case), with a barn in the dust: the skirt must fade against the walls.
    .add(effects.tornado({ id: "verify-tornado-near", height: 40, baseRadius: 3, topRadius: 14, debrisCount: 240 }))
    .add(primitives.box({ name: "barn", size: [5, 3.5, 4], position: [6, 1.75, 4], material: material.pbr({ color: "#8a3b2e", roughness: 0.85 }) }))
    .add(lights.sun({ elevationDeg: 25, azimuthDeg: 120, intensity: 2.5 }))
    .add(ground(400, "#5b5a42"))
    .camera(view([0, 5, 34], [0, 16, 0], 65, 1000)),

  "scene-depth-fade": () => scene()
    // material.custom({ sceneDepth: true }): a translucent cyan wall crossing the ground and a box. Its alpha fades to 0
    // within 0.6 m of whatever is behind it (soft intersection), on the default route and under `?a3d-qr=-core`.
    .add(primitives.box({ name: "fade-wall", size: [10, 4, 0.02], position: [0, 1.2, 0], material: material.custom({
      glsl: {
        vertex: "out vec3 vWorld;\nvoid main(){ vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
        fragment: "in vec3 vWorld;\nout vec4 outColor;\nvoid main(){ float f = a3dSoftDepthFade(gl_FragCoord.xy, vWorld, 0.6); outColor = vec4(0.2, 0.85, 1.0, 0.75 * f); }"
      },
      wgsl: {
        vertex: "/* @aura3d-bindings */\nstruct O { @builtin(position) p: vec4<f32>, @location(0) w: vec3<f32> };\n@vertex fn vs_main(@location(0) a: vec3<f32>) -> O { let w = aura.u_modelMatrix * vec4<f32>(a, 1.0); var o: O; o.w = w.xyz; o.p = aura.u_projectionMatrix * aura.u_viewMatrix * w; return o; }",
        fragment: "/* @aura3d-bindings */\n@fragment fn fs_main(@builtin(position) p: vec4<f32>, @location(0) w: vec3<f32>) -> @location(0) vec4<f32> { let f = a3dSoftDepthFade(p.xy, w, 0.6); return vec4<f32>(0.2, 0.85, 1.0, 0.75 * f); }"
      },
      transparent: true,
      depthWrite: false,
      sceneDepth: true
    }) }))
    .add(primitives.box({ name: "fade-box", size: [1.6, 1.6, 1.6], position: [1.5, 0.8, 0], material: material.pbr({ color: "#d08040", roughness: 0.6 }) }))
    .add(lights.sun({ elevationDeg: 40, azimuthDeg: 30, intensity: 1.5 }))
    .add(ground(60, "#4a4f46"))
    .camera(view([0, 2.2, 8], [0, 1, 0], 50)),

  "occluded-rain": () => scene()
    // A roofed shelter: rain must fall around it, never under the roof; splashes on the roof and open ground only.
    .add(weather.rain({ id: "verify-rain", occluded: true, count: 16000, worldExtent: 40, ceilingY: 18, wind: [1.5, 0, 0.3] }))
    .add(primitives.box({ name: "roof", size: [8, 0.3, 6], position: [0, 3.2, 0], material: material.pbr({ color: "#7a5a3a", roughness: 0.8 }) }))
    .add(primitives.box({ name: "post-a", size: [0.3, 3.1, 0.3], position: [-3.7, 1.55, -2.7], material: material.pbr({ color: "#5a4030" }) }))
    .add(primitives.box({ name: "post-b", size: [0.3, 3.1, 0.3], position: [3.7, 1.55, 2.7], material: material.pbr({ color: "#5a4030" }) }))
    .add(primitives.box({ name: "under-floor", size: [7.5, 0.05, 5.5], position: [0, 0.03, 0], material: material.pbr({ color: "#c9c2a8", roughness: 0.9 }) }))
    .add(lights.sun({ elevationDeg: 35, azimuthDeg: 30, intensity: 1.6 }))
    .add(ground(120, "#3a4038"))
    .camera(view([0, 3.5, 13], [0, 2, 0], 55)),

  // world.biome("night-city") applies its post rig (world/biomePost.ts): neon-night preset, +0.8 EV, teal-orange grade,
  // bloom threshold 0.9 / strength 0.12. A neon strip and a grey wall show exposure, grade and bloom.
  "biome-night-city-post": () => scene()
    .add(world.biome("night-city"))
    .add(primitives.box({ name: "wall", size: [8, 3, 0.3], position: [0, 1.5, -2], material: material.pbr({ color: "#9a9a9a", roughness: 0.7 }) }))
    .add(primitives.box({ name: "neon", size: [5, 0.18, 0.1], position: [0, 2.2, -1.8], material: material.emissive({ color: "#ff3fa0", emissive: "#ff3fa0", emissiveIntensity: 6 } as never) }))
    .add(ground(60, "#3a3a40"))
    .camera(view([0, 1.6, 6], [0, 1.4, -2], 50)),

  // Soft particles (softDepth batches) crossing a box and the ground: they fade against the opaque-depth copy on the
  // default route and under `?a3d-qr=-core` (Renderer: vfx feed softDepthRequested -> depth-texture route).
  "soft-particles": () => scene()
    .add(effects.particles({ name: "soft smoke", materialMode: "soft-alpha" as never, particleCount: 600, emitter: "ambient", radius: 2.2, color: "#d8e4f0", position: [0, 0.6, 0] } as never))
    .add(primitives.box({ name: "block", size: [1.4, 1.4, 1.4], position: [0.4, 0.7, 0], material: material.pbr({ color: "#c06a3a", roughness: 0.6 }) }))
    .add(lights.sun({ elevationDeg: 40, azimuthDeg: 30, intensity: 2 }))
    .add(ground(40, "#4a4f46"))
    .camera(view([0, 1.8, 6], [0, 0.8, 0], 50)),

  // The cinematic prompt plan compiled at page load, before any effects lane loads (lean root entry): its rain and
  // wet reflection must be in the scene and draw.
  "prompt-cinematic-rain": () => compilePromptPlan(definePromptPlan({
    sceneType: "cinematic-scene",
    subject: { asset: kenneyTree(), label: "tree hero" },
    style: "rainy neon alley",
    camera: { preset: "cinematic-dolly" },
    lighting: { preset: "neon-practicals" },
    effects: ["rain", "fog", "bloom", "wet-reflection"],
    acceptanceCriteria: ["hero asset visible", "rain visible", "wet floor visible"]
  } as never)).scene as unknown as ReturnType<typeof scene>,

  // A look backdrop with a known colour; `&appqr=-looks` must return the scene clear colour (app flag set, not URL).
  "look-backdrop": () => scene()
    .add(looks.preset("night-city", { background: "#2a0f3a" } as never))
    .add(primitives.box({ name: "subject", size: [1.2, 1.2, 1.2], position: [0, 0.6, 0], material: material.pbr({ color: "#b0b4b8", roughness: 0.5 }) }))
    .camera(view([0, 1.2, 5], [0, 0.6, 0], 40)),

  // Pre-mount handles compose parents: a marker added after ready() at the position read before mount sits on the child.
  "deferred-world-pos": () => scene()
    .add(group("rig", [
      group("arm", [primitives.box({ name: "child", size: [0.6, 0.6, 0.6], position: [1, 0.5, 0], material: material.pbr({ color: "#3a8fd8" }) }).runtime({ id: "child" })],
        { position: [0, 1, 0], rotation: [0, 0, 0.5] })
    ], { position: [-1.5, 0, 0], rotation: [0, 0.8, 0] }).runtime({ id: "rig" }))
    .add(sun(45, 30))
    .add(ground(30, "#5a5a5a"))
    .camera(view([0, 3, 7], [0, 1, 0], 50))
};

const build = cases[which];
const t0 = performance.now();
if (!build) {
  w.__v = { status: "unknown-case", case: which, cases: Object.keys(cases) };
  document.body.setAttribute("data-aura3d-ready", "error");
} else {
  try {
    const outdoor = looks.appOptions("outdoor-day");
    const appqr = q.get("appqr");
    const app = createAuraApp("#app", {
      scene: build(),
      ...outdoor,
      ...(appqr ? { qualityRebuild: { flags: appqr.split(",") } } : {}),
      renderer: { ...(outdoor.renderer ?? {}), backend, allowFallback: false }
    } as never);
    w.__app = app;
    type WorldHandle = { getWorldPosition(): number[] };
    const nodesOf = () => (app as unknown as { nodes: { get(id: string): WorldHandle | undefined; add(node: unknown): unknown } }).nodes;
    // Read before the deferred boot finishes (synchronously after createAuraApp).
    const preMountChild = which === "deferred-world-pos" ? nodesOf().get("child")?.getWorldPosition() : undefined;
    let frames = 0;
    let ready = false;
    (app as unknown as { onFrame(cb: (f: { time: number }) => void): void }).onFrame((f) => {
      frames++;
      for (const hook of frameHooks) hook(app, f.time);
      if (frames === 1) (w.__v as Record<string, unknown>).firstFrameMs = Math.round(performance.now() - t0);
      if (ready && document.body.getAttribute("data-aura3d-ready") !== "true") document.body.setAttribute("data-aura3d-ready", "true");
    });
    void (app as unknown as { ready(): Promise<void> }).ready().then(() => {
      ready = true;
      if (preMountChild) {
        const postMountChild = nodesOf().get("child")?.getWorldPosition();
        nodesOf().add(primitives.sphere({ name: "pre-mount marker", size: [0.75, 0.75, 0.75], position: preMountChild as Vec3, material: material.emissive({ color: "#ffe14a", emissive: "#ffe14a" } as never) }));
        (w.__v as Record<string, unknown>).preMountChild = preMountChild;
        (w.__v as Record<string, unknown>).postMountChild = postMountChild;
      }
      w.__v = { ...(w.__v as object), status: "ready", readyMs: Math.round(performance.now() - t0) };
    }, (e: unknown) => {
      w.__v = { status: "ready-error", error: String((e as Error)?.stack ?? e) };
      document.body.setAttribute("data-aura3d-ready", "error");
    });
    w.__diag = () => {
      const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
      return { case: which, backend: d.backend, errors: d.errors, warnings: d.warnings, drawCalls: d.drawCalls, fps: d.fps, frames,
        renderer: d.renderer ? { backendSelection: d.renderer.backendSelection } : null,
        post: d.post ?? null, exposure: d.exposure ?? null,
        effects: d.effects ? { nodes: d.effects.nodes, pixelBacked: d.effects.pixelBacked } : null,
        background: (app as unknown as { scene?: { background?: unknown } }).scene?.background ?? null };
    };
  } catch (e) {
    w.__v = { status: "throw", error: String((e as Error)?.stack ?? e) };
    document.body.setAttribute("data-aura3d-ready", "error");
  }
}
