/**
 * Aura3D 6.4.0 visual uplift for Aura Slam 3D (`apps/showcase-top-tennis/`).
 *
 * Wraps `createNativeRenderer()` cleanly inside `apps/showcase-top-tennis/` (zero edits to `examples/aura-slam/`):
 * 1. Upgrades stadium stands (`crowd-bodies`, `crowd-heads`) to GPU-animated spectator sway, rally rhythm,
 *    and point-won cheering bounce (paired GLSL ES 3.00 + WebGPU WGSL, preserving live ball-following head yaw).
 * 2. Upgrades hard / clay / grass / desert / beach / moon court surfaces to shadow-receiving paired GLSL+WGSL
 *    procedural micro-grain, crushed terracotta clay dust, Wimbledon alternating mowed grass stripes, and lunar basalt.
 * 3. Enriches the Moon court with a glowing cosmic nebula + multi-scale twinkling starfield sky dome behind Earth.
 */
import { game, material, primitives, type AuraApp } from "@aura3d/engine";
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
  let lastCheer = -1;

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
      if (!crowdUpgraded || appliedVenue !== stateVenue) {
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
    }
  };
}
