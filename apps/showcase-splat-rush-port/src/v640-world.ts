/**
 * Aura3D 6.4.2 route wrapper for Splat Rush (`showcase-splat-rush-port`).
 * Augments the base arena scene with:
 *  - `prefabs.neonSign` (`"SPLAT"` marquee), `world.flock` (skyway birds), `effects.shockwave`
 *  - `material.slimeGel`: glossy wet paint blobs seated along the outer skyway spill curbs
 *  - `material.soapBubble`: iridescent ink splash orbs bobbing along the arena flanks
 *  - `audio.graph`: procedural MetaSounds paint-splat synth node triggered on combos & splashes
 *  - `text.gpu`: forward-facing 3D arena gantry banner sized & reshaped via `text.gpu` layout metrics
 *  - `shadows.vsm`: 6-level Virtual Shadow Map directional shadow pass & Float64 clipmap snapping
 */
import {
  audio,
  effects,
  group,
  material,
  prefabs,
  primitives,
  shadows,
  text,
  text3D,
  world,
  type AuraApp,
  type AuraRuntimeNodeHandle
} from "@aura3d/engine";
import { COLORS, type SplatRushSim } from "../../../examples/splat-rush-port/sim";
import {
  TITLE_RAIL_SECONDS,
  buildWorld as baseBuildWorld,
  hexLinear,
  type World,
  type WorldOptions,
  type WorldRuntime,
  type WorldView
} from "../../../examples/splat-rush-port/world";
import { mountVsm } from "../../../examples/shared/vsm-node";

export { TITLE_RAIL_SECONDS, hexLinear, type World, type WorldOptions, type WorldRuntime, type WorldView };

const SLIME_BLOB_SPECS = [
  { x: -5.65, z: -13, sx: 1.38, sy: 0.76, sz: 1.32, color: "#ff3399" },
  { x: 5.65, z: -15, sx: 1.42, sy: 0.74, sz: 1.38, color: "#1ce8c6" },
  { x: -5.85, z: -26, sx: 1.48, sy: 0.8, sz: 1.4, color: "#90f527" },
  { x: 5.85, z: -28, sx: 1.36, sy: 0.72, sz: 1.36, color: "#ff5c28" },
  { x: -5.75, z: -39, sx: 1.44, sy: 0.78, sz: 1.34, color: "#38b6ff" },
  { x: 5.75, z: -41, sx: 1.4, sy: 0.74, sz: 1.4, color: "#ff3399" }
] as const;

const SPLASH_ORB_SPECS = [
  { x: -5.9, y: 3.1, z: -12, size: 1.15 },
  { x: 5.9, y: 3.4, z: -16, size: 1.25 },
  { x: -6.1, y: 3.7, z: -24, size: 1.32 },
  { x: 6.1, y: 3.5, z: -27, size: 1.22 },
  { x: -5.95, y: 3.2, z: -36, size: 1.18 },
  { x: 5.95, y: 3.6, z: -40, size: 1.28 }
] as const;

export function buildWorld(options: WorldOptions): World {
  const base = baseBuildWorld(options);
  const scene = base.scene;

  // 1. `"SPLAT"` neon arena marquee (`prefabs.neonSign`) elevated cleanly above the rainbow start arch.
  scene.add(
    prefabs.neonSign({
      id: "splat-v64-marquee",
      name: "splat-v64-marquee",
      text: "SPLAT",
      color: "#ff3399",
      flicker: "steady",
      emissive: 6.2,
      letterHeight: 1.5,
      tubeRadius: 0.055,
      backingFrame: false,
      tubeLight: false,
      seed: 6441
    }).position(0, 9.6, -24)
  );

  // 2. Forward-facing 3D arena gantry banner (`text.gpu` layout & tabular reshape + forward-facing SDF text3D).
  const initialBanner = "SPLAT RUSH ARENA";
  const arenaGpuBanner = text.gpu({
    content: initialBanner,
    backend: "msdf",
    size: 0.88,
    tabular: true,
    align: "center",
    color: "#fff6fc",
    outlineColor: "#ff2d8d",
    outlineWidth: 0.08
  });
  const bannerWidth = Math.max(8.4, arenaGpuBanner.layout.width + 1.4);
  const bannerHeight = Math.max(1.28, arenaGpuBanner.layout.height + 0.42);
  scene.add(
    group(
      "splat-v64-arena-banner",
      [
        primitives.box({
          name: "splat-v64-banner-backing",
          size: [bannerWidth, bannerHeight, 0.18],
          position: [0, 0, -0.14],
          material: material.pbr({
            color: "#151126",
            roughness: 0.34,
            metallic: 0.42,
            emissive: "#281138",
            emissiveIntensity: 0.25
          }),
          castShadow: false,
          receiveShadow: false
        }),
        text3D(arenaGpuBanner.layout.content, {
          name: "splat-v64-banner-text",
          backend: "sdf",
          sdfGlyphAtlas: "shared",
          size: 0.82,
          depth: 0.03,
          letterSpacing: 0.04,
          material: material.emissive({
            color: "#fff6fc",
            emissive: "#ff6ec7",
            emissiveIntensity: 1.25,
            roughness: 0.4
          }),
          castShadow: false,
          receiveShadow: false
        })
          .position(0, 0, 0.02)
          .runtime({ id: "splat-v64-banner-text" })
      ]
    )
      .position(0, 7.55, -24)
      .rotate(0, 0, 0)
  );

  // 3. Glossy wet paint slime blobs (`material.slimeGel`) grounded cleanly along the outer skyway spill curbs.
  const slimeIds: string[] = [];
  for (let i = 0; i < SLIME_BLOB_SPECS.length; i++) {
    const spec = SLIME_BLOB_SPECS[i]!;
    const id = `splat-v64-slime-blob-${i}`;
    slimeIds.push(id);
    const slimeMat = material.slimeGel({
      color: spec.color,
      wobble: 0.34,
      transmission: 0.68,
      ior: 1.38
    });
    scene.add(
      primitives
        .sphere({
          name: id,
          size: 1.0,
          params: { widthSegments: 20, heightSegments: 14 },
          material: slimeMat,
          castShadow: false,
          receiveShadow: true
        })
        .position(spec.x, spec.sy * 0.42, spec.z)
        .scale([spec.sx, spec.sy, spec.sz])
        .runtime({ id })
    );
  }

  // 4. Iridescent ink splash orbs (`material.soapBubble`) bobbing gently outside the skyway lanes.
  const soapOrbMat = material.soapBubble({
    filmThicknessNm: [260, 740],
    swirlSpeed: 1.65,
    filmIor: 1.34,
    baseOpacity: 0.4
  });
  const orbIds: string[] = [];
  for (let i = 0; i < SPLASH_ORB_SPECS.length; i++) {
    const spec = SPLASH_ORB_SPECS[i]!;
    const id = `splat-v64-ink-orb-${i}`;
    orbIds.push(id);
    scene.add(
      primitives
        .sphere({
          name: id,
          size: spec.size,
          params: { widthSegments: 18, heightSegments: 12 },
          material: soapOrbMat,
          castShadow: false,
          receiveShadow: false
        })
        .position(spec.x, spec.y, spec.z)
        .runtime({ id })
    );
  }

  // 5. Soaring cloud-arena sky birds (`world.flock`, 18 graceful birds above the floating skyway).
  scene.add(
    world.flock({
      id: "splat-v64-flock",
      name: "splat-v64-flock",
      preset: "birds",
      count: 18,
      bounds: { min: [-22, 8.5, -56], max: [22, 16.5, -10] },
      minSpeed: 4.5,
      maxSpeed: 8.5,
      seed: 6442
    })
  );

  // 6. Refractive paint-splash shockwave ring (`effects.shockwave`).
  const splashShockwave = effects.shockwave({
    name: "splat-v64-shockwave",
    origin: [0, -500, 0],
    maxRadius: 5.4,
    distortion: 0.38,
    duration: 0.46,
    ringWidth: 0.15,
    chromaticSplit: 0.24,
    tint: "#ff44aa"
  });
  splashShockwave.update(1.0);
  const shockJson = splashShockwave.toJSON();
  const shockMat = shockJson.material?.kind === "custom" && shockJson.material.custom
    ? (() => {
        const swU = splashShockwave.shockwave.getUniforms();
        return {
          ...shockJson.material,
          custom: {
            ...shockJson.material.custom,
            uniforms: {
              ...shockJson.material.custom.uniforms,
              u_shockOrigin: { type: "vec3" as const, value: [...(swU.u_shockOrigin!.value as readonly number[])] },
              u_shockParams: { type: "vec4" as const, value: [...(swU.u_shockParams!.value as readonly number[])] }
            }
          }
        };
      })()
    : shockJson.material;
  scene.add({ ...shockJson, material: shockMat, frustumCulled: false, runtime: { id: "splat-v64-shockwave" } });

  // 7. Procedural paint-splat MetaSounds DSP synth (`audio.graph`).
  const splatSynth = audio.graph({
    sampleRate: 48000,
    outputNodeId: "out",
    nodes: [
      { id: "osc", type: "osc", params: { waveform: "saw", frequency: 240, gain: 0.55 } },
      { id: "splash", type: "noise", params: { color: "pink", gain: 0.48 } },
      { id: "sum", type: "mix", params: { normalize: true } },
      { id: "flt", type: "biquad", params: { filterType: "lowpass", frequency: 1950, q: 2.2 } },
      { id: "env", type: "env", params: { attack: 0.003, decay: 0.14, sustain: 0.04, release: 0.16, gate: false } },
      { id: "rev", type: "fdnReverb", params: { rt60: 0.9, dampingHz: 4200, wet: 0.25 } },
      { id: "out", type: "gain", params: { gain: 0.55 } }
    ],
    edges: [
      { from: "osc", to: "sum" },
      { from: "splash", to: "sum" },
      { from: "sum", to: "flt" },
      { from: "flt", to: "env" },
      { from: "env", to: "rev" },
      { from: "rev", to: "out" }
    ]
  });
  const splatBlockScratch = new Float32Array(128);

  // 8. 6-level Virtual Shadow Maps (`shadows.vsm`).
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades.
    enabled: false,
    name: "splat-v64-vsm",
    sunDirection: [0.32, 0.84, 0.44],
    intensity: 0.54,
    poolProfile: "desktop",
    levels: 6
  });

  return {
    ...base,
    scene,
    bind(app: AuraApp): WorldRuntime {
      const inner = base.bind(app);
      const shockHandle = app.nodes.get("splat-v64-shockwave");
      const bannerTextHandle = app.nodes.get("splat-v64-banner-text");
      const slimeHandles: (AuraRuntimeNodeHandle | undefined)[] = slimeIds.map((id) => app.nodes.get(id));
      const orbHandles: (AuraRuntimeNodeHandle | undefined)[] = orbIds.map((id) => app.nodes.get(id));

      try {
        mountVsm(app, vsm);
      } catch {
        /* route without a node registry */
      }

      let shockActive = false;
      let prevCombo = -1;
      let prevLives = -1;
      let prevMilestone = -1;
      let prevRainbow = false;
      let lastClock = 0;
      let splashBounce = 0;
      let lastBannerText = initialBanner;

      return {
        ...inner,
        update(sim: SplatRushSim, aspect: number, view?: WorldView): void {
          inner.update(sim, aspect, view);

          const nowClock = view?.shown?.elapsed ?? sim.elapsed;
          const dt = Math.max(0, Math.min(0.05, nowClock >= lastClock ? nowClock - lastClock : 1 / 60));
          lastClock = nowClock;

          const o = sim.o;
          const playing = o.phase === "playing";
          const splashEvent =
            playing &&
            prevCombo >= 0 &&
            (o.combo > prevCombo || o.lives < prevLives || o.milestone > prevMilestone || (!prevRainbow && o.isRainbowActive));

          if (splashEvent) {
            const p = view?.shown?.player ?? sim.player;
            const bx = p.x;
            const by = Math.max(0.22, p.y * 0.45);
            const bz = p.z;
            const tintHex = COLORS[o.playerColorIndex] ?? "#ff44aa";
            const [r, g, b] = hexLinear(tintHex);
            splashShockwave.trigger([bx, by, bz]);
            shockActive = true;
            splashBounce = 1.0;

            // Trigger procedural paint-splat synth node (`audio.graph`) scaled by combo energy.
            const pitchHz = 210 + Math.min(12, o.combo) * 32;
            splatSynth.setParam("osc", "frequency", pitchHz);
            splatSynth.setParam("flt", "frequency", 1400 + Math.min(10, o.combo) * 240);
            splatSynth.triggerGate("env", true);
            splatSynth.renderBlock(splatBlockScratch, 128);
            splatSynth.triggerGate("env", false);

            const sw = splashShockwave.shockwave;
            shockHandle?.setPosition(bx, by, bz);
            // Faint: a gate already crosses the view up to 1.9 times a second, so its extras must not add flashes (WCAG 2.3.1).
            shockHandle?.setUniform?.("u_shockTint", [r * 0.3, g * 0.3, b * 0.3]);
            shockHandle?.setUniform?.("u_shockOrigin", [bx, by, bz]);
            shockHandle?.setUniform?.("u_shockParams", [Math.max(0.15, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
          }

          // Dynamically reshape the forward-facing 3D arena banner (`text.gpu`) on streak milestones.
          const nextBanner = o.isRainbowActive
            ? "RAINBOW SURGE"
            : o.combo >= 3
              ? `COMBO x${o.combo}`
              : initialBanner;
          if (nextBanner !== lastBannerText) {
            lastBannerText = nextBanner;
            const reshaped = arenaGpuBanner.reshape(nextBanner);
            bannerTextHandle?.setText?.(reshaped.content);
          }

          prevCombo = o.combo;
          prevLives = o.lives;
          prevMilestone = o.milestone;
          prevRainbow = o.isRainbowActive;

          splashBounce = Math.max(0, splashBounce - dt * 3.2);
          for (let i = 0; i < slimeHandles.length; i++) {
            const h = slimeHandles[i];
            const spec = SLIME_BLOB_SPECS[i]!;
            if (!h) continue;
            const jiggle = Math.sin(nowClock * 4.5 + i * 1.4) * 0.05 + splashBounce * 0.14;
            h.setScale([spec.sx * (1 + jiggle * 0.5), spec.sy * (1 - jiggle * 0.45), spec.sz * (1 + jiggle * 0.5)]);
          }

          for (let i = 0; i < orbHandles.length; i++) {
            const h = orbHandles[i];
            const spec = SPLASH_ORB_SPECS[i]!;
            if (!h) continue;
            const bob = Math.sin(nowClock * 1.85 + i * 1.15) * 0.42;
            const s = 1 + splashBounce * 0.16;
            h.setPosition(spec.x, spec.y + bob, spec.z).setScale([s, s, s]);
          }

          if (shockActive) {
            const progress = splashShockwave.update(dt > 0 ? dt : 1 / 60);
            const sw = splashShockwave.shockwave;
            shockHandle?.setUniform?.("u_shockOrigin", [sw.origin[0], sw.origin[1], sw.origin[2]]);
            shockHandle?.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
            if (progress >= 1) shockActive = false;
          }

          vsm.snapOrigin([0, 2, -16], 0);
        }
      };
    }
  };
}
