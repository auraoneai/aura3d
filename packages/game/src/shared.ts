/** Provider-free game subpath exports shared by legacy and isolated entries. */
export { captureFromUrl, lookSignature, lookManifest, type LookSource } from "./capture/index";
export type { Prd09Game } from "./createGameCore";
export { GameSessionImpl } from "./session/GameSession";
export { attachSessionLifecycle } from "./session/lifecycle";
export { createAccessibility } from "./session/accessibility";
export { warmPrograms, type WarmableApp, type WarmProgramsOptions, type WarmProgramsResult } from "./session/warmPrograms";
export { installGameBeacon } from "./evidence/beacon";
export { summarizeTextureUpgrade, texturedNodesReady } from "./evidence/textureStatus";
export type { TexturedMaterialRow, TextureUpgradeSummary } from "./evidence/textureStatus";
export {
  smoothDamp, createSmoothFollow3, lerpAngle, createRenderInterpolator, secondDifferenceRms, jitterReport,
  createLocomotion, proceduralLegSwing, createFootSlideMeter,
  createImpactWorld, createHitStop, createCameraShake, createImpactFeedback,
  attachToBone, resolveBone, boneAliases, boneWorldPosition, attachmentDistance,
  checkDoubleFrame, detectSharedSkeleton, detectCoincidentModels, detectDoubleBlend,
  createFixedStepPresenter, createRecordBlend, runMotionGate,
  clearCameraEye, createCameraClearance,
  createHandBounce, resolveHandBounceConfig, handBounceCycle, handBounceBallY, handBounceContactWeight, handBounceBallXZ,
  clampPalmReach, handBounceOverlayAngles, measureHandBall, DEFAULT_HAND_BOUNCE_LIMITS, RUNNING_HAND_BOUNCE_LIMITS,
  createTwoHandGrip, solveTwoHandGrip, calibrateGripSocket, mirrorTwoHandGripBodyRig, twoHandGripBonesForEngine, relaxedTopHand,
  measureGrip, handCentroid, DEFAULT_GRIP_LIMITS, DEFAULT_GRIP_BONE_NAMES,
  solveGripTwoBone, orbitGripElbow, gripAzimuthTwist, gripQNorm, gripQMul, gripQConj, gripQAxis, gripQRot, gripQFromTo,
  gripQToEulerXYZ, gripQToEulerZYX, gripUnit, gripRotY, GRIP_Q_ID,
  wrapAngle, yawToFace, visualHeading, facingError, faceTowards,
  createSnapshotInterpolator, mixNumber, mixVec3
} from "./motion/index";
export type {
  DampResult, SmoothFollow3, RenderInterpolator, JitterReport,
  LocomotionGait, LocomotionOptions, LocomotionFrame, Locomotion, LegPose, ProceduralGait,
  FootSlideOptions, FootSlideReport, FootSlideMeter,
  ImpactBoxCollider, ImpactSphereCollider, ImpactCollider, ImpactBody, Impact, ImpactWorldOptions, ImpactWorld,
  HitStop, CameraShake, ParticleBurst, ImpactFeedbackOptions, ImpactFeedbackResult,
  BoneRole, SocketLike, AttachableActor, AttachToBoneOptions, BoneAttachment,
  DrawEntry, ModelInstance, AnimLayer, DoubleFrameFinding, DoubleFrameReport,
  AlphaSource, FixedStepPresenterOptions, FixedStepPresenter, RecordBlendOptions, MotionGateOptions, MotionGateReport,
  CameraVec3, ClearEyeOptions, ClearEye, CameraClearanceOptions, CameraClearance,
  HandBounceVec3, HandBounceGait, HandBounceOptions, HandBouncePhases, HandBounceConfig, HandBounceCycle, HandBounceOverlayBone,
  HandBounceOverlay, HandBounceInput, HandBounceFrame, HandBounceState, HandBounceRelease, HandBounce, HandBounceSample,
  HandBounceReport, HandBounceLimits,
  GripVec3, GripQuat, TwoHandGripBoneNames, TwoHandGripBodyRig, TwoHandGripRig, TwoHandGripTarget, TwoHandGripPrev, TwoHandGripBone,
  TwoHandGripPose, SolveTwoHandGripOptions, TwoHandGripState, TwoHandGrip, GripSample, GripLimits, GripPhaseReport, GripReport,
  ForwardAxis, FacingTarget, FaceTowardsOptions,
  SnapshotInterpolatorOptions, SnapshotInterpolator, SnapshotSnap, SnapshotSnapDistance, SnapshotPosition, MixVec3Object
} from "./motion/index";

// 5.7.0 game kits extracted from the 30 live games: hands-free autoplay, feel (hit-stop rig, procedural SFX,
// screen fx, score popups, seeded RNG) and procedural VFX sheets.
export { AUTOPLAY_FLAG_NAMES, readAutoplayFlag, createAutoplayHarness } from "./kit/autoplay";
export type {
  AutoplayFlagSource, ReadAutoplayFlagOptions, AutoplayBot, AutoplayHarnessOptions, AutoplayHarness, AutoplayDiag
} from "./kit/autoplay";
export {
  createImpactRig, createProceduralSfx, ScreenFx, flashStrength, vignetteOpacity, REDUCED_FLASH_CAP,
  drainPopups, POPUP_LIMIT, GameRng, createFlipbookAtlas, createGradingLut
} from "./feel/index";
export type {
  ImpactRig, ImpactRigOptions, ImpactRigTrigger, ImpactRigFrame, ProceduralSfx, ProceduralSfxCue, ScorePopup,
  FlipbookKind, FlipbookAtlasSpec, GradingLutPreset, GradingLut
} from "./feel/index";
export { installEvidenceChannel, createPerfRing, type EvidenceChannelContract } from "./evidence/channel";
export type { Prd09CreateGameOptions } from "./createGameCore";
export type {
  Game,
  CreateGameOptions,
  GameSession,
  GameSessionState,
  GameShell,
  Hud,
  TouchControls,
  GameFxLayer,
  CaptureContext,
  GameBeacon
} from "@aura3d/engine/v5/internal";

// PRD-09 juice surface (§7.6): tween engine, Juice facade, overlay driver,
// fx pools (instanced backend A / particle-pass backend B), rumble adapter.
export { createJuice } from "./juice/Juice.js";
export type {
  Juice,
  JuiceDeps,
  JuiceEventMap,
  JuicePreset,
  JuiceCamera,
  JuiceCameraLayerEvidence,
  JuiceSession,
  JuiceOverlayDriver,
  JuiceRumble,
  JuiceSnapshot,
  JuiceSnapshotEvent,
  GameFxKind,
  GameFxLayerLike,
  Vec3Like
} from "./juice/Juice.js";
export { createTweenEngine, TWEEN_POOL_CAPACITY } from "./juice/tween.js";
export type {
  TweenEngine,
  TweenHandle,
  TweenOptions,
  TweenEase,
  TweenableNode
} from "./juice/tween.js";
export { createOverlayDriver } from "./juice/overlay.js";
export type { OverlayDriverDeps } from "./juice/overlay.js";
export { createRumbleDriver } from "./juice/rumble.js";
export type { RumbleDriverDeps } from "./juice/rumble.js";
export { createFxParticlePass } from "./juice/fxParticlePass.js";
export type { FxPassEffects, FxParticlePass } from "./juice/fxParticlePass.js";
export { audioReactive } from "./juice/audioReactive.js";
export type { AudioReactive, AudioReactiveOptions, AudioReactiveSource } from "./juice/audioReactive.js";
export {
  FX_TIER_LIVE_CAP,
  FX_PRESETS,
  FxPrimitivePool,
  fxKindCapacity,
  fxPoolSceneNodes
} from "./juice/fx.js";
export type {
  FxQualityTier,
  FxPreset,
  FxShape,
  FxNodeSink,
  FxPrimitivePoolOptions
} from "./juice/fx.js";
export { ease } from "./util/ease.js";
export type { EaseName } from "./util/ease.js";

export { sfx, SFX_IDS, sfxUrl } from "./sfx";
export type { SfxId, SfxPack } from "./sfx";

// PRD-09 Phase 4 — HUD surface (§7.7, §17).
export { mountHud } from "./hud/HudKit.js";
export { HUD_THEMES, HUD_FONT_FACES, hudThemeFontFaces } from "./hud/themes.js";
export { screenFraction } from "./hud/screenFraction.js";
export { compassBearing, compassRotationDeg, updateCompass } from "./hud/compass.js";
export type { CompassPoint, CompassNeedle } from "./hud/compass.js";
export { drawCanvasMinimap } from "./hud/canvasMinimap.js";
export type { CanvasMinimapBounds, CanvasMinimapContext, CanvasMinimapLayer, CanvasMinimapMarker, CanvasMinimapSpec } from "./hud/canvasMinimap.js";
export type {
  Hud as GameHud,
  HudMountOptions as GameHudMountOptions,
  HudSnapshot,
  HudWidgetSnapshot,
  HudBannerOptions,
  HudKitDeps,
  Vec3Like as HudVec3Like
} from "./hud/HudKit.js";
export type { HudThemePreset, HudThemeVars, HudFontFace } from "./hud/themes.js";
export type {
  HudAnchor,
  HudWidgetBase,
  HudWidgetSpec as GameHudWidgetSpec,
  HudWidgetInstance,
  HudValue
} from "./hud/widgets/index.js";
export { createWidget } from "./hud/widgets/index.js";
export type { HudDocument, HudElement, HudRect, HudScheduler, HudClassList } from "./hud/dom.js";

// PRD-09 Phase 4 — shell, transitions, context loss, touch (§6.2, §6.11, §7.2).
export { createGameShell } from "./shell/GameShell.js";
export type {
  GameShell as GameShellHandle,
  GameShellDeps,
  GameShellOptions,
  GameSessionState as ShellSessionState,
  ShellStringKey
} from "./shell/GameShell.js";
export { runTransition, domTransitionDriver } from "./shell/transition.js";
export type { TransitionSpec as ShellTransitionSpec, TransitionDriver } from "./shell/transition.js";
export { wireContextLoss } from "./shell/contextLoss.js";
export type { DeviceLossApp, ContextLossSink, ContextLossController } from "./shell/contextLoss.js";
export { createMenu } from "./shell/screens/menu.js";
export type { MenuHandle, MenuItemSpec, MenuKeyEvent, ShellScreen } from "./shell/screens/menu.js";
export { createLoadingScreen } from "./shell/screens/Loading.js";
export { createTitleScreen } from "./shell/screens/Title.js";
export { createPauseMenu, DEFAULT_PAUSE_ITEMS } from "./shell/screens/Pause.js";
export {
  createSettingsMenu,
  loadSettings,
  saveSettings,
  settingsKey,
  AUDIO_BUSES
} from "./shell/screens/Settings.js";
export type { GameSettings, SettingsActions, SettingsStorage, AudioBus } from "./shell/screens/Settings.js";
export { createResultsMenu } from "./shell/screens/Results.js";
export type { ResultsSpec as ShellResultsSpec, ResultsFieldSpec } from "./shell/screens/Results.js";
export { createAboutMenu } from "./shell/screens/About.js";
export { createContextLostScreen } from "./shell/screens/ContextLost.js";
export { mountTouchControls, TOUCH_PRESET_GENRE } from "./touch/TouchControls.js";
export type {
  TouchPreset,
  TouchControlsOptions,
  TouchControls as GameTouchControls,
  TouchInputSink,
  TouchControlsDeps
} from "./touch/TouchControls.js";
export { registerGameFonts } from "./fonts/register.js";

// Rebindable input bindings: validated, persisted, with reserved keys and conflict detection (extracted from Aura Slam 3D).
export { createBindingStore } from "./input/bindingStore.js";
export type {
  BindingStore, BindingStoreOptions, BindingDeviceConfig, BindingActionDefinition, BindingProfile, BindingError,
  BindingValidation, BindingApplyResult, BindingListener, BindingStorage, KeyBinding, ButtonBinding
} from "./input/bindingStore.js";

// 6.2.0 developer & AI-agent engine features: deterministic replay, live orbit presentation mode, and HMR hot state.
export type { GameRecordMethodOptions, GameReplayMethodOptions } from "./createGameCore";
export {
  REPLAY_SCHEMA,
  hashReplayState,
  createInputRecorder,
  serializeReplayRecording,
  parseReplayRecording,
  createDeterministicReplayer
} from "./replay/index.js";
export type {
  GameReplayEventKind,
  GameReplayEvent,
  GameReplayCheckpoint,
  GameReplayRecording,
  GameReplayFrameSource,
  GameRecorderOptions,
  GameReplayRecorder,
  GameReplayCheckpointMismatch,
  GameReplayCheckpointVerification,
  GameReplayStepContext,
  GameReplayResult,
  GameReplayOptions,
  GameReplayRealtimeOptions,
  GameReplayRealtimePromise,
  GameReplayController
} from "./replay/index.js";
export {
  PRESENTATION_ACTIVITY_EVENT,
  shouldEnablePresentationMode,
  createPresentationMode,
  HOT_STATE_STORE_SYMBOL,
  createHotState,
  preserveHotState,
  emitAiActivity
} from "./presentation/index.js";
export type {
  PresentationActivityStatus,
  PresentationActivityInput,
  PresentationActivityItem,
  PresentationCameraPose,
  PresentationAppLike,
  PresentationHudPosition,
  PresentationModeOptions,
  PresentationModeController,
  ViteHotContext,
  HotStateHandle,
  PreserveHotStateHandle
} from "./presentation/index.js";
