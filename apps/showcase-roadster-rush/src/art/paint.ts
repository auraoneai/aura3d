/**
 * GU47 AO-M1 / AO-A2 / WP-06: automotive multi-lobe clearcoat flake paint, brushed alloy trim, and studio canopy glass.
 * Hero uses cobalt metallic clearcoat (`material.carPaint`) with warm golden-hour tangerine rim; sky-lane rivals use
 * graphite with reserved rival-red rim; highway traffic uses varied metallic `material.clearcoatPaint` finishes so every
 * vehicle class catches sunset IBL speculars and wet-deck reflections instead of reading as matte plastic.
 */
import { material, type AuraMaterialSpec, type AuraModelMaterialOverride } from "@aura3d/engine";
import { APEX_PALETTE } from "./look";

/** Multiply tint over the grey base map: lands on the identity cobalt with the map's mid-grey shading. */
export const APEX_HERO_TINT = "#3a64e8";
export const APEX_RIVAL_TINT = "#4a4d56";

function paintOverride(tint: string | null, rim: { color: string; power: number; intensity: number }): AuraModelMaterialOverride {
  const paint = material.carPaint({
    color: tint ?? APEX_PALETTE.cobalt,
    flakes: true,
    roughness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 0.78
  });
  return {
    ...(tint !== null ? { color: tint, colorMode: "multiply" as const } : {}),
    ...(paint.roughness !== undefined ? { roughness: paint.roughness } : {}),
    ...(paint.metallic !== undefined ? { metallic: paint.metallic } : {}),
    ...(paint.clearcoat !== undefined ? { clearcoat: paint.clearcoat } : {}),
    ...(paint.clearcoatRoughness !== undefined ? { clearcoatRoughness: paint.clearcoatRoughness } : {}),
    ...(paint.envMapIntensity !== undefined ? { envMapIntensity: paint.envMapIntensity } : {}),
    rim
  };
}

/**
 * Hero: cobalt metallic clearcoat, warm tangerine rim (AO-M1). Retextured hero keeps its baked cobalt + tangerine stripe
 * while inheriting multi-lobe clearcoat flake speculars and warm silhouette rim.
 */
export function apexHeroPaint(retextured = true): readonly AuraModelMaterialOverride[] {
  return [paintOverride(retextured ? null : APEX_HERO_TINT, { color: APEX_PALETTE.tangerine, power: 4.2, intensity: 0.28 })];
}

/** Sky-lane rival: graphite clearcoat with the reserved rival red on the rim (AO-A2). */
export function apexRivalPaint(): readonly AuraModelMaterialOverride[] {
  return [paintOverride(APEX_RIVAL_TINT, { color: APEX_PALETTE.rival, power: 2.5, intensity: 1.2 })];
}

/** Aura3D 5.7.1 dielectric automotive clearcoat lacquer overrides per highway traffic class (zero PBR_PAINT_METALLIC darkening). */
const TRAFFIC_FINISH: Readonly<Record<string, { metallic: number; roughness: number; clearcoat: number; clearcoatRoughness: number; rimIntensity: number }>> = {
  sedan: { metallic: 0.08, roughness: 0.20, clearcoat: 1, clearcoatRoughness: 0.08, rimIntensity: 0.44 },
  hatch: { metallic: 0.08, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, rimIntensity: 0.42 },
  suv: { metallic: 0.09, roughness: 0.20, clearcoat: 1, clearcoatRoughness: 0.08, rimIntensity: 0.46 },
  taxi: { metallic: 0.06, roughness: 0.20, clearcoat: 1, clearcoatRoughness: 0.08, rimIntensity: 0.4 },
  van: { metallic: 0.06, roughness: 0.28, clearcoat: 0.92, clearcoatRoughness: 0.09, rimIntensity: 0.34 },
  pickup: { metallic: 0.09, roughness: 0.24, clearcoat: 0.96, clearcoatRoughness: 0.08, rimIntensity: 0.38 },
  boxtruck: { metallic: 0.1, roughness: 0.38, clearcoat: 0.78, clearcoatRoughness: 0.12, rimIntensity: 0.28 },
  bus: { metallic: 0.09, roughness: 0.28, clearcoat: 0.88, clearcoatRoughness: 0.1, rimIntensity: 0.32 },
  carrier: { metallic: 0.42, roughness: 0.26, clearcoat: 0.86, clearcoatRoughness: 0.1, rimIntensity: 0.4 }
};

export function apexTrafficPaint(vehicleType: string): readonly AuraModelMaterialOverride[] {
  const base = material.clearcoatPaint({ color: "#d8dee9" });
  const cfg = TRAFFIC_FINISH[vehicleType] ?? TRAFFIC_FINISH.sedan!;
  return [
    {
      roughness: cfg.roughness,
      metallic: cfg.metallic,
      clearcoat: cfg.clearcoat,
      clearcoatRoughness: cfg.clearcoatRoughness,
      ...(base.envMapIntensity !== undefined ? { envMapIntensity: base.envMapIntensity } : {}),
      rim: { color: "#ffd2a6", power: 4.2, intensity: Number((cfg.rimIntensity * 0.55).toFixed(2)) }
    }
  ];
}

/** Anisotropic brushed alloy for aero splitters, thruster collars and carrier ramp diamond-plate treads. */
export function apexBrushedAlloyMaterial(color = "#cfd8e3"): AuraMaterialSpec {
  return material.brushedMetal({ color, roughness: 0.24, anisotropy: 0.88 });
}

/** Dark smoked cockpit canopy visor (`material.studioGlass`) with softened specular IBL to suppress horizon chatter. */
export function apexCanopyGlassMaterial(): AuraMaterialSpec {
  // 6.0 uplift: real transmissive smoked glass (5.9 transmission + volume path): the helmet reads through a cobalt-tinted
  // shell, the sunset IBL draws a sharp highlight on it, and a little dispersion fringes the edges.
  return material.studioGlass({
    color: "#1b2e4a",
    roughness: 0.03,
    opacity: 0.78,
    transmission: 1,
    thickness: 0.35,
    ior: 1.52,
    attenuationColor: "#3c66a8",
    attenuationDistance: 0.55,
    dispersion: 0.03,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 0.68
  });
}

/**
 * Sculpted carrier launch ramp deck: brushed anodized tangerine steel with subtle warm guide glow. Burnt orange, about 60% of the
 * light it had: the ramps pass close beside the car, between dark gaps (WCAG 2.3.1).
 */
export function apexRampDeckMaterial(): AuraMaterialSpec {
  return material.brushedMetal({
    color: "#b25f23",
    roughness: 0.28,
    anisotropy: 0.82,
    emissive: APEX_PALETTE.tangerine,
    emissiveIntensity: 0.08
  });
}

/** Side rails of the launch ramp: satin steel. As mirrors they flashed white when a carrier passed the lens (WCAG 2.3.1). */
export function apexRampRailMaterial(): AuraMaterialSpec {
  return material.pbr({ color: "#6d7686", metalness: 0.4, roughness: 0.62, envMapIntensity: 0.5 });
}
