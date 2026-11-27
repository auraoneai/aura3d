// Courier Rush scene builder: pure, shared by the app and the art-direction
// audit test. The app re-poses runtime nodes; this only authors the stage.
//
// Hero: the paid idol van courierVanC (cream body, teal strip, open rear
// cage). Of the three generated candidates it is the only one whose cargo
// bed is open from behind, so the §6.1 signature (parcel visible in the
// bed, seen from the close chase) is drawn on the model itself. Two
// courierParcel boxes sit on the measured bed floor and show while the van
// is carrying.
//
// Dressing is procedural and multi-material (§7.8): storefront canopies,
// dock sign posts and street lamps replace the former CC-BY awning and
// bollard models, which carried no visible credit. Rain is the engine
// weather effect; the wet street is the kit road on a reflective material.
import {
  camera,
  city,
  effects,
  game,
  group,
  instances,
  looks,
  material,
  model,
  primitives,
  scene,
  text3D,
  type AuraNodeInput,
  type AuraSceneNode
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { TRAFFIC_COUNT } from "./shift-sim";
import { TRAFFIC_PARTS, trafficPartColors, trafficPartCounts, type TrafficPartKey } from "./traffic-cars";
import {
  CITY_SCALE,
  DOCK_CANOPIES,
  DOCK_POSTS,
  LAMP_COLLIDERS,
  ROAD_SURFACE_Y,
  SPAWN_POSE,
  STREET_SEGMENTS,
  ZONE_RADIUS,
  TOWER_BOXES,
  ZONE_SITES,
  streetSurfaceY
} from "./zones";

export const LOOK_ID = "night-city" as const;

/**
 * Hero van: courierVanC fitted so its 4.1 m source length becomes 4.5 m.
 * Measured from the source GLB (assets/idol/courierVanC.glb, one mesh, no
 * node transforms): bounds 3.22 x 3.73 x 4.10, nose at +Z (the low bonnet
 * slice, max y 2.36 at z > 1.64), cargo cage at -Z with its floor at
 * y = 1.8 and walls to y = 3.2. The group's yaw turns +Z to the sim heading.
 */
export const VAN_FIT_MAX = 4.5;
const VAN_SOURCE_MAX = Math.max(...assets.courierVanC.bounds);
export const VAN_SCALE = VAN_FIT_MAX / VAN_SOURCE_MAX;
export const VAN_FITTED_SIZE: readonly [number, number, number] = [
  assets.courierVanC.bounds[0] * VAN_SCALE,
  assets.courierVanC.bounds[1] * VAN_SCALE,
  assets.courierVanC.bounds[2] * VAN_SCALE
];
/**
 * The source van rests nose-down: measured from the vertices of
 * assets/idol/courierVanC.glb, the front tyre bottoms touch y = 0 at
 * z = +1.26 while the rear tyre bottoms sit at y = 0.234 (z = -1.25), a 5.32
 * degree tilt that left the rear wheels 0.26 m off the road. The body is
 * pitched by VAN_LEVEL_PITCH inside the van group so both axles share one
 * contact plane, then dropped by VAN_LEVEL_DROP so that plane is the group origin.
 */
export const VAN_LEVEL_PITCH = Math.atan2(0 - 0.234, 1.261 - -1.253);
const levelY = (y: number, z: number) => y * Math.cos(VAN_LEVEL_PITCH) - z * Math.sin(VAN_LEVEL_PITCH);
export const VAN_LEVEL_DROP = levelY(0.234, -1.253) * VAN_SCALE;
/** Tyre contact half-spacings in fitted metres (wheelbase from the measured contacts, track from the tyre outer x of 1.18 / 1.01). */
export const VAN_CONTACT = { halfWheelbase: ((1.261 + 1.253) / 2) * VAN_SCALE, halfTrack: ((1.18 + 1.012) / 2) * VAN_SCALE } as const;
/** Lift that keeps the downhill tyres on the contact plane when the levelled body pitches and rolls about its centre. */
export function vanPoseLift(pitch: number, roll: number, clearance = 0): number {
  return Math.abs(Math.sin(pitch)) * VAN_CONTACT.halfWheelbase + Math.abs(Math.sin(roll)) * VAN_CONTACT.halfTrack + clearance;
}
/** Bed floor and centre in van-local fitted metres (from the source measurements above). */
export const VAN_BED = { floorY: 1.8 * VAN_SCALE, centerZ: -1.25 * VAN_SCALE, halfWidth: 0.9 * VAN_SCALE } as const;
export const PARCEL_SIZE = 0.62;

/** Runner: courierRunnerA at a 1.78 m body height. */
export const RUNNER_HEIGHT = 1.78;

const KIT_PARKED_CAR_PATTERN = /(red northbound|blue southbound|yellow crosstown|white crosstown).*(car body|windshield|headlight pair)/;
// The kit's sky moon and its flat blue "city glow dome" read as a placeholder
// disc over the skyline; the neon-night sky is the look's dark background,
// rain and fog.
const KIT_DEBUG_ARTIFACT_PATTERN =
  /(large moon over procedural city sky|soft blue city glow dome|warm amber streetlight pool|visible dark night road evidence|foreground day night state board|large day sun state marker|large night moon state marker|foreground active night state bar|day night toggle pedestal|gold sun icon on day night toggle|silver moon icon on day night toggle|active night state toggle knob|night streetlight glow proof strip)/;
// The kit's micro-trim (and its own lamps, benches, bollards) blows past the
// draw budget uninstanced; the route draws its own collidable lamps below.
// "street light pole" is the kit's pole mesh: pole 12 stands on the main
// north-south road, between the chase camera and the van.
const KIT_SUBPROP_CULL_PATTERN =
  /(street light pole|bright night street lamp|instanced city tree|window frame|ledge band|mechanical cap|facade reveal|balcony slab|storefront awning|crosswalk|curb corner|traffic signal|street lamp|streetlight|lamp post|lamp head|bench|planter|hydrant|trash|bollard|dashed lane marking|street address plaque|rooftop antenna|balcony guard rail|turn arrow road marking|bike lane paint|bus stop sign|wayfinding street sign|gold night lamp glow pool)/i;
// The kit's four towers and their flat colour-bar windows are replaced by the
// route skyline (skylineNodes); its raised sidewalk slabs and curbs by one
// flush paving plane, so the van, runner and props share one surface.
const KIT_BUILDING_CULL_PATTERN =
  /(city tower native instanced family|window column|roofline neon sign|street-level lit storefront|water tank|raised sidewalk slab|intersection curb)/;
const KIT_ROAD_PATTERN = /(main .* road|city avenue|cross street)/;

// Cool wet streets, warm storefronts (§6.1 palette).
const WET_ROAD = material.reflectiveFloor({ name: "wet night asphalt", color: "#0c121d", roughness: 0.14, metallic: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.06 });
const STREET_GRID = material.blackRubber({ name: "street grid asphalt", color: "#0b101b", roughness: 0.6 });
const TOWER = material.clearcoatPaint({ name: "tower facade", color: "#151d2b", roughness: 0.32, clearcoat: 0.6 });
const TOWER_METAL = material.reflectiveFloor({ name: "tower trim", color: "#1e293b", roughness: 0.22, metallic: 0.55, clearcoat: 0.65 });
// Matte: a reflective paving plane mirrored the bright facades and drew the pavement near-white.
const PAVING = material.blackRubber({ name: "wet paving", color: "#161c27", roughness: 0.62 });
const WINDOW_WARM = material.emissive({ name: "lit window warm", color: "#ffd9a3", emissive: "#ffb45c", emissiveIntensity: 1.25, practical: true });
const WINDOW_COOL = material.emissive({ name: "lit window cool", color: "#bfe6ff", emissive: "#6cc8ff", emissiveIntensity: 1.05, practical: true });
const WINDOW_DARK = material.clearcoatPaint({ name: "dark window glass", color: "#0a1220", roughness: 0.12, clearcoat: 1 });
const NEON_PINK = material.emissive({ name: "pink neon signage", color: "#ff7ac0", emissive: "#ff3fa4", emissiveIntensity: 2.4, practical: true });
const NEON_CYAN = material.emissive({ name: "cyan neon signage", color: "#8ff6ff", emissive: "#22e0ff", emissiveIntensity: 2.2, practical: true });
const SIGN_BOX = material.brushedMetal({ name: "sign housing", color: "#141820", roughness: 0.45 });
const DEPOT_SIGN = material.emissive({ name: "depot sign sodium", color: "#ffc070", emissive: "#ff9a2e", emissiveIntensity: 2.6, practical: true });
const TAIL_LAMP = material.emissive({ name: "red tail lamp", color: "#ff4d4d", emissive: "#ff2a2a", emissiveIntensity: 2.6, practical: true });
const HEAD_LAMP = material.emissive({ name: "head lamp", color: "#fff6dc", emissive: "#fff1c4", emissiveIntensity: 2.4, practical: true });
// Unlit black: a lit box caught the key light and drew lighter than the wet asphalt.
const VAN_SHADOW = material.emissive({ name: "van contact shadow", color: "#000000", emissive: "#000000", emissiveIntensity: 0, opacity: 0.45 });
const VAN_SHADOW_CORE = material.emissive({ name: "van contact shadow core", color: "#000000", emissive: "#000000", emissiveIntensity: 0, opacity: 0.6 });
const CANOPY_FABRIC = ["#b45309", "#9f1239", "#0f766e", "#a16207", "#7c2d12", "#155e75"].map((color, i) =>
  material.clearcoatPaint({ name: `canopy fabric ${i + 1}`, color, roughness: 0.55, clearcoat: 0.2 })
);
const CANOPY_FRAME = material.brushedMetal({ name: "canopy frame", color: "#2b2f36", roughness: 0.4 });
const SHOP_GLOW = material.emissive({ name: "storefront glow", color: "#ffcf8a", emissive: "#ffb85c", emissiveIntensity: 1.6, practical: true });
const POLE = material.brushedMetal({ name: "lamp pole", color: "#3a4150", roughness: 0.35 });
const LAMP_HEAD = material.emissive({ name: "sodium lamp", color: "#ffd9a0", emissive: "#ffb347", emissiveIntensity: 3.2, practical: true });
const POST = material.brushedMetal({ name: "dock post", color: "#46505f", roughness: 0.3 });
const DOCK_SIGN = material.emissive({ name: "dock sign teal", color: "#5eead4", emissive: "#2dd4bf", emissiveIntensity: 1.8, practical: true });
const NAV_DASH = material.emissive({ name: "teal navigation dash", color: "#2dd4bf", emissive: "#0f766e", emissiveIntensity: 0.7, opacity: 0.85, practical: true });

function cityKitNodes(): AuraSceneNode[] {
  return city.block({ timeOfDay: "night", blocks: 4 })
    .filter((node) => {
      const name = "name" in node && typeof node.name === "string" ? node.name : "";
      return !KIT_PARKED_CAR_PATTERN.test(name) && !KIT_DEBUG_ARTIFACT_PATTERN.test(name) && !KIT_SUBPROP_CULL_PATTERN.test(name) && !KIT_BUILDING_CULL_PATTERN.test(name);
    })
    .map((node) => {
      if (node.kind !== "primitive") return node;
      const name = typeof node.name === "string" ? node.name : "";
      if (KIT_ROAD_PATTERN.test(name)) return { ...node, material: WET_ROAD, castShadow: false, receiveShadow: true };
      if (name === "asphalt street grid") return { ...node, material: STREET_GRID, castShadow: false, receiveShadow: true };
      return { ...node, castShadow: false };
    });
}

/** Hero van group: origin on the contact plane, +Z nose; parcels on the bed floor. */
function vanNodes(): AuraNodeInput[] {
  const parcels = [-1, 1].map((side, i) =>
    model(assets.courierParcel, {
      name: `bed parcel ${i + 1}`,
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: PARCEL_SIZE,
      castShadow: true,
      receiveShadow: true
    })
      .position(side * VAN_BED.halfWidth * 0.42, VAN_BED.floorY, VAN_BED.centerZ + side * 0.18)
      .rotate(0, side * 0.22, 0)
      .runtime(game.runtimeNode(`bed-parcel-${i + 1}`, { tags: ["delivery-state", "runtime"] }))
  );
  const lamps = [-1, 1].flatMap((side) => [
    primitives.box({ name: `van tail lamp ${side}`, material: TAIL_LAMP, castShadow: false })
      .position(side * VAN_FITTED_SIZE[0] * 0.44, 1.05, -VAN_FITTED_SIZE[2] / 2 - 0.01)
      .scale([0.16, 0.22, 0.03]),
    primitives.box({ name: `van head lamp ${side}`, material: HEAD_LAMP, castShadow: false })
      .position(side * VAN_FITTED_SIZE[0] * 0.36, 0.92, VAN_FITTED_SIZE[2] / 2 + 0.01)
      .scale([0.26, 0.14, 0.03])
  ]);
  // Contact shadow: a dark core under the tyre footprint and a softer skirt
  // around it, on the contact plane, so the tyres read as touching the road.
  const shadow = [
    primitives.box({ name: "van contact shadow skirt", material: VAN_SHADOW, castShadow: false, receiveShadow: false })
      .position(0, 0.012, 0).scale([VAN_CONTACT.halfTrack * 2 + 0.7, 0.004, VAN_CONTACT.halfWheelbase * 2 + 1.6]),
    primitives.box({ name: "van contact shadow core", material: VAN_SHADOW_CORE, castShadow: false, receiveShadow: false })
      .position(0, 0.016, 0).scale([VAN_CONTACT.halfTrack * 2 + 0.1, 0.004, VAN_CONTACT.halfWheelbase * 2 + 0.9])
  ];
  return [
    group("courier van", [
      ...shadow,
      group("courier van levelled body", [
        model(assets.courierVanC, {
          name: "courier van body",
          role: "primaryCharacter",
          scaleMode: "fit",
          targetMaxDimension: VAN_FIT_MAX,
          castShadow: true,
          receiveShadow: true
        }),
        ...parcels,
        ...lamps
      ], { position: [0, -VAN_LEVEL_DROP, 0] }).rotate(VAN_LEVEL_PITCH, 0, 0)
    ], { position: [SPAWN_POSE.x, ROAD_SURFACE_Y, SPAWN_POSE.z] })
      .rotate(0, Math.PI / 2 - SPAWN_POSE.heading, 0)
      .runtime(game.runtimeNode("courier-van", { tags: ["vehicle", "camera-anchor", "physics-synced", "runtime", "typed-asset"] }))
  ];
}

function laneDashNodes(): AuraNodeInput[] {
  const transforms: { position: [number, number, number]; scale: [number, number, number] }[] = [];
  for (const segment of STREET_SEGMENTS) {
    const horizontal = Math.abs(segment.bx - segment.ax) >= Math.abs(segment.bz - segment.az);
    const length = Math.hypot(segment.bx - segment.ax, segment.bz - segment.az);
    const count = Math.max(3, Math.floor(length / 7));
    for (let i = 0; i < count; i += 1) {
      const t = (i + 0.5) / count;
      transforms.push({
        position: [segment.ax + (segment.bx - segment.ax) * t, ROAD_SURFACE_Y + 0.02, segment.az + (segment.bz - segment.az) * t],
        scale: horizontal ? [2.2, 0.018, 0.08] : [0.08, 0.018, 2.2]
      });
    }
  }
  return [instances.box({ name: "teal navigation lane dashes", material: NAV_DASH, castShadow: false, receiveShadow: false, transforms })];
}

function lampNodes(): AuraNodeInput[] {
  return [
    instances.cylinder({
      name: "street lamp poles",
      material: POLE,
      castShadow: true,
      receiveShadow: true,
      transforms: LAMP_COLLIDERS.map((lamp) => ({ position: [lamp.x, streetSurfaceY(lamp.x, lamp.z) + 2.3, lamp.z] as [number, number, number], scale: [0.14, 4.6, 0.14] as [number, number, number] }))
    }),
    instances.box({
      name: "street lamp heads",
      material: LAMP_HEAD,
      castShadow: false,
      receiveShadow: false,
      transforms: LAMP_COLLIDERS.map((lamp) => ({ position: [lamp.x, streetSurfaceY(lamp.x, lamp.z) + 4.62, lamp.z] as [number, number, number], scale: [0.5, 0.12, 0.5] as [number, number, number] }))
    })
  ];
}

/**
 * Flush wet paving at the road-top height: the kit's raised sidewalk slabs
 * are culled, so the van, runner, docks and lamps all stand on one surface
 * (streetSurfaceY). It sits 6 mm under the road tops so the asphalt draws over it.
 */
function pavingNodes(): AuraNodeInput[] {
  return [
    primitives.box({ name: "wet city paving", material: PAVING, castShadow: false, receiveShadow: true })
      .position(0, ROAD_SURFACE_Y - 0.056, 0).scale([124, 0.1, 124])
  ];
}

/** Deterministic 0..1 hash for the skyline layout. */
function hash01(a: number, b: number, c = 0): number {
  const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Tower heights in metres, one per TOWER_BOXES entry (the collider footprints). */
export const TOWER_HEIGHTS: readonly number[] = TOWER_BOXES.map((_, i) => 12 + Math.round(hash01(i, 3) * 6) * 3.2);

/**
 * Night skyline on the collider footprints (TOWER_BOXES): every tower the van
 * is pushed out of is drawn. Each is a facade block with a ledge band every
 * three floors, a lit window grid on all four faces (warm sodium and cool
 * cyan panes, about half dark), a rooftop plant box, and on alternating
 * towers a pink or cyan neon blade and roofline band facing the street.
 * All instanced: one draw per material.
 */
function skylineNodes(): AuraNodeInput[] {
  const bodies: { position: [number, number, number]; scale: [number, number, number] }[] = [];
  const bodyColors: string[] = [];
  const ledges: { position: [number, number, number]; scale: [number, number, number] }[] = [];
  const windows: { position: [number, number, number]; scale: [number, number, number] }[] = [];
  const windowColors: string[] = [];
  const darkPanes: { position: [number, number, number]; scale: [number, number, number] }[] = [];
  const pink: { position: [number, number, number]; scale: [number, number, number] }[] = [];
  const cyan: { position: [number, number, number]; scale: [number, number, number] }[] = [];
  const signBoxes: { position: [number, number, number]; scale: [number, number, number] }[] = [];
  const base = ROAD_SURFACE_Y;
  TOWER_BOXES.forEach((box, i) => {
    const h = TOWER_HEIGHTS[i]!;
    const cx = (box.minX + box.maxX) / 2;
    const cz = (box.minZ + box.maxZ) / 2;
    const w = box.maxX - box.minX;
    const d = box.maxZ - box.minZ;
    bodies.push({ position: [cx, base + h / 2, cz], scale: [w, h, d] });
    bodyColors.push(["#151d2b", "#1b2232", "#121826", "#1d2230"][i % 4]!);
    // Rooftop plant box.
    ledges.push({ position: [cx + (hash01(i, 9) - 0.5) * w * 0.4, base + h + 0.7, cz + (hash01(i, 11) - 0.5) * d * 0.4], scale: [w * 0.34, 1.4, d * 0.3] });
    const floors = Math.floor((h - 4) / 3.2);
    // Faces: [normal x, normal z, half extent along the face].
    const faces: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    faces.forEach(([nx, nz], f) => {
      const half = nx !== 0 ? d / 2 : w / 2;
      const ox = cx + nx * (w / 2 + 0.03);
      const oz = cz + nz * (d / 2 + 0.03);
      for (let floor = 0; floor < floors; floor += 1) {
        const y = base + 4.6 + floor * 3.2;
        if (floor % 3 === 2) {
          ledges.push({ position: [cx + nx * (w / 2 + 0.06), y + 1.6, cz + nz * (d / 2 + 0.06)], scale: nx !== 0 ? [0.12, 0.16, d + 0.24] : [w + 0.24, 0.16, 0.12] });
        }
        const cols = 4;
        for (let c = 0; c < cols; c += 1) {
          const along = -half + (half * 2 * (c + 0.5)) / cols;
          const px = nx !== 0 ? ox : cx + along;
          const pz = nx !== 0 ? cz + along : oz;
          const pane: { position: [number, number, number]; scale: [number, number, number] } = { position: [px, y, pz], scale: nx !== 0 ? [0.06, 1.7, 1.05] : [1.05, 1.7, 0.06] };
          const r = hash01(i * 7 + f, floor, c);
          if (r < 0.52) {
            windows.push(pane);
            windowColors.push(r < 0.36 ? (r < 0.12 ? "#ffcf8f" : "#ffb866") : r < 0.46 ? "#9fdcff" : "#d9f3ff");
          } else {
            darkPanes.push(pane);
          }
        }
      }
      // Neon on alternating towers, on the face toward the city centre streets.
      const towardCentre = (nx !== 0 && Math.sign(-cx) === nx) || (nz !== 0 && Math.sign(-cz) === nz);
      if (!towardCentre || (i + f) % 2 !== 0) return;
      const strip = (i % 2 === 0 ? pink : cyan);
      const edge = half - 0.5;
      const sx = nx !== 0 ? cx + nx * (w / 2 + 0.12) : cx + edge;
      const sz = nx !== 0 ? cz + edge : cz + nz * (d / 2 + 0.12);
      // Vertical blade sign: dark housing with a neon face and outline.
      const bladeH = Math.min(9, h - 6);
      signBoxes.push({ position: [sx, base + 5 + bladeH / 2, sz], scale: nx !== 0 ? [0.2, bladeH, 0.9] : [0.9, bladeH, 0.2] });
      strip.push({ position: [sx + nx * 0.11, base + 5 + bladeH / 2, sz + nz * 0.11], scale: nx !== 0 ? [0.04, bladeH - 0.5, 0.16] : [0.16, bladeH - 0.5, 0.04] });
      for (let k = 0; k < 4; k += 1) {
        strip.push({ position: [sx + nx * 0.11, base + 6 + k * (bladeH - 2) / 3, sz + nz * 0.11], scale: nx !== 0 ? [0.04, 0.14, 0.7] : [0.7, 0.14, 0.04] });
      }
      // Roofline neon band.
      (i % 2 === 0 ? cyan : pink).push({ position: [cx + nx * (w / 2 + 0.05), base + h - 0.5, cz + nz * (d / 2 + 0.05)], scale: nx !== 0 ? [0.05, 0.12, d * 0.9] : [w * 0.9, 0.12, 0.05] });
    });
  });
  return [
    instances.box({ name: "skyline tower blocks", material: TOWER, castShadow: false, receiveShadow: true, transforms: bodies, colors: bodyColors }),
    instances.box({ name: "skyline ledge bands and roof plant", material: TOWER_METAL, castShadow: false, receiveShadow: true, transforms: ledges }),
    instances.box({ name: "skyline lit windows", material: WINDOW_WARM, castShadow: false, receiveShadow: false, transforms: windows, colors: windowColors, instanceColorTarget: "both" }),
    instances.box({ name: "skyline dark window glass", material: WINDOW_DARK, castShadow: false, receiveShadow: false, transforms: darkPanes }),
    instances.box({ name: "skyline sign housings", material: SIGN_BOX, castShadow: false, receiveShadow: false, transforms: signBoxes }),
    instances.box({ name: "skyline pink neon signage", material: NEON_PINK, castShadow: false, receiveShadow: false, transforms: pink }),
    instances.box({ name: "skyline cyan neon signage", material: NEON_CYAN, castShadow: false, receiveShadow: false, transforms: cyan })
  ];
}

/** Dock fascia words: generic trade words, no brand. The depot's word is on its blade sign instead (dockNodes). */
const DOCK_FASCIA: Readonly<Record<string, string>> = {
  "north-tower-dock": "PARCELS",
  "south-depot-dock": "DEPOT",
  "central-kiosk-dock": "KIOSK",
  "west-market-stand": "MARKET",
  "east-plaza-stand": "PLAZA",
  "canal-stand": "CANAL"
};

/**
 * The south depot's projecting sign, in the canopy's local frame (local +X
 * is the storefront wall, -X the road): centre, half sizes. Shared with the
 * camera clearance so the chase eye never sits inside it.
 */
export const DEPOT_BLADE = { x: 0.1, y: 5.0, halfX: 0.85, halfY: 0.42, halfZ: 0.09 } as const;

/** Advance width of a text3D builder's glyph mesh (its geometry runs from local x = 0 to +width). */
function textWidth(node: ReturnType<typeof text3D>): number {
  // Custom geometry positions are [x, y, z] tuples.
  const positions = (node.toJSON() as { geometry?: { positions?: readonly (readonly number[])[] } }).geometry?.positions ?? [];
  let max = 0;
  for (const p of positions) if (Number.isFinite(p[0])) max = Math.max(max, p[0]!);
  return max;
}

function dockNodes(): AuraNodeInput[] {
  const canopies = DOCK_CANOPIES.map((canopy, index) => {
    const y = streetSurfaceY(canopy.x, canopy.z);
    const fabric = CANOPY_FABRIC[index % CANOPY_FABRIC.length]!;
    const neon = index % 2 === 0 ? NEON_PINK : NEON_CYAN;
    const word = DOCK_FASCIA[canopy.siteId] ?? "PARCELS";
    const depot = canopy.siteId === "south-depot-dock";
    const parts: AuraNodeInput[] = [
      // Canopy: sloped fabric on a steel frame, cantilevered from the wall on two brackets (no posts in the pull-in).
      primitives.box({ name: `canopy fabric ${canopy.siteId}`, material: fabric, castShadow: true, receiveShadow: true })
        .position(0, 3.05, 0).rotate(0, 0, 0.16).scale([1.5, 0.08, 3.4]),
      primitives.box({ name: `canopy valance ${canopy.siteId}`, material: fabric, castShadow: false })
        .position(-0.72, 2.86, 0).scale([0.05, 0.36, 3.4]),
      primitives.box({ name: `canopy rail ${canopy.siteId}`, material: CANOPY_FRAME, castShadow: false })
        .position(-0.74, 3.0, 0).scale([0.06, 0.06, 3.5]),
      ...[-1.55, 1.55].map((z) =>
        primitives.box({ name: `canopy bracket ${canopy.siteId} ${z}`, material: CANOPY_FRAME, castShadow: false })
          .position(0.02, 3.18, z).rotate(0, 0, 0.16).scale([1.5, 0.07, 0.07])
      ),
      // Fascia board over the canopy with the dock word in neon and a neon outline.
      primitives.box({ name: `dock fascia ${canopy.siteId}`, material: SIGN_BOX, castShadow: false })
        .position(0.7, 3.78, 0).scale([0.12, 0.62, 3.3]),
      primitives.box({ name: `dock fascia neon top ${canopy.siteId}`, material: neon, castShadow: false })
        .position(0.62, 4.06, 0).scale([0.03, 0.04, 3.2]),
      primitives.box({ name: `dock fascia neon bottom ${canopy.siteId}`, material: neon, castShadow: false })
        .position(0.62, 3.5, 0).scale([0.03, 0.04, 3.2]),
      // Yaw -90 deg turns the glyph run (+X) onto the fascia's +Z and its face toward the road (-X).
      // The depot carries no fascia word: its one DEPOT sign is the projecting blade below, which faces
      // up and down the street. A second word facing the road read edge-on and garbled from the chase camera.
      ...(depot ? [] : [(() => {
        const text = text3D(word, { name: `dock fascia word ${canopy.siteId}`, size: 0.34, depth: 0.03, letterSpacing: 0.12, material: neon });
        return text.position(0.6, 3.62, -textWidth(text) / 2).rotate(0, -Math.PI / 2, 0);
      })()]),
      // Shopfront: lit glass split by mullions, a dark door, a kick plate.
      primitives.box({ name: `storefront window ${canopy.siteId}`, material: SHOP_GLOW, castShadow: false })
        .position(0.8, 1.55, 0.35).scale([0.04, 2.0, 2.2]),
      ...[-0.75, 0.35, 1.45].map((z) =>
        primitives.box({ name: `storefront mullion ${canopy.siteId} ${z}`, material: CANOPY_FRAME, castShadow: false })
          .position(0.77, 1.55, z).scale([0.05, 2.1, 0.07])
      ),
      primitives.box({ name: `storefront transom ${canopy.siteId}`, material: CANOPY_FRAME, castShadow: false })
        .position(0.77, 2.2, 0.35).scale([0.05, 0.06, 2.2]),
      primitives.box({ name: `storefront door ${canopy.siteId}`, material: WINDOW_DARK, castShadow: false })
        .position(0.79, 1.15, -1.25).scale([0.05, 2.2, 0.95]),
      primitives.box({ name: `storefront kick plate ${canopy.siteId}`, material: CANOPY_FRAME, castShadow: false })
        .position(0.78, 0.25, 0.35).scale([0.06, 0.5, 2.3])
    ];
    if (depot) {
      // The depot's glowing projecting sign: dark housing, sodium word on both faces, pink neon frame.
      const b = DEPOT_BLADE;
      parts.push(
        primitives.box({ name: "depot blade sign housing", material: SIGN_BOX, castShadow: false })
          .position(b.x, b.y, 0).scale([b.halfX * 2, b.halfY * 2, b.halfZ * 2]),
        primitives.box({ name: "depot blade sign arm", material: CANOPY_FRAME, castShadow: false })
          .position(b.x + b.halfX + 0.05, b.y, 0).scale([0.2, 0.1, 0.1]),
        ...[1, -1].flatMap((side) => [
          (() => {
            const text = text3D("DEPOT", { name: `depot blade sign word ${side}`, size: 0.3, depth: 0.03, letterSpacing: 0.1, material: DEPOT_SIGN });
            return text.position(b.x - (side * textWidth(text)) / 2, b.y - 0.15, side * (b.halfZ + 0.02)).rotate(0, side > 0 ? 0 : Math.PI, 0);
          })(),
          primitives.box({ name: `depot blade neon top ${side}`, material: NEON_PINK, castShadow: false })
            .position(b.x, b.y + b.halfY - 0.06, side * (b.halfZ + 0.01)).scale([b.halfX * 2 - 0.1, 0.04, 0.02]),
          primitives.box({ name: `depot blade neon bottom ${side}`, material: NEON_PINK, castShadow: false })
            .position(b.x, b.y - b.halfY + 0.06, side * (b.halfZ + 0.01)).scale([b.halfX * 2 - 0.1, 0.04, 0.02])
        ])
      );
    }
    return group(`dock canopy ${canopy.siteId}`, parts, { position: [canopy.x, y, canopy.z] }).rotate(0, canopy.yaw, 0);
  });
  const posts = DOCK_POSTS.map((post) => {
    const y = streetSurfaceY(post.x, post.z);
    return group(`dock post ${post.id}`, [
      primitives.cylinder({ name: `dock post pole ${post.id}`, material: POST, castShadow: true, receiveShadow: true })
        .position(0, 1.1, 0).scale([0.12, 2.2, 0.12]),
      primitives.box({ name: `dock post sign ${post.id}`, material: DOCK_SIGN, castShadow: false })
        .position(0, 2.35, 0).scale([0.42, 0.42, 0.06])
    ], { position: [post.x, y, post.z] });
  });
  const shelf = ZONE_SITES.find((site) => site.id === "south-depot-dock")!;
  return [
    ...canopies,
    ...posts,
    model(assets.courierDepotShelf, {
      name: "depot parcel shelf",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 2.2,
      castShadow: true,
      receiveShadow: true
    }).position(5.0, streetSurfaceY(5, shelf.z - 2.6), shelf.z - 2.6).rotate(0, -Math.PI / 2, 0)
  ];
}

function zoneRigNodes(kind: "pickup" | "drop", color: string): AuraNodeInput[] {
  return [
    primitives.torus({ name: `courier ${kind} ground ring`, material: material.emissive({ name: `${kind} ring`, color, emissive: color, emissiveIntensity: 0.9, practical: true }) })
      .position(-999, ROAD_SURFACE_Y + 0.05, -999)
      .rotate(Math.PI / 2, 0, 0)
      .scale([ZONE_RADIUS * 1.05, ZONE_RADIUS * 1.05, 0.4])
      .runtime(game.runtimeNode(`courier-${kind}-ring`, { tags: ["zone-sensor", "runtime"] })),
    primitives.cylinder({ name: `courier ${kind} beacon column`, material: material.emissive({ name: `${kind} beacon`, color, emissive: color, emissiveIntensity: 1.1, opacity: 0.12, practical: true }) })
      .position(-999, 2.4, -999)
      .scale([0.2, 4.7, 0.2])
      .runtime(game.runtimeNode(`courier-${kind}-beacon`, { tags: ["zone-sensor", "runtime"] }))
  ];
}

// Procedural traffic (src/traffic-cars.ts): one instanced node per part
// material, so all cars cost TRAFFIC_PARTS.length draws. The app writes the
// cars' poses and wheel roll into these nodes every frame.
const TRAFFIC_MATERIALS: Readonly<Record<TrafficPartKey, ReturnType<typeof material.pbr>>> = {
  // Painted bodies: dielectric with clearcoat (A11); the colour comes per car from TRAFFIC_PAINT.
  paint: material.clearcoatPaint({ name: "traffic body paint", color: "#ffffff", roughness: 0.34, clearcoat: 0.9 }),
  glass: material.clearcoatPaint({ name: "traffic dark glass", color: "#0b1320", roughness: 0.08, clearcoat: 1 }),
  chrome: material.chrome({ name: "traffic chrome trim", color: "#c7ccd4", roughness: 0.22 }),
  tyre: material.blackRubber({ name: "traffic tyre rubber", color: "#111317", roughness: 0.82 }),
  rim: material.brushedMetal({ name: "traffic wheel rim", color: "#9aa3ae", roughness: 0.3 }),
  trim: material.blackRubber({ name: "traffic dark trim", color: "#1a1d23", roughness: 0.55 }),
  // Head and tail lamps share one practical node; the instance colour tints base and emissive.
  lamp: material.emissive({ name: "traffic lamps", color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 2.4, practical: true })
};

function trafficNodes(): AuraNodeInput[] {
  const counts = trafficPartCounts(TRAFFIC_COUNT);
  return TRAFFIC_PARTS.map(({ key, primitive }) => {
    const colors = trafficPartColors(key, TRAFFIC_COUNT);
    const options = {
      name: `traffic car ${key}`,
      material: TRAFFIC_MATERIALS[key],
      castShadow: key === "paint" || key === "glass",
      receiveShadow: key !== "lamp",
      frustumCulled: false,
      // Parked under the street until the app writes the live poses.
      transforms: Array.from({ length: counts[key] }, () => ({ position: [0, -50, 0] as [number, number, number], scale: 0.001 })),
      ...(colors ? { colors, ...(key === "lamp" ? { instanceColorTarget: "both" as const } : {}) } : {}),
      ...(primitive === "cylinder" ? { params: { radialSegments: 20 } } : {})
    };
    return (primitive === "cylinder" ? instances.cylinder(options) : instances.box(options))
      .runtime(game.runtimeNode(`traffic-${key}`, { tags: ["traffic", "physics-synced", "runtime"] }));
  });
}

export interface CourierSceneOptions {
  /** Runner model asset (the route's skinned courierRunnerA). */
  readonly runnerAsset?: typeof assets.courierRunnerA;
  /** Rain particle budget (reduced motion and phones pass fewer). */
  readonly rainParticles?: number;
}

export function buildCourierScene(options: CourierSceneOptions = {}) {
  const nodes: AuraNodeInput[] = [
    group("courier city block night kit", cityKitNodes(), {}).scale([CITY_SCALE, CITY_SCALE, CITY_SCALE]),
    ...pavingNodes(),
    ...skylineNodes(),
    ...laneDashNodes(),
    ...lampNodes(),
    ...dockNodes(),
    ...zoneRigNodes("pickup", "#49e6c8"),
    ...zoneRigNodes("drop", "#ffb84d"),
    ...vanNodes(),
    model(options.runnerAsset ?? assets.courierRunnerA, {
      name: "courier dock runner",
      role: "primaryCharacter",
      scaleMode: "fit",
      targetHeight: RUNNER_HEIGHT,
      castShadow: true,
      receiveShadow: true
    })
      .position(0, -50, 0)
      .runtime(game.runtimeNode("courier-dock-runner", { tags: ["character", "delivery-state", "runtime", "typed-asset"] })),
    ...trafficNodes(),
    primitives.torus({ name: "strike impact ring", material: material.emissive({ name: "strike ring", color: "#ffb0ba", emissive: "#fb7185", emissiveIntensity: 1.2, practical: true }) })
      .position(0, -50, 0)
      .rotate(Math.PI / 2, 0, 0)
      .scale(0.9)
      .runtime(game.runtimeNode("impact-ring", { tags: ["contact-feedback", "runtime"] })),
    effects.rain({
      name: "night city rain",
      intensity: 0.62,
      density: 0.78,
      color: "#b9cdf0",
      speed: 1.2,
      wind: [-0.8, -7.2, 0.4],
      particleCount: options.rainParticles ?? 1400,
      splashes: true,
      mist: true
    })
  ];
  return scene()
    .add(looks.preset(LOOK_ID, {
      // Cool moon key over wet streets; warm practicals do the storefronts.
      key: { color: "#8fb0e6", intensity: 0.9, shadow: { mapSize: 2048, softness: 2.5, normalBias: 1.2, fit: { center: [0, ROAD_SURFACE_Y, 0], extent: 34, depth: 80 } } },
      // Warm rim from the storefront side separates the cream van from the dark street (R23).
      rim: { color: "#ffc58a", intensity: 1.2, azimuthDeg: 40 },
      fog: { color: "#18202f", near: 18, far: 70 },
      grade: { contrast: 1.1, saturation: 1.08, temperature: -0.08 },
      post: { bloom: { intensity: 0.32, threshold: 0.8 } }
    }))
    .addMany(nodes)
    .camera(camera.perspective({
      position: [SPAWN_POSE.x, ROAD_SURFACE_Y + 3.4, SPAWN_POSE.z + 6.8],
      target: [SPAWN_POSE.x, ROAD_SURFACE_Y + 1.2, SPAWN_POSE.z - 4],
      fov: 56
    }));
}
