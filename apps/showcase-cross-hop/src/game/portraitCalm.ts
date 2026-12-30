/**
 * Cross Hop on an upright screen (presentation only, never read by the sim).
 *
 * On a phone the critter fills far more of a WCAG 2.3.1 viewing window than on a wide screen, and every hop moves it over the
 * same spot: bright green skin, dark spots and orange scarf took turns there up to 14 times a second. So on upright screens the
 * critter is somewhat darker, but keeps its own shading and colour and stands on a contact shadow. What else is pale and passes
 * there (hop ring, near lily pads, splashes, the ghost orb, far white paint and vehicles) is dimmed too. Wide screens (`isPortrait` false) get exactly what they had.
 */
import { material, type AuraModelMaterialHandle, type AuraModelMaterialOverride } from "@aura3d/engine";
import { luminance, settle } from "./laneContrast";

export const isPortrait = (aspect: number): boolean => aspect < 1;

/** Average linear luminance of each critter's texture (measured), so a white bunny ends up about as bright as the green frog. */
export const CRITTER_ALBEDO: Readonly<Record<string, number>> = {
  hop: 0.246, chick: 0.582, turtle: 0.262, bun: 0.679, axolotl: 0.459, ducky: 0.515,
  roboFrog: 0.122, toastCat: 0.334, mushroomKid: 0.316, knightToad: 0.213, astroFrog: 0.41, goldenHop: 0.533
};
/**
 * Share of the critter's own texture kept by day and on the dark themes. It only scales, and adds no glow: an even glow calms the
 * flashing further, but it greys the skin and flattens spots and shading, and on a real phone the frog then looked see-through.
 * More texture is clearer but flashes more: the test holds these shares and his step against the dark lava ground as upper limits.
 * `frogTint` takes red out of the frog, mostly from his orange scarf and feet: saturated red has a flash limit of its own.
 */
export const CRITTER_CALM = { dayKeep: 0.75, nightKeep: 0.5, frogTint: [0.5, 1, 1] } as const;

const toHex = (c: number): string => Math.round(255 * Math.min(1, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0");
const hex = (rgb: readonly number[]): string => "#" + rgb.map(toHex).join("");

/** How much brighter than a night theme's ground this meadow reads, 0 to 1. */
export const dayShare = (meadow: number): number => Math.max(0, Math.min(1, (meadow - 0.12) / 0.18));

export function critterCalm(assetKey: string, meadow: number): readonly AuraModelMaterialOverride[] {
  const { dayKeep, nightKeep, frogTint } = CRITTER_CALM, frog = CRITTER_ALBEDO.hop!;
  const keep = Math.min(1, ((nightKeep + (dayKeep - nightKeep) * dayShare(meadow)) * frog) / (CRITTER_ALBEDO[assetKey] ?? frog));
  return [{ color: hex((assetKey === "hop" ? frogTint : [1, 1, 1]).map((t) => t * keep)) }];
}

/** Contact shadow under the critter: size along x and z in metres, just wider than its feet. */
export const CONTACT_SHADE = [0.98, 0.84] as const;

type CritterNode = { materials?: Pick<AuraModelMaterialHandle, "inspectMaterials" | "setMaterialOverrides"> };
/** Puts `critterCalm` on the player's model and takes it off again; writes only when something changed. */
export class CritterCalm {
  private node: object | undefined;
  private asset = "";
  private meadow = "";
  /** True while a model wears the calm look: only then does a wide screen have to do anything. */
  get active(): boolean { return this.node !== undefined; }

  /** After a rebuild or a new critter: the model is a new one, whatever its handle says. */
  reset(): void { this.node = undefined; }

  /** `meadow`: the theme's ground colour. */
  sync(node: CritterNode | undefined, portrait: boolean, asset: string, meadow: string): void {
    if (!node || (portrait ? this.node === node && this.asset === asset && this.meadow === meadow : !this.active)) return;
    const model = node.materials;
    if (!model) return;
    // Read before the model has loaded, the handle stays empty: drop it and try again next frame.
    if (model.inspectMaterials().length === 0) { delete node.materials; return; }
    model.setMaterialOverrides(portrait ? critterCalm(asset, luminance(meadow)) : []);
    this.node = portrait ? node : undefined;
    this.asset = asset;
    this.meadow = meadow;
  }
}

/** The hop ring: gold and see-through either way, about a fifth as bright on an upright screen. */
export const hopRingMaterial = (portrait: boolean) => material.emissive({
  color: portrait ? "#786b37" : "#ffe47a", emissive: "#ffd24a", emissiveIntensity: portrait ? 0.19 : 1.05,
  practical: true, alphaMode: "blend", opacity: 0.64, depthWrite: false
});

/** The loopback rival's orb. */
export const ghostMaterial = (portrait: boolean) => material.pbr({
  name: "cross-hop loopback ghost rival",
  color: portrait ? "#3f8594" : "#6ce6ff",
  emissive: "#2bb8e6",
  emissiveIntensity: portrait ? 0.12 : 0.45,
  // self-lit loopback hologram: a practical glow, not fill light smuggled into a material
  practical: true,
  roughness: 0.25,
  metalness: 0.05,
  opacity: 0.56
});

/**
 * City towers: lit windows on black walls slide past each other with every hop. On an upright screen they keep `share` of their
 * contrast around the brightness `mid` (linear), which is darker under a night sky.
 */
export interface TowerCalm { readonly share: number; readonly mid: number }
export const TOWER_AUTHORED: TowerCalm = { share: 1, mid: 0 };
export const towerCalm = (portrait: boolean, meadow: string): TowerCalm => (portrait ? { share: 0.4, mid: 0.1 + 0.16 * dayShare(luminance(meadow)) } : TOWER_AUTHORED);

/** Thrown river water: share of its brightness left. */
export const SPLASH_SHARE = 0.45;
/** Lily pads near the player, multiplied into their texture. */
export const PAD_TINT = settle("#ffffff", 0.52, 1);
/** White paint and glowing lava rims far up the road, and pale vehicles there: linear brightness they settle to. */
export const FAR_PAINT = 0.3, FAR_WEIGHT = 0.8;
const PALE = new Set(["truck", "train", "coach", "van", "tram"]);
/** Far tint of a vehicle; coloured cars keep theirs. */
export const farMoverTint = (pool: string, tint: string): string => (PALE.has(pool) && luminance(tint) > 0.5 ? settle("#ffffff", 0.5, 1) : tint);
/** Glowing lava and its rims up the road: they light by themselves, so they are scaled, not settled. */
export const FAR_GLOW = 0.42;
export const farGlow = (glow: string): string => settle(glow, luminance(glow) * FAR_GLOW, 1);
export const farPaint = (paint: string): string => (luminance(paint) > FAR_PAINT ? settle(paint, FAR_PAINT, FAR_WEIGHT) : paint);
