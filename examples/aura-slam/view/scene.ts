import { effects, environments, game, material, primitives, scene, sky, type AuraApp, type AuraRuntimeNodeHandle, type AuraSceneNode } from "@aura3d/engine";
import { createFlipbookAtlas } from "@aura3d/engine/game";
import {
  buildCenterStrapAnchorNode,
  buildFloodlightTowerNode,
  buildPlayerSidelineNodes,
  buildScoreboardGantryNode,
  buildStadiumBowlNodes,
  buildTournamentNetPostNode,
  buildUmpireHighChairNodes,
  buildUmpireOfficialNodes
} from "../art/proceduralModels";
import { venueHdriAssets } from "./assets";
import { buildBallNodes } from "./ball";
import { BASELINE_Z, DOUBLES_X, HIDDEN_SCALE, NET_POST_H, NET_POST_X, SERVICE_Z, SINGLES_X } from "./constants";
import { CAMERA_CLASSIC, CAMERA_V2, cameraNode, type BroadcastCameraRig } from "./camera";
import { originalPostEffects, originalSceneLights, postEffects, sceneLights } from "./lighting";
import { EARTH, FLOOD_CONES, venueLook } from "./look";
import { createStaticBoxes } from "./statics";
import type { Vec3 } from "../contract/units";
import type { AthleteRigPort } from "./rigPort";
import { buildParticleNodes } from "./particles";
import { buildBleacherNodes, buildSpectatorNodes } from "./spectators";
import { VENUE_PALETTES, venueKey } from "./venues";
import { createWorldTourCrowd, type WorldTourCrowd } from "./crowd";
import { LINE_COLOR, buildGrassStripesNodes, feltBallMaterial, surfaceMaterial } from "./surfaces";
import { buildBoardNodes, standLineText } from "./boards";
import { buildNetMeshNode, netTapeParts, NET_TAPE_ID } from "./net";
import { buildCornerPanelNodes, deflectorVisuals, SPONSOR_BOARD, SPONSOR_BOARD_Z } from "./courtSolids";
import { idolBowlNodes, idolEnabled, idolFloodlightNodes, idolNetPostNodes, idolScoreboardNode, idolSidelineNodes, idolUmpireNodes } from "./idolVenue";

export interface TennisSceneOptions {
  /** Boot venue: the authored environment, fog, key and grade are this venue's, so the first frame needs no swap. */
  readonly venue?: string | null;
  /** `"original"` (`?look=original`) keeps the 4.6.1 four-light rig, flat backdrop and post stack. */
  readonly look?: "world-tour" | "original";
  /** TT-AN1: the World Tour crowd whose nodes the scene mounts (the renderer keeps it to drive the head follow). */
  readonly crowd?: WorldTourCrowd;
  /** TT-C1: the broadcast camera (default: v2 in the World Tour look, classic with `?look=original` or `?cam=classic`). */
  readonly camera?: BroadcastCameraRig;
  /** Idol wow pass: World Tour set pieces from the Idol GLBs (view/idolVenue.ts); default on unless `?idol=0`. */
  readonly idol?: boolean;
  /** Optional Tier-1 bucket: when provided, peripheral Idol venue set pieces are pushed here to stream after Frame 1. */
  readonly deferTier1Out?: AuraSceneNode[][];
}

/** GU47 TT-E1: the venue environment node (its HDRI is swapped at runtime with `app.lighting.setEnvironment`). */
export const VENUE_ENVIRONMENT_NAME = "venue-hdri";

/** Every node name the renderer resolves at runtime; kept in one place so the scene and the renderer cannot drift. */
export const SCENE_NODE_IDS = [
  "stadium-outer-ground", "court-apron", "court-doubles-surface", "court-singles-surface",
  "service-box-highlight", "serve-aim-ring", "serve-toss-ring", "landing-indicator-ring",
  "umpire-head", "net-fault-left", "net-fault-right"
] as const;

/** Static box groups that venues recolour at runtime (C7): seats from `seat`, sponsor-board trim from `trim`. */
/** The scoreboard gantry's place behind the far stand (the World Tour Moon drops it below the plain: view/renderer.ts). */
export const GANTRY_POSITION: Vec3 = [0, 2.4, -15.6];

export const STATIC_RUNTIME_IDS = { bleachers: "stadium-bleachers", sponsorTrim: "stadium-sponsor-trim" } as const;
export const GRANDSTAND_LENGTH = 24;
export const FLOODLIGHT_MAST_H = 9;

export function buildTennisScene(rig: AthleteRigPort, options: TennisSceneOptions = {}): ReturnType<typeof scene> {
  const original = options.look === "original";
  const boot = venueKey(options.venue);
  const look = venueLook(boot);
  const idol = !original && (options.idol ?? idolEnabled());
  const deferTier1 = idol ? options.deferTier1Out : undefined;
  const tier1ChairAndScoreboard: AuraSceneNode[] = [];
  const tier1UmpireOfficial: AuraSceneNode[] = [];
  const tier1Boards: AuraSceneNode[] = [];
  const tier1Sideline: AuraSceneNode[] = [];
  const tier1Bowl: AuraSceneNode[] = [];
  const tier1Floodlights: AuraSceneNode[] = [];
  // TT-M1: World Tour line paint #fbfbf5 and per-surface court materials; `?look=original` keeps the 4.6.1 flat colours.
  const lineMat = material.pbr({ color: original ? "#f5f4e6" : LINE_COLOR, roughness: original ? 0.58 : 0.5 });
  const courtMat = (part: "court" | "alley" | "apron" | "ground", flat: () => ReturnType<typeof material.pbr>) => (original ? flat() : surfaceMaterial(boot, part));
  // GU47 phase 4 + WP-01: World Tour posts are brushed powder-coated steel; headband & centre strap are woven white canvas.
  const netPostMat = original
    ? material.pbr({ color: "#1d322c", metalness: 0.42, roughness: 0.48 })
    : material.brushedMetal({ color: "#2c4c42", roughness: 0.24, anisotropy: 0.65 });
  // C9: the `?look=original` net mesh is see-through; World Tour mounts the paired GLSL+WGSL custom net shader (`buildNetMeshNode`).
  const netMeshMat = material.pbr({ color: "#1c2a26", roughness: 0.88, opacity: 0.42, alphaMode: "blend", depthWrite: false, doubleSided: true });
  const netTapeMat = original
    ? material.pbr({ color: "#faf8ee", roughness: 0.46 })
    : material.fabric({ color: "#faf8ee", roughness: 0.56, sheen: 0.35, sheenColor: "#ffffff" });

  const camRig = original ? CAMERA_CLASSIC : options.camera ?? CAMERA_V2;
  const s = scene().background(VENUE_PALETTES[original ? "hard" : boot]!.background).camera(cameraNode(camRig));
  if (original) {
    for (const light of originalSceneLights()) s.add(light);
    for (const effect of originalPostEffects()) s.add(effect);
  } else {
    // TT-L1 / TT-L2 / TT-P1: one shadowed key + four floodlights (night court), the venue's grade, SMAA and contact shadows.
    for (const light of sceneLights(boot)) s.add(light);
    for (const effect of postEffects(boot, camRig)) s.add(effect);
    // TT-E1: the venue HDRI lights the court (fill) and shows where the sky does; it replaces the flat backdrop wall.
    // On live boot with a sky gradient (e.g. NY Hard), start on instant neutral fill and crossfade the HDRI right after Frame 1 to avoid CPU PMREM stalling #boot.
    if (deferTier1 && look.skyGradient) {
      s.add(environments.neutral({ name: VENUE_ENVIRONMENT_NAME, intensity: look.environmentIntensity }));
    } else {
      s.add(environments.hdri({
        name: VENUE_ENVIRONMENT_NAME,
        texture: venueHdriAssets[look.hdri],
        intensity: look.environmentIntensity,
        rotation: (look.environmentRotationDeg * Math.PI) / 180,
        background: look.background === "hdri"
      }));
    }
    // 5.7.2: stylized sky.gradient backdrop layer on hard/clay/beach (keeps HDRI IBL intact via captureEnvironment: false).
    if (look.skyGradient) {
      s.add(sky.gradient({
        name: "venue-sky-gradient",
        ...look.skyGradient,
        captureEnvironment: false,
        affectsFog: true
      }));
    }
    // 5.7.2: direct @aura3d/engine/game flipbook atlases for court bounce dust and sweet-spot racket sparks.
    const bounceFlip = createFlipbookAtlas("dust", [230, 224, 206]);
    const sparkFlip = createFlipbookAtlas("sparks", [228, 255, 96]);
    s.add(effects.flipbook({
      name: "slam-bounce-flipbook",
      texture: bounceFlip.texture,
      spriteColumns: bounceFlip.columns,
      spriteRows: bounceFlip.rows,
      frameRate: 30,
      size: 0.42,
      loop: false,
      position: [0, -20, 0]
    }).runtime(game.runtimeNode("slam-bounce-flipbook")));
    s.add(effects.flipbook({
      name: "slam-spark-flipbook",
      texture: sparkFlip.texture,
      spriteColumns: sparkFlip.columns,
      spriteRows: sparkFlip.rows,
      frameRate: 36,
      size: 0.34,
      blend: "additive",
      loop: false,
      position: [0, -20, 0]
    }).runtime(game.runtimeNode("slam-spark-flipbook")));
    // TT-E2: the venue's air (none on the Moon); linear near >= 72 m / far >= 285 m keeps court, baselines & stands crisp.
    if (look.fog) s.add(effects.fog({ color: look.fog.color, density: look.fog.density, near: look.fog.near, far: look.fog.far }));
    // TT-E2: a haze cone under each floodlight, shown on the night court only (venueRuntime.ts toggles them).
    for (const cone of FLOOD_CONES) {
      s.add(effects.lightCone({
        name: cone.id, color: "#dfe8ff", intensity: 0.32, position: [...cone.position], direction: [...cone.direction],
        length: cone.length, coneAngle: 0.5, softness: 0.65, visible: boot === "hard"
      }).runtime(game.runtimeNode(cone.id)));
    }
    // TT-E3: the Earth over the lunar court (planet sphere inside an atmosphere shell), shown on the Moon only.
    const earthShown = boot === "moon" ? ([1, 1, 1] as Vec3) : HIDDEN_SCALE;
    const earthAt = camRig.id === "v2" ? EARTH.position : EARTH.classicPosition;
    s.add(primitives.sphere({ name: EARTH.ids.planet, size: [EARTH.radius * 2, EARTH.radius * 2, EARTH.radius * 2], castShadow: false, receiveShadow: false, material: material.pbr({ color: "#2f6db3", roughness: 0.62, metalness: 0 }) })
      .position(...earthAt).scale(earthShown).runtime(game.runtimeNode(EARTH.ids.planet)));
    const shell = EARTH.radius * 2 * EARTH.atmosphere;
    s.add(primitives.sphere({ name: EARTH.ids.shell, size: [shell, shell, shell], castShadow: false, receiveShadow: false, material: material.atmosphere({ color: "#8cc4ff", opacity: 0.24, emissiveIntensity: 0.45 }) })
      .position(...earthAt).scale(earthShown).runtime(game.runtimeNode(EARTH.ids.shell)));
  }

  // Outer stadium ground, apron, doubles court, and singles inner court
  s
    .add(
      primitives
        .plane({
          castShadow: false,
          name: "stadium-outer-ground",
          size: [54, 1, 58],
          material: courtMat("ground", () => material.pbr({ color: VENUE_PALETTES.hard.ground, roughness: 0.94 }))
        })
        .position(0, -0.024, 0)
        .runtime(game.runtimeNode("stadium-outer-ground"))
    )
    .add(
      primitives
        .box({
          castShadow: false, name: "court-apron",
          size: [19.8, 0.016, 26.8],
          material: courtMat("apron", () => material.pbr({ color: VENUE_PALETTES.hard.apron, roughness: 0.88 }))
        })
        .position(0, -0.012, 0)
        .runtime(game.runtimeNode("court-apron"))
    )
    .add(
      primitives
        .box({
          castShadow: false, name: "court-doubles-surface",
          size: [DOUBLES_X * 2, 0.016, BASELINE_Z * 2],
          material: courtMat("alley", () => material.pbr({ color: VENUE_PALETTES.hard.alley, roughness: 0.82 }))
        })
        .position(0, -0.004, 0)
        .runtime(game.runtimeNode("court-doubles-surface"))
    )
    .add(
      primitives
        .box({
          castShadow: false, name: "court-singles-surface",
          size: [SINGLES_X * 2, 0.018, BASELINE_Z * 2],
          material: courtMat("court", () => material.pbr({ color: VENUE_PALETTES.hard.court, roughness: 0.78 }))
        })
        .position(0, 0, 0)
        .runtime(game.runtimeNode("court-singles-surface"))
    );

  // Grass mower stripes (visible on grass court). TT-M1: the World Tour look draws them as two meshes (one per colour).
  if (!original) for (const stripes of buildGrassStripesNodes()) s.add(stripes);
  for (let i = 0; original && i < 8; i++) {
    const stripeZ = -BASELINE_Z + (i + 0.5) * ((BASELINE_Z * 2) / 8);
    s.add(
      primitives
        .box({
          castShadow: false, name: `grass-stripe-${i}`,
          size: [DOUBLES_X * 2 - 0.04, 0.004, (BASELINE_Z * 2) / 8 - 0.02],
          material: material.pbr({
            color: i % 2 === 0 ? "#53945a" : "#46804d",
            roughness: 0.84
          })
        })
        .position(0, 0.009, stripeZ)
        .scale(HIDDEN_SCALE)
        .runtime(game.runtimeNode(`grass-stripe-${i}`))
    );
  }

  // Regulation white court lines (one merged mesh)
  const statics = createStaticBoxes();
  const lineY = 0.012;
  const addLine = (size: Vec3, x: number, z: number): void => statics.box("lines", lineMat, size, [x, lineY, z]);
  addLine([DOUBLES_X * 2 + 0.055, 0.008, 0.075], 0, -BASELINE_Z);
  addLine([DOUBLES_X * 2 + 0.055, 0.008, 0.075], 0, BASELINE_Z);
  addLine([0.055, 0.008, BASELINE_Z * 2 + 0.075], -DOUBLES_X, 0);
  addLine([0.055, 0.008, BASELINE_Z * 2 + 0.075], DOUBLES_X, 0);
  addLine([0.055, 0.008, BASELINE_Z * 2 + 0.075], -SINGLES_X, 0);
  addLine([0.055, 0.008, BASELINE_Z * 2 + 0.075], SINGLES_X, 0);
  addLine([SINGLES_X * 2 + 0.055, 0.008, 0.055], 0, -SERVICE_Z);
  addLine([SINGLES_X * 2 + 0.055, 0.008, 0.055], 0, SERVICE_Z);
  addLine([0.055, 0.008, SERVICE_Z * 2 + 0.055], 0, 0);
  addLine([0.055, 0.008, 0.28], 0, -BASELINE_Z + 0.14);
  addLine([0.055, 0.008, 0.28], 0, BASELINE_Z - 0.14);

  // Net posts + pulsing red fault LED strips + parabolic sagging net & top tape
  if (original) {
    s.addMany([
      primitives
        .cylinder({
          name: "net-post-left",
          size: [0.14, NET_POST_H, 0.14],
          material: netPostMat
        })
        .position(-NET_POST_X, NET_POST_H * 0.5, 0),
      primitives
        .cylinder({
          name: "net-post-right",
          size: [0.14, NET_POST_H, 0.14],
          material: netPostMat
        })
        .position(NET_POST_X, NET_POST_H * 0.5, 0)
    ]);
  } else if (idol) {
    s.addMany(idolNetPostNodes());
    s.add(buildCenterStrapAnchorNode());
  } else {
    s.add(buildTournamentNetPostNode(-1));
    s.add(buildTournamentNetPostNode(1));
    s.add(buildCenterStrapAnchorNode());
  }
  s.addMany([
    primitives
      .box({
        castShadow: false,
        name: "net-fault-left",
        size: [0.032, NET_POST_H * 0.72, 0.088],
        material: material.emissive({ color: "#3d1c1a", emissive: "#3d1c1a", emissiveIntensity: 0.15 })
      })
      .position(-NET_POST_X, NET_POST_H * 0.54, 0.048)
      .runtime(game.runtimeNode("net-fault-left")),
    primitives
      .box({
        castShadow: false,
        name: "net-fault-right",
        size: [0.032, NET_POST_H * 0.72, 0.088],
        material: material.emissive({ color: "#3d1c1a", emissive: "#3d1c1a", emissiveIntensity: 0.15 })
      })
      .position(NET_POST_X, NET_POST_H * 0.54, 0.048)
      .runtime(game.runtimeNode("net-fault-right"))
  ]);

  for (const part of netTapeParts()) statics.box("netTape", netTapeMat, part.size, part.position);
  const netSegments = 9;
  const netHalfSpan = NET_POST_X;
  for (let i = 0; i < netSegments; i++) {
    const t0 = -1 + (i / netSegments) * 2;
    const t1 = -1 + ((i + 1) / netSegments) * 2;
    const tm = (t0 + t1) * 0.5;
    const segW = (t1 - t0) * netHalfSpan;
    const segX = tm * netHalfSpan;
    const topH = 0.914 + (1.07 - 0.914) * tm * tm;
    // TT-M2: the World Tour net is one textured strip (view/net.ts); `?look=original` keeps the nine 4.6.1 boxes.
    if (original) statics.box("netMesh", netMeshMat, [segW + 0.01, topH - 0.05, 0.022], [segX, (topH - 0.05) * 0.5 + 0.02, 0], false);
  }
  if (!original) s.add(buildNetMeshNode());

  const chairWood = original ? material.pbr({ color: "#8c613c", roughness: 0.78 }) : material.lacquer({ color: "#8f6239", roughness: 0.34, clearcoat: 0.72, clearcoatRoughness: 0.14 });
  const chairFrame = original
    ? material.pbr({ color: "#223b35", roughness: 0.65 })
    : material.brushedMetal({ color: "#2a463f", roughness: 0.28, anisotropy: 0.58 });
  const canopyMat = original
    ? material.pbr({ color: "#ece4cf", roughness: 0.82 })
    : material.fabric({ color: "#f0e9d6", roughness: 0.76, sheen: 0.28, sheenColor: "#ffffff" });
  if (original) {
    statics.box("chairFrame", chairFrame, [0.85, 1.85, 0.92], [-6.76, 0.925, 0]);
    statics.box("wood", chairWood, [0.74, 0.12, 0.72], [-6.76, 1.92, 0]);
    statics.box("wood", chairWood, [0.12, 0.68, 0.72], [-7.08, 2.28, 0]);
    statics.box("canopy", canopyMat, [1.18, 0.08, 1.18], [-6.76, 2.95, 0]);
    s.addMany([
      primitives
        .capsule({
          name: "umpire-torso",
          size: [0.34, 0.68, 0.34],
          material: material.pbr({ color: "#214b3e", roughness: 0.78 })
        })
        .position(-6.72, 2.26, 0),
      primitives
        .sphere({
          name: "umpire-head",
          size: [0.27, 0.27, 0.27],
          material: material.pbr({ color: "#c58e69", roughness: 0.74 })
        })
        .position(-6.68, 2.62, 0)
        .runtime(game.runtimeNode("umpire-head"))
    ]);
  } else {
    // Grounding plinths keep the merged static court-furniture groups active while curved multi-material models carry the hero forms
    statics.box("chairFrame", chairFrame, [0.96, 0.024, 1.04], [-6.76, 0.012, 0], false);
    statics.box("wood", chairWood, [0.68, 0.022, 2.04], [-7.35, 0.011, -3.4], false);
    statics.box("wood", chairWood, [0.68, 0.022, 2.04], [-7.35, 0.011, 3.4], false);
    statics.box("canopy", canopyMat, [0.54, 0.024, 0.7], [-7.35, 0.012, -1.85], false);
    statics.box("canopy", canopyMat, [0.54, 0.024, 0.7], [-7.35, 0.012, 1.85], false);
    if (idol) {
      if (deferTier1) {
        const [chairNode, officialNode] = idolUmpireNodes();
        if (chairNode) tier1ChairAndScoreboard.push(chairNode);
        if (officialNode) tier1UmpireOfficial.push(officialNode);
      } else {
        s.addMany(idolUmpireNodes());
      }
      // the renderer still turns `umpire-head` every frame: the procedural head stays, hidden, so the handle resolves
      s.add(primitives.sphere({ name: "umpire-head", size: [0.27, 0.27, 0.27], castShadow: false, material: material.pbr({ color: "#c58e69", roughness: 0.6 }) })
        .position(-6.68, 2.62, 0).scale(HIDDEN_SCALE).runtime(game.runtimeNode("umpire-head")));
    } else {
      s.addMany(buildUmpireHighChairNodes());
      s.addMany(buildUmpireOfficialNodes(false));
    }
  }

  // Sponsor A-frame perimeter boards at z = -10.85, x = ±4.3 + LED ribbon trim + sculpted sideline player zones
  const sponsorBoardMat = original ? material.pbr({ color: "#1d3d33", roughness: 0.68 }) : material.clearcoatPaint({ color: "#17372e", roughness: 0.3, clearcoat: 0.78 });
  const sponsorTrimMat = material.pbr({ color: VENUE_PALETTES.hard.trim, roughness: 0.48 });
  // Owner pass-through audit: the boards' faces sit on the sim's rear-wall collider (z -10.8, physics.ts REAR_BOARDS), padded
  // wall segments fill the rest of the collider's span, and the two angled corner panels the sim bounces balls off are drawn.
  const B = SPONSOR_BOARD;
  for (const bx of [-B.x, B.x]) {
    statics.box("sponsorBoard", sponsorBoardMat, [B.width, B.height, B.depth], [bx, B.height / 2, SPONSOR_BOARD_Z]);
    statics.box("sponsorTrim", sponsorTrimMat, [B.width - 0.36, 0.18, B.depth + 0.02], [bx, 0.42, SPONSOR_BOARD_Z], false);
    if (!original) {
      statics.box("chairFrame", chairFrame, [B.width + 0.06, 0.055, B.depth], [bx, 0.028, SPONSOR_BOARD_Z], false);
    }
  }
  for (const pad of deflectorVisuals().filter((d) => d.id.startsWith("rear-wall-pad"))) {
    statics.box("sponsorBoard", sponsorBoardMat, [pad.hx * 2, pad.y1, pad.hz * 2], [pad.cx, pad.y1 / 2, pad.cz]);
    statics.box("sponsorTrim", sponsorTrimMat, [Math.max(0.2, pad.hx * 2 - 0.36), 0.18, pad.hz * 2 + 0.02], [pad.cx, 0.42, pad.cz], false);
  }
  s.addMany(buildCornerPanelNodes(sponsorBoardMat, sponsorTrimMat));
  if (original) {
    for (const bz of [-3.4, 3.4]) statics.box("wood", chairWood, [0.58, 0.46, 1.95], [-7.35, 0.23, bz]);
  } else {
    if (idol) {
      if (deferTier1) tier1Sideline.push(...idolSidelineNodes());
      else s.addMany(idolSidelineNodes());
    } else {
      s.addMany(buildPlayerSidelineNodes());
    }
    if (boot !== "moon") {
      s.addMany(buildStadiumBowlNodes({ idolSetPieces: idol }));
      if (idol) {
        if (deferTier1) tier1Bowl.push(...idolBowlNodes());
        else s.addMany(idolBowlNodes());
      }
    }
  }
  // TT-H2 / TT-A2: "AURA SLAM" / "WORLD TOUR" on the sponsor boards and the live venue + score line on the stand (3 draws).
  if (!original) {
    const boardNodes = buildBoardNodes(standLineText(look.city, null));
    if (deferTier1) tier1Boards.push(...(boardNodes as unknown as AuraSceneNode[]));
    else s.addMany(boardNodes);
  }

  // WP-01: Procedural multi-material Grand Slam lattice floodlight towers, grandstand & trussed LED scoreboard gantry (0 static GLBs).
  const mastMat = original ? material.pbr({ color: "#2b3a40", metalness: 0.55, roughness: 0.42 }) : material.brushedMetal({ color: "#5d6a70", roughness: 0.22 });
  const idolTowers = idol ? idolFloodlightNodes() : null;
  if (idolTowers) {
    if (deferTier1) tier1Floodlights.push(...idolTowers);
    else s.addMany(idolTowers);
  } else if (!original) {
    s.add(buildFloodlightTowerNode(-1));
    s.add(buildFloodlightTowerNode(1));
  }
  for (const side of original ? [-1, 1] : []) {
    s.add(primitives.cylinder({ name: `stadium-floodlight-mast-${side < 0 ? "left" : "right"}`, size: [0.28, FLOODLIGHT_MAST_H, 0.28], material: mastMat, castShadow: false })
      .position(side * 12.5, FLOODLIGHT_MAST_H * 0.5, -13.2));
  }
  const gantryPos: Vec3 = !original && boot === "moon" ? [GANTRY_POSITION[0], -60, GANTRY_POSITION[2]] : GANTRY_POSITION;
  s.add(
    primitives
      .box({
        name: "stadium-grandstand-rear",
        size: [4.2, 5.4, GRANDSTAND_LENGTH],
        castShadow: false,
        material: original ? material.pbr({ color: "#1a2f3a", roughness: 0.82 }) : material.physical({ color: "#1a2f3a", roughness: 0.78, specularIntensity: 0.35 })
      })
      .position(0, 2.7, -19.5)
      .rotate(0, Math.PI * 0.5, 0)
      .runtime(game.runtimeNode("stadium-grandstand-rear"))
  );
  if (original) {
    s.addMany([
      primitives
        .box({
          name: "stadium-scoreboard-gantry",
          size: [6.2, 1.85, 0.42],
          castShadow: false,
          material: material.pbr({ color: "#182832", roughness: 0.55 })
        })
        .position(...GANTRY_POSITION)
        .runtime(game.runtimeNode("stadium-scoreboard-gantry")),
      primitives
        .box({
          name: "stadium-floodlight-left",
          size: [2.2, 0.9, 1.1],
          castShadow: false,
          material: material.emissive({ color: "#fff4d2", emissive: "#fff4d2", emissiveIntensity: 0.9 })
        })
        .position(-12.5, FLOODLIGHT_MAST_H, -13.2),
      primitives
        .box({
          name: "stadium-floodlight-right",
          size: [2.2, 0.9, 1.1],
          castShadow: false,
          material: material.emissive({ color: "#fff4d2", emissive: "#fff4d2", emissiveIntensity: 0.9 })
        })
        .position(12.5, FLOODLIGHT_MAST_H, -13.2)
    ]);
  } else if (idol) {
    if (deferTier1) tier1ChairAndScoreboard.push(idolScoreboardNode(gantryPos, true));
    else s.add(idolScoreboardNode(gantryPos));
  } else {
    s.add(buildScoreboardGantryNode(gantryPos));
  }

  // C7: an unlit backdrop wall at the far edge of the outer ground carries the venue `background` colour (the clear colour is fixed
  // at compile time). It only shows on tall canvases, where the aspect-aware FOV sees past the ground. GU47 TT-E1: the World
  // Tour look shows the venue HDRI there instead, so the wall is kept for `?look=original` only.
  if (original) {
    s.add(
      primitives
        .box({ castShadow: false, name: "stadium-backdrop", size: [140, 60, 0.5], material: material.pbr({ color: VENUE_PALETTES.hard.background, roughness: 1, unlit: true }) })
        .position(0, 10, -29.5)
        .runtime(game.runtimeNode("stadium-backdrop"))
    );
  }

  s.addMany(buildBleacherNodes(statics));
  s.addMany(statics.build("static", original ? STATIC_RUNTIME_IDS : { ...STATIC_RUNTIME_IDS, netTape: NET_TAPE_ID }));
  if (original) {
    s.addMany(buildSpectatorNodes());
  } else {
    // TT-AN1 / TT-A4: 240 seated spectators in two instanced crowds (bodies, heads that follow the rally): 2 draws.
    const crowd = options.crowd ?? createWorldTourCrowd();
    for (const node of [...crowd.bodies.nodes, ...crowd.heads.nodes]) s.add(node);
  }
  s.addMany(buildParticleNodes());

  // Service Box Highlight, Aim Ring, Toss Ring, Beginner Landing Ring
  s.addMany([
    primitives
      .box({
        castShadow: false,
        receiveShadow: false,
        name: "service-box-highlight",
        size: [SINGLES_X, 0.005, SERVICE_Z],
        material: material.emissive({ color: "#d9f28c", emissive: "#d9f28c", emissiveIntensity: 0.25 })
      })
      .position(-SINGLES_X * 0.5, 0.011, -SERVICE_Z * 0.5)
      .scale(HIDDEN_SCALE)
      .runtime(game.runtimeNode("service-box-highlight")),
    primitives
      .torus({
        castShadow: false,
        receiveShadow: false,
        name: "serve-aim-ring",
        // Owner feedback 2026-10-31: the pale cream ring vanished on the lime service-box highlight. A thicker hot-red
        // ring reads against the lime box and the blue, green, clay and sand courts alike. The unit torus is radius 0.43,
        // tube 0.045 and lies in XY before the quarter turn, so `size` z only sets its height on the court: the band
        // width comes from `params.tube`. Radius ~0.5 m, band ~0.15 m (the 0.5 / 0.09 size drew a 4.5 cm hairline
        // that the broadcast camera resolved to 1-2 px).
        size: [1.15, 1.15, 0.12],
        params: { tube: 0.13 },
        material: material.emissive({ color: "#ff2a5f", emissive: "#ff2a5f", emissiveIntensity: 0.9 })
      })
      .rotate(Math.PI * 0.5, 0, 0)
      .scale(HIDDEN_SCALE)
      .runtime(game.runtimeNode("serve-aim-ring")),
    primitives
      .torus({
        castShadow: false,
        receiveShadow: false,
        name: "serve-toss-ring",
        size: [0.28, 0.28, 0.032],
        material: material.emissive({ color: "#f7e994", emissive: "#f7e994", emissiveIntensity: 0.9 })
      })
      .scale(HIDDEN_SCALE)
      .runtime(game.runtimeNode("serve-toss-ring")),
    primitives
      .torus({
        castShadow: false,
        receiveShadow: false,
        name: "landing-indicator-ring",
        size: [0.36, 0.36, 0.044],
        material: material.emissive({ color: "#edf1d2", emissive: "#edf1d2", emissiveIntensity: 0.65 })
      })
      .rotate(Math.PI * 0.5, 0, 0)
      .scale(HIDDEN_SCALE)
      .runtime(game.runtimeNode("landing-indicator-ring"))
  ]);

  // TT-V1 / TT-V2: the World Tour look stamps decal marks and draws one trail ribbon instead of 8 cylinders and 8 spheres.
  s.addMany(buildBallNodes({ trail: original, marks: original, ...(original ? {} : { ballMaterial: feltBallMaterial() }) }));
  s.addMany(rig.build("player", true));
  s.addMany(rig.build("rival", false));

  if (deferTier1) {
    if (tier1ChairAndScoreboard.length) deferTier1.push(tier1ChairAndScoreboard);
    if (tier1UmpireOfficial.length) deferTier1.push(tier1UmpireOfficial);
    if (tier1Sideline.length) deferTier1.push(tier1Sideline);
    if (tier1Bowl.length) deferTier1.push(tier1Bowl);
    if (tier1Floodlights.length) deferTier1.push(tier1Floodlights);
    if (tier1Boards.length) deferTier1.push(tier1Boards);
  }

  return s;
}

export type SceneApp = AuraApp;
export type SceneHandle = AuraRuntimeNodeHandle;
