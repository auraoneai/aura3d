// Turbo Drift Circuit authored scene: the procedural club circuit
// (src/circuit.ts, src/circuit-scene.ts), the paid idol set (cars, corner
// markers, tyre stacks), the procedural start gantry, boost pads, look and sky.
// Pure: no app, DOM or input, so the art-direction unit test audits the
// same scene the game mounts.
import {
  camera,
  game,
  group,
  looks,
  material,
  model,
  primitives,
  scene,
  sky,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { sampleTrackAt } from "./track-surface";
import { BEND_APEXES, ROAD_WIDTH, ROUTE_POINTS, CIRCUIT_BOUNDS } from "./circuit";
import { circuitNodes } from "./circuit-scene";
import { planTurboBoostRings } from "./boost-rings";
import { CAR_SCALE, HERO_CAR, RIVAL_CAR, wheelRotation, wheelScale, type TurboCarAssembly } from "./car-assembly";

/** The racing kit's route surface (`game.racing(...).surfaceQuery`). */
export interface RacingLine {
  readonly length: number;
  readonly roadHalfWidth: number;
  sampleAt(progress: number): { readonly x: number; readonly y: number; readonly heading: number; readonly curvature: number };
}
export type GantryPlacement = ReturnType<typeof gantryPlacement>;

// Genre row (aura3d-browser-game): racing → golden-hour, chase fov 58..64.
export const LOOK_ID = "golden-hour" as const;

// The circuit is original and procedural (src/circuit.ts): a closed
// centreline of straights and constant-radius arcs, scaled to the 64.06 m lap
// the seeded 3-lap race was tuned on. The racing kit's route points are that
// centreline every metre, and the drawn road and the drivable surface query
// (src/track-surface.ts) are built from the same station grid, so the route,
// the road a player sees and the ground the wheels sample cannot disagree.
export const route = {
  id: "turbo-drift-circuit",
  width: ROAD_WIDTH,
  points: ROUTE_POINTS,
  checkpoints: [0.14, 0.27, 0.4, 0.53, 0.66, 0.79]
};
export const ROUTE_BOUNDS = { centerX: CIRCUIT_BOUNDS.centerX, centerZ: CIRCUIT_BOUNDS.centerZ } as const;
// The car group's origin is the contact plane, so the chase rig height is
// road-relative: 6.4 m behind at rest, 2.6 m above the road, aiming through
// the car at +0.7 m. That puts the 1.06 m-tall body in the lower third (§6.1).
// The boom lengthens with speed (§6.1 "speed-scaled chase"): +0.06 m per m/s
// up to 8.8 m, so throttle visibly pulls the camera back off the grid. The
// rig clamps base + perSpeed * speed to max; the former base 7.4 / max 6.4
// pair pinned the boom at a constant 6.4 m and locked the frame to the car.
export const CHASE = {
  back: 6.4,
  backPerSpeed: 0.06,
  backMax: 8.8,
  up: 2.6,
  lookUp: 0.7,
  fov: 58
} as const;

/** Boom length the chase rig targets at `speed` (m/s); mirrors the rig's base + perSpeed * speed clamped to max. */
export function chaseBoomLength(speed: number): number {
  return Math.min(CHASE.back + CHASE.backPerSpeed * Math.abs(speed), CHASE.backMax);
}
export const LAPS_TO_WIN = 3;
export const PLAYER_START = 0.04;
export const OPPONENT_START = 0.075;
// The kit's own V-5 chassis is disabled: it sits over a flat surface, which
// is the frozen-plane defect class. The route runs its chassis over the
// procedural circuit's mesh surface instead (src/main.ts).
export const TURBO_KIT_OPTIONS = {
  route,
  checkpointRadius: 0.08,
  lapsToWin: LAPS_TO_WIN,
  maxSpeed: 40,
  acceleration: 60,
  drag: 1.4,
  steerRate: 2.85,
  model: "bicycle",
  vehicle: {
    mass: 720,
    dragCoefficient: 0.24,
    rollingResistance: 5,
    torqueCurve: [
      [0, 1],
      [0.6, 1],
      [0.9, 0.94],
      [1, 0.62]
    ],
    steerAssist: 0.35
  },
  chassis: false
} as const;
export const BOOST_PAD_HALF_WIDTH = 0.012;
// Start-finish gantry: procedural, multi-part and multi-material (PRD §7.8).
// The generated turboPitGantry is not drawn: its derived bytes
// (turboPitGantry.41d0c23b.glb, 2026-11-25) render as two ~12 m cracked
// chrome columns with cage bases either side of the start line, and infra's
// two re-derives on 2026-11-26 both failed (world size >2% off the
// manifest; 16.9% sliver triangles in the committed source). The gantry is
// two painted steel legs on concrete footings, a brushed box-section beam,
// an amber start-lights bar under it and a blank signage panel (no text, no
// brand) on top. Legs stand 0.8 m outside the kerbs.
// Height is set by the default chase camera (CHASE: eye 2.6 m up, pitched
// 15 deg down, fov 58): at the start pose it sees only ~4.97 m above the road
// where the gantry stands, so a 5.6 m beam left just the legs in frame. The
// beam clears the road by 3.4 m and the sign tops out at 4.7 m, so beam,
// amber lamps and sign all sit in the start frames. The eye (road + 2.6 m)
// stays under main.ts cameraBlocked's beam band (beamY - 0.6 = 2.8 m), so the
// clearance layer only pulls the camera in at the legs, not every pass.
export const GANTRY = {
  legOffset: route.width / 2 + 1.15,
  legHalfWidth: 0.3,
  halfDepth: 0.45,
  beamY: 3.4,
  beamHeight: 0.55,
  signHeight: 0.7
} as const;
export const GANTRY_PROGRESS = 0.088;


// Placement across the road: the gantry's local +x spans the road (the road
// normal), centred on the racing line.
export function gantryPlacement(racingLine: RacingLine) {
  const sample = racingLine.sampleAt(GANTRY_PROGRESS);
  const yaw = -sample.heading + Math.PI / 2;
  return {
    x: sample.x,
    z: sample.y,
    yaw,
    originX: sample.x,
    originZ: sample.y,
    halfSpan: GANTRY.legOffset + GANTRY.legHalfWidth,
    legOffset: GANTRY.legOffset,
    legHalfWidth: GANTRY.legHalfWidth,
    halfDepth: GANTRY.halfDepth,
    beamY: GANTRY.beamY,
    topY: GANTRY.beamY + GANTRY.beamHeight + GANTRY.signHeight + 0.1
  };
}

/** The procedural start-finish gantry, in its own frame (+x across the road, y up from the road). */
export function startFinishGantry(placement: GantryPlacement, groundY: number): AuraNodeInput {
  // §6.1 palette: deep blue-grey (the road's hue, darker) so the legs read as
  // painted steel against the amber sky and tan verge, not white placeholders.
  const legPaint = material.clearcoatPaint({ name: "gantry leg paint", color: "#3d4f66" });
  const beamMetal = material.brushedMetal({ name: "gantry beam steel", color: "#8a929c", roughness: 0.38, metallic: 0.85 });
  const footing = material.matteClay({ name: "gantry concrete footing", color: "#8d877c" });
  const lampHousing = material.blackRubber({ name: "gantry lamp housing", color: "#16181c", roughness: 0.6 });
  const lampLens = material.emissive({ name: "gantry amber start lamp", color: "#ffb347", emissive: "#ffb347", emissiveIntensity: 1.4 });
  const signPanel = material.clearcoatPaint({ name: "gantry blank sign panel", color: "#f3f4f6" });
  const signStripe = material.clearcoatPaint({ name: "gantry sign chequer stripe", color: "#1f2937" });
  const { legOffset, legHalfWidth, halfDepth, beamY, beamHeight, signHeight } = GANTRY;
  const span = (legOffset + legHalfWidth) * 2;
  const parts: AuraNodeInput[] = [];
  for (const side of [-1, 1]) {
    parts.push(
      primitives.box({ name: `gantry footing ${side > 0 ? "left" : "right"}`, material: footing, castShadow: true, receiveShadow: true })
        .position(side * legOffset, 0.2, 0)
        .scale([legHalfWidth * 2 + 0.5, 0.4, halfDepth * 2 + 0.4]),
      primitives.box({ name: `gantry leg ${side > 0 ? "left" : "right"}`, material: legPaint, castShadow: true, receiveShadow: true })
        .position(side * legOffset, (beamY + beamHeight) / 2, 0)
        .scale([legHalfWidth * 2, beamY + beamHeight, legHalfWidth * 2])
    );
  }
  parts.push(
    primitives.box({ name: "gantry beam", material: beamMetal, castShadow: true, receiveShadow: true })
      .position(0, beamY + beamHeight / 2, 0)
      .scale([span, beamHeight, halfDepth * 2]),
    primitives.box({ name: "gantry lights bar", material: lampHousing, castShadow: false, receiveShadow: true })
      .position(0, beamY - 0.22, halfDepth * 0.2)
      .scale([4.4, 0.4, 0.3]),
    ...[-2, -1, 0, 1, 2].map((slot) =>
      primitives.sphere({ name: `gantry start lamp ${slot + 3}`, material: lampLens, castShadow: false, receiveShadow: false })
        .position(slot * 0.8, beamY - 0.22, halfDepth * 0.2 - 0.17)
        .scale([0.3, 0.3, 0.08])
    ),
    primitives.box({ name: "gantry sign panel", material: signPanel, castShadow: true, receiveShadow: true })
      .position(0, beamY + beamHeight + signHeight / 2 + 0.05, 0)
      .scale([span * 0.62, signHeight, 0.12]),
    ...[-1, 1].map((side) =>
      primitives.box({ name: `gantry sign stripe ${side > 0 ? "left" : "right"}`, material: signStripe, castShadow: false, receiveShadow: true })
        .position(side * span * 0.25, beamY + beamHeight + signHeight / 2 + 0.05, -0.07)
        .scale([span * 0.08, signHeight * 0.8, 0.02])
    )
  );
  return group("start finish gantry", parts, {
    position: [placement.originX, groundY, placement.originZ],
    rotation: [0, placement.yaw, 0]
  });
}

// Boost pads are planned by the salvaged boost-rings planner: deterministic
// curvature sampling of the racing line picks the flattest straights, so
// pad placement follows the route instead of hand-picked progress values.
// Pads are always live in the single-path rebuild (the module's old
// `?boost=1` gate protected retained dual-path lap evidence that no
// longer exists).
export function planBoostRings(racingLine: RacingLine) {
  return planTurboBoostRings({
  sampleAt: (progress) => racingLine.sampleAt(progress),
  curvatureAt: (progress) => racingLine.sampleAt(progress).curvature,
  // The kit's sampleAt curvature is a windowed chord estimate: 0 on the
  // straights of this circuit and about 0.16 in its bends, so 0.05 admits
  // only the straights; the planner still ranks candidates flattest-first.
  straightCurvatureThreshold: 0.05,
  ringCount: 3,
  minSeparation: 0.15
  });
}

function buildTrackDressingNodes(racingLine: RacingLine, GANTRY_PLACEMENT: GantryPlacement): AuraNodeInput[] {
  const gantryGround = sampleTrackAt(GANTRY_PLACEMENT.x, GANTRY_PLACEMENT.z);

  // Corner markers stand on the verge just inside the kerb at each bend apex.
  const generatedDressingNodes: AuraNodeInput[] = [
    ...BEND_APEXES.map(({ progress, side }, index) => {
      const s = racingLine.sampleAt(progress);
      const nx = -Math.sin(s.heading);
      const nz = Math.cos(s.heading);
      const x = s.x + nx * side * (racingLine.roadHalfWidth + 0.7);
      const z = s.y + nz * side * (racingLine.roadHalfWidth + 0.7);
      const ground = sampleTrackAt(x, z);
      return model(assets.turboCornerMarker, {
        name: `generated corner marker ${index + 1}`,
        role: "setDressing",
        scaleMode: "fit",
        targetMaxDimension: 0.78,
        castShadow: true,
        receiveShadow: true
      })
        .position(x, ground.height + 0.02, z)
        .rotate(0, -s.heading, 0)
        .toJSON();
    }),
    ...([
      [assets.turboHeroCarA, "generated pit spare car", 3.6, 0.0] as const,
      [assets.turboRivalCarB, "generated pit reserve car", 3.6, 0.14] as const
    ]).map(([asset, name, offset, yawOffset], index) => {
      // On the pit apron right of the start straight (src/circuit.ts PIT_APRON).
      const s = racingLine.sampleAt(0.03 + index * 0.06);
      const nx = -Math.sin(s.heading);
      const nz = Math.cos(s.heading);
      const x = s.x - nx * (racingLine.roadHalfWidth + offset);
      const z = s.y - nz * (racingLine.roadHalfWidth + offset);
      const ground = sampleTrackAt(x, z);
      return model(asset, {
        name,
        role: "setDressing",
        scaleMode: "fit",
        targetMaxDimension: 3.1,
        castShadow: true,
        receiveShadow: true
      })
        .position(x, ground.height + 0.02, z)
        .rotate(0, -s.heading + yawOffset, 0)
        .toJSON();
    })
  ];

  return [
    ...generatedDressingNodes,
    startFinishGantry(GANTRY_PLACEMENT, gantryGround.height)
  ];
}

// Literal `assets.<id>` references so route typegen ships each body and
// wheel. With separate wheels a car draws its body-only re-export (wheels
// cut out) plus four copies of its own cut wheel; the baked body stays for
// the ghost car and for a car whose wheels are switched off.
type CarBodyAsset = typeof assets.turboHeroCarC | typeof assets.turboRivalCarA | typeof assets.turboHeroCarCBody | typeof assets.turboRivalCarABody;
const BAKED_BODIES: Record<TurboCarAssembly["assetKey"], CarBodyAsset> = {
  turboHeroCarC: assets.turboHeroCarC,
  turboRivalCarA: assets.turboRivalCarA
};
const BODY_ONLY: Record<TurboCarAssembly["bodyOnlyKey"], CarBodyAsset> = {
  turboHeroCarCBody: assets.turboHeroCarCBody,
  turboRivalCarABody: assets.turboRivalCarABody
};
const CAR_WHEELS: Record<TurboCarAssembly["wheelAssetKey"], typeof assets.turboHeroCarCWheel | typeof assets.turboRivalCarAWheel> = {
  turboHeroCarCWheel: assets.turboHeroCarCWheel,
  turboRivalCarAWheel: assets.turboRivalCarAWheel
};
function carBodyAsset(car: TurboCarAssembly, separateWheels: boolean): CarBodyAsset {
  return separateWheels ? BODY_ONLY[car.bodyOnlyKey] : BAKED_BODIES[car.assetKey];
}

// One car: a group on the chassis contact plane at CAR_SCALE holding the
// levelled idol body and, with separate wheels, four hub-centred wheel
// groups. Each group sits at its measured hub in the levelled car frame and
// carries the car's own cut wheel (hub at its origin, hubY 0), so the group
// spins about the measured hub. Rotation order "YZX" is Ry * Rz * Rx: spin
// about the axle (local X) first, then the tyre's measured roll, then yaw
// (its measured toe plus steer); car-assembly wheelRotation, main.ts spinWheels.
export function carGroup(
  car: TurboCarAssembly,
  runtimeId: string,
  label: string,
  at: { readonly x: number; readonly y: number; readonly heading: number },
  groundY: number,
  separateWheels: boolean,
  tags: readonly string[]
) {
  const bodyAsset = carBodyAsset(car, separateWheels);
  const children: AuraNodeInput[] = [
    group(`${label} body level`, [
      model(bodyAsset, {
        name: `${label} idol car body`,
        role: label === "player" ? "primaryVehicle" : "setDressing",
        castShadow: true,
        receiveShadow: true,
        scaleMode: "world",
        // Rim term on the paint lifts the silhouette off the road at dusk (R23).
        materialOverrides: [{ rim: { color: label === "player" ? "#ffb58a" : "#9cc8ff", intensity: 0.35, power: 3 } }]
      })
    ], { position: car.correctionOffset }).rotate(car.correctionEuler, "YXZ")
  ];
  if (separateWheels) {
    for (const hub of car.hubs) {
      children.push(
        group(`${label} wheel hub ${hub.id}`, [
          model(CAR_WHEELS[car.wheelAssetKey], {
            name: `${label} wheel ${hub.id}`,
            castShadow: true,
            receiveShadow: true,
            scaleMode: "world"
          })
            .position(0, -car.wheelAsset.hubY, 0)
            .scale(wheelScale(car, hub))
        ], { position: hub.hub })
          .rotate(wheelRotation(hub, 0, 0), "YZX")
          .runtime(game.runtimeNode(`${runtimeId}-wheel-${hub.id}`, { tags: ["wheel", "runtime"] }))
      );
    }
  }
  return group(`${label} car`, children, {
    position: [at.x, groundY, at.y],
    rotation: [0, -at.heading + Math.PI / 2, 0],
    scale: [CAR_SCALE, CAR_SCALE, CAR_SCALE]
  }).runtime(game.runtimeNode(runtimeId, { tags: [...tags] }));
}

export interface TurboSceneInput {
  readonly racingLine: RacingLine;
  readonly separateWheels: { readonly player: boolean; readonly rival: boolean };
}

export function buildTurboScene({ racingLine, separateWheels: SEPARATE_WHEELS }: TurboSceneInput) {
  const GANTRY_PLACEMENT = gantryPlacement(racingLine);
  const boostRings = planBoostRings(racingLine);
  const start = racingLine.sampleAt(PLAYER_START);
  const startGround = sampleTrackAt(start.x, start.y);
  const opponentStart = racingLine.sampleAt(OPPONENT_START);
  const opponentGround = sampleTrackAt(opponentStart.x, opponentStart.y);
  const nodes: AuraNodeInput[] = [
    // The procedural circuit: road bands from the same grid the surface query uses, then its dressing.
    ...circuitNodes(GANTRY_PROGRESS * racingLine.length),
    carGroup(HERO_CAR, "race-car", "player", start, startGround.height, SEPARATE_WHEELS.player, ["player", "vehicle", "typed-asset", "runtime"]),
    carGroup(RIVAL_CAR, "opponent-car", "rival", opponentStart, opponentGround.height, SEPARATE_WHEELS.rival, ["opponent", "vehicle", "typed-asset", "runtime"]),
    group("typed ghost car", [
      group("ghost body level", [
        model(carBodyAsset(HERO_CAR, false), {
          name: "ghost best-lap car",
          castShadow: false,
          receiveShadow: false,
          scaleMode: "world",
          materialOverrides: [{ color: "#38bdf8", colorMode: "replace", opacity: 0.32, emissive: "#38bdf8", emissiveIntensity: 0.08 }]
        })
      ], { position: HERO_CAR.correctionOffset }).rotate(HERO_CAR.correctionEuler, "YXZ")
    ], {
      position: [start.x, startGround.height, start.y],
      rotation: [0, -start.heading + Math.PI / 2, 0],
      scale: [CAR_SCALE, CAR_SCALE, CAR_SCALE]
    }).runtime(game.runtimeNode("ghost-car", { tags: ["ghost", "vehicle", "typed-asset", "runtime"] })),
    ...buildTrackDressingNodes(racingLine, GANTRY_PLACEMENT),
    ...boostRings.map((ring) => {
      const g = sampleTrackAt(ring.point.x, ring.point.y);
      const ringSample = racingLine.sampleAt(ring.progress);
      return primitives.box({
        name: `boost pad ${ring.id}`,
        castShadow: false,
        receiveShadow: false,
        material: material.neon({ color: "#ffd24d", emissive: "#ffd24d", emissiveIntensity: 0.8, practical: true })
      })
        .position(ring.point.x, g.height + 0.03, ring.point.y)
        .rotate(0, -ringSample.heading, 0)
        .scale([3.2, 0.06, 1.6]);
    })
  ];

  return scene()
    .add(looks.preset(LOOK_ID, {
      // §6.1: amber sun low over the circuit; dusty tan haze; long shadows.
      sun: { elevationDeg: 11, azimuthDeg: 235 },
      key: {
        color: "#ffb062",
        intensity: 2.8,
        shadow: {
          mapSize: 4096,
          softness: 2,
          normalBias: 1.5,
          fit: { center: [ROUTE_BOUNDS.centerX, 0, ROUTE_BOUNDS.centerZ], extent: 19, depth: 60 }
        }
      },
      // Cool rim from the sky side separates the vermilion body from the road (R23).
      rim: { color: "#9fc4ff", intensity: 1.1, azimuthDeg: 55 },
      fog: { color: "#c9925e", near: 40, far: 170 },
      grade: { contrast: 1.08, saturation: 1.06, temperature: 0.22 },
      post: { bloom: { intensity: 0.18, threshold: 0.92 } }
    }))
    .add(sky.gradient({
      name: "dusk over the club circuit",
      horizon: "#f2b277",
      mid: { color: "#d98a5a", blend: [0, 0.12] },
      zenith: "#4a5f86",
      zenithBlend: [0.1, 0.55],
      ground: "#6b5a48",
      haze: { intensity: 0.28, falloff: 6 },
      sun: { elevationDeg: 11, azimuthDeg: 235, color: "#ffc27a", glow: [{ exponent: 10, intensity: 0.28 }, { exponent: 120, intensity: 0.7 }] },
      captureEnvironment: false,
      affectsFog: false
    }))
    .addMany(nodes)
    .camera(camera.perspective({
      position: [
        start.x - Math.cos(start.heading) * CHASE.back,
        startGround.height + CHASE.up,
        start.y - Math.sin(start.heading) * CHASE.back
      ],
      target: [
        start.x + Math.cos(start.heading) * 0.7,
        startGround.height + CHASE.lookUp,
        start.y + Math.sin(start.heading) * 0.7
      ],
      fov: CHASE.fov
    }));
}

