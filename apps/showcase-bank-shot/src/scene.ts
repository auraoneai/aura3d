// Bank Shot hall scene: one pure builder shared by the browser route and the
// headless art-direction audit (tests/unit). The HDRI url is passed in because
// the `?url` import is a Vite transform.
import {
  camera,
  effects,
  defineAuraAssets,
  environments,
  game,
  lights,
  material,
  model,
  primitives,
  scene,
  shadows,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { BALL_RADIUS, PLAY_HALF_X, PLAY_HALF_Z, POCKET_CENTERS } from "./gameplay/table";

export const BALL_DIAMETER = BALL_RADIUS * 2;
/** §6.1: high three-quarter over the foot rail; all six pockets and the rails stay inside ~82% of a 16:9 frame. */
export const BANK_CAMERA_POSITION: readonly [number, number, number] = [-1.4, 1.8, 2.2];
export const BANK_CAMERA_TARGET: readonly [number, number, number] = [0.1, -0.05, 0.2];
export const BANK_CAMERA_FOV = 44;
/** §6.1 "tightens in aim": 0.3 m closer and lower on the same side; all six pockets stay inside the 16:9 frame. */
export const BANK_AIM_CAMERA_POSITION: readonly [number, number, number] = [-1.3, 1.6, 2.0];
export const BANK_AIM_CAMERA_TARGET: readonly [number, number, number] = [0.15, -0.05, 0.22];
/** Portrait (390x844): near top-down so the whole table fits the tall frame. */
export const BANK_PORTRAIT_CAMERA_POSITION: readonly [number, number, number] = [-0.3, 3.5, 0];
export const BANK_PORTRAIT_CAMERA_TARGET: readonly [number, number, number] = [0, -0.05, 0];
export const BANK_PORTRAIT_CAMERA_FOV = 60;
/** Pendant shades hang with their rims ~0.95 m above the cloth (a regulation pool-hall lamp height). */
export const LAMP_SHADE_RIM_Y = 0.95;
export const LAMP_SHADE_XS = [-0.75, 0, 0.75] as const;
// Standard tournament pool colours by ball number (0 cue, 8 black, stripes reuse hue).
export const BALL_COLORS = [
  "#f5f2e8", "#f2c230", "#1f54c4", "#d83428", "#5e3594", "#e07222", "#176e38", "#742626",
  "#14161a", "#f2c230", "#1f54c4", "#d83428", "#5e3594", "#e07222", "#176e38", "#742626"
] as const;

export function buildBankScene(hdriUrl: string) {
  const envAssets = defineAuraAssets({
    poolHallHdr: { type: "texture", format: "hdr", url: hdriUrl }
  });
  const nodes: AuraNodeInput[] = [];

  // PBR material palette (PRD-04 / K4 interior billiard kit)
  const feltMat = material.felt({
    name: "tournament-baize-felt",
    color: "#0f5b3a",
    sheen: 0.85,
    sheenColor: "#3f9f72"
  });
  const cushionFeltMat = material.felt({
    name: "cushion-nose-felt",
    color: "#0c4a2f",
    sheen: 0.8,
    sheenColor: "#358c63"
  });
  const lacquerMat = material.lacquer({
    name: "mahogany-rail-lacquer",
    color: "#4a1912",
    roughness: 0.18,
    clearcoat: 1
  });
  const darkWoodMat = material.lacquer({
    name: "walnut-cabinet-lacquer",
    color: "#2b100b",
    roughness: 0.24,
    clearcoat: 0.88
  });
  const brassMat = material.brushedMetal({
    name: "pocket-collar-brass",
    color: "#d4af37",
    roughness: 0.22
  });
  const leatherMat = material.pbr({
    name: "pocket-well-leather",
    color: "#120c08",
    roughness: 0.82,
    metalness: 0.02
  });
  const floorMat = material.reflectiveFloor({
    name: "billiard-hall-floor",
    color: "#0b0e16",
    roughness: 0.16,
    clearcoat: 0.75
  });
  const cueCeramicMat = material.ceramic({
    name: "cue-ball-ceramic",
    color: "#f5f2e8",
    roughness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.015
  });
  const aimMat = material.pbr({
    name: "aim-guide-mat",
    color: "#e8b45a",
    roughness: 0.35,
    metalness: 0,
    opacity: 0.62
  });

  // Admitted K4 table model (carries carved legs, chamfered apron, pocket wells & diamond sights).
  nodes.push(
    model(assets.bankShotTable, {
      name: "table-cabinet-glb",
      role: "primaryWorld",
      scaleMode: "world",
      castShadow: false,
      receiveShadow: true
    }).position(0, -0.006, 0).toJSON()
  );

  // Slate bed felt surface at y = 0 (real fabric-normal weave + grazing sheen lobe).
  nodes.push(
    primitives.box({ name: "felt", material: feltMat, castShadow: false, receiveShadow: true })
      .position(0, -0.015, 0)
      .scale([PLAY_HALF_X * 2 + 0.16, 0.03, PLAY_HALF_Z * 2 + 0.16])
      .toJSON()
  );

  // Cushion noses along the inside playfield perimeter.
  nodes.push(
    primitives.box({ name: "cushion-north", material: cushionFeltMat, castShadow: false, receiveShadow: true })
      .position(0, 0.036, -PLAY_HALF_Z - 0.022).scale([PLAY_HALF_X * 2 - 0.12, 0.045, 0.044]).toJSON(),
    primitives.box({ name: "cushion-south", material: cushionFeltMat, castShadow: false, receiveShadow: true })
      .position(0, 0.036, PLAY_HALF_Z + 0.022).scale([PLAY_HALF_X * 2 - 0.12, 0.045, 0.044]).toJSON(),
    primitives.box({ name: "cushion-west", material: cushionFeltMat, castShadow: false, receiveShadow: true })
      .position(-PLAY_HALF_X - 0.022, 0.036, 0).scale([0.044, 0.045, PLAY_HALF_Z * 2 - 0.12]).toJSON(),
    primitives.box({ name: "cushion-east", material: cushionFeltMat, castShadow: false, receiveShadow: true })
      .position(PLAY_HALF_X + 0.022, 0.036, 0).scale([0.044, 0.045, PLAY_HALF_Z * 2 - 0.12]).toJSON()
  );

  // High-gloss mahogany lacquer rails and cabinet apron.
  nodes.push(
    primitives.box({ name: "rail-north", material: lacquerMat, castShadow: true, receiveShadow: true })
      .position(0, 0.065, -PLAY_HALF_Z - 0.135).scale([PLAY_HALF_X * 2 + 0.34, 0.13, 0.19]).toJSON(),
    primitives.box({ name: "rail-south", material: lacquerMat, castShadow: true, receiveShadow: true })
      .position(0, 0.065, PLAY_HALF_Z + 0.135).scale([PLAY_HALF_X * 2 + 0.34, 0.13, 0.19]).toJSON(),
    primitives.box({ name: "rail-west", material: lacquerMat, castShadow: true, receiveShadow: true })
      .position(-PLAY_HALF_X - 0.135, 0.065, 0).scale([0.19, 0.13, PLAY_HALF_Z * 2 + 0.12]).toJSON(),
    primitives.box({ name: "rail-east", material: lacquerMat, castShadow: true, receiveShadow: true })
      .position(PLAY_HALF_X + 0.135, 0.065, 0).scale([0.19, 0.13, PLAY_HALF_Z * 2 + 0.12]).toJSON(),
    primitives.box({ name: "table-body", material: darkWoodMat, castShadow: true, receiveShadow: true })
      .position(0, -0.17, 0).scale([PLAY_HALF_X * 2 + 0.42, 0.24, PLAY_HALF_Z * 2 + 0.42]).toJSON()
  );

  // Brushed-brass corner and side pocket castings + dark leather drop wells.
  for (const pocket of POCKET_CENTERS) {
    const isCorner = pocket.id.startsWith("corner");
    const mouthRadius = isCorner ? 0.155 : 0.135;
    const brassOuter = isCorner ? 0.23 : 0.195;
    const offsetX = pocket.x === 0 ? 0 : Math.sign(pocket.x) * 0.045;
    const offsetZ = Math.sign(pocket.z) * 0.045;
    nodes.push(
      primitives.cylinder({ name: `pocket-${pocket.id}`, material: leatherMat, castShadow: false, receiveShadow: true })
        .position(pocket.x, 0.004, pocket.z).scale([mouthRadius, 0.016, mouthRadius]).toJSON(),
      primitives.cylinder({ name: `pocket-brass-${pocket.id}`, material: brassMat, castShadow: true, receiveShadow: true })
        .position(pocket.x + offsetX, 0.128, pocket.z + offsetZ).scale([brassOuter, 0.024, brassOuter]).toJSON()
    );
  }

  // Reflective dark billiard-hall floor + grounded table footprint shadow.
  nodes.push(
    primitives.box({ name: "hall-floor", material: floorMat, castShadow: false, receiveShadow: true })
      .position(0, -0.83, 0).scale([10, 0.1, 8]).toJSON(),
    shadows.contact({
      name: "table-plinth-shadow",
      position: [0, -0.778, 0],
      footprint: [3.5, 2.25],
      opacity: 0.52,
      color: "#030509"
    }).toJSON()
  );

  // Procedural triple pendant lamp: green enamel shades on a brass bar, chains to the
  // ceiling, warm bulbs. Shades rim at ~0.95 m over the cloth; nothing in the lamp casts,
  // so the key light (the lamp's own downlight) throws only ball and rail shadows.
  const shadeMat = material.lacquer({ name: "lamp-shade-green-enamel", color: "#1c4a2c", roughness: 0.3, clearcoat: 0.8 });
  const shadeLiningMat = material.pbr({ name: "lamp-shade-lining", color: "#e9dcc0", roughness: 0.7, metalness: 0 });
  const bulbMat = material.emissive({ name: "lamp-bulb-practical", color: "#fff1d0", emissive: "#ffd79a", emissiveIntensity: 3.2, practical: true });
  const rimY = LAMP_SHADE_RIM_Y;
  const barY = rimY + 0.34;
  nodes.push(
    primitives.box({ name: "lamp-bar-brass", material: brassMat, castShadow: false, receiveShadow: false })
      .position(0, barY, 0).scale([1.78, 0.035, 0.05]).runtime(game.runtimeNode("lamp-bar-brass", { tags: ["lamp"] })).toJSON(),
    primitives.sphere({ name: "lamp-bar-finial-west", material: brassMat, castShadow: false })
      .position(-0.9, barY, 0).scale(0.06).runtime(game.runtimeNode("lamp-bar-finial-west", { tags: ["lamp"] })).toJSON(),
    primitives.sphere({ name: "lamp-bar-finial-east", material: brassMat, castShadow: false })
      .position(0.9, barY, 0).scale(0.06).runtime(game.runtimeNode("lamp-bar-finial-east", { tags: ["lamp"] })).toJSON()
  );
  for (const side of [-1, 1] as const) {
    nodes.push(
      primitives.cylinder({ name: `lamp-chain-${side < 0 ? "west" : "east"}`, material: brassMat, castShadow: false, receiveShadow: false })
        .position(side * 0.55, barY + 0.9, 0).scale([0.012, 1.8, 0.012]).runtime(game.runtimeNode(`lamp-chain-${side < 0 ? "west" : "east"}`, { tags: ["lamp"] })).toJSON()
    );
  }
  for (const [index, x] of LAMP_SHADE_XS.entries()) {
    nodes.push(
      primitives.cylinder({ name: `lamp-stem-${index}`, material: brassMat, castShadow: false, receiveShadow: false })
        .position(x, rimY + 0.27, 0).scale([0.018, 0.14, 0.018]).runtime(game.runtimeNode(`lamp-stem-${index}`, { tags: ["lamp"] })).toJSON(),
      primitives.sphere({ name: `lamp-cap-${index}`, material: brassMat, castShadow: false, receiveShadow: false })
        .position(x, rimY + 0.2, 0).scale([0.07, 0.04, 0.07]).runtime(game.runtimeNode(`lamp-cap-${index}`, { tags: ["lamp"] })).toJSON(),
      primitives.cone({ name: `lamp-shade-${index}`, material: shadeMat, castShadow: false, receiveShadow: false })
        .position(x, rimY + 0.09, 0).scale([0.36, 0.2, 0.36]).runtime(game.runtimeNode(`lamp-shade-${index}`, { tags: ["lamp"] })).toJSON(),
      primitives.cylinder({ name: `lamp-shade-lining-${index}`, material: shadeLiningMat, castShadow: false, receiveShadow: false })
        .position(x, rimY + 0.004, 0).scale([0.33, 0.006, 0.33]).runtime(game.runtimeNode(`lamp-shade-lining-${index}`, { tags: ["lamp"] })).toJSON(),
      primitives.torus({ name: `lamp-shade-rim-${index}`, material: brassMat, castShadow: false, receiveShadow: false })
        // unit torus: major radius 0.43 in XY; 0.42 scale puts it on the 0.18 m shade rim.
        .position(x, rimY, 0).rotate(Math.PI / 2, 0, 0).scale([0.42, 0.42, 0.42]).runtime(game.runtimeNode(`lamp-shade-rim-${index}`, { tags: ["lamp"] })).toJSON(),
      primitives.sphere({ name: `lamp-bulb-${index}`, material: bulbMat, castShadow: false, receiveShadow: false })
        .position(x, rimY + 0.04, 0).scale(0.075).runtime(game.runtimeNode(`lamp-bulb-${index}`, { tags: ["lamp"] })).toJSON()
    );
  }

  // Pool-hall architectural set dressing (mahogany wainscot wall, scoreboard, and cue rack).
  nodes.push(
    primitives.box({ name: "hall-wainscot-north", material: darkWoodMat, castShadow: false, receiveShadow: true })
      .position(0, -0.18, -2.35).scale([8.4, 1.3, 0.14]).toJSON(),
    primitives.box({ name: "hall-wainscot-rail", material: brassMat, castShadow: false, receiveShadow: true })
      .position(0, 0.48, -2.27).scale([8.4, 0.035, 0.06]).toJSON(),
    primitives.box({ name: "hall-scoreboard-frame", material: lacquerMat, castShadow: false, receiveShadow: true })
      .position(-0.55, 0.92, -2.28).scale([1.25, 0.58, 0.07]).toJSON(),
    primitives.box({ name: "hall-scoreboard-slate", material: leatherMat, castShadow: false, receiveShadow: true })
      .position(-0.55, 0.92, -2.24).scale([1.12, 0.46, 0.02]).toJSON(),
    model(assets.bankCueRack, { name: "hall-cue-rack", role: "setDressing", scaleMode: "fit", targetHeight: 1.05, castShadow: true, receiveShadow: true })
      .position(1.15, -0.05, -2.26).toJSON(),
    model(assets.bankWallClock, { name: "hall-wall-clock", role: "setDressing", scaleMode: "fit", targetHeight: 0.64, castShadow: true, receiveShadow: false })
      .position(0.42, 0.55, -2.25).toJSON(),
    model(assets.bankLoungeSeat, { name: "hall-lounge-chair", role: "setDressing", scaleMode: "fit", targetHeight: 0.9, castShadow: true, receiveShadow: true })
      .position(-2.65, -0.79, -1.72).rotate(0, 0.55, 0).toJSON(),
    model(assets.bankChalkSet, { name: "table-chalk-set", role: "setDressing", scaleMode: "fit", targetMaxDimension: 0.13, castShadow: true, receiveShadow: true })
      .position(-0.86, 0.14, PLAY_HALF_Z + 0.13).toJSON()
  );

  // 16 billiard balls: ball-00 uses admitted K4 GLB with glazed ceramic coat;
  // balls 01..15 use high-gloss clearcoatPaint spheres with crisp specular reflections.
  nodes.push(
    model(assets.bankShotBall00, {
      name: "ball-00",
      scaleMode: "world",
      material: cueCeramicMat,
      castShadow: true,
      receiveShadow: true
    })
      .position(0, -5, 0)
      .scale(BALL_DIAMETER)
      .runtime(game.runtimeNode("ball-00", { tags: ["physics-synced"] }))
      .toJSON()
  );
  for (let number = 1; number <= 15; number += 1) {
    const name = `ball-${String(number).padStart(2, "0")}`;
    const ballMat = material.clearcoatPaint({
      name: `${name}-clearcoat`,
      color: BALL_COLORS[number]!,
      roughness: 0.04,
      clearcoat: 1,
      clearcoatRoughness: 0.015
    });
    nodes.push(
      primitives.sphere({
        name,
        material: ballMat,
        castShadow: true,
        receiveShadow: true
      })
        .position(0, -5, 0)
        .scale(BALL_DIAMETER)
        .runtime(game.runtimeNode(name, { tags: ["physics-synced"] }))
        .toJSON()
    );
  }

  // Admitted K4 cue stick model + aim preview geometry.
  nodes.push(
    model(assets.bankShotCue, {
      name: "cue-stick",
      scaleMode: "world",
      castShadow: true,
      receiveShadow: false
    })
      .position(0, -5, 0)
      .scale(1)
      .runtime(game.runtimeNode("cue-stick", { tags: ["cue"] }))
      .toJSON()
  );
  nodes.push(
    primitives.sphere({ name: "cue-ghost", material: aimMat, castShadow: false })
      .position(0, -5, 0)
      .scale(BALL_DIAMETER)
      .runtime(game.runtimeNode("cue-ghost", { tags: ["cue-ghost"] }))
      .toJSON()
  );
  nodes.push(
    primitives.box({ name: "aim-line", material: aimMat, castShadow: false })
      .position(0, -5, 0)
      .scale([1, 0.006, 0.006])
      .runtime(game.runtimeNode("aim-line", { tags: ["aim-preview"] }))
      .toJSON()
  );
  nodes.push(
    primitives.box({ name: "aim-bank", material: aimMat, castShadow: false })
      .position(0, -5, 0)
      .scale([1, 0.005, 0.005])
      .runtime(game.runtimeNode("aim-bank", { tags: ["aim-preview"] }))
      .toJSON()
  );

  // Environment IBL + single shadowed 3000K pendant spot + 2 warm practical point lights.
  nodes.push(
    environments.hdri({
      name: "pool-hall hdri reflections",
      texture: envAssets.poolHallHdr,
      intensity: 0.65,
      background: false
    }).toJSON(),
    // The key is the lamp's own downlight, from the shade canopy straight down. Its
    // wide cone (57 deg half-angle) takes a 2048 tile, ~1.5 mm per texel on the cloth.
    lights.spot({
      name: "pendant spot",
      color: "#ffd9a0",
      intensity: 190,
      position: [0, LAMP_SHADE_RIM_Y + 0.6, 0],
      target: [0, 0, 0],
      angle: 1.0,
      penumbra: 0.6,
      decay: 1.6,
      // Wide soft PCF so ball shadows are soft-edged and contact-dark under each ball.
      shadow: { mapSize: 2048, softness: 3, filter: "pcf", normalBias: 0.02 }
    }).toJSON(),
    lights.point({
      name: "pendant bulb warm glow",
      color: "#ffcf8c",
      intensity: 1.8,
      distance: 3.2,
      position: [0, LAMP_SHADE_RIM_Y - 0.05, 0],
      shadow: false
    }).toJSON(),
    lights.point({
      name: "scoreboard wall sconce",
      color: "#e8a858",
      intensity: 1.1,
      distance: 3.5,
      position: [-0.35, 0.85, -1.95],
      shadow: false
    }).toJSON()
  );

  // §6.1 interior-warm: lamp and pocket brass carry a low-threshold bloom so the
  // pendant reads as the light source; the room stays smoky and dim.
  nodes.push(effects.bloom({ intensity: 0.22, threshold: 0.92, radius: 0.35 }).toJSON());

  return scene()
    .background("#0d0a08")
    .camera(camera.perspective({ position: [...BANK_CAMERA_POSITION], target: [...BANK_CAMERA_TARGET], fov: BANK_CAMERA_FOV }))
    .addMany(nodes);
}

