// Vault Breakers — fresh single-path scene builder (B4 port).
//
// One pure builder, shared headless and in the browser: it renders only the
// salvaged sim state (`sim.visuals` registrations + `kinematics()` /
// `poses()`), so the unit tests can construct the exact scene the browser
// mounts without a DOM. Geometry the sim does not register a visual for
// (felt, cabinet shell, bank lamps) is sized from the physics box the
// salvaged table builds: felt 5.7 x 8.3 m with its top at sim y=0, walls at
// x=±2.7 and z=±4.0, drain gap x in [-0.7, 0.7].
import {
  camera,
  effects,
  game,
  geometry,
  group,
  instances,
  lights,
  looks,
  material,
  model,
  primitives,
  scene,
  splats,
  text,
  text3D,
  type AuraMaterialSpec,
  type AuraNodeInput,
  type AuraTransformSpec
} from "@aura3d/engine";
import { mergeBevelledBoxes } from "../../showcase-port-shared/bevelledBoxes";
import { assets } from "./aura-assets.route";
import { BALL_RADIUS, quatToEuler, type Euler, type PropVisual, type TableSimulation } from "./gameplay/table";
import { blendBallPosition, type VaultFrameClock } from "./gameplay/frame-clock";
import { BACKGLASS_ASPECT, PRINT_HALF_DEPTH, PRINT_HALF_WIDTH, backglassArt, playfieldPrint } from "./playfield-art";
import { allVaultShaderSpecs, brassSconceSpec, bumperJewelSpec, goldBurstSpec, goldenBeamSpec } from "./vault-shaders";
export { allVaultShaderSpecs };

// §6.1: interior-warm (black lacquer, polished gold, magenta, cyan, bank-vault green).
export const LOOK_ID = "interior-warm" as const;

/**
 * Premium cabinet fit, measured from assets/idol/vaultPremiumTable.glb (raw
 * 1.49 x 3.08 x 2.80 m): the sunken bed is the plane y = 1.543 - 0.0525 z, the
 * inner rails sit at x = +-0.53 and the bed runs z = -0.75..1.05 (front, coin
 * door at +Z). Uniform scale 5.0 makes that interior +-2.65 x 9.0 m around the
 * sim's +-2.7 x 8 m box; a -3 degree pitch levels the bed under the flat felt.
 */
export const PREMIUM_TABLE_SCALE = 5.0;
export const PREMIUM_TABLE_PITCH = -Math.atan(0.0525);
/**
 * The cabinet's generated side walls and backbox carry 512 px textures that block up under the high-angle
 * table camera (the owner's "blotchy, pixelated gold rails"). The cabinet sinks this far below the felt so its
 * walls stay under the procedural lacquer cabinet top (cabinetNodes); the legs and body still ground the table.
 */
export const PREMIUM_TABLE_SINK = 2.1;
const PREMIUM_RAW_MAX_DIMENSION = 3.084;
const PREMIUM_BED_LOCAL: readonly [number, number] = [1.535 * PREMIUM_TABLE_SCALE, 0.15 * PREMIUM_TABLE_SCALE];
/** Where the premium cabinet's bed centre lands after the pitch (local y, z). */
export function premiumTablePlacement(): { readonly position: readonly [number, number, number]; readonly pitch: number } {
  const [y, z] = PREMIUM_BED_LOCAL;
  const c = Math.cos(PREMIUM_TABLE_PITCH);
  const sn = Math.sin(PREMIUM_TABLE_PITCH);
  const bedY = y * c - z * sn;
  const bedZ = y * sn + z * c;
  // Bed 2 cm under the felt top so the authored lacquer bed always wins.
  return { position: [0, VISUAL_Y_OFFSET - 0.02 - bedY - PREMIUM_TABLE_SINK, -bedZ], pitch: PREMIUM_TABLE_PITCH };
}

/** Vault door hinge (+X jamb) and swing: the 0.70 m wide door turns out toward the player. */
export const VAULT_DOOR_HEIGHT = 0.72;
export const VAULT_DOOR_HALF_WIDTH = 0.348;
export const VAULT_DOOR_HINGE: readonly [number, number] = [VAULT_DOOR_HALF_WIDTH, -3.3];
export const VAULT_DOOR_OPEN_YAW = 1.75;
export const VAULT_DOOR_SWING_SECONDS = 0.9;

/** Door swing progress after `dt` seconds of real time: 0 = shut, 1 = fully open; only advances once the vault has opened. */
export function advanceVaultDoor(open: number, opening: boolean, dt: number): number {
  return opening ? Math.min(1, open + Math.max(0, dt) / VAULT_DOOR_SWING_SECONDS) : open;
}

/** Flipper trim: raw plate 13.67 x 6.39 x 0.80 in XY, wide (pivot) end at -X like the bat. */
const FLIPPER_TRIM_LENGTH = 0.95;
const FLIPPER_TRIM_HALF_WIDTH = (6.391 / 13.667) * FLIPPER_TRIM_LENGTH * 0.5;

/** Visual plane offset: sim felt top is y=0; the rendered felt top sits at
 *  this height so the mechanisms assembly (centred at 0.34) rides on it. */
export const VISUAL_Y_OFFSET = 0.28;

/** Runtime ids of the two playfield practicals tableLamps() breathes. */
export const VAULT_PRACTICAL_ID = "vault chamber practical";
export const DECK_PRACTICAL_ID = "flipper deck practical";
export const GI_RIGHT_PRACTICAL_ID = "right rail practical";
/** Where the two GI lamps under the side rails hang (x is mirrored for the left one). */
export const GI_LAMP_POSITION: readonly [number, number, number] = [2.78, VISUAL_Y_OFFSET + 0.22, 0.4];
/**
 * Upright screens (WCAG 2.3.1): the glare of each GI lamp, on the side board 6 cm from it and mirrored in the clearcoat bed, lay on
 * the very edge of a phone screen. Once the vault-open punch had widened the view it came in, and its bloom flooded the table for
 * single frames, 8 times a second. There the lamps hang further out, behind the board's inner face and with their mirror image
 * beside the bed; `gain` keeps the middle of the table as lit.
 */
export const GI_LAMP_UPRIGHT = { x: 3.2, gain: 2 } as const;
/** Lamp distance from the centre line and factor on its intensity for a viewport aspect (width / height). */
export function giLampPlacement(aspect: number): { readonly x: number; readonly gain: number } {
  return aspect < 1 ? GI_LAMP_UPRIGHT : { x: GI_LAMP_POSITION[0], gain: 1 };
}

/** Ball dressing heights above the felt top, and the halo torus scale (unit torus major radius 0.43 -> ~1.4 ball radii). */
const BALL_SHADOW_LIFT = 0.004;
const BALL_HALO_LIFT = 0.014;
const BALL_HALO_SCALE = 0.46;

/**
 * Vault arch crown bar and portal neon trim (centre, full size). Multiball releases its balls inside the mouth
 * at z = -3.5. With the old arch over the mouth (crown z -3.32, trim z -3.28), the new high-angle cameras look
 * straight through the bar at those balls, so both sit behind the release point (back edge of a released ball
 * -3.64), and the sight line stays clear from both table cameras (asserted in tests/unit/ball-readability.test.ts).
 */
export const VAULT_ARCH_CROWN = { at: [0, VISUAL_Y_OFFSET + 0.58, -3.76], size: [1.86, 0.16, 0.24] } as const;
export const VAULT_PORTAL_TRIM = { at: [0, VISUAL_Y_OFFSET + 0.48, -3.7], size: [1.45, 0.08, 0.1] } as const;

/**
 * §6.1 camera: classic pinball high angle from above the flipper end looking up the playfield to the vault.
 * Landscape (62° pitch, fov 42) puts the vault mouth at ~12% and the flippers at ~85% of the frame height with
 * the felt spanning ~0.3..0.7 of the width; the cabinet backbox sits above the top edge. Portrait (390x844)
 * pitches ~50° from behind the apron (fov 46): the lower playfield and flippers fill the width (flipper bats ~13%
 * larger than the old near-overhead pose), the outlane rails run just off the screen edges, and the whole backbox
 * (title included) sits in the band under the top HUD row (projected y ~ 70..215 px of 844).
 */
export const CAMERA_POSITION: readonly [number, number, number] = [0, 9.3, 5.3];
export const CAMERA_TARGET: readonly [number, number, number] = [0, VISUAL_Y_OFFSET, 0.5];
export const CAMERA_FOV = 42;
export const PORTRAIT_CAMERA_POSITION: readonly [number, number, number] = [0, 10.8, 9.25];
export const PORTRAIT_CAMERA_TARGET: readonly [number, number, number] = [0, VISUAL_Y_OFFSET, -1.1];
export const PORTRAIT_CAMERA_FOV = 46;
/** Runtime id of the generated strongroom door; portrait hides it (at phone size it reads as a grey blob over the backglass). */
export const STRONGROOM_ID = "vault-strongroom";
/** Small vertical follow: camera and target slide along the table by this fraction of the followed ball's z, clamped. */
export const CAMERA_FOLLOW_GAIN = 0.1;
export const CAMERA_FOLLOW_LIMIT = 0.35;

export interface TableCameraPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
}

/** Table camera for a viewport aspect (width / height) and a followed table z (0 = centred, no follow). */
export function tableCameraPose(aspect: number, followZ = 0): TableCameraPose {
  const portrait = aspect < 1;
  const position = portrait ? PORTRAIT_CAMERA_POSITION : CAMERA_POSITION;
  const target = portrait ? PORTRAIT_CAMERA_TARGET : CAMERA_TARGET;
  const shift = Math.max(-CAMERA_FOLLOW_LIMIT, Math.min(CAMERA_FOLLOW_LIMIT, followZ * CAMERA_FOLLOW_GAIN));
  return {
    position: [position[0], position[1], position[2] + shift],
    target: [target[0], target[1], target[2] + shift],
    fov: portrait ? PORTRAIT_CAMERA_FOV : CAMERA_FOV
  };
}

/** Drawn z of the lowest active ball (closest to the flippers, largest z), or undefined with no ball on the table. */
export function lowestBallZ(transforms: readonly VaultPoseTransform[]): number | undefined {
  let best: number | undefined;
  for (const pose of transforms) {
    if (!pose.visible || !/^ball-\d+$/.test(pose.name)) continue;
    if (best === undefined || pose.position[2] > best) best = pose.position[2];
  }
  return best;
}

// ------------------------------------------------------------------ materials --
// §6.1 palette: black lacquer, polished gold, magenta, cyan, bank-vault green. Every glossy surface is a dielectric
// lacquer with a clearcoat or a true metal (A11); no procedural brushed maps on long parts (they read as blotchy texels
// stretched along a 9 m rail).

/** Plain lacquered bed: the fallback when no DOM can paint the printed playfield (unit tests). */
export const PLAYFIELD_BED = material.reflectiveFloor({
  name: "playfield lacquered bed",
  color: "#0b0910",
  roughness: 0.14,
  metallic: 0,
  clearcoat: 1,
  clearcoatRoughness: 0.04
});
/** Printed playfield: base print + insert lamps (emissive map, a practical: the inserts are the table's lamps). */
function printedBed(): AuraMaterialSpec {
  const print = playfieldPrint();
  if (!print) return PLAYFIELD_BED;
  return material.reflectiveFloor({
    name: "playfield printed clearcoat",
    color: "#ffffff",
    texture: print.base as AuraMaterialSpec["texture"],
    emissive: "#ffffff",
    emissiveMap: print.inserts as AuraMaterialSpec["emissiveMap"],
    // 6.0: 1.35 -> 1.8 -> 2.3 (pass 2), so the lit inserts burn through the clearcoat and bloom into the bed.
    emissiveIntensity: 2.3,
    practical: true,
    roughness: 0.16,
    metallic: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.035,
    // 6.0 pass 2: 0.85 -> 1.25, the clearcoat bed carries more of the studio reflections.
    envMapIntensity: 1.25
  });
}
export const CABINET_LACQUER = material.lacquer({ name: "cabinet black lacquer", color: "#0a0810", roughness: 0.2, clearcoat: 1, envMapIntensity: 0.55 });
/** Inner side boards: deep plum lacquer (a real cabinet's printed side art reads dark, never light grey). */
const SIDEBOARD_LACQUER = material.pbr({ name: "cabinet sideboard plum satin", color: "#1a0a1d", roughness: 0.62, metallic: 0, envMapIntensity: 0.3 });
/** Machined gold for rails, bezels, bumper crowns and vault hardware (seamless toroidal lathe-turned grain). */
export const VAULT_BRASS_RAIL = material.turnedMetal({
  name: "vault polished gold",
  color: "#e0ac48",
  roughness: 0.22,
  normal: material.proceduralTextures.radialBrushed({ scale: 18, strength: 0.34, contrast: 0.68 })
});
const GOLD_DEEP = material.turnedMetal({ name: "vault antique gold", color: "#a8741f", roughness: 0.28 });
export const PINBALL_CHROME = material.chrome({ name: "pinball mirror steel", color: "#f8fafc", roughness: 0.03 });
/**
 * §4.2.8 readability: the in-play ball is bright chrome with a cyan fresnel rim, so it reads against the dark
 * lacquer bed and the gold trim at catalog-card size. Drawn at the physics radius (BALL_RADIUS) unchanged.
 */
export const PINBALL_HERO_CHROME: AuraMaterialSpec = {
  name: "pinball hero steel",
  // A pure mirror ball on a black table reflects black and reads as a hole. Polished steel with a partly dielectric
  // response picks up the key and the GI as well as the studio reflections, and the bright fresnel rim keeps the
  // silhouette at card size. Drawn at the physics radius (BALL_RADIUS) unchanged. A plain spec on purpose: a preset
  // builder marks `metalness` as preset-defaulted and the model override then drops `metallic`, leaving the GLB's
  // metallic 1.0 mirror.
  color: "#f4f7fb",
  metallic: 0.55,
  roughness: 0.2,
  clearcoat: 1,
  clearcoatRoughness: 0.03,
  envMapIntensity: 3,
  rim: { color: "#e6fcff", power: 1.4, intensity: 2.6 }
};
const GUIDE_CHROME = material.chrome({ name: "lane guide chrome", color: "#dfe5ee", roughness: 0.12 });
const BUMPER_TITANIUM = material.anodizedTitanium({ name: "bumper anodized titanium", color: "#a5b8d0", roughness: 0.22, iridescence: 0.85, envMapIntensity: 1.5 });
const VAULT_STEEL = material.turnedMetal({ name: "vault door steel", color: "#8a929f", roughness: 0.28 });
/** Plain spec (no preset defaults) so `metallic` reaches the imported strongroom material. */
const STRONGROOM_STEEL: AuraMaterialSpec = { name: "strongroom satin steel", color: "#9aa2ae", metallic: 0.9, roughness: 0.38, clearcoat: 0 };
/** Aura3D 6.4.2 weathered chipped paint over primer & bare steel for heavy vault jambs and armor plates. */
const VAULT_STEEL_DARK = material.chippedPaint({
  baseColor: "#25303b",
  primerColor: "#6d665a",
  metalColor: "#b4bcc8",
  chipAmount: 0.56,
  wear: 0.42,
  edgeSharpness: 2.5,
  coatRoughness: 0.32,
  metalRoughness: 0.26
});
/** Aura3D 6.4.2 animated hex energy containment barrier across the vault mouth (drops on breach). */
export const VAULT_FORCE_FIELD = material.forceField({
  pattern: "hex",
  color: "#38e1ff",
  opacity: 0.68,
  fresnelPower: 2.1,
  patternScale: 16,
  depthIntersect: false,
  rippleSpeed: 6.5,
  rippleDuration: 0.65
});
/** Aura3D 6.4.2 `material.dissolve` — dynamic security shield dissolve layer driven by bank clears, bumper strikes & vault breach. */
export const VAULT_SECURITY_DISSOLVE = material.dissolve({
  progress: 0.08,
  mode: "noise",
  baseColor: "#14304a",
  edgeColor: "#ff6a22",
  edgeWidth: 0.12,
  emberIntensity: 4.8,
  noiseScale: 5.2
});
/** Aura3D 6.4.2 `material.lavaCrust` — molten thermal-lance scorch channels framing the breached vault frame. */
const VAULT_THERMAL_LANCE_SCORCH = material.lavaCrust({
  flowSpeed: 0.52,
  crustRatio: 0.5,
  temperatureK: 1580,
  scale: 3.8
});
/** Aura3D 6.4.2 `material.gemstone` — glittering heist diamonds, rubies & emeralds stockpiled inside the vault chamber. */
const VAULT_HEIST_DIAMOND = material.gemstone({
  preset: "diamond",
  bounces: 5,
  ior: 2.418,
  dispersion: 0.044,
  spectralBands: 3
});
const VAULT_HEIST_RUBY = material.gemstone({
  preset: "ruby",
  bounces: 4,
  ior: 1.77,
  dispersion: 0.028,
  spectralBands: 3
});
const VAULT_HEIST_EMERALD = material.gemstone({
  preset: "emerald",
  bounces: 4,
  ior: 1.58,
  dispersion: 0.026,
  spectralBands: 3
});
/** Aura3D 6.4.2 `material.blueprintWireframe` — anti-aliased holographic bank-vault schematic overlay (mounted on barycentric geometry; GLSL attribute aligned with `attributes.barycentric` for both WebGL2 & WebGPU `@location(3)`). */
const rawVaultBlueprint = material.blueprintWireframe({
  lineColor: "#38e1ff",
  fillColor: "#061b30",
  thickness: 1.45,
  dash: true,
  dashFrequency: 10,
  glow: 1.75,
  fillOpacity: 0.24
});
const VAULT_BLUEPRINT_WIREFRAME: AuraMaterialSpec =
  rawVaultBlueprint.kind === "custom" && rawVaultBlueprint.custom?.glsl?.vertex
    ? {
        ...rawVaultBlueprint,
        custom: {
          ...rawVaultBlueprint.custom,
          glsl: {
            ...rawVaultBlueprint.custom.glsl,
            vertex: rawVaultBlueprint.custom.glsl.vertex.replaceAll("a_barycentric", "barycentric")
          }
        }
      }
    : rawVaultBlueprint;
/** Aura3D 6.4.2 `text.gpu` — live GPU Slug/MSDF layout backing the forward-facing 3D vault multiplier sign. */
export const VAULT_MULTIPLIER_GPU_TEXT = text.gpu({
  content: "VAULT 1X",
  backend: "slug",
  size: 0.34,
  color: "#ffd24d",
  outlineColor: "#140b1a",
  align: "center",
  tabular: true,
  position: [0, VISUAL_Y_OFFSET + 1.18, -4.18]
});
export const VAULT_MULTIPLIER_TEXT_NODE = "vault-multiplier-3d";
export const VAULT_DISSOLVE_SHIELD_NODE = "vault-security-dissolve-shield";
export const VAULT_BLUEPRINT_NODE = "vault-blueprint-schematic";
export const VAULT_SDF_DIORAMA_NODE = "vault-sdf-diamond-diorama";

/** Builds non-indexed triangle geometry with per-triangle `(1,0,0)/(0,1,0)/(0,0,1)` `a_barycentric` attribute for WebGPU + WebGL2 `material.blueprintWireframe`. */
function buildBarycentricVaultSchematicGeometry() {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const bary: number[] = [];
  const pushTri = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    n: readonly [number, number, number],
    ta: readonly [number, number],
    tb: readonly [number, number],
    tc: readonly [number, number]
  ) => {
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    norm.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    uv.push(ta[0], ta[1], tb[0], tb[1], tc[0], tc[1]);
    bary.push(1, 0, 0, 0, 1, 0, 0, 0, 1);
  };
  const addBox = (hx: number, hy: number, hz: number, ox = 0, oy = 0, oz = 0) => {
    const p = (sx: number, sy: number, sz: number): [number, number, number] => [ox + sx * hx, oy + sy * hy, oz + sz * hz];
    const faces: readonly {
      readonly n: readonly [number, number, number];
      readonly v: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
    }[] = [
      { n: [0, 0, 1], v: [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)] },
      { n: [0, 0, -1], v: [p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)] },
      { n: [1, 0, 0], v: [p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)] },
      { n: [-1, 0, 0], v: [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)] },
      { n: [0, 1, 0], v: [p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)] },
      { n: [0, -1, 0], v: [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)] }
    ];
    for (const f of faces) {
      pushTri(f.v[0], f.v[1], f.v[2], f.n, [0, 0], [1, 0], [1, 1]);
      pushTri(f.v[0], f.v[2], f.v[3], f.n, [0, 0], [1, 1], [0, 1]);
    }
  };
  // Outer vault schematic enclosure + nested lock-core prism + front locking wheel strut
  addBox(0.46, 0.34, 0.28, 0, 0, 0);
  addBox(0.24, 0.2, 0.16, 0, 0, 0.04);
  addBox(0.11, 0.11, 0.08, 0, 0, 0.3);
  const vertCount = pos.length / 3;
  const indices = new Uint32Array(vertCount);
  for (let i = 0; i < vertCount; i += 1) indices[i] = i;
  return geometry.define({
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    uvs: new Float32Array(uv),
    indices,
    attributes: {
      barycentric: { itemSize: 3, data: new Float32Array(bary) }
    }
  });
}

/** Aura3D 6.4.2 `splats.sdfPixelDiorama` — bakes a holographic vault diamond SDF sculpture and materializes its cloud into crisp instanced pixel blocks (WebGPU + WebGL2 safe). */
function buildVaultSdfDiamondDioramaNode(position: readonly [number, number, number]): AuraNodeInput {
  const diamondSdf = splats.union([
    splats.smoothUnion(0.08, [
      splats.box({ center: [0, 0.05, 0], halfExtents: [0.28, 0.28, 0.28], rotation: [Math.PI / 4, Math.PI / 4, 0], color: "#73eff7" }),
      splats.sphere({ center: [0, 0.05, 0], radius: 0.24, color: "#41a6f6" })
    ]),
    splats.torus({ center: [0, 0.05, 0], majorRadius: 0.44, minorRadius: 0.055, rotation: [Math.PI / 3, 0.4, 0], color: "#ffcd75" }),
    splats.cylinder({ center: [0, -0.34, 0], radius: 0.32, halfHeight: 0.06, color: "#3b5dc9" })
  ]);
  const diorama = splats.sdfPixelDiorama(diamondSdf, {
    name: "vault-sdf-diamond-baked",
    splats: 180,
    palette: "sweetie16",
    pixelHeight: 180,
    outline: true,
    castShadows: false
  });
  const { count, positions, scales, colors } = diorama.cloud;
  const transforms: AuraTransformSpec[] = [];
  const hexColors: string[] = [];
  const toHex = (v: number): string => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3;
    const s = Math.max(0.045, Math.min(0.14, Math.max(scales[i3] ?? 0.06, scales[i3 + 1] ?? 0.06) * 1.15));
    transforms.push({
      position: [positions[i3]!, positions[i3 + 1]!, positions[i3 + 2]!],
      scale: [s, s, s]
    });
    hexColors.push(`#${toHex(colors[i3]!)}${toHex(colors[i3 + 1]!)}${toHex(colors[i3 + 2]!)}`);
  }
  return instances.box({
    name: VAULT_SDF_DIORAMA_NODE,
    transforms,
    colors: hexColors,
    material: material.pbr({
      name: "vault-sdf-diorama-voxel",
      color: "#ffffff",
      emissive: "#41a6f6",
      emissiveIntensity: 0.38,
      practical: true,
      roughness: 0.24,
      metalness: 0.18
    }),
    castShadow: false,
    receiveShadow: false
  })
    .position(position[0], position[1], position[2])
    .runtime(game.runtimeNode(VAULT_SDF_DIORAMA_NODE, { tags: ["vault-fx"] }))
    .toJSON();
}
/** Aura3D 6.4.2 tactical LED console billboards flanking the vault backbox wings. */
const VAULT_CONSOLE_LED_LEFT = material.ledBillboard({
  scanlines: 0.38,
  pixelPitch: 5.5,
  glitch: 0.16,
  emissiveIntensity: 1.85,
  accentColor: "#38e1ff",
  seed: 6461
});
const VAULT_CONSOLE_LED_RIGHT = material.ledBillboard({
  scanlines: 0.38,
  pixelPitch: 5.5,
  glitch: 0.18,
  emissiveIntensity: 1.85,
  accentColor: "#ff3df0",
  seed: 6462
});
/** Aura3D 6.4.2 refractive shockwave builder for vault breaches, bank clears, and bumper impacts. */
export const VAULT_BREACH_SHOCKWAVE = effects.shockwave({
  name: "vault-breach-shockwave",
  origin: [0, -500, 0],
  maxRadius: 2.6,
  distortion: 0.38,
  duration: 0.55,
  ringWidth: 0.15,
  chromaticSplit: 0.22,
  tint: "#ffd24d"
});
VAULT_BREACH_SHOCKWAVE.update(1.0);
const VAULT_TREAD_PLATE = material.diamondPlate({ name: "vault diamond-plate trim", color: "#2d3340", roughness: 0.34, envMapIntensity: 1.2 });
const RUBBER_WHITE = material.rubber({ name: "rubber ring white", color: "#eeeae0", roughness: 0.62 });
const SLING_PLASTIC = material.lacquer({ name: "slingshot magenta plastic", color: "#6e0f57", roughness: 0.22, clearcoat: 1 });
/**
 * 6.0: the pop-bumper caps are mother-of-pearl acrylic: a full clearcoat over a thin-film iridescent layer, and (6.0 pass 2)
 * real transmission, so the cap reads as a lit acrylic dome over its neon ring instead of an opaque lacquer disc. Real GPU
 * (pass 2): glass caps cost ~5% frame rate; glass plus a playfield reflection probe cost ~18%, so the probe is not mounted.
 */
const BUMPER_CAP = material.pbr({
  name: "pop bumper pearl acrylic cap",
  color: "#fff4e4",
  roughness: 0.08,
  metallic: 0,
  clearcoat: 1,
  clearcoatRoughness: 0.03,
  iridescence: 0.75,
  iridescenceIOR: 1.35,
  iridescenceThicknessRange: [180, 520],
  transmission: 0.82,
  thickness: 0.06,
  ior: 1.49,
  attenuationColor: "#ffd27a",
  attenuationDistance: 0.12
});
const BUMPER_BODY = material.lacquer({ name: "pop bumper black body", color: "#120d16", roughness: 0.2, clearcoat: 1 });
const TARGET_LENS = material.emissive({ name: "drop target housing lens", color: "#3a2208", emissive: "#ffb640", emissiveIntensity: 1.5 });
const TARGET_HOUSING = material.lacquer({ name: "drop target black housing", color: "#0d0b10", roughness: 0.3, clearcoat: 0.8 });
/** Magenta under-glow halo riding the felt under each ball (lamp-lit insert ring, practical). */
const BALL_HALO_NEON = material.neon({ name: "ball halo magenta neon", color: "#2a0a2e", emissive: "#ff3df0", emissiveIntensity: 1.2 });
/** Contact shadow disc pinned under each ball on the felt. */
const BALL_CONTACT_SHADOW = material.pbr({
  name: "ball contact shadow",
  color: "#000000",
  roughness: 1,
  alphaMode: "blend",
  opacity: 0.62,
  depthWrite: false
});
const WALL_GREEN_INLAY = material.neon({ name: "cabinet wall bank-green inlay", color: "#06281a", emissive: "#1fd17a", emissiveIntensity: 0.9 });
/** Backlit cabinet side panel: deep plum, emissive kept under the bloom threshold (1.4) so it reads as a soft glow. */
const SIDE_ART_GLOW = material.emissive({ name: "cabinet side art backlit plum", color: "#0a050c", emissive: "#2a0c30", emissiveIntensity: 0.3, roughness: 0.3 });
const SIDE_ART_CYAN = material.neon({ name: "cabinet side art cyan line", color: "#06202a", emissive: "#38e1ff", emissiveIntensity: 0.45 });
const MAGENTA_INLAY = material.neon({ name: "cabinet magenta pinstripe", color: "#2a0a2e", emissive: "#ff3df0", emissiveIntensity: 0.8 });
export const FLIPPER_CAR_PAINT = material.clearcoatPaint({ name: "flipper burgundy lacquer", color: "#c0243f", clearcoat: 1 });
export const FLIPPER_TIP_RUBBER = material.blackRubber({ name: "flipper tip rubber", color: "#111827", roughness: 0.92 });
/** Kept for the route's material exports; the guides are chrome now. */
export const GUIDE_RAMP_GLASS = material.frostedGlass({ name: "guide ramp frosted glass", color: "#38bdf8", opacity: 0.42 });
const FLOOR = material.reflectiveFloor({ name: "arcade floor", color: "#060509", roughness: 0.3, metallic: 0, clearcoat: 0.5, clearcoatRoughness: 0.1 });
// 6.0: the neon (bumper rings, sling accents, vault portal) +35% so each lamp blooms into a halo on the clearcoat.
// 6.0 pass 2: hot neon (bloom keeps its authored strength on 6.0), so each ring throws a halo through its acrylic cap.
const BUMPER_NEON_RING = material.neon({ name: "bumper neon ring", color: "#3a2a08", emissive: "#ffc94a", emissiveIntensity: 4.6 });
const SLING_NEON_ACCENT = material.neon({ name: "slingshot neon accent", color: "#1e0b1a", emissive: "#ff3df0", emissiveIntensity: 4 });
const VAULT_PORTAL_NEON = material.neon({ name: "vault portal neon", color: "#0b1120", emissive: "#38e1ff", emissiveIntensity: 4.4 });
export const TARGET_ON = material.emissive({ name: "target insert lit", color: "#ffb830", emissive: "#ff9a1f", emissiveIntensity: 1.8 });
/** A knocked-down target keeps a lit green face (like a lit bank lamp), so a cleared slot reads as a lamp, not a grey box. */
export const TARGET_DOWN = material.emissive({ name: "target insert down", color: "#0f5a2c", emissive: "#3ddc84", emissiveIntensity: 1.6 });
export const BANK_LAMP_ON = material.emissive({ name: "bank lamp on", color: "#0f5a2c", emissive: "#3ddc84", emissiveIntensity: 2.5 });
export const BANK_LAMP_OFF = material.emissive({ name: "bank lamp off", color: "#1e1824", emissive: "#805030", emissiveIntensity: 0.28 });

// ------------------------------------------------------------------- builders --
type Vec3 = readonly [number, number, number];

function box(name: string, mat: AuraMaterialSpec, at: Vec3, size: Vec3, rotY = 0, shadow = true): AuraNodeInput {
  return primitives.box({ name, material: mat, castShadow: shadow, receiveShadow: true })
    .position(at[0], at[1], at[2])
    .rotate(0, rotY, 0)
    .scale([size[0], size[1], size[2]]);
}

function cylinder(name: string, mat: AuraMaterialSpec, at: Vec3, size: Vec3, params?: { radiusTop?: number; radiusBottom?: number }): AuraNodeInput {
  return primitives.cylinder({ name, material: mat, castShadow: true, receiveShadow: true, ...(params ? { params } : {}) })
    .position(at[0], at[1], at[2])
    .scale([size[0], size[1], size[2]]);
}

/** A cylinder lying along the XZ direction `yaw` (0 = +X): rails, rubber bands, wire guides. */
function bar(name: string, mat: AuraMaterialSpec, at: Vec3, length: number, diameter: number, yaw: number): AuraNodeInput {
  // YZX applies the Z quarter turn first (cylinder axis Y -> X), then the yaw, so the bar runs along (cos yaw, 0, -sin yaw).
  return primitives.cylinder({ name, material: mat, castShadow: true, receiveShadow: true, rotation: [0, yaw, Math.PI / 2], rotationOrder: "YZX" })
    .position(at[0], at[1], at[2])
    .scale([diameter, length, diameter]);
}

/** Flat torus ring on the felt (unit torus major radius 0.43, lies in XY by default). */
function flatRing(name: string, mat: AuraMaterialSpec, at: Vec3, radius: number, shadow = false): AuraNodeInput {
  const s = radius / 0.43;
  return primitives.torus({ name, material: mat, castShadow: shadow, receiveShadow: true })
    .position(at[0], at[1], at[2])
    .rotate(Math.PI / 2, 0, 0)
    .scale([s, s, s]);
}

/** Tag a neon accent as a runtime lamp so main.ts can drive it from tableLamps(). */
function lamp(
  shape: "box" | "cylinder" | "torus",
  name: string,
  mat: AuraMaterialSpec,
  at: Vec3,
  size: Vec3,
  rotation: Vec3 = [0, 0, 0]
): AuraNodeInput {
  return primitives[shape]({ name, material: mat, castShadow: false, receiveShadow: false })
    .position(at[0], at[1], at[2])
    .rotate(rotation[0], rotation[1], rotation[2])
    .scale([size[0], size[1], size[2]])
    .runtime(game.runtimeNode(name, { tags: ["table-lamp"] }))
    .toJSON();
}

/** Bevelled slingshot plastic: a 14 cm slab with a 1.5 cm rounded edge that catches the key light. */
const SLING_EXTRUSION = { depth: 0.14, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2 } as const;

/** Rubber-ringed chrome post (sling corners, lane guide ends). */
function post(name: string, x: number, z: number, height = 0.2): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  return [
    cylinder(`${name}-post`, GUIDE_CHROME, [x, y + height / 2, z], [0.06, height, 0.06]),
    cylinder(`${name}-cap`, VAULT_BRASS_RAIL, [x, y + height + 0.012, z], [0.09, 0.024, 0.09]),
    flatRing(`${name}-rubber`, RUBBER_WHITE, [x, y + height * 0.55, z], 0.055, true)
  ];
}

// -------------------------------------------------------------- cabinet shell --

/**
 * Cabinet around the felt (|x| <= 2.85, z in [-4.15, 4.15]): rounded polished-gold side rails, wide black-lacquer
 * cabinet bodies with gold and magenta pinstripes and a bank-green inlay. The bodies run out to |x| = 10 and the back
 * body rises behind the table, so the landscape camera never sees past the cabinet into an empty corner.
 */
function cabinetNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  const out: AuraNodeInput[] = [
    primitives.box({ name: "arcade-floor", material: FLOOR, castShadow: false, receiveShadow: true })
      .position(0, premiumTablePlacement().position[1] - 0.05, 0)
      .scale([40, 0.1, 40]),
    // Felt body under the printed bed.
    primitives.box({ name: "playfield-felt", material: CABINET_LACQUER, castShadow: false, receiveShadow: true })
      .position(0, y - 0.065, 0)
      .scale([5.7, 0.12, 8.3])
  ];
  for (const side of [-1, 1] as const) {
    const tag = side < 0 ? "left" : "right";
    out.push(
      // Inner side board up to the rail, then the wide lacquer cabinet top.
      box(`cabinet-${tag}-sideboard`, SIDEBOARD_LACQUER, [side * 2.92, y + 0.2, 0], [0.16, 0.4, 8.5]),
      box(`cabinet-wall-${tag}-body`, CABINET_LACQUER, [side * 6.5, y + 0.12, -0.6], [7.0, 0.72, 13]),
      bar(`cabinet-${tag}-rail`, VAULT_BRASS_RAIL, [side * 2.95, y + 0.43, 0], 8.6, 0.17, Math.PI / 2),
      box(`cabinet-wall-${tag}-trim-inner`, GOLD_DEEP, [side * 3.2, y + 0.485, -0.1], [0.08, 0.02, 9.4], 0, false),
      primitives.box({ name: `cabinet-wall-${tag}-magenta`, material: MAGENTA_INLAY, castShadow: false, receiveShadow: false })
        .position(side * 3.34, y + 0.485, -0.1)
        .scale([0.025, 0.02, 9.4]),
      box(`cabinet-wall-${tag}-trim-outer`, VAULT_BRASS_RAIL, [side * 3.5, y + 0.485, -0.1], [0.06, 0.02, 9.4], 0, false),
      primitives.box({ name: `cabinet-wall-${tag}-inlay`, material: WALL_GREEN_INLAY, castShadow: false, receiveShadow: false })
        .position(side * 3.0, y + 0.37, -0.1)
        .scale([0.02, 0.03, 8.4]),
      ...cabinetSideArtNodes(side, tag)
    );
  }
  out.push(
    box("cabinet-wall-back-body", CABINET_LACQUER, [0, y + 0.4, -6.0], [20, 1.4, 3.6]),
    bar("cabinet-back-rail", VAULT_BRASS_RAIL, [0, y + 0.43, -4.22], 6.05, 0.17, 0),
    box("cabinet-back-board", SIDEBOARD_LACQUER, [0, y + 0.2, -4.25], [5.85, 0.4, 0.2]),
    box("cabinet-wall-back-trim", GOLD_DEEP, [0, y + 1.12, -4.2], [6.4, 0.03, 0.06], 0, false),
    ...backboxNodes(),
    box("cabinet-wall-front-body", CABINET_LACQUER, [0, y + 0.02, 5.6], [20, 0.5, 2.6]),
    box("cabinet-apron", VAULT_TREAD_PLATE, [0, y + 0.13, 4.3], [5.9, 0.26, 0.32]),
    bar("cabinet-front-rail", VAULT_BRASS_RAIL, [0, y + 0.29, 4.42], 6.05, 0.12, 0)
  );
  return out;
}

/**
 * Printed cabinet side art on the wide lacquer tops (the landscape frame's outer thirds were plain black): a dim plum
 * backlit panel (below the bloom threshold, so it glows without flaring) framed by a gold pinstripe, with a magenta
 * and a cyan neon line running the table length. Portrait never sees it (the rails run off the screen edges).
 */
function cabinetSideArtNodes(side: -1 | 1, tag: string): AuraNodeInput[] {
  const top = VISUAL_Y_OFFSET + 0.485;
  // Lines ride 1.5 cm proud of the panel (no coplanar faces, so no z-fighting at grazing angles).
  const strip = (name: string, mat: AuraMaterialSpec, x: number, width: number, length: number, lift = 0): AuraNodeInput =>
    primitives.box({ name, material: mat, castShadow: false, receiveShadow: false })
      .position(side * x, top + lift, -0.1)
      .scale([width, 0.02, length]);
  return [
    strip(`cabinet-${tag}-side-art`, SIDE_ART_GLOW, 4.85, 1.7, 8.6),
    strip(`cabinet-${tag}-side-art-gold-inner`, VAULT_BRASS_RAIL, 3.95, 0.05, 8.8, 0.015),
    strip(`cabinet-${tag}-side-art-gold-outer`, VAULT_BRASS_RAIL, 5.75, 0.05, 8.8, 0.015),
    strip(`cabinet-${tag}-side-art-magenta`, MAGENTA_INLAY, 4.3, 0.04, 8.2, 0.015),
    strip(`cabinet-${tag}-side-art-cyan`, SIDE_ART_CYAN, 5.4, 0.05, 8.2, 0.015)
  ];
}

/**
 * Backbox standing on the cabinet back: lacquer box with a gold frame and the backglass art (emissive, a practical:
 * a backglass is a lit panel). The table camera sees its lower edge across the whole top of the frame.
 */
function backboxNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  const art = backglassArt();
  const glass = art
    ? material.emissive({ name: "backglass art", color: "#ffffff", texture: art as AuraMaterialSpec["texture"], emissive: "#ffffff", emissiveMap: art as AuraMaterialSpec["emissiveMap"], emissiveIntensity: 0.9, roughness: 0.12, practical: true })
    : material.neon({ name: "backglass plain", color: "#140b1a", emissive: "#ff3df0", emissiveIntensity: 0.4 });
  const w = 6.2, h = w / BACKGLASS_ASPECT, z = -4.95, base = y + 1.05;
  return [
    box("backbox-body", CABINET_LACQUER, [0, base + h / 2, z - 0.35], [w + 0.5, h + 0.4, 0.7]),
    primitives.plane({ name: "backglass", material: glass, castShadow: false, receiveShadow: false })
      .position(0, base + h / 2, z + 0.006)
      .rotate(Math.PI / 2, 0, 0)
      .scale([w, 1, h]),
    box("backbox-frame-bottom", VAULT_BRASS_RAIL, [0, base - 0.02, z + 0.02], [w + 0.2, 0.08, 0.08]),
    box("backbox-frame-left", VAULT_BRASS_RAIL, [-(w / 2 + 0.06), base + h / 2, z + 0.02], [0.08, h + 0.1, 0.08]),
    box("backbox-frame-right", VAULT_BRASS_RAIL, [w / 2 + 0.06, base + h / 2, z + 0.02], [0.08, h + 0.1, 0.08])
  ];
}

// ------------------------------------------------------------ table mechanics --

const BUMPERS = [
  { tag: "left", x: -0.9, z: -1.7, jewel: "ruby" as const, seed: 1.3 },
  { tag: "right", x: 0.9, z: -1.7, jewel: "emerald" as const, seed: 2.7 },
  { tag: "center", x: 0, z: -0.7, jewel: "imperial" as const, seed: 4.1 }
] as const;

export const BUMPER_COORDS = BUMPERS;

/** Art Deco warm brass wall sconces & subtle volumetric golden spotlight beams sweeping across the vault deck. */
function artDecoSconceAndBeamNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  const out: AuraNodeInput[] = [];
  const sconceZ = [-1.4, 0.55] as const;
  let sconceIdx = 0;
  for (const side of [-1, 1] as const) {
    const tag = side < 0 ? "left" : "right";
    for (const sz of sconceZ) {
      const id = `sconce-brass-${sconceIdx}`;
      sconceIdx += 1;
      // Stepped Art Deco fluted brass sconce bracket mounted along the inner brass rail
      out.push(
        primitives.cylinder({
          name: id,
          material: material.custom(brassSconceSpec(0.68)),
          castShadow: false,
          receiveShadow: true,
          params: { radiusTop: 0.42, radiusBottom: 0.62 }
        })
          .position(side * 2.84, y + 0.54, sz)
          .scale([0.16, 0.24, 0.24])
          .runtime(game.runtimeNode(id, { tags: ["sconce", "brass-sheen"] }))
          .toJSON(),
        primitives.sphere({
          name: `sconce-lens-${tag}-${sconceIdx}`,
          material: material.neon({ name: "sconce amber glass", color: "#ffcf66", emissive: "#ffb338", emissiveIntensity: 2.6 }),
          castShadow: false,
          receiveShadow: false
        })
          .position(side * 2.76, y + 0.52, sz)
          .scale([0.11, 0.14, 0.14])
      );
    }
    // Subtle volumetric golden spotlight cone sweeping from the upper brass sconce toward the central vault dial
    const beamId = `vault-beam-${tag}`;
    out.push(
      primitives.cylinder({
        name: beamId,
        material: material.custom(goldenBeamSpec(0.13)),
        castShadow: false,
        receiveShadow: false,
        params: { radiusTop: 0.12, radiusBottom: 1.05, openEnded: true }
      })
        .position(side * 1.38, y + 0.44, -0.82)
        .rotate(0.16, side * 0.22, side * 1.24)
        .scale([1.15, 3.05, 1.15])
        .runtime(game.runtimeNode(beamId, { tags: ["volumetric-beam"] }))
        .toJSON()
    );
  }
  return out;
}

/** Pop bumper (sim collider 0.48 m square): chrome skirt, black body, lit gold ring (runtime lamp), dispersive crystal jewel dome, brass collar & spark burst disc. */
function popBumperNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  return BUMPERS.flatMap(({ tag, x, z, jewel, seed }) => [
    cylinder(`bumper-skirt-${tag}`, BUMPER_TITANIUM, [x, y + 0.025, z], [0.64, 0.05, 0.64], { radiusTop: 0.42, radiusBottom: 0.5 }),
    cylinder(`bumper-body-${tag}`, BUMPER_BODY, [x, y + 0.12, z], [0.46, 0.15, 0.46]),
    lamp("torus", `bumper-ring-${tag}`, BUMPER_NEON_RING, [x, y + 0.16, z], [0.62, 0.62, 1.6], [Math.PI / 2, 0, 0]),
    cylinder(`bumper-cap-${tag}`, BUMPER_CAP, [x, y + 0.235, z], [0.52, 0.05, 0.52], { radiusTop: 0.46, radiusBottom: 0.5 }),
    // Multi-bounce dispersive ruby/emerald crystal jewel dome catching chromatic light & flashing on impact
    primitives.sphere({
      name: `bumper-jewel-${tag}`,
      material: material.custom(bumperJewelSpec(jewel)),
      castShadow: false,
      receiveShadow: false,
      params: { widthSegments: 24, heightSegments: 16 }
    })
      .position(x, y + 0.268, z)
      .scale([0.42, 0.16, 0.42])
      .runtime(game.runtimeNode(`bumper-jewel-${tag}`, { tags: ["bumper-jewel"] }))
      .toJSON(),
    primitives.cylinder({
      name: `bumper-crown-${tag}`,
      material: material.custom(brassSconceSpec(0.55)),
      castShadow: false,
      receiveShadow: true
    })
      .position(x, y + 0.345, z)
      .scale([0.14, 0.025, 0.14])
      .runtime(game.runtimeNode(`bumper-crown-${tag}`, { tags: ["brass-sheen"] }))
      .toJSON(),
    flatRing(`bumper-cap-rim-${tag}`, VAULT_BRASS_RAIL, [x, y + 0.272, z], 0.24, false),
    // Molten-gold impact shockwave & radial spark-flare disc triggered on bumper strikes
    primitives.plane({
      name: `bumper-burst-${tag}`,
      material: material.custom(goldBurstSpec(seed)),
      castShadow: false,
      receiveShadow: false
    })
      .position(x, y + 0.26, z)
      .scale([1.45, 1, 1.45])
      .runtime(game.runtimeNode(`bumper-burst-${tag}`, { tags: ["bumper-burst"] }))
      .toJSON()
  ]);
}

/**
 * Slingshots: the sim kicker is a 1.28 m line at (+-1.2, 2.1) turned -+0.67 rad. Each sling is a magenta plastic
 * triangle (extruded, bevelled) with a white rubber band along the kicker line, chrome posts at the three corners and
 * a neon accent strip (runtime lamp) along the rubber face.
 */
function slingNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  const out: AuraNodeInput[] = [];
  for (const side of [-1, 1] as const) {
    const tag = side < 0 ? "left" : "right";
    const yaw = side < 0 ? -0.67 : 0.67;
    const half = 0.64;
    const dx = Math.cos(yaw) * half, dz = -Math.sin(yaw) * half;
    const ends: readonly (readonly [number, number])[] = [[side * 1.2 - dx, 2.1 - dz], [side * 1.2 + dx, 2.1 + dz]];
    const top = ends[0]![1] < ends[1]![1] ? ends[0]! : ends[1]!;
    const bottom = top === ends[0] ? ends[1]! : ends[0]!;
    // Third corner: outboard, under the outer end of the kicker line (the triangle sits behind the rubber).
    const outerEnd = Math.abs(top[0]) > Math.abs(bottom[0]) ? top : bottom;
    const innerEnd = outerEnd === top ? bottom : top;
    const corner: readonly [number, number] = [outerEnd[0], innerEnd[1]];
    // Shape in (x, -z) so that a -90 degree turn about X lays it on the felt with depth going up.
    const inset = 0.07;
    const cx = (top[0] + bottom[0] + corner[0]) / 3, cz = (top[1] + bottom[1] + corner[1]) / 3;
    const shrink = (p: readonly [number, number]): [number, number] => {
      const vx = p[0] - cx, vz = p[1] - cz, l = Math.hypot(vx, vz);
      return [p[0] - (vx / l) * inset, -(p[1] - (vz / l) * inset)];
    };
    out.push(
      primitives.extrude({
        name: `sling-plastic-${tag}`,
        material: SLING_PLASTIC,
        castShadow: true,
        receiveShadow: true,
        params: { shape: [shrink(top), shrink(corner), shrink(bottom)], ...SLING_EXTRUSION }
      }).position(0, y + 0.015, 0).rotate(-Math.PI / 2, 0, 0),
      bar(`sling-rubber-${tag}`, RUBBER_WHITE, [side * 1.2, y + 0.11, 2.1], 1.3, 0.07, yaw),
      lamp("box", `sling-neon-${tag}`, SLING_NEON_ACCENT, [side * 1.2, y + 0.155, 2.1], [1.08, 0.022, 0.03], [0, yaw, 0]),
      ...post(`sling-${tag}-top`, top[0], top[1], 0.18),
      ...post(`sling-${tag}-bottom`, bottom[0], bottom[1], 0.18),
      ...post(`sling-${tag}-corner`, corner[0], corner[1], 0.18)
    );
  }
  return out;
}

/** Chrome lane guides over the sim's guide colliders (inlane deflectors, orbit guide, shooter lane, habitrail plate). */
function laneGuideNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  const out: AuraNodeInput[] = [];
  const guide = (name: string, cx: number, cz: number, halfLength: number, yaw: number, height: number): void => {
    const dx = Math.cos(yaw) * halfLength, dz = -Math.sin(yaw) * halfLength;
    out.push(
      box(`${name}-base`, SIDEBOARD_LACQUER, [cx, y + height / 2, cz], [halfLength * 2, height, 0.1], yaw),
      bar(`${name}-rail`, GUIDE_CHROME, [cx, y + height + 0.02, cz], halfLength * 2, 0.05, yaw),
      box(`${name}-stripe`, GOLD_DEEP, [cx, y + height * 0.5, cz], [halfLength * 2 - 0.04, 0.02, 0.105], yaw, false),
      ...post(`${name}-a`, cx - dx, cz - dz, height + 0.04),
      ...post(`${name}-b`, cx + dx, cz + dz, height + 0.04)
    );
  };
  guide("guide-inlane-left", -1.78, 3.72, 0.95, -0.244, 0.16);
  guide("guide-inlane-right", 1.78, 3.72, 0.95, 0.244, 0.16);
  guide("guide-orbit-left", -1.914, -2.67, 0.75, -2.03, 0.18);
  guide("guide-habitrail", 2.35, -3.15, 0.75, -0.785, 0.18);
  // Shooter lane wall: chrome-capped lacquer wall over the lane-inner-wall collider.
  out.push(
    box("shooter-lane-wall", SIDEBOARD_LACQUER, [2.2, y + 0.12, 0.7], [0.14, 0.24, 6.6]),
    bar("shooter-lane-rail", GUIDE_CHROME, [2.2, y + 0.26, 0.7], 6.6, 0.06, Math.PI / 2)
  );
  return out;
}

/**
 * Decorative wire habitrail over the left side: two steel wires and gold hoops on posts, high above the ball (top
 * 0.55 to 0.8 m over the felt, the ball tops out at 0.28), from the upper-left corner down to the left inlane.
 */
function wireRampNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  const path = (dx: number): Vec3[] => [
    [-1.7 + dx, y + 0.78, -3.75],
    [-2.35 + dx, y + 0.74, -3.1],
    [-2.5 + dx, y + 0.66, -1.6],
    [-2.5 + dx, y + 0.58, 0.2],
    [-2.42 + dx, y + 0.42, 1.45],
    [-2.3 + dx, y + 0.24, 2.05]
  ];
  const wire = (name: string, dx: number, lift: number): AuraNodeInput =>
    primitives.tube({
      name,
      material: BUMPER_TITANIUM,
      castShadow: true,
      receiveShadow: true,
      params: { path: path(dx).map(([px, py, pz]) => [px, py + lift, pz] as Vec3), radius: 0.011, tubularSegments: 96, radialSegments: 8 }
    });
  const out: AuraNodeInput[] = [wire("wire-ramp-left-a", -0.09, 0), wire("wire-ramp-left-b", 0.09, 0), wire("wire-ramp-left-top", 0, 0.1)];
  for (const [px, pz, py] of [[-2.5, -1.6, 0.66], [-2.5, 0.2, 0.58], [-2.42, 1.45, 0.42]] as const) {
    out.push(
      cylinder(`wire-ramp-post-${pz}`, GUIDE_CHROME, [px - 0.2, y + py / 2, pz], [0.035, py, 0.035]),
      primitives.torus({ name: `wire-ramp-hoop-${pz}`, material: VAULT_BRASS_RAIL, castShadow: true, receiveShadow: true })
        .position(px, y + py + 0.05, pz)
        .scale([0.26, 0.26, 0.26])
    );
  }
  return out;
}

/** Drop-target housings (static) behind the runtime target faces the sim registers. */
function targetHousingNodes(sim: TableSimulation): AuraNodeInput[] {
  const out: AuraNodeInput[] = [];
  for (const v of sim.visuals) {
    if (!v.name.startsWith("target:")) continue;
    const yaw = targetYaw(v.position[0]);
    const back = 0.07;
    const bx = v.position[0] - Math.sin(yaw) * back, bz = v.position[2] - Math.cos(yaw) * back;
    out.push(
      box(`${v.name}-housing`, TARGET_HOUSING, [bx, VISUAL_Y_OFFSET + 0.06, bz], [0.36, 0.12, 0.12], yaw),
      box(`${v.name}-frame`, VAULT_BRASS_RAIL, [bx, VISUAL_Y_OFFSET + 0.125, bz], [0.38, 0.012, 0.14], yaw, false),
      // Small amber lens on the housing top: a lit bezel the high-angle cameras see even when the face has dropped.
      primitives.box({ name: `${v.name}-lens`, material: TARGET_LENS, castShadow: false, receiveShadow: false })
        .position(bx, VISUAL_Y_OFFSET + 0.134, bz)
        .rotate(0, yaw, 0)
        .scale([0.26, 0.008, 0.06])
    );
  }
  return out;
}

/** Target faces look into the playfield: side banks face the centre line, the centre bank faces the player. */
function targetYaw(x: number): number {
  if (x < -1.5) return Math.PI / 2;
  if (x > 1.5) return -Math.PI / 2;
  return 0;
}

/** Steel vault frame round the chamber mouth: dark-steel jambs over the throat colliders, gold crown, cyan portal. */
function vaultFrameNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  const out: AuraNodeInput[] = [];
  for (const side of [-1, 1] as const) {
    const tag = side < 0 ? "left" : "right";
    out.push(
      box(`vault-jamb-${tag}`, VAULT_STEEL_DARK, [side * 0.575, y + 0.27, -3.62], [0.55, 0.54, 0.76]),
      box(`vault-jamb-${tag}-plate`, VAULT_STEEL, [side * 0.575, y + 0.27, -3.235], [0.5, 0.48, 0.02]),
      box(`vault-arch-${tag}`, VAULT_BRASS_RAIL, [side * 0.85, y + 0.3, -3.55], [0.08, 0.6, 0.7]),
      ...[0.1, 0.27, 0.44].map((h, i) => cylinder(`vault-jamb-${tag}-bolt-${i}`, VAULT_BRASS_RAIL, [side * 0.78, y + h, -3.222], [0.05, 0.02, 0.05]))
    );
  }
  out.push(
    box("vault-arch-crown", VAULT_BRASS_RAIL, VAULT_ARCH_CROWN.at, VAULT_ARCH_CROWN.size),
    lamp("box", "vault-portal-trim", VAULT_PORTAL_NEON, VAULT_PORTAL_TRIM.at, VAULT_PORTAL_TRIM.size),
    // Aura3D 6.4.2 animated vault energy containment barrier across the vault mouth (hidden once breached).
    primitives.plane({ name: "vault-laser-barrier", material: VAULT_FORCE_FIELD, castShadow: false, receiveShadow: false })
      .position(0, y + 0.3, -3.26)
      .rotate(Math.PI / 2, 0, 0)
      .scale([0.92, 1, 0.5])
      .runtime(game.runtimeNode("vault-laser-barrier", { tags: ["vault-fx"] }))
      .toJSON(),
    // Aura3D 6.4.2 `material.dissolve` — glowing security shield burn layer driven by vault breach & bumper hits
    primitives.plane({ name: VAULT_DISSOLVE_SHIELD_NODE, material: VAULT_SECURITY_DISSOLVE, castShadow: false, receiveShadow: false })
      .position(0, y + 0.28, -3.29)
      .rotate(Math.PI / 2, 0, 0)
      .scale([0.84, 1, 0.44])
      .runtime(game.runtimeNode(VAULT_DISSOLVE_SHIELD_NODE, { tags: ["vault-fx"] }))
      .toJSON(),
    // Aura3D 6.4.2 `material.lavaCrust` — molten thermal-lance scorch cut seams inside the steel vault jambs & threshold
    box("vault-thermal-lance-left", VAULT_THERMAL_LANCE_SCORCH, [-0.295, y + 0.27, -3.34], [0.045, 0.48, 0.14], 0, false),
    box("vault-thermal-lance-right", VAULT_THERMAL_LANCE_SCORCH, [0.295, y + 0.27, -3.34], [0.045, 0.48, 0.14], 0, false),
    box("vault-thermal-lance-sill", VAULT_THERMAL_LANCE_SCORCH, [0, y + 0.012, -3.36], [0.64, 0.022, 0.14], 0, false),
    // Aura3D 6.4.2 `material.gemstone` — glittering heist diamonds, rubies & emeralds inside the vault chamber flanking the gold bars
    primitives.sphere({ name: "vault-heist-diamond-center", material: VAULT_HEIST_DIAMOND, castShadow: false, receiveShadow: false, params: { widthSegments: 8, heightSegments: 6 } })
      .position(0, y + 0.21, -3.96).scale([0.14, 0.18, 0.14]).toJSON(),
    primitives.sphere({ name: "vault-heist-ruby-left", material: VAULT_HEIST_RUBY, castShadow: false, receiveShadow: false, params: { widthSegments: 8, heightSegments: 6 } })
      .position(-0.21, y + 0.13, -3.86).scale([0.12, 0.14, 0.12]).toJSON(),
    primitives.sphere({ name: "vault-heist-emerald-right", material: VAULT_HEIST_EMERALD, castShadow: false, receiveShadow: false, params: { widthSegments: 8, heightSegments: 6 } })
      .position(0.21, y + 0.13, -3.86).scale([0.12, 0.14, 0.12]).toJSON(),
    // Aura3D 6.4.2 `text.gpu` + forward-facing SDF `text3D` — live 3D vault multiplier display above the vault back rail
    text3D(VAULT_MULTIPLIER_GPU_TEXT.layout.content, {
      name: VAULT_MULTIPLIER_TEXT_NODE,
      backend: "sdf",
      sdfGlyphAtlas: "shared",
      sdfOcclusion: "show",
      size: 0.34,
      depth: 0.02,
      material: material.emissive({ color: "#ffd24d", emissive: "#ffd24d", emissiveIntensity: 0.88, practical: true }),
      castShadow: false
    })
      .position(0, y + 1.18, -4.18)
      .rotate(-0.38, 0, 0)
      .runtime(game.runtimeNode(VAULT_MULTIPLIER_TEXT_NODE, { tags: ["vault-fx"] }))
      .toJSON(),
    // Aura3D 6.4.2 tactical LED console screens mounted on the cabinet outer flanks.
    primitives.plane({ name: "vault-console-left", material: VAULT_CONSOLE_LED_LEFT, castShadow: false, receiveShadow: false })
      .position(-4.85, y + 0.68, -2.5)
      .rotate(0.55, 0.14, 0)
      .scale([1.45, 1, 0.86]),
    // Aura3D 6.4.2 `material.blueprintWireframe` — holographic bank-vault wireframe schematic floating above the left console
    geometry.custom(buildBarycentricVaultSchematicGeometry(), {
      name: VAULT_BLUEPRINT_NODE,
      material: VAULT_BLUEPRINT_WIREFRAME,
      castShadow: false,
      receiveShadow: false
    })
      .position(-4.85, y + 1.28, -2.5)
      .rotate(0.28, 0.36, 0)
      .runtime(game.runtimeNode(VAULT_BLUEPRINT_NODE, { tags: ["vault-fx"] }))
      .toJSON(),
    primitives.plane({ name: "vault-console-right", material: VAULT_CONSOLE_LED_RIGHT, castShadow: false, receiveShadow: false })
      .position(4.85, y + 0.68, -2.5)
      .rotate(0.55, -0.14, 0)
      .scale([1.45, 1, 0.86]),
    // Aura3D 6.4.2 `splats.sdfPixelDiorama` — materialized holographic pixel-art vault diamond hovering above the right console
    buildVaultSdfDiamondDioramaNode([4.85, y + 1.32, -2.5]),
    // Chamber floor: dark steel diamond-plate tread inside the mouth.
    box("vault-chamber-floor", VAULT_TREAD_PLATE, [0, y + 0.004, -3.66], [0.6, 0.008, 0.68], 0, false)
  );
  return out;
}

/**
 * The vault door the multiball swing animates ("vault-door-visual", posed by vaultPoseTransforms about its +X jamb
 * hinge): a round steel door facing the player with a polished-gold bezel, sixteen locking bolts, a dial ring, a
 * five-spoke gold wheel and a hinge barrel on the +X edge. Local origin = door centre on the felt.
 */
function vaultDoorNode(v: PropVisual): AuraNodeInput {
  const r = VAULT_DOOR_HALF_WIDTH;
  const cy = VAULT_DOOR_HEIGHT / 2;
  const face = 0.07;
  const disc = (name: string, mat: AuraMaterialSpec, radius: number, thickness: number, z: number): AuraNodeInput =>
    primitives.cylinder({ name, material: mat, castShadow: true, receiveShadow: true })
      .position(0, cy, z)
      .rotate(Math.PI / 2, 0, 0)
      .scale([radius * 2, thickness, radius * 2]);
  const ring = (name: string, mat: AuraMaterialSpec, radius: number, z: number, tube = 1): AuraNodeInput =>
    primitives.torus({ name, material: mat, castShadow: true, receiveShadow: true })
      .position(0, cy, z)
      .scale([radius / 0.43, radius / 0.43, (radius / 0.43) * tube]);
  const children: AuraNodeInput[] = [
    disc("vault-door-slab", VAULT_STEEL, r * 0.97, 0.12, 0),
    ring("vault-door-bezel", VAULT_BRASS_RAIL, r * 0.97, face - 0.005, 1.4),
    disc("vault-door-face", VAULT_STEEL_DARK, r * 0.8, 0.02, face - 0.005),
    ring("vault-door-dial", GOLD_DEEP, r * 0.56, face + 0.008),
    disc("vault-door-hub", VAULT_BRASS_RAIL, 0.065, 0.06, face + 0.03)
  ];
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2;
    children.push(
      primitives.cylinder({ name: `vault-door-bolt-${i}`, material: i % 2 === 0 ? VAULT_BRASS_RAIL : GUIDE_CHROME, castShadow: false, receiveShadow: true })
        .position(Math.cos(a) * r * 0.86, cy + Math.sin(a) * r * 0.86, face + 0.006)
        .rotate(Math.PI / 2, 0, 0)
        .scale([0.035, 0.02, 0.035])
    );
  }
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 2;
    const len = r * 0.5;
    children.push(
      primitives.cylinder({ name: `vault-door-spoke-${i}`, material: VAULT_BRASS_RAIL, castShadow: true, receiveShadow: true })
        .position(Math.cos(a) * len * 0.5, cy + Math.sin(a) * len * 0.5, face + 0.05)
        .rotate(0, 0, a - Math.PI / 2)
        .scale([0.026, len, 0.026]),
      primitives.sphere({ name: `vault-door-knob-${i}`, material: VAULT_BRASS_RAIL, castShadow: true, receiveShadow: true })
        .position(Math.cos(a) * len, cy + Math.sin(a) * len, face + 0.05)
        .scale([0.05, 0.05, 0.05])
    );
  }
  children.push(
    primitives.cylinder({ name: "vault-door-hinge", material: VAULT_STEEL, castShadow: true, receiveShadow: true })
      .position(r * 0.98, cy, -0.02)
      .scale([0.07, VAULT_DOOR_HEIGHT * 0.8, 0.07]),
    cylinder("vault-door-hinge-cap", VAULT_BRASS_RAIL, [r * 0.98, cy + VAULT_DOOR_HEIGHT * 0.41, -0.02], [0.08, 0.03, 0.08])
  );
  return group(v.name, children, { position: [0, VISUAL_Y_OFFSET, VAULT_DOOR_HINGE[1]] })
    .runtime(game.runtimeNode(v.name, { tags: ["vault-door"] }))
    .toJSON();
}

/** Contact shadow + magenta halo per pre-registered ball slot, posed under the ball by vaultPoseTransforms. */
function ballDressingNodes(sim: TableSimulation): AuraNodeInput[] {
  const out: AuraNodeInput[] = [];
  for (const visual of sim.visuals) {
    if (!/^ball-\d+$/.test(visual.name)) continue;
    out.push(
      primitives.cylinder({ name: `${visual.name}-shadow`, material: BALL_CONTACT_SHADOW, castShadow: false, receiveShadow: false })
        .position(visual.position[0], VISUAL_Y_OFFSET + BALL_SHADOW_LIFT, visual.position[2])
        .scale([BALL_RADIUS * 2.5, 0.004, BALL_RADIUS * 2.5])
        .runtime(game.runtimeNode(`${visual.name}-shadow`, { tags: ["ball-dressing"] }))
        .toJSON(),
      primitives.torus({ name: `${visual.name}-halo`, material: BALL_HALO_NEON, castShadow: false, receiveShadow: false })
        .position(visual.position[0], VISUAL_Y_OFFSET + BALL_HALO_LIFT, visual.position[2])
        .rotate(Math.PI / 2, 0, 0)
        .scale([BALL_HALO_SCALE, BALL_HALO_SCALE, BALL_HALO_SCALE])
        .runtime(game.runtimeNode(`${visual.name}-halo`, { tags: ["ball-dressing"] }))
        .toJSON()
    );
  }
  return out;
}

/** Printed playfield plane, flipper pivot caps and tip rubbers. */
function playfieldNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  return [
    primitives.plane({ name: "playfield-print", material: printedBed(), castShadow: false, receiveShadow: true })
      .position(0, y + 0.0015, 0)
      .scale([PRINT_HALF_WIDTH * 2, 1, PRINT_HALF_DEPTH * 2]),
    cylinder("flipper-left-pivot", VAULT_BRASS_RAIL, [-0.85, y + 0.2, 3.15], [0.1, 0.03, 0.1]),
    cylinder("flipper-right-pivot", VAULT_BRASS_RAIL, [0.85, y + 0.2, 3.15], [0.1, 0.03, 0.1]),
    // Black-rubber flipper tip cushions synced with left/right flipper bats.
    primitives.cylinder({ name: "flipper-left-tip", material: FLIPPER_TIP_RUBBER, castShadow: true, receiveShadow: true })
      .position(-0.2, y + 0.16, 2.68)
      .scale([0.18, 0.2, 0.18])
      .runtime(game.runtimeNode("flipper-left-tip", { tags: ["flipper-tip", "physics-synced"] }))
      .toJSON(),
    primitives.cylinder({ name: "flipper-right-tip", material: FLIPPER_TIP_RUBBER, castShadow: true, receiveShadow: true })
      .position(0.2, y + 0.16, 2.68)
      .scale([0.18, 0.2, 0.18])
      .runtime(game.runtimeNode("flipper-right-tip", { tags: ["flipper-tip", "physics-synced"] }))
      .toJSON()
  ];
}

/** Sim visual registration -> scene node. The salvaged flipper id renders the FlipperReal GLB. */
function flipperTrimNode(side: "left" | "right", v: PropVisual): AuraNodeInput {
  // Group carries the bat pose every frame; the plate lies flat on the bat top.
  return group(`flipper-${side}-trim`, [
    model(assets.vaultFlipperTrim, {
      name: `flipper-${side}-trim-plate`,
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: FLIPPER_TRIM_LENGTH,
      castShadow: true,
      receiveShadow: true
    })
      .position(0, 0.11, FLIPPER_TRIM_HALF_WIDTH)
      .rotate(-Math.PI / 2, 0, 0)
  ], { position: [v.position[0], v.position[1] + VISUAL_Y_OFFSET, v.position[2]], rotation: [v.rotation.x, v.rotation.y, v.rotation.z] })
    .runtime(game.runtimeNode(`flipper-${side}-trim`, { tags: ["flipper-trim", "physics-synced"] }))
    .toJSON();
}

function visualNode(v: PropVisual): AuraNodeInput {
  const y = v.position[1] + VISUAL_Y_OFFSET;
  if (v.source === "model" && v.typedAsset === "vaultBreakersVaultDoor") return vaultDoorNode(v);
  if (v.source === "model" && v.typedAsset === "vaultBreakersBall") {
    // The in-play ball is a true sphere (outward normals): the typed ball GLB is wound and normalled inward (every
    // face, measured from the file), so it shaded as a black hole with a thin rim on the dark bed. Same runtime id and
    // physics radius; vaultPoseTransforms poses it from the solver every frame.
    return primitives.sphere({ name: v.name, material: PINBALL_HERO_CHROME, castShadow: true, receiveShadow: true, params: { widthSegments: 48, heightSegments: 24 } })
      .position(v.position[0], y, v.position[2])
      .scale([BALL_RADIUS * 2, BALL_RADIUS * 2, BALL_RADIUS * 2])
      .runtime(game.runtimeNode(v.name, { tags: ["physics-synced", "hero-ball"] })).toJSON();
  }
  if (v.source === "model") {
    const isFlipper = v.typedAsset === "vaultBreakersFlipper";
    const asset = isFlipper ? assets.vaultBreakersFlipperReal : assets.vaultBreakersBall;
    const mat = isFlipper ? FLIPPER_CAR_PAINT : PINBALL_HERO_CHROME;
    return model(asset, {
      name: v.name,
      role: v.typedAsset === "vaultBreakersBall" ? "primaryCharacter" : "setDressing",
      scaleMode: "fit",
      targetMaxDimension: v.targetMaxDimension ?? 1,
      material: mat,
      castShadow: true,
      receiveShadow: true
    })
      .position(v.position[0], y, v.position[2])
      .rotate(v.rotation.x, v.rotation.y, v.rotation.z)
      .runtime(game.runtimeNode(v.name, { tags: ["typed-asset", "physics-synced"] })).toJSON();
  }
  // Drop-target face at the sim sensor, facing into the playfield; main.ts swaps its lamp material and drops it.
  return primitives.box({ name: v.name, material: TARGET_ON, castShadow: true, receiveShadow: true })
    .position(v.position[0], y, v.position[2])
    .rotate(0, targetYaw(v.position[0]), 0)
    .scale([0.28, 0.24, 0.06])
    .runtime(game.runtimeNode(v.name, { tags: ["target-insert"] })).toJSON();
}

/** Drawn y of a standing drop-target face, and how far it sinks when knocked down (its lit top stays 2.5 cm proud of the bezel). */
export const TARGET_FACE_Y = 0.2 + VISUAL_Y_OFFSET;
export const TARGET_DROP_DEPTH = 0.17;

export function buildVaultScene(sim: TableSimulation) {
  const table = premiumTablePlacement();
  const flipperVisuals = sim.visuals.filter((v) => v.name === "flipper-left" || v.name === "flipper-right");
  const nodes: AuraNodeInput[] = [
    ...cabinetNodes(),
    ...playfieldNodes(),
    ...artDecoSconceAndBeamNodes(),
    ...popBumperNodes(),
    ...slingNodes(),
    ...laneGuideNodes(),
    ...wireRampNodes(),
    ...targetHousingNodes(sim),
    ...vaultFrameNodes(),
    // Premium generated cabinet (legs, body) under the procedural cabinet top.
    model(assets.vaultPremiumTable, {
      name: "vault-premium-cabinet",
      role: "primaryWorld",
      scaleMode: "fit",
      targetMaxDimension: PREMIUM_RAW_MAX_DIMENSION * PREMIUM_TABLE_SCALE,
      castShadow: true,
      receiveShadow: true
    }).position(table.position[0], table.position[1], table.position[2]).rotate(table.pitch, 0, 0),
    ...flipperVisuals.map((v) => flipperTrimNode(v.name === "flipper-left" ? "left" : "right", v)),
    // The bank's strongroom door stands in front of the backglass behind the chamber; its generated glassy PBR is
    // replaced by satin steel so it reads as a vault door, not a crystal. Gold bars wait inside the mouth.
    group(STRONGROOM_ID, [
      model(assets.vaultDoorMassive, {
        name: "vault-strongroom-mesh",
        role: "setDressing",
        scaleMode: "fit",
        targetMaxDimension: 1.5,
        material: STRONGROOM_STEEL,
        castShadow: true,
        receiveShadow: true
      })
    ], { position: [0, VISUAL_Y_OFFSET + 0.4, -4.55] })
      .runtime(game.runtimeNode(STRONGROOM_ID, { tags: ["set-dressing"] })),
    model(assets.vaultGoldBars, {
      name: "generated-vault-gold-bars",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 0.34,
      castShadow: true,
      receiveShadow: true
    }).position(0, VISUAL_Y_OFFSET, -3.86),
    // The next ball waiting in the shooter lane: shown only while a serve is
    // awaited (captiveBallVisible), so it never sits frozen beside a live ball.
    // The typed ball GLB is wound inside out; a mirrored (negative) scale turns its faces and normals outward.
    group("plunger-captive-ball", [
      model(assets.vaultBreakersBall, {
        name: "plunger-captive-ball-mesh",
        role: "setDressing",
        scaleMode: "world",
        material: PINBALL_HERO_CHROME,
        castShadow: true,
        receiveShadow: true
      }).position(0, BALL_RADIUS, 0).scale([-1, 1, 1])
    ], { position: [2.44, VISUAL_Y_OFFSET, 3.25] })
      .runtime(game.runtimeNode("plunger-captive-ball", { tags: ["waiting-ball"] })),
    ...sim.visuals.map(visualNode),
    ...ballDressingNodes(sim),
    // Aura3D 6.4.2 refractive shockwave ring for vault breaches & high-energy impacts.
    (() => {
      const shockNode = VAULT_BREACH_SHOCKWAVE.toJSON();
      const swU = VAULT_BREACH_SHOCKWAVE.shockwave.getUniforms();
      const shockMat = shockNode.material?.kind === "custom" && shockNode.material.custom
        ? {
            ...shockNode.material,
            custom: {
              ...shockNode.material.custom,
              uniforms: {
                ...shockNode.material.custom.uniforms,
                u_shockOrigin: { type: "vec3" as const, value: [...(swU.u_shockOrigin!.value as readonly number[])] },
                u_shockParams: { type: "vec4" as const, value: [...(swU.u_shockParams!.value as readonly number[])] }
              }
            }
          }
        : shockNode.material;
      return { ...shockNode, material: shockMat, frustumCulled: false, runtime: game.runtimeNode("vault-breach-shockwave", { tags: ["vault-fx"] }) };
    })(),
    // Five bank lamps on the back rail (runtime: banksDown swaps them).
    ...Array.from({ length: 5 }, (_, index) =>
      primitives.box({ name: `bank-status-${index}`, material: BANK_LAMP_OFF })
        .position(-1.4 + index * 0.7, VISUAL_Y_OFFSET + 0.56, -4.26)
        .scale([0.34, 0.06, 0.12])
        .runtime(game.runtimeNode(`bank-status-${index}`, { tags: ["mission-progress", "bank-lamp"] })).toJSON()
    ),
    // 6.3.0 polish: thin-geometry-safe deep contact AO (finite thickness prevents dark halos around wire ramp
    // and chrome ball while seating rails, lanes, and bumper skirts tightly), plus playfield contact shadows
    // and subtle warm insert/gold-rail indirect bounce onto nearby chrome and acrylic caps.
    effects.ambientOcclusion({ name: "table contact gtao", intensity: 2.35, radius: 0.42, thickness: 0.22, falloff: 0.58, multiBounce: true }),
    effects.contactShadows({ length: 0.16, thickness: 0.03, steps: 16, intensity: 0.85, lights: "sun" }),
    effects.indirectLight({ name: "cabinet insert bounce", radius: 1.6, intensity: 0.32, depthCutoff: 0.08, diffuseColor: "#ffe0a8", probeColor: "#141022" }),
    // An authored vignette lets the lit playfield glow out of the black cabinet (smoothness 2: the default edge falloff).
    effects.vignette({ name: "cabinet vignette", intensity: 0.45, smoothness: 2 }),
    // Lights. looks.preset(LOOK_ID) provides the 1 shadowed key; these 4 unshadowed practicals stay within
    // art/direction.ts practicals: 4. Every light sits where its mirror image on the clearcoat bed falls off the
    // playfield for the table camera (the old overhead spot mirrored at z = 2.5, between the slings, as a white sun):
    // the room spot hangs behind the player (mirror z ~ 6.9) and the GI lamps hang under the rails, below the lacquer
    // cabinet top, so they light the playfield without a glare on the cabinet.
    lights.spot({
      name: "playfield key spot",
      color: "#ffe6c4",
      intensity: 1500,
      position: [0, 12.5, 9.5],
      target: [0, VISUAL_Y_OFFSET, -0.8],
      angle: 0.42,
      penumbra: 0.7,
      decay: 1.7,
      shadow: false
    }).toJSON(),
    lights.point({
      name: VAULT_PRACTICAL_ID,
      color: "#38e1ff",
      intensity: 26,
      position: [0, 1.0, -4.4],
      distance: 4.5,
      decay: 1.6,
      shadow: false
    }).runtime({ id: VAULT_PRACTICAL_ID }).toJSON(),
    lights.point({
      name: DECK_PRACTICAL_ID,
      color: "#ffcf7a",
      intensity: 22,
      position: [-GI_LAMP_POSITION[0], GI_LAMP_POSITION[1], GI_LAMP_POSITION[2]],
      distance: 4.5,
      decay: 1.5,
      shadow: false
    }).runtime({ id: DECK_PRACTICAL_ID }).toJSON(),
    lights.point({
      name: GI_RIGHT_PRACTICAL_ID,
      color: "#ffcf7a",
      intensity: 22,
      position: GI_LAMP_POSITION,
      distance: 4.5,
      decay: 1.5,
      shadow: false
    }).runtime({ id: GI_RIGHT_PRACTICAL_ID }).toJSON()
  ];
  return scene()
    .background(BACKGROUND)
    .add(looks.preset(LOOK_ID, {
      // A colour background keeps the studio HDRI as light and reflections but stops it being drawn behind the
      // cabinet (it showed as white corners past the cabinet edges).
      background: BACKGROUND,
      environmentIntensity: 1.05,
      key: { intensity: 1.7, shadow: { softness: 2, filter: "pcf", fit: { center: [0, VISUAL_Y_OFFSET, -0.6], extent: [4.2, 6.2], depth: 24 } } },
      // 6.3.0 glare control & warm heist contrast: only lamp values (> 1.12 linear) bloom with tight luminance cap (8),
      // keeping the clearcoat playfield print razor-sharp while neon rings and gold rails stay luminous.
      grade: { contrast: 1.08, saturation: 1.06, temperature: 0.03 },
      post: { bloom: { intensity: 0.86, threshold: 1.12, knee: 0.38, scatter: 0.66, clampLuminance: 8 } }
    }))
    // Cabinet, vault frame, guides and housings: rounded edges, one mesh per lacquer or metal. Lamps and shader boxes stay flat.
    .addMany(mergeBevelledBoxes(nodes, {
      width: 0.04, segments: 2, minWidth: 0.004,
      select: ({ name, material: mat }) => name !== "arcade-floor" && name !== "playfield-felt" && !mat.emissive && !mat.custom
    }))
    .camera(camera.perspective({ position: CAMERA_POSITION, target: CAMERA_TARGET, fov: CAMERA_FOV }));
}

/** Route output (createGame `output`): the sports/table grade, not the look's cinematic-film default. */
export const ROUTE_OUTPUT = { preset: "product-studio" } as const;
const BACKGROUND = "#07060a";

export interface VaultPoseTransform {
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly rotation: Euler;
  readonly visible: boolean;
}

/**
 * Per-frame render transforms from sim state. Balls pose from
 * `kinematics()` — the solver's real quaternion — because `poses()`
 * reports identity rotation for balls and a chrome ball posed from it
 * would never visibly roll. Flippers and the vault door pose from their
 * solver bodies. Pure: the same transforms are asserted headless.
 */
export function vaultPoseTransforms(sim: TableSimulation, doorOpen = 0, clock?: VaultFrameClock): VaultPoseTransform[] {
  const out: VaultPoseTransform[] = [];
  for (const pose of sim.poses()) {
    if (pose.name.startsWith("ball-")) continue; // balls come from kinematics below
    const euler = quatToEuler(pose.rotation);
    out.push({
      name: pose.name,
      position: [pose.position[0], pose.position[1] + VISUAL_Y_OFFSET, pose.position[2]],
      rotation: euler,
      visible: true
    });
    if (pose.name === "flipper-left" || pose.name === "flipper-right") {
      out.push({
        name: `${pose.name}-trim`,
        position: [pose.position[0], pose.position[1] + VISUAL_Y_OFFSET, pose.position[2]],
        rotation: euler,
        visible: true
      });
      const tipX = pose.position[0] + Math.cos(euler.y) * 0.38;
      const tipZ = pose.position[2] - Math.sin(euler.y) * 0.38;
      out.push({
        name: `${pose.name}-tip`,
        position: [tipX, pose.position[1] + VISUAL_Y_OFFSET, tipZ],
        rotation: euler,
        visible: true
      });
    }
  }
  // All eight pre-registered ball nodes get a transform every frame: solver
  // balls pose from kinematics(), and indices the sim has not created yet
  // (balls are made on serve) are explicitly hidden at their mount pose —
  // otherwise the mount-time nodes would sit visible on the felt.
  const liveBalls = new Map(sim.kinematics().map((ball) => [ball.index, ball]));
  for (const visual of sim.visuals) {
    if (!visual.name.startsWith("ball-")) continue;
    const index = Number(visual.name.slice("ball-".length));
    const ball = liveBalls.get(index);
    if (!ball) {
      out.push({
        name: visual.name,
        position: [visual.position[0], visual.position[1] + VISUAL_Y_OFFSET, visual.position[2]],
        rotation: visual.rotation,
        visible: false
      });
      pushBallDressing(out, visual.name, visual.position, false);
      continue;
    }
    // The salvaged kinematics() implementation returns the solver quaternion
    // (`rotation: readBallRotation(...)`) but its declared type omits the
    // field; read it defensively rather than editing the salvaged surface.
    const rotation = (ball as { readonly rotation?: readonly number[] }).rotation ?? [0, 0, 0, 1];
    // Drawn between the last two table steps when the route passes its frame clock (M1).
    const position = clock ? blendBallPosition(clock.previous.get(index), ball.position, clock.alpha) : ball.position;
    const visible = ball.state !== "drained";
    out.push({
      name: visual.name,
      position: [position[0], position[1] + VISUAL_Y_OFFSET, position[2]],
      rotation: quatToEuler(rotation),
      visible
    });
    pushBallDressing(out, visual.name, position, visible);
  }
  // Vault door swings about its +X jamb hinge (the seal body is parked by the
  // sim on open; the swing is the authored payoff, eased over doorOpen 0..1).
  const t = Math.max(0, Math.min(1, doorOpen));
  const eased = 1 - (1 - t) * (1 - t) * (1 - t);
  const yaw = VAULT_DOOR_OPEN_YAW * eased; // +yaw swings the free edge toward the player (+Z)
  const [hx, hz] = VAULT_DOOR_HINGE;
  out.push({
    name: "vault-door-visual",
    position: [hx - Math.cos(yaw) * VAULT_DOOR_HALF_WIDTH, VISUAL_Y_OFFSET, hz + Math.sin(yaw) * VAULT_DOOR_HALF_WIDTH],
    rotation: { x: 0, y: yaw, z: 0 },
    visible: true
  });
  return out;
}

/** Contact shadow and halo follow the ball across the felt (felt-level y, never the ball's own height). */
function pushBallDressing(out: VaultPoseTransform[], ball: string, at: readonly [number, number, number], visible: boolean): void {
  out.push(
    { name: `${ball}-shadow`, position: [at[0], VISUAL_Y_OFFSET + BALL_SHADOW_LIFT, at[2]], rotation: { x: 0, y: 0, z: 0 }, visible },
    { name: `${ball}-halo`, position: [at[0], VISUAL_Y_OFFSET + BALL_HALO_LIFT, at[2]], rotation: { x: Math.PI / 2, y: 0, z: 0 }, visible }
  );
}

export interface TableLampInput {
  /** Seconds of real time (lamps keep breathing through hit-stop). */
  readonly time: number;
  readonly phase: "attract" | "await-serve" | "play" | "game-over";
  readonly banksDown: number;
  readonly vaultOpen: boolean;
  readonly multiball: boolean;
  /** Seconds since the last bumper hit / sling kick (Infinity when none yet). */
  readonly sinceBumper: number;
  readonly sinceSling: number;
  readonly reducedMotion: boolean;
}

export interface TableLampState {
  /** Emissive intensity per runtime lamp node (bumper rings, sling neon, vault portal). */
  readonly emissive: Readonly<Record<string, number>>;
  /** Bank-status lamp intensities, index 0..4 (lit banks steady; the next bank to clear pulses). */
  readonly banks: readonly number[];
  /** Point-light intensities for the two playfield practicals. */
  readonly practicals: Readonly<Record<string, number>>;
  /** Insert chase for the standing targets of the next bank to clear (index 0..2): the "shoot here" lamps. */
  readonly nextBankInserts: readonly number[];
}

const BUMPER_RINGS = ["bumper-ring-left", "bumper-ring-right", "bumper-ring-center"] as const;

/** Authored material of every runtime lamp node; tableLamps() only changes its emissiveIntensity. */
export const LAMP_MATERIALS: Readonly<Record<string, AuraMaterialSpec>> = {
  "bumper-ring-left": BUMPER_NEON_RING,
  "bumper-ring-right": BUMPER_NEON_RING,
  "bumper-ring-center": BUMPER_NEON_RING,
  "sling-neon-left": SLING_NEON_ACCENT,
  "sling-neon-right": SLING_NEON_ACCENT,
  "vault-portal-trim": VAULT_PORTAL_NEON
};

/**
 * Table lighting from game state (§4.2.7: restrained, no flashing noise).
 * - Bumper rings flash on a real hit and decay over 0.25 s; between hits they
 *   run a slow 3-lamp chase (attract mode) or a gentle breath (play).
 * - Sling neon flashes on a kick.
 * - The next bank to clear pulses; cleared banks hold steady green.
 * - The vault portal pulses once the vault is open, faster in multiball.
 * - The two practicals breathe +-8% so the table reads as lit, not frozen.
 * Reduced motion holds every lamp at its steady level and keeps only the
 * state changes (bank lit, vault open).
 */
export function tableLamps(input: TableLampInput): TableLampState {
  const still = input.reducedMotion;
  const t = input.time;
  const attract = input.phase === "attract" || input.phase === "game-over" || input.phase === "await-serve";
  const hit = (since: number): number => (still || !Number.isFinite(since) ? 0 : Math.max(0, 1 - since / 0.25));
  const bumperHit = hit(input.sinceBumper);
  const emissive: Record<string, number> = {};
  // Lamp chase: one bright crest travels round the three bumper rings (1.6
  // turns/s in attract, 1.1 in play), the way a real table's chase lamps
  // run. Smooth crest, never a whole-table blink.
  const chaseRate = attract ? 1.6 : 1.1;
  BUMPER_RINGS.forEach((name, index) => {
    const phase = t * chaseRate * Math.PI * 2 - (index * 2 * Math.PI) / 3;
    const crest = Math.pow(0.5 + 0.5 * Math.cos(phase), 2);
    emissive[name] = (still ? 2.4 : 0.7 + 4.1 * crest) + 3.2 * bumperHit;
  });
  const slingHit = hit(input.sinceSling);
  emissive["sling-neon-left"] = (still ? 2.1 : 1.3 + 1.6 * (0.5 + 0.5 * Math.sin(t * 5.2))) + 2.6 * slingHit;
  emissive["sling-neon-right"] = (still ? 2.1 : 1.3 + 1.6 * (0.5 + 0.5 * Math.sin(t * 5.2 + Math.PI))) + 2.6 * slingHit;
  const portalRate = input.multiball ? 9 : 4.5;
  emissive["vault-portal-trim"] = input.vaultOpen
    ? (still ? 3.2 : 1.6 + 3 * (0.5 + 0.5 * Math.sin(t * portalRate)))
    : (still ? 2.3 : 1.5 + 1.4 * (0.5 + 0.5 * Math.sin(t * 2.2)));
  const banks = Array.from({ length: 5 }, (_, index) => {
    if (index < input.banksDown) return 2.5;
    if (index === input.banksDown && !still) return 0.28 + 2.2 * Math.pow(0.5 + 0.5 * Math.sin(t * 6.3), 2);
    return 0.28;
  });
  const breath = still ? 1 : 1 + 0.08 * Math.sin(t * 1.3);
  const gi = 22 * (still ? 1 : 1 + 0.08 * Math.sin(t * 1.3 + Math.PI / 2));
  const practicals = {
    [VAULT_PRACTICAL_ID]: 26 * (input.vaultOpen ? 1.25 : 1) * breath,
    [DECK_PRACTICAL_ID]: gi,
    [GI_RIGHT_PRACTICAL_ID]: gi
  };
  // Real tables chase the inserts of the shot they want next: a crest runs
  // up the bank's three targets (2 passes/s), a travelling wave, not a strobe.
  const nextBankInserts = [0, 1, 2].map((index) =>
    still || input.phase !== "play" ? 1.8 : 0.5 + 3.6 * Math.pow(0.5 + 0.5 * Math.cos(t * 2 * Math.PI * 2 - index * 2.1), 2)
  );
  return { emissive, banks, practicals, nextBankInserts };
}
