/**
 * Aura3D 6.4.2 route wrapper for Shadowstep Gauntlet (`showcase-ninja-runner-port`).
 * Augments the base course scene with:
 *  - `world.leaves` (sakura petals), `world.fireflies` (Kuramoto twilight lanterns), `prefabs.neonSign`, `effects.shockwave`
 *  - `animation.motionMatching`: 27-D BVH locomotion matcher (sprint / lane-cut / vault / dash-slash inertialization)
 *  - `effects.bladeSlash`: crisp 3D katana/dash crescent slash ribbons aligned to runner velocity
 *  - `material.dissolve`: smoke-bomb / shadow-decoy ember dissolve silhouette triggered on dash/clone/vault
 *  - `material.wearLayer`: moss & night-rain weathered kawara rooftop tile parapets along the gauntlet flanks
 *  - `shadows.vsm`: 6-level Virtual Shadow Map directional shadow pass & Float64 clipmap origin snapping
 *  - `audio.acoustics`: ray-traced night rooftop wooden-eaves & torii-gate acoustic echo solver
 */
import {
  animation,
  audio,
  effects,
  material,
  prefabs,
  primitives,
  shadows,
  world,
  type AuraApp
} from "@aura3d/engine";
import { groundFrame, laneOffset } from "../../../examples/ninja-runner-port/course";
import type { SimEvent, SimState } from "../../../examples/ninja-runner-port/sim";
import {
  ACTOR_COUNT,
  buildWorld as baseBuildWorld,
  loadActors,
  type ActorAssets,
  type World,
  type WorldOptions,
  type WorldRuntime
} from "../../../examples/ninja-runner-port/world";
import { mountVsm } from "../../../examples/shared/vsm-node";

export { ACTOR_COUNT, loadActors, type ActorAssets, type World, type WorldOptions, type WorldRuntime };

const SHOCKWAVE_EVENTS = new Set([
  "dash",
  "kill",
  "break",
  "ram",
  "windImpact",
  "cloneStrike",
  "deflect",
  "armorBreak",
  "form",
  "unlock"
]);

const SLASH_EVENTS = new Set(["dash", "kill", "break", "deflect", "cloneStrike", "armorBreak", "windImpact"]);
const DECOY_EVENTS = new Set(["dash", "cloneStrike", "form", "vault"]);

const TAG_SPRINT = 1 << 0;
const TAG_VAULT = 1 << 1;
const TAG_DASH = 1 << 2;

const ROOF_PARAPET_COUNT = 8;

/** Builds a deterministic 72-frame 27-D locomotion database covering sprint, lane-cut, vault, and dash-slash strides. */
function buildNinjaMotionDatabase() {
  const frameCount = 72;
  const stride = 27;
  const features = new Float32Array(frameCount * stride);
  const frameTags = new Uint32Array(frameCount);
  const frameClipIndices = new Int32Array(frameCount);
  const frameTimes = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    const clip = i < 32 ? 0 : i < 52 ? 1 : 2;
    const localIdx = clip === 0 ? i : clip === 1 ? i - 32 : i - 52;
    const clipLen = clip === 0 ? 32 : 20;
    const phase = (localIdx / clipLen) * Math.PI * 2;
    const base = i * stride;

    const fwdSpeed = clip === 0 ? 11.5 : clip === 1 ? 13.0 : 18.5;
    const latSpeed = clip === 0 ? Math.sin(phase) * 2.4 : clip === 1 ? Math.cos(phase) * 1.2 : 0;
    const lift = clip === 1 ? Math.sin(phase * 0.5) * 1.45 : 0.12;

    // 0..5: left & right foot positions relative to pelvis
    features[base + 0] = -0.22;
    features[base + 1] = Math.max(0, Math.sin(phase)) * 0.42 + lift * 0.35;
    features[base + 2] = Math.cos(phase) * 0.58;
    features[base + 3] = 0.22;
    features[base + 4] = Math.max(0, -Math.sin(phase)) * 0.42 + lift * 0.35;
    features[base + 5] = -Math.cos(phase) * 0.58;
    // 6..11: foot velocities
    features[base + 6] = latSpeed * 0.25;
    features[base + 7] = Math.cos(phase) * 2.1;
    features[base + 8] = -Math.sin(phase) * 4.2 + fwdSpeed * 0.35;
    features[base + 9] = latSpeed * 0.25;
    features[base + 10] = -Math.cos(phase) * 2.1;
    features[base + 11] = Math.sin(phase) * 4.2 + fwdSpeed * 0.35;
    // 12..14: hip velocity
    features[base + 12] = latSpeed;
    features[base + 13] = clip === 1 ? Math.cos(phase * 0.5) * 3.8 : Math.sin(phase * 2) * 0.4;
    features[base + 14] = fwdSpeed;
    // 15..20: 3 trajectory positions (0.2s, 0.4s, 0.6s)
    const horizons = [0.2, 0.4, 0.6] as const;
    for (let h = 0; h < 3; h++) {
      const t = horizons[h]!;
      features[base + 15 + h * 2] = latSpeed * t;
      features[base + 16 + h * 2] = fwdSpeed * t;
      const yaw = Math.atan2(latSpeed, Math.max(0.5, fwdSpeed));
      features[base + 21 + h * 2] = Math.sin(yaw);
      features[base + 22 + h * 2] = Math.cos(yaw);
    }

    frameTags[i] = clip === 0 ? TAG_SPRINT : clip === 1 ? TAG_VAULT : TAG_DASH;
    frameClipIndices[i] = clip;
    frameTimes[i] = localIdx / 60;
  }

  return {
    features,
    frameCount,
    inputStride: 27 as const,
    sampleRate: 60,
    frameTags,
    frameClipIndices,
    frameTimes,
    boneCount: 6
  };
}

export function buildWorld(options: WorldOptions): World {
  const base = baseBuildWorld(options);
  const scene = base.scene;

  // 1. Swirling cherry-blossom & bamboo leaves (`world.leaves`, lightweight 56 count).
  const leavesNode = {
    ...world.leaves({
      id: "ninja-v64-leaves",
      name: "ninja-v64-leaves",
      preset: "sakura",
      count: 56,
      windTurbulence: 1.4,
      swirlRadius: 15,
      height: 9.5,
      windDirection: [0.85, -0.08, 0.45],
      seed: 6431
    }).toJSON(),
    runtime: { id: "ninja-v64-leaves" }
  };
  scene.add(leavesNode);

  // 2. Kuramoto phase-synchronized twilight lantern fireflies (`world.fireflies`, 52 count).
  const firefliesNode = {
    ...world.fireflies({
      id: "ninja-v64-fireflies",
      name: "ninja-v64-fireflies",
      count: 52,
      color: "#ffd166",
      syncPulse: 1.9,
      area: [20, 6.2, 22],
      baseFrequency: 2.1,
      seed: 6432
    }).toJSON(),
    runtime: { id: "ninja-v64-fireflies" }
  };
  scene.add(firefliesNode);

  // 3. Rooftop dojo neon marquees (`prefabs.neonSign`) facing the runner cleanly above the torii gate.
  const dojoGate = groundFrame(24, 0, 7.1);
  const dojoYaw = dojoGate.heading;
  scene.add(
    prefabs.neonSign({
      id: "ninja-v64-dojo-marquee",
      name: "ninja-v64-dojo-marquee",
      text: "DOJO",
      color: "#ff3d6e",
      flicker: "buzz",
      emissive: 5.8,
      letterHeight: 1.25,
      tubeRadius: 0.046,
      backingFrame: false,
      tubeLight: false,
      seed: 6433
    }).position(dojoGate.x, dojoGate.y, dojoGate.z).rotate(0, dojoYaw, 0)
  );

  const roofSign = groundFrame(96, -7.2, 6.8);
  const roofYaw = roofSign.heading - Math.PI * 0.12;
  scene.add(
    prefabs.neonSign({
      id: "ninja-v64-rooftop-neon",
      name: "ninja-v64-rooftop-neon",
      text: "SHADOW",
      color: "#38f0ff",
      flicker: "steady",
      emissive: 5.4,
      letterHeight: 1.05,
      tubeRadius: 0.04,
      backingFrame: false,
      tubeLight: false,
      seed: 6434
    }).position(roofSign.x, roofSign.y, roofSign.z).rotate(0, roofYaw, 0)
  );

  // 4. Refractive shockwave ring (`effects.shockwave`) on dash-slash impacts.
  const slashShockwave = effects.shockwave({
    name: "ninja-v64-shockwave",
    origin: [0, -500, 0],
    maxRadius: 5.8,
    distortion: 0.42,
    duration: 0.48,
    ringWidth: 0.14,
    chromaticSplit: 0.22,
    tint: "#ff5c8a"
  });
  slashShockwave.update(1.0);
  const shockJson = slashShockwave.toJSON();
  const shockMat = shockJson.material?.kind === "custom" && shockJson.material.custom
    ? (() => {
        const swU = slashShockwave.shockwave.getUniforms();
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
  scene.add({ ...shockJson, material: shockMat, frustumCulled: false, runtime: { id: "ninja-v64-shockwave" } });

  // 5. Crisp 3D katana / dash crescent slash ribbon (`effects.bladeSlash`).
  const dashSlashRibbon = effects.bladeSlash({
    name: "ninja-v64-katana-ribbon",
    arcDeg: 175,
    radius: 1.72,
    width: 0.4,
    segments: 28,
    tiltDeg: 18,
    twistDeg: 14,
    duration: 0.26,
    color: "#4be8ff",
    coreColor: "#f2feff",
    intensity: 2.55,
    progress: 1.0,
    position: [0, -500, 0]
  });
  scene.add(dashSlashRibbon.runtime({ id: "ninja-v64-katana-ribbon" }));

  // 6. Smoke-bomb / shadow-decoy ember dissolve silhouette (`material.dissolve`).
  const decoyDissolveMat = material.dissolve({
    progress: 1.0,
    mode: "noise",
    baseColor: "#1a2234",
    edgeColor: "#4ce6ff",
    edgeWidth: 0.11,
    emberIntensity: 4.6,
    noiseScale: 5.2
  });
  scene.add(
    primitives
      .capsule({
        name: "ninja-v64-shadow-decoy",
        size: [0.68, 1.62, 0.68],
        material: decoyDissolveMat,
        castShadow: false,
        receiveShadow: false
      })
      .position(0, -500, 0)
      .runtime({ id: "ninja-v64-shadow-decoy" })
  );

  // 7. Weathered rooftop kawara tile eaves parapets (`material.wearLayer`) seated flush along the course flanks.
  const kawaraBase = material.pbr({
    color: "#2b3550",
    roughness: 0.56,
    metallic: 0.08
  });
  const mossTileMat = material.wearLayer(kawaraBase, {
    kind: "moss",
    amount: 0.46,
    scale: 3.1,
    color: "#3f5e4d",
    seed: 6435
  });
  const rainTileMat = material.wearLayer(kawaraBase, {
    kind: "water-stain",
    amount: 0.52,
    scale: 2.7,
    color: "#1b2436",
    seed: 6436
  });
  const parapetIds: string[] = [];
  for (let i = 0; i < ROOF_PARAPET_COUNT; i++) {
    const id = `ninja-v64-roof-parapet-${i}`;
    parapetIds.push(id);
    const side = i % 2 === 0 ? -1 : 1;
    const f = groundFrame(12 + i * 26, side * 5.85, 0.24);
    scene.add(
      primitives
        .box({
          name: id,
          size: [1.05, 0.52, 5.4],
          material: i % 2 === 0 ? mossTileMat : rainTileMat,
          castShadow: false,
          receiveShadow: true
        })
        .position(f.x, f.y, f.z)
        .rotate(0, f.heading, 0)
        .runtime({ id })
    );
  }

  // 8. 27-D Motion Matching locomotion controller (`animation.motionMatching`).
  const ninjaMotion = animation.motionMatching("ninja-runner", {
    database: buildNinjaMotionDatabase(),
    boneCount: 6,
    blendMode: "inertialization",
    searchInterval: 0.08,
    halfLife: 0.11,
    velocityHalflife: 0.18,
    rotationHalflife: 0.14
  });

  // 9. 6-level Virtual Shadow Maps (`shadows.vsm`).
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "ninja-v64-vsm",
    sunDirection: [-0.35, 0.72, -0.58],
    intensity: 0.58,
    poolProfile: "desktop",
    levels: 6
  });

  // 10. Ray-traced night rooftop wooden-eaves & torii-gate acoustics (`audio.acoustics`).
  const rooftopAcoustics = audio.acoustics({
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "eaves-left", center: [-6.5, 3.2, -12], normal: [1, 0, 0], widthMeters: 28, heightMeters: 6.4, material: "wood" },
      { id: "eaves-right", center: [6.5, 3.2, -12], normal: [-1, 0, 0], widthMeters: 28, heightMeters: 6.4, material: "wood" },
      { id: "torii-lintel", center: [0, 7.2, -24], normal: [0, -1, 0], widthMeters: 14, heightMeters: 2.2, material: "wood" },
      { id: "rooftop-deck", center: [0, 0, -12], normal: [0, 1, 0], widthMeters: 14, heightMeters: 36, material: "stone" }
    ]
  });
  const rooftopRt60 = rooftopAcoustics.computeEyringRt60({
    volumeM3: 1850,
    surfaces: [
      { areaM2: 460, material: "wood" },
      { areaM2: 340, material: "stone" },
      { areaM2: 420, material: "openAir" }
    ]
  });

  return {
    scene,
    bind(app: AuraApp): WorldRuntime {
      const inner = base.bind(app);
      const leavesHandle = app.nodes.get("ninja-v64-leaves");
      const firefliesHandle = app.nodes.get("ninja-v64-fireflies");
      const shockHandle = app.nodes.get("ninja-v64-shockwave");
      const ribbonHandle = app.nodes.get("ninja-v64-katana-ribbon");
      const decoyHandle = app.nodes.get("ninja-v64-shadow-decoy");
      const parapetHandles = parapetIds.map((id) => app.nodes.get(id));

      ribbonHandle?.setVisible(false);
      decoyHandle?.setVisible(false);
      try {
        mountVsm(app, vsm);
      } catch {
        /* route without a node registry */
      }

      let shockActive = false;
      let ribbonActive = false;
      let ribbonPos: [number, number, number] = [0, -500, 0];
      let ribbonYaw = 0;
      let decoyTimer = -1;
      const decoyDuration = 0.65;
      let prevRunnerX = 0;
      let acousticsClock = 0;
      let lastEchoGain = rooftopRt60.rt60MidSeconds;

      return {
        ...inner,
        update(state: SimState, dt: number, time: number, events: readonly SimEvent[]): void {
          inner.update(state, dt, time, events);
          const safeDt = Math.max(0.001, Math.min(0.05, dt));

          // Anchor sakura leaves & lantern fireflies smoothly ahead of the runner.
          const anchor = groundFrame(state.s + 9, 0, 0);
          leavesHandle?.setPosition(anchor.x, anchor.y, anchor.z);
          firefliesHandle?.setPosition(anchor.x, anchor.y + 0.4, anchor.z);

          // Step 27-D Motion Matching locomotion controller (`animation.motionMatching`).
          const latVel = (state.x - prevRunnerX) / safeDt;
          prevRunnerX = state.x;
          const motionTag = state.dash > 0 ? TAG_DASH : state.y > 0.25 ? TAG_VAULT : TAG_SPRINT;
          const matched = ninjaMotion.update({
            dt: safeDt,
            desiredVelX: Math.max(-10, Math.min(10, latVel)),
            desiredVelZ: Math.max(0, state.speed),
            desiredYaw: anchor.heading,
            filter: { anyOfTags: motionTag }
          });

          // Recycle weathered kawara rooftop parapets smoothly ahead of the runner.
          const parapetSpan = ROOF_PARAPET_COUNT * 26;
          for (let i = 0; i < parapetHandles.length; i++) {
            const ph = parapetHandles[i];
            if (!ph) continue;
            const baseS = 12 + i * 26;
            const wraps = Math.max(0, Math.floor((state.s - 20 - baseS) / parapetSpan) + 1);
            const sPos = baseS + wraps * parapetSpan;
            const side = i % 2 === 0 ? -1 : 1;
            const pf = groundFrame(sPos, side * 5.85, 0.24);
            ph.setPosition(pf.x, pf.y, pf.z).setRotation(0, pf.heading, 0);
          }

          if (!options.reducedMotion) {
            for (const ev of events) {
              const es = typeof ev.s === "number" ? ev.s : state.s;
              const lat = typeof ev.lane === "number" ? ev.lane * laneOffset(es) : state.x;
              const f = groundFrame(es, lat, Math.max(0.4, state.y + 0.85));

              if (SHOCKWAVE_EVENTS.has(ev.type)) {
                slashShockwave.trigger([f.x, f.y, f.z]);
                shockActive = true;
                const sw = slashShockwave.shockwave;
                shockHandle?.setPosition(f.x, f.y, f.z);
                shockHandle?.setUniform?.("u_shockOrigin", [f.x, f.y, f.z]);
                shockHandle?.setUniform?.("u_shockParams", [Math.max(0.15, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
              }

              if (SLASH_EVENTS.has(ev.type)) {
                dashSlashRibbon.trigger();
                ribbonActive = true;
                ribbonPos = [f.x, f.y + 0.35, f.z];
                ribbonYaw = f.heading + Math.max(-0.28, Math.min(0.28, matched.capsule.velX * 0.04));
                ribbonHandle?.setVisible(true);
                ribbonHandle?.setPosition(ribbonPos[0], ribbonPos[1], ribbonPos[2]);
                ribbonHandle?.setRotation(0.22, ribbonYaw, 0);
                ribbonHandle?.setUniform?.("u_progress", 0.02);
              }

              if (DECOY_EVENTS.has(ev.type)) {
                const df = groundFrame(Math.max(0, state.s - 0.8), state.x, Math.max(0.82, state.y + 0.82));
                decoyTimer = 0;
                decoyHandle?.setVisible(true);
                decoyHandle?.setPosition(df.x, df.y, df.z);
                decoyHandle?.setRotation(0, df.heading, 0);
                decoyHandle?.setUniform?.("u_disParams0", [0.02, 0, 0.11, 4.6]);
              }
            }
          }

          if (shockActive) {
            const progress = slashShockwave.update(safeDt);
            const sw = slashShockwave.shockwave;
            shockHandle?.setUniform?.("u_shockOrigin", [sw.origin[0], sw.origin[1], sw.origin[2]]);
            shockHandle?.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
            if (progress >= 1) shockActive = false;
          }

          if (ribbonActive) {
            const prog = dashSlashRibbon.update(safeDt);
            const alive = dashSlashRibbon.ribbon.isActive && prog < 0.995;
            ribbonHandle?.setVisible(alive);
            if (alive) {
              ribbonHandle?.setPosition(ribbonPos[0], ribbonPos[1], ribbonPos[2]);
              ribbonHandle?.setRotation(0.22, ribbonYaw, prog * 0.35);
              ribbonHandle?.setUniform?.("u_progress", prog);
            } else {
              ribbonActive = false;
              ribbonHandle?.setPosition(0, -500, 0);
            }
          }

          if (decoyTimer >= 0) {
            decoyTimer += safeDt;
            const prog = Math.min(1, decoyTimer / decoyDuration);
            if (prog < 1) {
              decoyHandle?.setUniform?.("u_disParams0", [prog, 0, 0.11, 4.6]);
            } else {
              decoyTimer = -1;
              decoyHandle?.setVisible(false);
              decoyHandle?.setPosition(0, -500, 0);
            }
          }

          // Snap VSM L0 clipmap origin & evaluate rooftop wooden acoustics every 0.25s.
          vsm.snapOrigin([anchor.x, anchor.y, anchor.z], 0);
          acousticsClock += safeDt;
          if (acousticsClock >= 0.25) {
            acousticsClock = 0;
            const direct = rooftopAcoustics.traceDirectPath([state.x, state.y + 1.4, -4], [0, 3.6, 5]);
            lastEchoGain = (1 - direct.occlusionFactor) * (0.65 + 0.35 * Math.min(1, rooftopRt60.rt60MidSeconds));
            void lastEchoGain;
          }
        }
      };
    }
  };
}
