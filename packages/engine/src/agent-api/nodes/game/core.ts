/** Provider-bound game namespace, shared by entry-specific facades. */

import type { AuraApp, AuraGameLoopPlan, AuraGameRuntimeEvidence } from "../../nodes/types.js";
import { DEFAULT_MAX_SUBSTEPS } from "./frameLoopDefaults.js";
import { createAuraGameRuntime } from "./runtime.js";
import { certifyPublicPlatformerPresentation, certifyPublicRacingPresentation, createGamePlatformerCameraRig, createGamePlatformerCheckpointNodes, createGamePlatformerFinishNodes, createGamePlatformerGroundMeshNodes, createGamePlatformerHazardNodes, createGamePlatformerPlatformMeshNodes, createGamePlatformerPresentationSurfaceNodes, createGamePublicPlatformerPresentationNodes, createGamePublicRacingPresentationNodes, createGameRacingCheckpointGateNodes, createGameRacingPresentationTrackNodes, createGameRacingRoadMeshNodes, createGameRacingStartFinishNodes } from "../../nodes/prefabs/gamePresentation.js";
import { gameRules } from "../../gameRules.js";
import { createFrameLoop } from "../../FrameLoop.js";
import { collectGameRuntimeEvidence as collectGameRuntimeEvidenceV105, type GameRuntimeEvidenceOptions } from "../../GameEvidence.js";
import { GAME_FALLING_BLOCK_PIECES, createGameAssetBoundPlatformerLevel, createGameAssetBoundRacingRoute, createGameFallingBlocksKit, createGameLocomotionKit, createGamePlatformerKit, createGamePlatformerSurfaceQuery, createGameRacingKit, createGameRacingSurfaceQuery } from "../../GameGenreKits.js";
import { createGameInspector } from "../../GameInspector.js";
import { applyGameCombatEventsToRuntime, createCombatWorld, createGameAccessibilityFocus, createGameAccessibilityLabel, createGameAccessibilityRuntimeSettings, createGameBoxCollider, createGameCameraDirector, createGameCapsuleCollider, createGameColliderDebugGeometry, createGameCombatDebugGeometry, createGameDebugOverlayData, createGameDebugSceneNodes, createGameEffects, createGameEventLog, createGameHighContrastSource, createGameHitboxDebugGeometry, createGameHudBindings, createGameHudCheckpointBinding, createGameHudComboBinding, createGameHudDebugToggleBinding, createGameHudEventLogBinding, createGameHudHealthBinding, createGameHudLivesBinding, createGameHudMeterBinding, createGameHudObjectiveBinding, createGameHudRoundBinding, createGameHudScoreBinding, createGameHudSnapshot, createGameHudTimerBinding, createGameHudValueBinding, createGameInput, createGameInputReplay, createGameInputReplayDriver, createGameJumpAssist, createGameKinematicBody, createGamePauseControlsSource, createGameRectCollider, createGameReducedFlashSource, createGameReducedMotionSource, createGameSimulation, createGameSphereCollider, createGameTouchControlLayout, exportGameInputReplay, gameColliderAabb, gameColliders, gameEffectPresets, gameGuardboxes, gameHitboxes, gameHurtboxes, gameInputReplayEventsAt, gamePushboxes, gameTriggerVolumes, importGameInputReplay, runGameSimulation } from "../../GameRuntimeCore.js";
import { createRuntimeNodeSpec } from "../../GameSceneBridge.js";
import { createGamePlatformerPresentationCamera, createGamePlatformerSceneBinding, createGameRacingPresentationCamera, createGameRacingSceneBinding } from "../../GameSceneGeometryBindings.js";
import { certifyPublicPlatformerGeometry, certifyPublicRacingGeometry } from "../../PublicGameGeometry.js";
import { createFightingGameKit, fighting } from "../../game-kits/fighting.js";
import { buildGrandPrixRoadwayNodes, createArcadeKartGameKit } from "../../game-kits/arcadeKart.js";
import { buildCarSoccerPitchNodes, createCarSoccerGameKit } from "../../game-kits/carSoccer.js";
import { createRacketSportsGameKit } from "../../game-kits/racketSports.js";
import { createGameRacingCameraRig } from "./racingCamera.js";
import { lazyNamespace } from "../../lazyNamespace.js";
import { createGameCollisionWorldWithPhysicsWorldAccess, createGamePlanarCollisionWorldWithPhysicsWorldAccess } from "../../GameRuntimeCore.js";
import type { PhysicsWorldAccess } from "../../physics/PhysicsWorldAccess.js";


export function createGameNamespaceWithCollisionFactories(
  collisionWorld: (descriptor?: Parameters<typeof createGameCollisionWorldWithPhysicsWorldAccess>[1]) => ReturnType<typeof createGameCollisionWorldWithPhysicsWorldAccess>,
  planarCollisionWorld: (descriptor?: Parameters<typeof createGamePlanarCollisionWorldWithPhysicsWorldAccess>[1]) => ReturnType<typeof createGamePlanarCollisionWorldWithPhysicsWorldAccess>
) {
  return lazyNamespace(() => ({
    createRuntime: createAuraGameRuntime,
    rules: gameRules,
    loop: (options: Partial<Omit<AuraGameLoopPlan, "kind">> = {}): AuraGameLoopPlan => ({
      kind: "aura-game-loop-plan",
      fixedDt: options.fixedDt ?? 1 / 60,
      maxSubSteps: options.maxSubSteps ?? DEFAULT_MAX_SUBSTEPS,
      timeScale: options.timeScale ?? 1
    }),
    frameLoop: createFrameLoop,
    runtimeNode: createRuntimeNodeSpec,
    input: createGameInput,
    inputReplay: createGameInputReplay,
    exportReplay: exportGameInputReplay,
    importReplay: importGameInputReplay,
    inputReplayDriver: createGameInputReplayDriver,
    inputReplayEventsAt: gameInputReplayEventsAt,
    simulation: createGameSimulation,
    runSimulation: runGameSimulation,
    inspector: createGameInspector,
    locomotion: createGameLocomotionKit,
    assetBoundPlatformerLevel: createGameAssetBoundPlatformerLevel,
    platformerSurfaceQuery: createGamePlatformerSurfaceQuery,
    platformerSceneBinding: createGamePlatformerSceneBinding,
    platformerPresentationCamera: createGamePlatformerPresentationCamera,
    platformerPresentationSurfaces: createGamePlatformerPresentationSurfaceNodes,
    publicPlatformerPresentation: createGamePublicPlatformerPresentationNodes,
    platformerGroundMesh: createGamePlatformerGroundMeshNodes,
    platformerPlatformMesh: createGamePlatformerPlatformMeshNodes,
    platformerHazard: createGamePlatformerHazardNodes,
    platformerCheckpoint: createGamePlatformerCheckpointNodes,
    platformerFinish: createGamePlatformerFinishNodes,
    platformerCameraRig: createGamePlatformerCameraRig,
    certifyPlatformerGeometry: certifyPublicPlatformerGeometry,
    certifyPlatformerPresentation: certifyPublicPlatformerPresentation,
    platformer: createGamePlatformerKit,
    assetBoundRacingRoute: createGameAssetBoundRacingRoute,
    racingSurfaceQuery: createGameRacingSurfaceQuery,
    racingSceneBinding: createGameRacingSceneBinding,
    racingPresentationCamera: createGameRacingPresentationCamera,
    racingCameraRig: createGameRacingCameraRig,
    racingRoadMesh: createGameRacingRoadMeshNodes,
    racingCheckpointGate: createGameRacingCheckpointGateNodes,
    racingStartFinish: createGameRacingStartFinishNodes,
    racingPresentationTrack: createGameRacingPresentationTrackNodes,
    publicRacingPresentation: createGamePublicRacingPresentationNodes,
    certifyRacingGeometry: certifyPublicRacingGeometry,
    certifyRacingPresentation: certifyPublicRacingPresentation,
    racing: createGameRacingKit,
    arcadeKart: createArcadeKartGameKit,
    grandPrixRoad: buildGrandPrixRoadwayNodes,
    carSoccer: createCarSoccerGameKit,
    carSoccerPitch: buildCarSoccerPitchNodes,
    racketSports: createRacketSportsGameKit,
    fallingBlocks: createGameFallingBlocksKit,
    fallingBlockPieces: GAME_FALLING_BLOCK_PIECES,
    eventLog: createGameEventLog,
    touchControls: createGameTouchControlLayout,
    kinematicBody: createGameKinematicBody,
    collisionWorld,
    planarCollisionWorld,
    jumpAssist: createGameJumpAssist,
    collider: {
      box: createGameBoxCollider,
      sphere: createGameSphereCollider,
      capsule: createGameCapsuleCollider,
      rect: createGameRectCollider,
      aabb: gameColliderAabb,
      factories: gameColliders
    },
    hitbox: gameHitboxes,
    hurtbox: gameHurtboxes,
    guardbox: gameGuardboxes,
    pushbox: gamePushboxes,
    trigger: gameTriggerVolumes,
    combatWorld: createCombatWorld,
    combatEvents: applyGameCombatEventsToRuntime,
    cameraDirector: createGameCameraDirector,
    effects: createGameEffects,
    effectPresets: gameEffectPresets,
    debug: {
      colliders: createGameColliderDebugGeometry,
      hitboxes: createGameHitboxDebugGeometry,
      combat: createGameCombatDebugGeometry,
      overlay: createGameDebugOverlayData,
      sceneNodes: createGameDebugSceneNodes
    },
    hud: {
      health: createGameHudHealthBinding,
      meter: createGameHudMeterBinding,
      timer: createGameHudTimerBinding,
      combo: createGameHudComboBinding,
      round: createGameHudRoundBinding,
      score: createGameHudScoreBinding,
      lives: createGameHudLivesBinding,
      objective: createGameHudObjectiveBinding,
      checkpoint: createGameHudCheckpointBinding,
      value: createGameHudValueBinding,
      eventLog: createGameHudEventLogBinding,
      debugToggle: createGameHudDebugToggleBinding,
      bindings: createGameHudBindings,
      snapshot: createGameHudSnapshot
    },
    accessibility: {
      label: createGameAccessibilityLabel,
      focus: createGameAccessibilityFocus,
      reducedMotion: createGameReducedMotionSource,
      reducedFlash: createGameReducedFlashSource,
      highContrast: createGameHighContrastSource,
      pauseControls: createGamePauseControlsSource,
      settings: createGameAccessibilityRuntimeSettings
    },
    fighting: createFightingGameKit,
    evidence: collectGameRuntimeEvidence
} as const));
}

/** @internal Create a game namespace scoped to one engine entry's physics. */
export function createGameNamespaceWithPhysicsWorldAccess(access: PhysicsWorldAccess) {
  return createGameNamespaceWithCollisionFactories(
    (descriptor) => createGameCollisionWorldWithPhysicsWorldAccess(access, descriptor),
    (descriptor) => createGamePlanarCollisionWorldWithPhysicsWorldAccess(access, descriptor)
  );
}


/**
 * Builds the game-runtime evidence of an app from its frame counter and runtime node ids plus the subsystems you pass
 * (input, bodies, collision, combat, events, effects, camera, HUD, accessibility and so on). Each subsystem you leave
 * out is reported as not configured. `warnings` lists what a game is expected to have and lacks, such as no runtime
 * nodes, a frame loop that has not advanced, or no HUD bindings. It reads state and changes nothing. The declared
 * return type is the narrower `AuraGameRuntimeEvidence`, in which most sections are optional.
 *
 * @example
 * import { createAuraApp, primitives, scene } from "@aura3d/engine";
 * import { collectGameRuntimeEvidence } from "@aura3d/engine/devtools";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ name: "crate" })), autoStart: false });
 * void app.ready().then(() => {
 *   app.step(1 / 60);
 *   const evidence = collectGameRuntimeEvidence(app, { stage: { id: "arena", safeZones: true } });
 *   console.log(evidence.loop.frame, evidence.runtimeNodes.count, evidence.systems.stagePlan);
 *   for (const warning of evidence.warnings ?? []) console.warn(warning);
 * });
 */
export function collectGameRuntimeEvidence(
  app: Pick<AuraApp, "runtime" | "nodes">,
  options: GameRuntimeEvidenceOptions = {}
): AuraGameRuntimeEvidence {
  return collectGameRuntimeEvidenceV105(app, options);
}
