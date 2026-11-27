// Gravity Post world builder: the authored orbital chart (sun, planets, wells,
// stations, buoys, drones, pod and bead pools) and its camera pose. Pure: the
// app and the art-direction audit test build the same scene from the same state.
import {
  camera,
  effects,
  environments,
  game as engineGame,
  instances,
  labels,
  lights,
  material,
  model,
  primitives,
  scene,
  type AuraCameraPose,
  type AuraCameraRig,
  type AuraCameraRigContext,
  type AuraSceneBuilder
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { deepSpaceDomeHdr } from "./vendored-env";
import { CONTRACTS, STATIONS, WELL_BODIES, stationById, stationPosition, type ContractSpec } from "./gameplay/contracts";
import { DOCK_SENSOR_RADIUS, drawnPodPosition, type PodRuntimeState } from "./gameplay/pod";
import { PLAY_PLANE_Y } from "./gameplay/stations";
import { MAIL_BUOY_SIZE, SERVICE_DRONE_COUNT, SERVICE_DRONE_SIZE, mailBuoyPose } from "./gameplay/traffic";

export const PREDICTION_BEADS = 3;
export const ACTUAL_PATH_BEADS = 3;

/** The slice of run state the world builder reads. */
export interface GravityWorldState {
  readonly contractIndex: number;
  readonly pod: PodRuntimeState;
  readonly aimYaw: number;
}

function worldContract(state: GravityWorldState): ContractSpec {
  return CONTRACTS[Math.min(state.contractIndex, CONTRACTS.length - 1)]!;
}

export function createGravityMaterials() {
  return {
    sunSurface: material.solarSun({
      color: "#ffd166",
      coreColor: "#fff7ad",
      rimColor: "#f97316",
      emissive: "#ffb703",
      emissiveIntensity: 2.6,
      roughness: 0.16,
      practical: true
    }),
    sunCorona: material.solarCorona({
      color: "#ff9f1c",
      coreColor: "#ffd166",
      rimColor: "#f97316",
      emissive: "#ffd166",
      emissiveIntensity: 1.55,
      opacity: 0.36,
      falloff: 2.5,
      practical: true
    }),
    wellRing: material.emissive({
      color: "#274472",
      emissive: "#59d7ff",
      emissiveIntensity: 0.65,
      opacity: 0.38
    }),
    hazardRing: material.emissive({
      color: "#ff4e6a",
      emissive: "#ff4e6a",
      emissiveIntensity: 0.85,
      opacity: 0.44
    }),
    predictionBead: material.emissive({
      color: "#ffd166",
      emissive: "#ffd166",
      emissiveIntensity: 1.5
    }),
    actualBead: material.emissive({
      color: "#fff3d6",
      emissive: "#ffe5a3",
      emissiveIntensity: 1.15
    }),
    originStationRing: material.emissive({
      color: "#5eead4",
      emissive: "#5eead4",
      emissiveIntensity: 1.25
    }),
    destStationRing: material.emissive({
      color: "#59d7ff",
      emissive: "#59d7ff",
      emissiveIntensity: 1.65
    }),
    idleStationRing: material.chrome({
      color: "#4b6b94",
      roughness: 0.12,
      metallic: 0.95,
      clearcoat: 0.6,
      envMapIntensity: 1.75
    }),
    stationGate: material.brushedMetal({
      roughness: 0.24,
      metallic: 0.94,
      clearcoat: 0.38,
      envMapIntensity: 1.65
    }),
    stationBeacon: material.chrome({
      roughness: 0.08,
      metallic: 1,
      clearcoat: 0.48,
      envMapIntensity: 1.9
    }),
    courierPod: material.brushedMetal({
      roughness: 0.2,
      metallic: 0.92,
      clearcoat: 0.58,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.85
    }),
    dockFlash: material.emissive({
      color: "#59d7ff",
      emissive: "#ffffff",
      emissiveIntensity: 2.2,
      opacity: 0.85
    }),
    thrusterCone: material.emissive({
      color: "#ffd166",
      emissive: "#ff8c42",
      emissiveIntensity: 1.9
    }),
    planetSurfaces: {
      cinder: material.planet("lava-venus", { roughness: 0.36, emissive: "#ff6b35", emissiveIntensity: 0.45, practical: true }),
      verdance: material.planet("ice", { roughness: 0.26, clearcoat: 0.72, clearcoatRoughness: 0.1, envMapIntensity: 1.35 }),
      aquaria: material.planet("ice", { roughness: 0.16, clearcoat: 0.94, clearcoatRoughness: 0.05, envMapIntensity: 1.6 }),
      rust: material.planet("rocky", { roughness: 0.58, clearcoat: 0.22, envMapIntensity: 1.15 }),
      gale: material.planet("gas-giant", { roughness: 0.2, clearcoat: 0.86, clearcoatRoughness: 0.08, envMapIntensity: 1.45 })
    } as Readonly<Record<string, ReturnType<typeof material.pbr>>>,
    planetAtmospheres: {
      cinder: material.atmosphere({ color: "#e07a5f", emissive: "#ff6b35", emissiveIntensity: 0.48, opacity: 0.22 }),
      verdance: material.atmosphere({ color: "#52b788", emissive: "#74c69d", emissiveIntensity: 0.55, opacity: 0.25 }),
      aquaria: material.atmosphere({ color: "#38bdf8", emissive: "#59d7ff", emissiveIntensity: 0.65, opacity: 0.26 }),
      rust: material.atmosphere({ color: "#d96b43", emissive: "#e76f51", emissiveIntensity: 0.44, opacity: 0.22 }),
      gale: material.atmosphere({ color: "#e8b04a", emissive: "#ffd166", emissiveIntensity: 0.52, opacity: 0.25 })
    } as Readonly<Record<string, ReturnType<typeof material.atmosphere>>>
  };
}

const BODY_LABEL_COLORS: Readonly<Record<string, string>> = {
  sol: "#ffd166",
  cinder: "#e07a5f",
  verdance: "#74c69d",
  aquaria: "#59d7ff",
  rust: "#e76f51",
  gale: "#e8b04a"
};

const CAMERA_EYE_OFFSET: readonly [number, number, number] = [-0.74, 3.55, 4.18];
const CAMERA_FOV = 46;
const currentRigTarget: [number, number, number] = [0, PLAY_PLANE_Y, 0];

export function computeGravityCameraPose(state: GravityWorldState): {
  readonly position: [number, number, number];
  readonly target: [number, number, number];
  readonly fov: number;
} {
  const contract = worldContract(state);
  const dest = stationPosition(stationById(contract.destinationStationId));
  const podPos = drawnPodPosition(state.pod);
  const focusX = state.pod.state === "coasting" ? podPos[0] * 0.48 + dest[0] * 0.24 : podPos[0] * 0.28 + dest[0] * 0.22;
  const focusZ = state.pod.state === "coasting" ? podPos[1] * 0.48 + dest[1] * 0.24 : podPos[1] * 0.28 + dest[1] * 0.22;
  currentRigTarget[0] = focusX;
  currentRigTarget[1] = PLAY_PLANE_Y;
  currentRigTarget[2] = focusZ;
  return {
    position: [
      focusX + CAMERA_EYE_OFFSET[0],
      PLAY_PLANE_Y + CAMERA_EYE_OFFSET[1],
      focusZ + CAMERA_EYE_OFFSET[2]
    ],
    target: [focusX, PLAY_PLANE_Y, focusZ],
    fov: CAMERA_FOV
  };
}

export function createGravityCameraRig(state: GravityWorldState): AuraCameraRig {
  return {
    id: "gravity-post.orbit",
    reset: () => {
      currentRigTarget[0] = 0;
      currentRigTarget[1] = PLAY_PLANE_Y;
      currentRigTarget[2] = 0;
    },
    update: (_ctx: AuraCameraRigContext): AuraCameraPose => {
      const pose = computeGravityCameraPose(state);
      return {
        position: pose.position,
        target: pose.target,
        up: [0, 1, 0],
        roll: 0,
        fov: pose.fov,
        near: 0.1,
        far: 120
      };
    }
  };
}

// ------------------------------------------------------------------ world ----

export function buildGravityWorld(state: GravityWorldState): AuraSceneBuilder {
  const mats = createGravityMaterials();
  const camPose = computeGravityCameraPose(state);
  const contract = worldContract(state);
  const builder = scene()
    .background("#040612")
    .camera(
      camera.perspective({
        position: camPose.position,
        target: camPose.target,
        fov: camPose.fov,
        near: 0.1,
        far: 120
      })
    )
    .add(
      lights.directional({
        name: "gravity-key-sun",
        color: "#ffe4b5",
        intensity: 2.65,
        position: [0, 4.2, 0],
        shadow: true
      })
    )
    .add(
      lights.directional({
        name: "gravity-rim-fill",
        color: "#59d7ff",
        intensity: 0.55,
        position: [-3.2, 2.8, -2.6],
        shadow: false
      })
    )
    .add(
      lights.point({
        name: "gravity-sol-practical",
        color: "#ffd166",
        intensity: 3.4,
        distance: 9.5,
        decay: 1.4,
        position: [0, 0.25, 0]
      })
    )
    .add(
      environments.hdri({
        name: "gravity-deep-space-hdri",
        texture: deepSpaceDomeHdr,
        intensity: 0.88,
        background: false
      })
    )
    .add(
      instances.sphere({
        name: "gravity-starfield",
        size: 1,
        transforms: Array.from({ length: 96 }, (_, i) => {
          const angle = i * 2.3999632;
          const radius = 1.6 + (i % 12) * 0.42;
          const x = Math.cos(angle) * radius * 1.35;
          const z = Math.sin(angle) * radius;
          const y = PLAY_PLANE_Y - 0.55 - (i % 5) * 0.18;
          return {
            position: [x, y, z] as [number, number, number],
            scale: 0.014 + (i % 4) * 0.005
          };
        }),
        colors: Array.from({ length: 96 }, (_, i) =>
          ["#e2e8f0", "#93c5fd", "#fde68a", "#c4b5fd"][i % 4]!
        ),
        material: material.emissive({
          color: "#ffffff",
          emissive: "#e2e8f0",
          emissiveIntensity: 1.35,
          practical: true
        })
      })
    )
    .add(
      effects.bloom({
        name: "gravity-solar-bloom",
        intensity: 0.42,
        color: "#ffd166",
        threshold: 0.76,
        radius: 0.32,
        antiBlowout: true,
        maxIntensity: 0.68
      })
    );

  const wellRingTransforms: { position: [number, number, number]; rotation: [number, number, number]; scale: number }[] = [];
  for (const body of WELL_BODIES) {
    const [bx, bz] = body.position;
    if (body.id === "sol") {
      builder.add(
        primitives
          .sphere({
            name: "body-sol",
            material: mats.sunSurface,
            castShadow: false,
            receiveShadow: false
          })
          .position(bx, PLAY_PLANE_Y, bz)
          .scale(body.visualRadius)
      );
      builder.add(
        primitives
          .torus({
            name: "body-sol-corona",
            material: mats.sunCorona,
            castShadow: false,
            receiveShadow: false
          })
          .position(bx, PLAY_PLANE_Y, bz)
          .rotate(Math.PI / 2, 0, 0)
          .scale(body.visualRadius * 1.28)
      );
      builder.add(
        primitives
          .torus({
            name: "well-ring-sol",
            material: mats.hazardRing,
            castShadow: false,
            receiveShadow: false
          })
          .position(bx, PLAY_PLANE_Y - 0.04, bz)
          .rotate(Math.PI / 2, 0, 0)
          .scale(body.wellRadius * 0.45)
      );
    } else {
      const planetSurface = mats.planetSurfaces[body.id];
      if (planetSurface) {
        builder.add(
          primitives
            .sphere({
              name: `body-${body.id}`,
              material: planetSurface,
              castShadow: false,
              receiveShadow: true
            })
            .position(bx, PLAY_PLANE_Y, bz)
            .scale(body.visualRadius)
        );
      }
      const atmo = mats.planetAtmospheres[body.id];
      if (atmo) {
        builder.add(
          primitives
            .sphere({
              name: `body-${body.id}-atmo`,
              material: atmo,
              castShadow: false,
              receiveShadow: false
            })
            .position(bx, PLAY_PLANE_Y, bz)
            .scale(body.visualRadius * 1.12)
        );
      }
      wellRingTransforms.push({
        position: [bx, PLAY_PLANE_Y - 0.04, bz],
        rotation: [Math.PI / 2, 0, 0],
        scale: body.wellRadius * 0.45
      });
    }
  }

  builder.add(
    instances.torus({
      name: "well-rings-instanced",
      transforms: wellRingTransforms,
      material: mats.wellRing
    })
  );

  const idleStationTransforms: { position: [number, number, number]; rotation: [number, number, number]; scale: number }[] = [];
  for (const station of STATIONS) {
    const [sx, sz] = stationPosition(station);
    const isOrigin = station.id === contract.originStationId;
    const isDest = station.id === contract.destinationStationId;
    const stationAngle = Math.atan2(station.offset[1], station.offset[0]);

    if (isOrigin) {
      builder.add(
        model(assets.gravityStationModule, {
          name: `station-gate-${station.id}`,
          role: "primaryWorld",
          targetMaxDimension: 0.42,
          castShadow: false,
          receiveShadow: false
        })
          .position(sx, PLAY_PLANE_Y, sz)
          .rotate(0, stationAngle, 0)
      );
      builder.add(
        primitives
          .torus({
            name: `station-ring-${station.id}`,
            material: mats.originStationRing,
            castShadow: false,
            receiveShadow: false
          })
          .position(sx, PLAY_PLANE_Y - 0.02, sz)
          .rotate(Math.PI / 2, 0, 0)
          .scale(DOCK_SENSOR_RADIUS * 0.62)
      );
      builder.add(
        labels
          .billboard(station.name, {
            name: `label-station-${station.id}`,
            color: "#5eead4"
          })
          .position(sx, PLAY_PLANE_Y + 0.32, sz)
      );
    } else if (isDest) {
      builder.add(
        model(assets.gravityStationModule, {
          name: `station-beacon-${station.id}`,
          role: "primaryWorld",
          targetMaxDimension: 0.34,
          castShadow: false,
          receiveShadow: false
        }).position(sx + 0.14, PLAY_PLANE_Y + 0.12, sz - 0.12)
      );
      builder.add(
        primitives
          .torus({
            name: `station-ring-${station.id}`,
            material: mats.destStationRing,
            castShadow: false,
            receiveShadow: false
          })
          .position(sx, PLAY_PLANE_Y - 0.02, sz)
          .rotate(Math.PI / 2, 0, 0)
          .scale(DOCK_SENSOR_RADIUS * 0.62)
      );
      builder.add(
        labels
          .billboard(station.name, {
            name: `label-station-${station.id}`,
            color: "#59d7ff"
          })
          .position(sx, PLAY_PLANE_Y + 0.32, sz)
      );
    } else {
      idleStationTransforms.push({
        position: [sx, PLAY_PLANE_Y - 0.02, sz],
        rotation: [Math.PI / 2, 0, 0],
        scale: DOCK_SENSOR_RADIUS * 0.62
      });
    }
  }

  builder.add(
    instances.torus({
      name: "idle-station-rings",
      transforms: idleStationTransforms,
      material: mats.idleStationRing
    })
  );

  // Route mail buoys: one gold-lamp buoy on the approach side of every
  // station (the postal route markers of the chart), bobbing in syncGravityWorld.
  for (const [index, station] of STATIONS.entries()) {
    const buoy = mailBuoyPose(station, 0);
    builder.add(
      model(assets.gravityMailBuoy, {
        name: `mail-buoy-${station.id}`,
        role: "setDressing",
        targetMaxDimension: MAIL_BUOY_SIZE,
        castShadow: false,
        receiveShadow: true
      })
        .position(buoy.x, PLAY_PLANE_Y + buoy.lift, buoy.z)
        .rotate(0, buoy.yaw, 0)
        .runtime(engineGame.runtimeNode(`mail-buoy-${index}`, { tags: ["set-dressing", "mail-buoy"] }))
    );
  }
  // Service drones tending the origin and destination stations: procedural
  // orbits above the play plane (out of the pod's path), from sim time.
  for (let index = 0; index < SERVICE_DRONE_COUNT; index += 1) {
    builder.add(
      model(assets.gravityServiceDrone, {
        name: `service-drone-${index}`,
        role: "setDressing",
        targetMaxDimension: SERVICE_DRONE_SIZE,
        castShadow: false,
        receiveShadow: true
      })
        .position(0, PLAY_PLANE_Y - 3, 0)
        .runtime(engineGame.runtimeNode(`service-drone-${index}`, { tags: ["set-dressing", "service-drone"] }))
    );
  }

  const [px, pz] = state.pod.kinematic.position;
  builder.add(
    // Hero: gravityPostalShipB, chosen over A/C on the view sheets: its large
    // cyan engine ring reads as the "burn" cue against the navy void and the
    // swept fins frame the top-down silhouette; nose +X measured like A
    // (C is modelled nose +Z with a dark open rear).
    model(assets.gravityPostalShipB, {
      name: "courier-pod",
      targetMaxDimension: 0.56,
      castShadow: true,
      receiveShadow: true
    })
      .position(px, PLAY_PLANE_Y + 0.04, pz)
      .rotate(0, state.aimYaw, 0)
      .runtime(engineGame.runtimeNode("courier-pod", { tags: ["player", "courier"] }))
  );
  builder.add(
    primitives
      .cylinder({
        name: "pod-thruster-cone",
        material: mats.thrusterCone,
        castShadow: false,
        receiveShadow: false
      })
      .position(px, PLAY_PLANE_Y + 0.04, pz)
      .scale(0.001)
      .runtime(engineGame.runtimeNode("pod-thruster-cone", { tags: ["vfx", "thruster"] }))
  );
  builder.add(
    primitives
      .torus({
        name: "dock-flash-ring",
        material: mats.dockFlash,
        castShadow: false,
        receiveShadow: false
      })
      .position(px, PLAY_PLANE_Y + 0.02, pz)
      .rotate(Math.PI / 2, 0, 0)
      .scale(0.001)
      .runtime(engineGame.runtimeNode("dock-flash-ring", { tags: ["vfx", "dock"] }))
  );

  for (let i = 0; i < PREDICTION_BEADS; i += 1) {
    builder.add(
      primitives
        .sphere({
          name: `gp-pred-${i}`,
          material: mats.predictionBead,
          castShadow: false,
          receiveShadow: false
        })
        .position(px, PLAY_PLANE_Y - 2, pz)
        .scale(0.001)
        .runtime(engineGame.runtimeNode(`gp-pred-${i}`, { tags: ["prediction-bead"] }))
    );
  }

  for (let i = 0; i < ACTUAL_PATH_BEADS; i += 1) {
    builder.add(
      primitives
        .sphere({
          name: `gp-path-${i}`,
          material: mats.actualBead,
          castShadow: false,
          receiveShadow: false
        })
        .position(px, PLAY_PLANE_Y - 2, pz)
        .scale(0.001)
        .runtime(engineGame.runtimeNode(`gp-path-${i}`, { tags: ["path-bead"] }))
    );
  }

  return builder;
}

// ------------------------------------------------------------------- game ----
