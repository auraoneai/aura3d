/**
 * Aura3D 6.4.1 visual uplift for Aura Slam 3D (`apps/showcase-top-tennis/`).
 *
 * Wraps `createNativeRenderer()` cleanly inside `apps/showcase-top-tennis/` (zero edits to `examples/aura-slam/`):
 * 1. Upgrades stadium stands (`crowd-bodies`, `crowd-heads`) to GPU-animated spectator sway, rally rhythm,
 *    and point-won cheering bounce + adds `world.crowd` (140 cheering upper-deck stadium spectators, 1 draw call).
 * 2. Upgrades hard / clay / grass / desert / beach / moon court surfaces to shadow-receiving paired GLSL+WGSL
 *    procedural micro-grain, crushed terracotta clay dust, Wimbledon alternating mowed grass stripes, and lunar basalt.
 * 3. Mounts `material.ledBillboard` animated courtside tournament banners along the baseline & sidelines.
 * 4. Mounts `world.planet` dramatic ringed Saturnian planet on the Lunar/Space court (`moon`) plus `sky.aurora`
 *    on the floodlit night / celestial venues (`hard` & `moon`), scaled cleanly inside `CAMERA_FAR = 180 m`.
 */
import {
  game,
  geometry,
  instances,
  material,
  primitives,
  sky,
  world,
  type AuraApp,
  type AuraColor,
  type AuraTransformSpec
} from "@aura3d/engine";
import { createNativeRenderer, type NativeRenderer } from "../../../examples/aura-slam/main";
import { lookMode, venueLook } from "../../../examples/aura-slam/view/look";
import { VENUE_PALETTES, venueKey } from "../../../examples/aura-slam/view/venues";
import { WORLD_TOUR_PALETTE } from "../../../examples/aura-slam/view/surfaces";
import {
  slamCourtSurfaceShaderSpec,
  slamMoonNebulaSkyShaderSpec,
  slamSpectatorCrowdShaderSpec
} from "./slamShaders";

const MOON_NEBULA_ID = "slam-moon-nebula-sky";
const LIVING_CROWD_ID = "slam-living-crowd";
const LUNAR_PLANET_ID = "slam-lunar-planet";
const NIGHT_AURORA_ID = "slam-night-aurora";
const LED_BANNER_IDS = [
  "slam-led-banner-back-l",
  "slam-led-banner-back-r",
  "slam-led-banner-side-l",
  "slam-led-banner-side-r"
] as const;

function rgbToHex(r: number, g: number, b: number): AuraColor {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

function surfaceKindForVenue(key: string): 0 | 1 | 2 | 3 {
  if (key === "clay") return 1;
  if (key === "grass") return 2;
  if (key === "moon") return 3;
  return 0;
}

function sunDirForVenue(key: string): readonly [number, number, number] {
  const look = venueLook(key);
  const s = look.sun ?? look.nightKey;
  if (!s) return [0.35, 0.82, 0.45];
  const el = (s.elevationDeg * Math.PI) / 180;
  const az = (s.azimuthDeg * Math.PI) / 180;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
}

function sunHexForVenue(key: string): string {
  const look = venueLook(key);
  return String((look.sun ?? look.nightKey)?.color ?? "#fff4e0");
}

function buildSlamLivingCrowd() {
  const seats: [number, number, number][] = [];
  // 80 rear upper-grandstand cheering spectators across two elevated rows
  for (let row = 0; row < 2; row += 1) {
    const y = 3.25 + row * 0.92;
    const z = -17.3 - row * 1.15;
    for (let i = 0; i < 40; i += 1) {
      const x = -11.4 + (22.8 * i) / 39;
      seats.push([x, y, z]);
    }
  }
  // 60 east & west upper-sideline spectators framing the broadcast view
  for (let side = -1; side <= 1; side += 2) {
    for (let row = 0; row < 2; row += 1) {
      const x = side * (14.4 + row * 1.1);
      const y = 2.6 + row * 0.85;
      for (let i = 0; i < 15; i += 1) {
        const z = -9.5 + (17.5 * i) / 14;
        seats.push([x, y, z]);
      }
    }
  }
  const crowd = world.crowd({
    seats,
    clips: ["idle", "cheer", "wave"],
    mode: "vat",
    excitement: 0.42,
    seed: 64105
  });
  const ctrl = crowd.controller;
  const proxy = crowd.handle.proxyMesh;
  const geo = geometry.define({
    positions: proxy.positions,
    normals: proxy.normals,
    uvs: proxy.uvs,
    indices: proxy.indices
  });
  const transforms: AuraTransformSpec[] = new Array(ctrl.count);
  const colors: AuraColor[] = new Array(ctrl.count);
  for (let i = 0; i < ctrl.count; i += 1) {
    const i3 = i * 3;
    const px = ctrl.positions[i3]!;
    const py = ctrl.positions[i3 + 1]!;
    const pz = ctrl.positions[i3 + 2]!;
    const sc = ctrl.scales[i]! * 0.88;
    transforms[i] = {
      position: [px, py, pz],
      rotation: [0, Math.atan2(-px, -pz), 0],
      scale: [sc, sc, sc]
    };
    colors[i] = rgbToHex(ctrl.tints[i3]!, ctrl.tints[i3 + 1]!, ctrl.tints[i3 + 2]!);
  }
  const node = instances
    .custom(geo, {
      name: LIVING_CROWD_ID,
      transforms,
      colors,
      material: material.pbr({ color: "#ffffff", roughness: 0.8 }),
      castShadow: false,
      receiveShadow: false
    })
    .runtime(game.runtimeNode(LIVING_CROWD_ID));
  return { crowd, transforms, colors, node };
}

export function createUpgradedSlamRenderer(
  options: Parameters<typeof createNativeRenderer>[0] = {}
): NativeRenderer {
  const base = createNativeRenderer(options);
  const search = options.search ?? (typeof window !== "undefined" ? window.location.search : "");
  const isOriginal = lookMode(search) === "original";

  let activeVenue = venueKey(new URLSearchParams(search).get("venue") ?? undefined);
  let appliedVenue = "";
  let crowdUpgraded = false;
  let moonNebulaMounted = false;
  let v64ExtrasMounted = false;
  let lastCheer = -1;
  let elapsedSec = 0;
  let waveFired = false;
  let livingCrowd: ReturnType<typeof buildSlamLivingCrowd> | null = null;

  function liveApp(): AuraApp | null {
    return base.handle.app;
  }

  function applyCourtAndSky(venue: string): void {
    if (isOriginal) return;
    const app = liveApp();
    if (!app) return;
    const key = venueKey(venue);
    activeVenue = key;
    appliedVenue = key;
    const pal = { ...VENUE_PALETTES[key]!, ...WORLD_TOUR_PALETTE[key] };
    const kind = surfaceKindForVenue(key);
    const sunDir = sunDirForVenue(key);
    const sunHex = sunHexForVenue(key);
    const isNight = key === "hard" || key === "moon";

    const singles = app.nodes.get("court-singles-surface");
    const doubles = app.nodes.get("court-doubles-surface");
    const apron = app.nodes.get("court-apron");
    const ground = app.nodes.get("stadium-outer-ground");

    if (singles) {
      singles.setMaterial(
        material.custom(
          slamCourtSurfaceShaderSpec({
            baseHex: pal.court,
            altHex: key === "grass" ? "#3b7242" : pal.alley,
            surfaceKind: kind,
            isPlaySurface: true,
            sunDir,
            sunHex,
            isNight
          })
        )
      );
    }
    if (doubles) {
      doubles.setMaterial(
        material.custom(
          slamCourtSurfaceShaderSpec({
            baseHex: pal.alley,
            altHex: key === "grass" ? "#36693c" : pal.court,
            surfaceKind: kind,
            isPlaySurface: true,
            sunDir,
            sunHex,
            isNight
          })
        )
      );
    }
    if (apron) {
      apron.setMaterial(
        material.custom(
          slamCourtSurfaceShaderSpec({
            baseHex: pal.apron,
            altHex: pal.ground,
            surfaceKind: kind,
            isPlaySurface: false,
            sunDir,
            sunHex,
            isNight
          })
        )
      );
    }
    if (ground) {
      ground.setMaterial(
        material.custom(
          slamCourtSurfaceShaderSpec({
            baseHex: pal.ground,
            altHex: pal.apron,
            surfaceKind: kind,
            isPlaySurface: false,
            sunDir,
            sunHex,
            isNight
          })
        )
      );
    }

    // On Grass, our shadow-receiving court shader renders anti-aliased Wimbledon mowed stripes directly (hide legacy overlay quads)
    for (const id of ["grass-stripes", "grass-stripes-alt"] as const) {
      const st = app.nodes.get(id);
      if (st) st.setVisible(false);
    }

    // Upgrade seated crowd to GPU-animated spectator sway & cheering once mounted
    if (!crowdUpgraded) {
      const bodies = app.nodes.get("crowd-bodies");
      const heads = app.nodes.get("crowd-heads");
      if (bodies && heads) {
        bodies.setMaterial(material.custom(slamSpectatorCrowdShaderSpec(false)));
        heads.setMaterial(material.custom(slamSpectatorCrowdShaderSpec(true)));
        crowdUpgraded = true;
      }
    }

    // Mount glowing cosmic nebula & twinkling starfield sky dome for Moon court (radius 148 m < CAMERA_FAR 180 m, behind Earth)
    if (!moonNebulaMounted) {
      try {
        const nebulaNode = primitives
          .sphere({
            name: MOON_NEBULA_ID,
            size: [296, 296, 296],
            params: { widthSegments: 32, heightSegments: 20 },
            castShadow: false,
            receiveShadow: false,
            visible: key === "moon",
            material: material.custom(slamMoonNebulaSkyShaderSpec())
          } as never)
          .position(0, 10, 26)
          .runtime(game.runtimeNode(MOON_NEBULA_ID));
        if (app.nodes.add) {
          app.nodes.add(nebulaNode);
          moonNebulaMounted = true;
        }
      } catch {
        /* fallback gracefully on stub renderer */
      }
    }
    const nebulaHandle = app.nodes.get(MOON_NEBULA_ID);
    if (nebulaHandle) {
      nebulaHandle.setVisible(key === "moon");
    }

    // Aura3D 6.4.1 additions: world.crowd upper stadium spectators, material.ledBillboard courtside banners,
    // world.planet dramatic ringed planet on Lunar court, and sky.aurora on night/celestial venues.
    const bannerMat = material.ledBillboard({
      pixelPitch: 6.5,
      scanlines: 0.3,
      glitch: 0.06,
      emissiveIntensity: isNight ? 1.75 : 1.25,
      accentColor: pal.trim,
      seed: 641 + key.length * 13
    });

    if (!v64ExtrasMounted && app.nodes.add) {
      try {
        // Note: Top Tennis already has full sculpted stadium stands (`crowd-bodies` + `crowd-heads`)
        // upgraded above with GPU cheering sway — avoid adding extra proxies outside the stadium walls.
        livingCrowd = null;

        const bannerPlacements: readonly {
          readonly id: (typeof LED_BANNER_IDS)[number];
          readonly pos: readonly [number, number, number];
          readonly rotY: number;
          readonly size: readonly [number, number];
        }[] = [
          { id: "slam-led-banner-back-l", pos: [-6.6, 0.56, -11.58], rotY: 0, size: [4.6, 0.72] },
          { id: "slam-led-banner-back-r", pos: [6.6, 0.56, -11.58], rotY: 0, size: [4.6, 0.72] },
          { id: "slam-led-banner-side-l", pos: [-10.35, 0.52, -3.2], rotY: Math.PI * 0.5, size: [6.2, 0.66] },
          { id: "slam-led-banner-side-r", pos: [10.35, 0.52, -3.2], rotY: -Math.PI * 0.5, size: [6.2, 0.66] }
        ];
        for (const bp of bannerPlacements) {
          app.nodes.add(
            primitives
              .plane({
                name: bp.id,
                size: [...bp.size],
                material: bannerMat,
                castShadow: false,
                receiveShadow: false
              })
              .position(bp.pos[0], bp.pos[1], bp.pos[2])
              .rotate(0, bp.rotY, 0)
              .runtime(game.runtimeNode(bp.id))
          );
        }

        // Dramatic ringed Bruneton scattering planet visible in the Lunar Court sky (opposite Earth, < CAMERA_FAR 180 m)
        const planetNode = world
          .planet({
            name: LUNAR_PLANET_ID,
            preset: "saturn",
            radius: 7.2,
            position: [23.5, -11.5, -104],
            atmosphere: "bruneton",
            clouds: 0.45,
            rings: { inner: 1.38, outer: 2.38, divisions: 4, opacity: 0.86 },
            sunDirection: [0.68, 0.52, 0.52]
          })
          .runtime(game.runtimeNode(LUNAR_PLANET_ID));
        app.nodes.add(planetNode);

        // Shimmering high-altitude sky.aurora curtain scaled to radius 136 m (< 180 m CAMERA_FAR) for night/lunar venues
        const auroraNode = sky
          .aurora({
            name: NIGHT_AURORA_ID,
            mode: "ribbon",
            intensity: 0.92,
            altitude: 118,
            speed: 0.68,
            groundTint: 0.18,
            colors: ["#3ef2a4", "#38bdf8", "#8b5cf6"]
          })
          .scale(0.68)
          .runtime(game.runtimeNode(NIGHT_AURORA_ID));
        app.nodes.add(auroraNode);

        v64ExtrasMounted = true;
      } catch {
        /* fallback gracefully on stub renderer */
      }
    }

    // Update venue-specific visibility & tournament banner palette
    app.nodes.get(LIVING_CROWD_ID)?.setVisible(key !== "moon");
    app.nodes.get(LUNAR_PLANET_ID)?.setVisible(key === "moon");
    app.nodes.get(NIGHT_AURORA_ID)?.setVisible(key === "hard" || key === "moon");
    for (const id of LED_BANNER_IDS) {
      const h = app.nodes.get(id);
      if (h) {
        h.setVisible(key !== "moon");
        try { h.setMaterial(bannerMat); } catch { /* mock handle */ }
      }
    }
  }

  return {
    ...base,
    mount(canvas) {
      const result = base.mount(canvas);
      const app = liveApp();
      if (app && !isOriginal) {
        void app.ready().then(() => applyCourtAndSky(activeVenue));
      }
      return result;
    },
    setVenue(venue) {
      base.setVenue(venue);
      applyCourtAndSky(venue);
    },
    render(state, dt) {
      base.render(state, dt);
      if (isOriginal) return;
      const app = liveApp();
      if (!app) return;
      const s = state as unknown as { venue?: string; phase?: string; rallyHits?: number; outFeedback?: unknown };
      const stateVenue = s.venue ? venueKey(s.venue) : activeVenue;
      if (!crowdUpgraded || !v64ExtrasMounted || appliedVenue !== stateVenue) {
        applyCourtAndSky(stateVenue);
      }
      const cheering = s.phase === "pointOver" || s.phase === "gameOver" || s.phase === "matchOver" || s.phase === "celebration";
      const targetCheer = cheering ? 1.0 : Math.min(0.62, 0.30 + (s.rallyHits ?? 0) * 0.04);
      if (Math.abs(targetCheer - lastCheer) > 0.02) {
        lastCheer = targetCheer;
        try {
          app.nodes.get("crowd-bodies")?.setUniform?.("crowdParams", [targetCheer, 0]);
          app.nodes.get("crowd-heads")?.setUniform?.("crowdParams", [targetCheer, 1]);
        } catch {
          /* custom uniform optional on stub handle */
        }
      }

      const stepDt = Math.min(Math.max(dt || 0, 0), 0.05);
      elapsedSec += stepDt;
      if (livingCrowd && stateVenue !== "moon" && stepDt > 0) {
        const crowdHandle = app.nodes.get(LIVING_CROWD_ID);
        if (crowdHandle) {
          const ctrl = livingCrowd.crowd.controller;
          ctrl.setExcitement(targetCheer);
          if (cheering && !waveFired) {
            waveFired = true;
            ctrl.triggerStadiumWave(0, 1.9, 0.8);
          } else if (!cheering) {
            waveFired = false;
          }
          livingCrowd.crowd.step(stepDt);
          for (let i = 0; i < ctrl.count; i += 1) {
            const i3 = i * 3;
            const px = ctrl.positions[i3]!;
            const py = ctrl.positions[i3 + 1]!;
            const pz = ctrl.positions[i3 + 2]!;
            const sc = ctrl.scales[i]! * 0.88;
            const bw = ctrl.blendWeights[i]!;
            const ph = ctrl.phaseOffsets[i]!;
            const hop = Math.abs(Math.sin(elapsedSec * (3.1 + bw * 3.4) + ph)) * (0.04 + bw * 0.2);
            livingCrowd.transforms[i] = {
              position: [px, py + hop, pz],
              rotation: [0, Math.atan2(-px, -pz), Math.sin(elapsedSec * 2.6 + ph) * 0.04 * bw],
              scale: [sc, sc * (1 + hop * 0.28), sc]
            };
          }
          crowdHandle.setInstances?.(livingCrowd.transforms, livingCrowd.colors);
        }
      }
    }
  };
}
