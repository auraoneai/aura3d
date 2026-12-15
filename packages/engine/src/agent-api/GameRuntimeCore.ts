/* Solver-independent game runtime. Physical worlds use an explicit entry access. */
import { Shape as PhysicsShapeFactory } from "@aura3d/physics/solverless";
import { isOverlayKey } from "./keyboardShortcuts.js";
import { addVec3, vec3 } from "./GameVectorMath.js";
import type { PhysicsWorldAccess, PhysicsWorldConstructor } from "./physics/PhysicsWorldAccess.js";
import type { GameEffectKind, GameEffectsOptions, MutableGameEffectInstance } from "./vfx/gameEffects.js";
import { createGameEffects, publicGameEffectInstance, resolveEffectAttachmentPosition, defaultEffectColor, defaultEffectDuration, defaultEffectRadius, effectToSceneNode } from "./vfx/gameEffects.js";
import type { QrFlags } from "@aura3d/rendering/contracts";
import type { AuraTimeController } from "../contracts/time.js";
import { createQrGameCameraDirector } from "./camera/gameDirector.js";
import { createBicycleModel, type BicycleModel, type BicycleTyreParams } from "./vehicle/BicycleModel.js";

export { addVec3, vec3 } from "./GameVectorMath.js";

import type {
  Collider,
  ColliderDescriptor,
  CollisionEvent,
  Contact,
  PhysicsShape,
  PhysicsSnapshot,
  PhysicsWorldDescriptor,
  RaycastOptions,
  RigidBody,
  RigidBodyDescriptor,
  RigidBodyType,
  SphereCastHit
} from "@aura3d/physics/solverless";

export type GameVec3 = readonly [number, number, number];

export type GameSubsystemOwner = "aura3d" | "app" | "shared";

export type GameRuntimeSubsystemId =
  | "runtime-nodes"
  | "frame-loop"
  | "input"
  | "kinematic-bodies"
  | "collision"
  | "combat"
  | "events"
  | "effects"
  | "camera"
  | "animation"
  | "assets"
  | "stage"
  | "hud"
  | "accessibility";

export interface GameRuntimeSubsystemOwnership {
  readonly subsystem: GameRuntimeSubsystemId | string;
  readonly owner: GameSubsystemOwner;
  readonly configured: boolean;
  readonly evidence: string;
}

export interface GameSimulationStepContext<TState> {
  readonly frame: number;
  readonly time: number;
  readonly dt: number;
  readonly state: TState;
}

export interface GameSimulationStepResult<TState> {
  readonly state: TState;
  readonly events?: readonly unknown[];
}

export interface GameSimulationOptions<TState, TSnapshot> {
  readonly initialState: TState;
  readonly frames?: number;
  readonly fps?: number;
  readonly dt?: number;
  readonly label?: string;
  readonly update: (context: GameSimulationStepContext<TState>) => TState | GameSimulationStepResult<TState>;
  readonly snapshot: (state: TState, context: GameSimulationStepContext<TState>) => TSnapshot;
  readonly hash?: (snapshot: TSnapshot) => string;
}

export interface GameSimulationFrame<TSnapshot> {
  readonly kind: "aura-game-simulation-frame";
  readonly frame: number;
  readonly time: number;
  readonly snapshot: TSnapshot;
  readonly hash: string;
}

export interface GameSimulationResult<TSnapshot> {
  readonly kind: "aura-game-simulation-result";
  readonly label: string;
  readonly fps: number;
  readonly dt: number;
  readonly frameCount: number;
  readonly deterministic: boolean;
  readonly frames: readonly GameSimulationFrame<TSnapshot>[];
  readonly finalSnapshot: TSnapshot;
  readonly finalHash: string;
  readonly eventCount: number;
}

export interface GameSimulation<TSnapshot> {
  readonly kind: "aura-game-simulation";
  run(): GameSimulationResult<TSnapshot>;
}

export type GameEventSeverity = "info" | "success" | "warning" | "error";

export interface GameEventInput {
  readonly type: string;
  readonly label?: string;
  readonly targetId?: string;
  readonly value?: string | number | boolean;
  readonly tags?: readonly string[];
  readonly severity?: GameEventSeverity;
  readonly frame?: number;
  readonly time?: number;
}

export interface GameEventRecord {
  readonly kind: "aura-game-event";
  readonly id: string;
  readonly type: string;
  readonly label: string;
  readonly targetId?: string;
  readonly value?: string | number | boolean;
  readonly tags: readonly string[];
  readonly severity: GameEventSeverity;
  readonly frame: number;
  readonly time: number;
}

export interface GameEventLogOptions {
  readonly label?: string;
  readonly maxEvents?: number;
}

export interface GameEventLogSnapshot {
  readonly kind: "aura-game-event-log";
  readonly label: string;
  readonly count: number;
  readonly events: readonly GameEventRecord[];
  readonly types: readonly string[];
  readonly last?: GameEventRecord;
}

export interface GameEventLog {
  readonly kind: "aura-game-event-log";
  push(event: GameEventInput): GameEventRecord;
  events(): readonly GameEventRecord[];
  consume(): readonly GameEventRecord[];
  clear(): void;
  snapshot(): GameEventLogSnapshot;
}

export type GameHudBindingKind =
  | "health"
  | "meter"
  | "timer"
  | "combo"
  | "round"
  | "score"
  | "lives"
  | "objective"
  | "checkpoint"
  | "value"
  | "event-log"
  | "debug-toggle";
export type GameHudValueFormat = "number" | "percent" | "clock" | "text" | "boolean";
export type GameHudSourceKind = "combat" | "round" | "input" | "runtime" | "debug" | "events" | "app-state";

export interface GameHudBinding {
  readonly kind: "aura-game-hud-binding";
  readonly binding: GameHudBindingKind;
  readonly id: string;
  readonly label: string;
  readonly owner: "app";
  readonly source: GameHudSourceKind;
  readonly targetId?: string;
  readonly valuePath: string;
  readonly maxPath?: string;
  readonly format: GameHudValueFormat;
  readonly a11yLabel: string;
  readonly debugOnly: boolean;
  readonly interactive: boolean;
  readonly visibleWhen?: string;
}

export type GameHudResolvedValue = string | number | boolean | undefined;

export interface GameHudSnapshotItem {
  readonly kind: "aura-game-hud-value";
  readonly id: string;
  readonly binding: GameHudBindingKind;
  readonly label: string;
  readonly source: GameHudSourceKind;
  readonly targetId?: string;
  readonly valuePath: string;
  readonly value: GameHudResolvedValue;
  readonly max?: GameHudResolvedValue;
  readonly formatted: string;
  readonly changed: boolean;
  readonly debugOnly: boolean;
  readonly interactive: boolean;
  readonly a11yLabel: string;
}

export interface GameHudSnapshotOptions {
  readonly bindings: readonly GameHudBinding[];
  readonly combat?: GameCombatWorld | GameCombatWorldSnapshot;
  readonly events?: readonly GameCombatEvent[];
  readonly round?: Record<string, unknown>;
  readonly rules?: Record<string, unknown>;
  readonly input?: GameInputController | GameInputSnapshot;
  readonly runtime?: Record<string, unknown>;
  readonly debug?: Record<string, unknown>;
  readonly appState?: Record<string, unknown>;
}

export interface GameHudSnapshot {
  readonly kind: "aura-game-hud-snapshot";
  readonly frame: number;
  readonly time: number;
  readonly values: readonly GameHudSnapshotItem[];
  readonly changedIds: readonly string[];
  readonly events: readonly GameCombatEvent[];
}

export interface GameHudActorBindingOptions {
  readonly id?: string;
  readonly actorId: string;
  readonly label?: string;
  readonly valuePath?: string;
  readonly maxPath?: string;
  readonly a11yLabel?: string;
  readonly visibleWhen?: string;
}

export interface GameHudTimerBindingOptions {
  readonly id?: string;
  readonly label?: string;
  readonly valuePath?: string;
  readonly a11yLabel?: string;
  readonly visibleWhen?: string;
}

export interface GameHudComboBindingOptions {
  readonly id?: string;
  readonly actorId?: string;
  readonly label?: string;
  readonly valuePath?: string;
  readonly a11yLabel?: string;
  readonly visibleWhen?: string;
}

export interface GameHudRoundBindingOptions {
  readonly id?: string;
  readonly label?: string;
  readonly valuePath?: string;
  readonly a11yLabel?: string;
  readonly visibleWhen?: string;
}

export interface GameHudDebugToggleBindingOptions {
  readonly id?: string;
  readonly label?: string;
  readonly statePath?: string;
  readonly action?: string;
  readonly a11yLabel?: string;
  readonly visibleWhen?: string;
}

export interface GameHudValueBindingOptions {
  readonly id?: string;
  readonly binding?: Extract<GameHudBindingKind, "score" | "lives" | "objective" | "checkpoint" | "value" | "event-log">;
  readonly label?: string;
  readonly source?: GameHudSourceKind;
  readonly targetId?: string;
  readonly valuePath: string;
  readonly maxPath?: string;
  readonly format?: GameHudValueFormat;
  readonly a11yLabel?: string;
  readonly visibleWhen?: string;
  readonly debugOnly?: boolean;
  readonly interactive?: boolean;
}

export interface GameHudScoreBindingOptions extends Omit<GameHudValueBindingOptions, "binding" | "valuePath" | "format"> {
  readonly valuePath?: string;
  readonly format?: Extract<GameHudValueFormat, "number" | "text">;
}

export interface GameHudObjectiveBindingOptions extends Omit<GameHudValueBindingOptions, "binding" | "valuePath"> {
  readonly valuePath?: string;
}

export interface GameHudEventLogBindingOptions extends Omit<GameHudValueBindingOptions, "binding" | "valuePath"> {
  readonly valuePath?: string;
}

export type GameAccessibilitySourceKind =
  | "label"
  | "focus"
  | "reduced-motion"
  | "reduced-flash"
  | "high-contrast"
  | "pause-controls";

export interface GameAccessibilitySource {
  readonly kind: "aura-game-accessibility-source";
  readonly feature: GameAccessibilitySourceKind;
  readonly id: string;
  readonly owner: GameSubsystemOwner;
  readonly label: string;
  readonly targetId?: string;
  readonly role?: string;
  readonly actions: readonly string[];
  readonly enabled?: boolean;
  readonly source: "dom" | "media-query" | "input" | "app-state";
  readonly evidence: string;
}

export interface GameAccessibilityLabelOptions {
  readonly id?: string;
  readonly targetId: string;
  readonly label: string;
  readonly role?: string;
  readonly live?: boolean;
}

export interface GameAccessibilityFocusOptions {
  readonly id?: string;
  readonly scopeId: string;
  readonly label?: string;
  readonly targets?: readonly string[];
}

export interface GameAccessibilityPreferenceOptions {
  readonly id?: string;
  readonly enabled?: boolean;
  readonly label?: string;
}

export interface GameAccessibilityPauseControlsOptions {
  readonly id?: string;
  readonly label?: string;
  readonly actions?: readonly string[];
  readonly resumeActions?: readonly string[];
  readonly menuId?: string;
}

export interface GameAccessibilityRuntimeSettings {
  readonly kind: "aura-game-accessibility-runtime-settings";
  readonly reducedMotion: boolean;
  readonly reducedFlash: boolean;
  readonly highContrast: boolean;
  readonly camera: Pick<GameCameraDirectorOptions, "reducedMotion">;
  readonly effects: Pick<GameEffectsOptions, "reducedMotion" | "reducedFlash">;
  readonly evidence: readonly string[];
}

export interface GameAccessibilityRuntimeSettingsOptions {
  readonly reducedMotion?: boolean;
  readonly reducedFlash?: boolean;
  readonly highContrast?: boolean;
}
export type GameVec2 = readonly [number, number];

export type GameInputDeadzoneMode = "axial" | "scaled";

export interface GameInputAxisSettings {
  readonly deadzone?: number;
  readonly deadzoneMode?: GameInputDeadzoneMode;
  readonly smoothing?: number;
  readonly snap?: boolean;
  readonly scale?: number;
  readonly invert?: boolean;
}

export interface GameLoopPlan {
  readonly kind: "aura-game-loop-plan";
  readonly fixedDt: number;
  readonly maxSubSteps: number;
  readonly timeScale: number;
}

export interface GameInputAxisBinding extends GameInputAxisSettings {
  readonly negative?: string;
  readonly positive?: string;
  readonly gamepadAxis?: number;
  readonly gamepadIndex?: number;
  /**
   * Feed this axis from the pointer delta, normalized as `delta / 96` and
   * clamped to [-1, 1] — right for steering-style axes. FPS-style look must
   * NOT use this: read raw pixels from `snapshot().pointer.dx/dy` and apply
   * a per-pixel sensitivity (e.g. 0.0024 rad/px) directly.
   */
  readonly pointerDelta?: "x" | "y";
}

export type GameInputDeviceKind = "keyboard" | "pointer" | "touch" | "gamepad";

export interface GameInputOptions {
  readonly actions: Record<string, readonly string[]>;
  readonly axes?: Record<string, GameInputAxisBinding>;
  readonly axisDefaults?: GameInputAxisSettings;
  /**
   * Buffered-press window. A number applies to every action; a record sets
   * per-action windows (defaults: jump 130 ms, attack 150 ms, others 120 ms).
   */
  readonly bufferMs?: number | Readonly<Record<string, number>>;
  readonly target?: EventTarget;
  readonly autoListen?: boolean;
  readonly pointer?: boolean;
  readonly touch?: boolean;
  readonly gamepad?: boolean | { readonly index?: number };
  /**
   * Opt in to one controller pointer/gamepad sample per live update alongside
   * the existing binding events. clearReplay() clears both recordings. This
   * does not record @aura3d/input's separate InputSystem, device identity,
   * button pressure, pointer lock, contacts, touch axes, activeDevice(), or
   * physical-hardware evidence. Capture grows with the number of updates.
   * Like binding-only replay, a recording cleared while bindings are already
   * held does not contain their earlier presses or buffered/combo history.
   */
  readonly recordDeviceState?: "aura-game-input-device-state/v1";
}

export interface GameInputActionState {
  readonly pressed: boolean;
  readonly held: boolean;
  readonly released: boolean;
  readonly buffered: boolean;
  readonly value: number;
}

export interface GameInputReplayEvent {
  readonly frame: number;
  readonly time: number;
  readonly type: "press" | "release";
  readonly binding: string;
  readonly source?: "action" | "binding";
}

export interface GamePointerSnapshot {
  readonly active: boolean;
  readonly x: number;
  readonly y: number;
  /**
   * Raw pixels moved this frame (movementX/movementY under pointer lock,
   * client delta otherwise), reset to 0 by the next `update()`. This is
   * the FPS look surface: `yaw -= dx * sensitivity`.
   */
  readonly dx: number;
  readonly dy: number;
  readonly buttons: readonly number[];
}

export interface GamepadSnapshot {
  readonly connected: boolean;
  readonly index?: number;
  readonly axes: readonly number[];
  readonly buttons: readonly string[];
}

export interface GameInputSnapshot {
  readonly kind: "aura-game-input-snapshot";
  readonly frame: number;
  readonly time: number;
  readonly activeBindings: readonly string[];
  readonly actions: Record<string, GameInputActionState>;
  readonly axes?: Record<string, number>;
  readonly pointer: GamePointerSnapshot;
  readonly gamepads: readonly GamepadSnapshot[];
}

/**
 * A sample applies before the update following `frame`, like a binding event.
 * Sparse frames hold the last pointer position/buttons and gamepads, but dx/dy
 * apply only once. No live hardware is polled during playback.
 * `time` is metadata, not a recorded update delta; seeking uses a fixed dt.
 */
export interface GameInputDeviceFrame {
  readonly frame: number;
  readonly time: number;
  readonly pointer: GamePointerSnapshot;
  readonly gamepads: readonly GamepadSnapshot[];
}

/** An empty gamepads array means none were sampled, not proof of absent hardware. */
export interface GameInputDeviceRecording {
  readonly schemaVersion: "aura-game-input-device-state/v1";
  readonly frames: readonly GameInputDeviceFrame[];
}

export interface GameInputController {
  readonly kind: "aura-game-input-plan";
  readonly actions: Record<string, readonly string[]>;
  readonly axes: Record<string, GameInputAxisBinding>;
  readonly bufferMs: number;
  update(dt?: number): GameInputSnapshot;
  snapshot(): GameInputSnapshot;
  pressed(action: string): boolean;
  held(action: string): boolean;
  released(action: string): boolean;
  buffered(action: string, windowMs?: number): boolean;
  /** I-5: consume an action's buffered press; returns true when one existed. */
  consume(action: string): boolean;
  combo(actions: readonly string[], windowMs?: number): boolean;
  /** I-3: the device kind that last produced input. */
  activeDevice(): GameInputDeviceKind | undefined;
  /**
   * I-3: display label for `action` on `device` (default: activeDevice).
   * Keyboard → `KeyboardEvent.code` name; gamepad → standard glyph; touch →
   * the region label (or the action name capitalised).
   */
  prompt(action: string, device?: GameInputDeviceKind): string | undefined;
  /** I-2: virtual touch device port for `mountTouchControls` (I-1). */
  readonly touch: {
    press(binding: string): void;
    release(binding: string): void;
    setAxis(name: string, value: number): void;
  };
  axis(name: string, negativeAction?: string, positiveAction?: string): number;
  press(binding: string): void;
  release(binding: string): void;
  setAction(action: string, held: boolean): void;
  recorded(): readonly GameInputReplayEvent[];
  /** Present on controllers created by createGameInput; returns a deep copy, or undefined when capture is disabled. */
  recordedDeviceState?(): GameInputDeviceRecording | undefined;
  /** With zero/omitted dt, apply unseen events in one frame as a legacy replay batch.
   * With device samples, the final unseen sample supplies that batch's device state.
   * With positive dt, reconstruct recorded frames; use the replay driver for frame-by-frame playback.
   * For equivalent actions, smoothing and timing, use the original bindings,
   * axis settings, and per-frame dt. */
  replay(events: readonly GameInputReplayEvent[], dt?: number, deviceState?: GameInputDeviceRecording): GameInputSnapshot;
  clearReplay(): void;
  dispose(): void;
}

export interface GameInputReplayOptions {
  readonly fps?: number;
  readonly seed?: number;
  readonly label?: string;
  /** Supply recordedDeviceState() to include sampled devices in a replay plan. */
  readonly deviceState?: GameInputDeviceRecording;
}

export interface GameInputReplayPlan {
  readonly kind: "aura-game-input-replay";
  readonly label?: string;
  readonly fps: number;
  readonly seed: number;
  readonly frameCount: number;
  readonly duration: number;
  readonly checksum: string;
  readonly events: readonly GameInputReplayEvent[];
  readonly deviceState?: GameInputDeviceRecording;
}

export interface GameInputReplayExport {
  readonly kind: "aura-game-input-replay-export";
  /** v1 is binding-only; v2 includes the explicitly versioned device track. */
  readonly schemaVersion: "aura-game-input-replay/v1" | "aura-game-input-replay/v2";
  readonly exportedAt?: string;
  readonly replay: GameInputReplayPlan;
  readonly simulation?: {
    readonly label?: string;
    readonly finalHash?: string;
    readonly frameCount?: number;
    readonly eventCount?: number;
  };
}

export interface GameInputReplayExportOptions {
  readonly exportedAt?: string;
  readonly simulation?: GameInputReplayExport["simulation"];
}

export interface GameInputReplayDriverSnapshot {
  readonly kind: "aura-game-input-replay-driver";
  readonly frame: number;
  readonly time: number;
  readonly checksum: string;
  readonly complete: boolean;
}

export interface GameInputReplayDriver {
  readonly kind: "aura-game-input-replay-driver";
  readonly replay: GameInputReplayPlan;
  step(dt?: number): GameInputSnapshot;
  seek(frame: number, dt?: number): GameInputSnapshot;
  reset(): void;
  snapshot(): GameInputReplayDriverSnapshot;
}

export type GameTouchControlKind = "stick" | "dpad" | "button";
export type GameTouchControlAnchor = "bottom-left" | "bottom-right" | "top-left" | "top-right";

export interface GameTouchSafeArea {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

export interface GameTouchControlRequest {
  readonly id?: string;
  readonly kind?: GameTouchControlKind;
  readonly action?: string;
  readonly label?: string;
  readonly side?: "left" | "right";
  readonly size?: number;
  readonly radius?: number;
  readonly binding?: string;
}

export interface GameTouchControlLayoutOptions {
  readonly width: number;
  readonly height: number;
  readonly safeArea?: GameTouchSafeArea;
  readonly scale?: number;
  readonly gap?: number;
  readonly stick?: false | GameTouchControlRequest;
  readonly buttons?: readonly GameTouchControlRequest[];
}

export interface GameTouchControlRegion {
  readonly id: string;
  readonly kind: GameTouchControlKind;
  readonly action?: string;
  readonly label: string;
  readonly binding: string;
  readonly anchor: GameTouchControlAnchor;
  readonly center: GameVec2;
  readonly radius: number;
  readonly rect: readonly [number, number, number, number];
  readonly zIndex: number;
}

export interface GameTouchControlLayout {
  readonly kind: "aura-game-touch-layout";
  readonly width: number;
  readonly height: number;
  readonly safeArea: Required<GameTouchSafeArea>;
  readonly controls: readonly GameTouchControlRegion[];
  readonly bindings: Record<string, string>;
}

export interface GameBounds3 {
  readonly minX?: number;
  readonly maxX?: number;
  readonly minY?: number;
  readonly maxY?: number;
  readonly minZ?: number;
  readonly maxZ?: number;
}

export interface GameKinematicMoveCommand {
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  readonly axis?: number;
  readonly speed?: number;
  readonly jump?: boolean;
  readonly jumpVelocity?: number;
  readonly dash?: boolean | GameVec3;
  readonly dashSpeed?: number;
  readonly knockback?: GameVec2 | GameVec3;
}

export interface GameArcadeVehicleOptions {
  readonly maxSpeed: number;
  readonly acceleration?: number;
  readonly brakeStrength?: number;
  readonly reverseSpeed?: number;
  readonly drag?: number;
  readonly steerRate?: number;
  readonly boostAcceleration?: number;
  /** §6.9/V-2: "unicycle" (today's integrator) or "bicycle" (V-1 slip model). */
  readonly model?: "unicycle" | "bicycle";
  readonly mass?: number;
  readonly cgToFront?: number;
  readonly cgToRear?: number;
  readonly yawInertia?: number;
  readonly maxSteer?: number;
  readonly steerReferenceSpeed?: number;
  readonly tyre?: BicycleTyreParams;
  readonly handbrakeRearGrip?: number;
  readonly dragCoefficient?: number;
  readonly rollingResistance?: number;
  readonly torqueCurve?: readonly (readonly [number, number])[];
  readonly steerAssist?: number;
}

export interface GameArcadeVehicleInput {
  readonly throttle?: number;
  readonly brake?: number;
  readonly steer?: number;
  readonly drifting?: boolean;
  readonly boost?: boolean;
  /** V-4: rear-grip 0.45 handbrake (bicycle model). */
  readonly handbrake?: boolean;
}

export interface GameArcadeVehicleState {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly speed: number;
  readonly drift: number;
  /** V-2 extended state (bicycle model only). */
  readonly lateralVelocity?: number;
  readonly yawRate?: number;
  readonly slipAngle?: number;
  readonly drifting?: boolean;
  readonly rpm?: number;
  readonly lateralG?: number;
}

export interface GameArcadeVehicle {
  readonly kind: "aura-game-arcade-vehicle";
  step(dt: number, input?: GameArcadeVehicleInput): GameArcadeVehicleState;
  constrain(options: {
    readonly x?: number;
    readonly z?: number;
    readonly heading?: number;
    readonly speedMultiplier?: number;
    readonly driftMultiplier?: number;
  }): GameArcadeVehicleState;
  reset(state?: Partial<GameArcadeVehicleState>): GameArcadeVehicleState;
  snapshot(): GameArcadeVehicleState;
}

export type GameCombatMoveDefinition = Omit<GameCombatMove, "id"> & {
  readonly id?: string;
};

export interface GameKinematicBodyOptions {
  readonly id?: string;
  readonly position?: GameVec3;
  readonly velocity?: GameVec3;
  readonly size?: GameVec3;
  readonly collider?: GameCollider;
  readonly gravity?: number | boolean;
  readonly groundY?: number;
  readonly friction?: number;
  readonly maxSpeed?: number;
  readonly jumpVelocity?: number;
  readonly coyoteMs?: number;
  readonly jumpBufferMs?: number;
  readonly bounds?: GameBounds3;
  /** §6.9/P-1: horizontal accel integration rates under `A3D_QR_CAMERA`. */
  readonly groundAccel?: number;
  readonly groundDecel?: number;
  /** Rate used when reversing direction on the ground (skid, default 110). */
  readonly turnAccel?: number;
  /** Fraction of groundAccel applied while airborne (default 0.65). */
  readonly airControl?: number;
  /** `true` keeps the legacy instant `velocity = axis·speed` behaviour. */
  readonly instantVelocity?: boolean;
  /** Resolved QR flag set; unset = flag off. */
  readonly flags?: QrFlags;
}

export interface GameKinematicBodySnapshot {
  readonly kind: "aura-game-kinematic-body";
  readonly id?: string;
  readonly position: GameVec3;
  readonly velocity: GameVec3;
  readonly size: GameVec3;
  readonly collider?: GameCollider;
  readonly grounded: boolean;
  readonly facing: 1 | -1;
  readonly coyoteAvailable?: boolean;
  readonly jumpBuffered?: boolean;
}

export interface GameKinematicBody {
  readonly id?: string;
  position: GameVec3;
  velocity: GameVec3;
  readonly size: GameVec3;
  readonly collider?: GameCollider;
  readonly grounded: boolean;
  readonly facing: 1 | -1;
  move(axis: number | GameKinematicMoveCommand, speedOrDt?: number): void | GameKinematicBodySnapshot;
  jump(velocity?: number): boolean;
  requestJump(): void;
  canJump(): boolean;
  consumeJump(velocity?: number): boolean;
  dash(direction: GameVec3, speed?: number): void;
  applyKnockback(velocity: GameVec3): void;
  defineMove(id: string, move: GameCombatMoveDefinition): GameCombatMove;
  attack(moveId: string): GameCombatMove | undefined;
  moves(): readonly GameCombatMove[];
  update(dt: number): GameKinematicBodySnapshot;
  snapToGround(groundY?: number): void;
  bounds(): GameAabb;
  snapshot(): GameKinematicBodySnapshot;
}

export interface GameAabb {
  readonly center: GameVec3;
  readonly size: GameVec3;
  readonly min: GameVec3;
  readonly max: GameVec3;
}

export interface GameJumpAssistOptions {
  readonly coyoteMs?: number;
  readonly bufferMs?: number;
}

export interface GameJumpAssistUpdate {
  readonly grounded: boolean;
  readonly jumpPressed?: boolean;
  readonly jumpRequested?: boolean;
}

export interface GameJumpAssistSnapshot {
  readonly kind: "aura-game-jump-assist";
  readonly time: number;
  readonly grounded: boolean;
  readonly coyoteMs: number;
  readonly bufferMs: number;
  readonly lastGroundedAt: number;
  readonly lastJumpRequestedAt: number;
  readonly coyoteAvailable: boolean;
  readonly jumpBuffered: boolean;
  readonly consumed: boolean;
  readonly canJump: boolean;
}

export interface GameJumpAssistController {
  readonly kind: "aura-game-jump-assist";
  update(dt: number, state: GameJumpAssistUpdate): GameJumpAssistSnapshot;
  requestJump(): void;
  canJump(): boolean;
  consume(): boolean;
  reset(state?: Partial<GameJumpAssistUpdate>): GameJumpAssistSnapshot;
  snapshot(): GameJumpAssistSnapshot;
}

export type GameColliderKind = "box" | "sphere" | "capsule" | "rect";
export type GameColliderDimension = 2 | 3;
export type GameColliderAxis = "x" | "y" | "z";
export type GameColliderPlane = "xy" | "xz" | "yz";

export interface GameColliderFactoryOptions {
  readonly id?: string;
  readonly center?: GameVec3;
  readonly offset?: GameVec3;
  readonly tags?: readonly string[];
  readonly dimension?: GameColliderDimension;
  readonly sensor?: boolean;
}

export interface GameBoxColliderOptions extends GameColliderFactoryOptions {
  readonly size?: GameVec3 | GameVec2;
  readonly width?: number;
  readonly height?: number;
  readonly depth?: number;
}

export interface GameSphereColliderOptions extends GameColliderFactoryOptions {
  readonly radius?: number;
}

export interface GameCapsuleColliderOptions extends GameColliderFactoryOptions {
  readonly radius?: number;
  readonly height?: number;
  readonly axis?: GameColliderAxis;
}

export interface GameRectColliderOptions extends GameColliderFactoryOptions {
  readonly size?: GameVec2;
  readonly width?: number;
  readonly height?: number;
  readonly plane?: GameColliderPlane;
}

export interface GameColliderBase {
  readonly id?: string;
  readonly kind: GameColliderKind;
  readonly center: GameVec3;
  readonly offset?: GameVec3;
  readonly tags: readonly string[];
  readonly dimension: GameColliderDimension;
  readonly sensor: boolean;
}

export interface GameBoxCollider extends GameColliderBase {
  readonly kind: "box";
  readonly size: GameVec3;
}

export interface GameSphereCollider extends GameColliderBase {
  readonly kind: "sphere";
  readonly radius: number;
}

export interface GameCapsuleCollider extends GameColliderBase {
  readonly kind: "capsule";
  readonly radius: number;
  readonly height: number;
  readonly axis: GameColliderAxis;
}

export interface GameRectCollider extends GameColliderBase {
  readonly kind: "rect";
  readonly size: GameVec2;
  readonly plane: GameColliderPlane;
}

export type GameCollider = GameBoxCollider | GameSphereCollider | GameCapsuleCollider | GameRectCollider;

export interface GameCollisionBodyOptions {
  readonly id: string;
  readonly type?: RigidBodyType;
  readonly position?: GameVec3;
  readonly velocity?: GameVec3;
  readonly shape?: PhysicsShape;
  readonly sensor?: boolean;
  readonly tags?: readonly string[];
  readonly layer?: number;
  readonly mask?: number;
  readonly material?: ColliderDescriptor["material"];
  readonly rigidBody?: Omit<RigidBodyDescriptor, "type" | "position" | "velocity">;
}

export type GameCollisionAddBodyOptions = Omit<GameCollisionBodyOptions, "id" | "shape">;

export interface GameCollisionBodySnapshot {
  readonly id: string;
  readonly bodyId: number;
  readonly colliderId: number;
  readonly type: RigidBodyType;
  readonly position: GameVec3;
  readonly velocity: GameVec3;
  readonly shape: PhysicsShape;
  readonly sensor: boolean;
  readonly tags: readonly string[];
  readonly layer: number;
  readonly mask: number;
}

export interface GameCollisionBodyHandle {
  readonly kind: "aura-game-collision-body";
  readonly id: string;
  readonly body: RigidBody;
  readonly collider: Collider;
  readonly tags: readonly string[];
  readonly position: GameVec3;
  readonly velocity: GameVec3;
  setPosition(position: GameVec3): GameCollisionBodySnapshot;
  setVelocity(velocity: GameVec3): GameCollisionBodySnapshot;
  /** Set the body's world rotation as an [x, y, z, w] quaternion. */
  setRotation(rotation: readonly [number, number, number, number]): GameCollisionBodySnapshot;
  translate(delta: GameVec3): GameCollisionBodySnapshot;
  snapshot(): GameCollisionBodySnapshot;
}

export interface GameCollisionParticipant {
  readonly id: string;
  readonly bodyId: number;
  readonly colliderId: number;
  readonly type: RigidBodyType;
  readonly position: GameVec3;
  readonly tags: readonly string[];
  readonly sensor: boolean;
  readonly layer: number;
  readonly mask: number;
}

export interface GameCollisionContact {
  readonly kind: "aura-game-collision-contact";
  readonly pairKey: string;
  readonly type?: CollisionEvent["type"];
  readonly a: GameCollisionParticipant;
  readonly b: GameCollisionParticipant;
  readonly normal: GameVec3;
  readonly penetration: number;
  readonly sensor: boolean;
  readonly contact: Contact;
}

export interface GameCollisionEvent extends GameCollisionContact {
  readonly type: CollisionEvent["type"];
}

export interface GameCollisionQueryFilter {
  readonly ids?: readonly string[];
  readonly tags?: readonly string[];
  readonly layerMask?: number;
  readonly includeSensors?: boolean;
  readonly includeSolids?: boolean;
}

export interface GameCollisionSweepOptions extends GameCollisionQueryFilter, Omit<RaycastOptions, "mask" | "includeSensors" | "maxDistance"> {
  readonly radius?: number;
  readonly mask?: number;
  readonly includeSelf?: boolean;
}

export interface GameCollisionSweepHit {
  readonly kind: "aura-game-collision-sweep-hit";
  readonly source: GameCollisionParticipant;
  readonly target: GameCollisionParticipant;
  readonly point: GameVec3;
  readonly normal: GameVec3;
  readonly distance: number;
  readonly castCenter: GameVec3;
  readonly castRadius: number;
  readonly hit: SphereCastHit;
}

export interface GameCollisionWorldSnapshot {
  readonly kind: "aura-game-collision-world";
  readonly backend: PhysicsSnapshot["backend"];
  readonly bodies: readonly GameCollisionBodySnapshot[];
  readonly contacts: readonly GameCollisionContact[];
  readonly stats: PhysicsSnapshot["stats"];
}

export interface GameCollisionWorld {
  readonly kind: "aura-game-collision-world";
  add(options: GameCollisionBodyOptions): GameCollisionBodyHandle;
  addBox(id: string, halfExtents: GameVec3, options?: GameCollisionAddBodyOptions): GameCollisionBodyHandle;
  addSphere(id: string, radius: number, options?: GameCollisionAddBodyOptions): GameCollisionBodyHandle;
  addCapsule(id: string, radius: number, halfHeight: number, options?: GameCollisionAddBodyOptions): GameCollisionBodyHandle;
  get(id: string): GameCollisionBodyHandle | undefined;
  require(id: string): GameCollisionBodyHandle;
  remove(id: string): boolean;
  clear(): void;
  step(dt?: number): readonly GameCollisionEvent[];
  events(filter?: GameCollisionQueryFilter): readonly GameCollisionEvent[];
  overlaps(filter?: GameCollisionQueryFilter): readonly GameCollisionContact[];
  sweep(id: string, direction: GameVec3, distance: number, options?: GameCollisionSweepOptions): readonly GameCollisionSweepHit[];
  resolve(id: string, filter?: GameCollisionQueryFilter): GameCollisionBodySnapshot;
  snapshot(): GameCollisionWorldSnapshot;
}

export interface GameCollisionBox {
  readonly id?: string;
  readonly offset?: GameVec3;
  readonly center?: GameVec3;
  readonly size: GameVec3;
  readonly tags?: readonly string[];
}

export interface GameCollisionBoxFactoryOptions {
  readonly id?: string;
  readonly offset?: GameVec2 | GameVec3;
  readonly center?: GameVec2 | GameVec3;
  readonly size?: GameVec2 | GameVec3;
  readonly width?: number;
  readonly height?: number;
  readonly depth?: number;
  readonly tags?: readonly string[];
}

export type GameDebugGeometryPrimitive = "box" | "sphere" | "capsule" | "rect";

export interface GameDebugGeometryOptions {
  readonly color?: string;
  readonly opacity?: number;
  readonly wireframe?: boolean;
  readonly source?: string;
  readonly origin?: GameVec3;
  readonly facing?: 1 | -1;
  readonly mirrorX?: boolean;
}

export interface GameDebugGeometryNode {
  readonly kind: "aura-game-debug-geometry";
  readonly id: string;
  readonly primitive: GameDebugGeometryPrimitive;
  readonly position: GameVec3;
  readonly scale: GameVec3;
  readonly radius?: number;
  readonly height?: number;
  readonly axis?: GameColliderAxis;
  readonly plane?: GameColliderPlane;
  readonly color: string;
  readonly opacity: number;
  readonly wireframe: boolean;
  readonly source: string;
  readonly tags: readonly string[];
  readonly aabb: GameAabb;
}

export interface GameCombatActorOptions {
  readonly id: string;
  readonly team?: string;
  readonly position?: GameVec3;
  readonly facing?: 1 | -1;
  readonly health?: number;
  readonly guard?: number;
  readonly meter?: number;
  readonly knockedOut?: boolean;
  readonly hurtboxes?: readonly GameCollisionBox[];
  readonly guardboxes?: readonly GameCollisionBox[];
  readonly pushboxes?: readonly GameCollisionBox[];
  readonly guarding?: boolean;
}

export interface GameCombatActorSnapshot extends Required<Omit<GameCombatActorOptions, "position" | "hurtboxes" | "guardboxes" | "pushboxes" | "facing">> {
  readonly position: GameVec3;
  readonly facing: 1 | -1;
  readonly hurtboxes: readonly GameCollisionBox[];
  readonly guardboxes: readonly GameCollisionBox[];
  readonly pushboxes: readonly GameCollisionBox[];
  readonly stun: number;
  readonly recovery: number;
}

export interface GameCombatMove {
  readonly id: string;
  readonly name?: string;
  readonly startup?: number;
  readonly active?: number;
  readonly damage?: number;
  readonly guardDamage?: number;
  readonly meterGain?: number;
  readonly hitStop?: number;
  readonly hitStun?: number;
  readonly blockStun?: number;
  readonly recovery?: number;
  readonly knockback?: GameVec3;
  readonly activeFrames?: readonly [number, number];
  readonly durationFrames?: number;
  readonly hitbox?: GameCollisionBox;
  readonly hitboxes?: readonly GameCollisionBox[];
  readonly blockable?: boolean;
}

export type GameCombatEventType = "hit" | "blocked" | "whiff" | "push" | "knockout" | "round-reset";

export interface GameCombatEvent {
  readonly type: GameCombatEventType;
  readonly frame: number;
  readonly time: number;
  readonly attackerId: string;
  readonly targetId?: string;
  readonly moveId?: string;
  readonly damage?: number;
  readonly guardDamage?: number;
  readonly hitStop?: number;
  readonly stun?: number;
  readonly knockback?: GameVec3;
  readonly position: GameVec3;
}

export interface GameCombatActiveAttackSnapshot {
  readonly attackerId: string;
  readonly moveId: string;
  readonly frame: number;
  readonly activeFrames: readonly [number, number];
  readonly durationFrames: number;
  readonly active: boolean;
  readonly hitboxes: readonly GameCollisionBox[];
  readonly hitTargets: readonly string[];
}

export interface GameCombatWorldSnapshot {
  readonly kind: "aura-game-combat-world";
  readonly frame: number;
  readonly time: number;
  readonly roundLocked: boolean;
  readonly actors: readonly GameCombatActorSnapshot[];
  readonly activeAttacks: readonly GameCombatActiveAttackSnapshot[];
  readonly events: readonly GameCombatEvent[];
}

export interface GameCombatWorld {
  addActor(actor: GameCombatActorOptions): void;
  setActor(id: string, patch: Partial<GameCombatActorOptions>): void;
  removeActor(id: string): void;
  defineMove(actorId: string, move: GameCombatMove): void;
  attack(attackerId: string, move: string | GameCombatMove): void;
  beginAttack(attackerId: string, move: GameCombatMove): void;
  update(dt: number): GameCombatWorldSnapshot;
  step(dt: number): readonly GameCombatEvent[];
  events(): readonly GameCombatEvent[];
  consumeEvents(): readonly GameCombatEvent[];
  snapshot(): GameCombatWorldSnapshot;
  reset(actors?: readonly GameCombatActorOptions[]): GameCombatWorldSnapshot;
  clear(): void;
}

export interface GameFighting2DRulesOptions {
  readonly gravity?: number;
  readonly roundSeconds?: number;
  readonly maxHealth?: number;
  readonly maxGuard?: number;
  readonly maxMeter?: number;
  readonly stageBounds?: GameBounds3;
  readonly fps?: number;
  readonly pushboxSeparation?: boolean;
}

export interface GameFighting2DRules {
  readonly kind: "aura-game-fighting-2d-rules";
  readonly gravity: number;
  readonly roundSeconds: number;
  readonly maxHealth: number;
  readonly maxGuard: number;
  readonly maxMeter: number;
  readonly stageBounds: GameBounds3;
  readonly fps: number;
  readonly pushboxSeparation: boolean;
}

export interface GameCombatWorldOptions {
  readonly fighters?: readonly (GameKinematicBody | GameCombatActorOptions)[];
  readonly rules?: GameFighting2DRules;
  readonly stageBounds?: GameBounds3;
}

export type GameCameraDirectorMode = "side-fighter" | "follow" | "fixed";

export interface GameCameraDirectorOptions {
  readonly targetIds?: readonly string[];
  readonly mode?: GameCameraDirectorMode;
  readonly targetY?: number;
  readonly distance?: number;
  readonly baseFov?: number;
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly bounds?: GameBounds3;
  readonly stageBounds?: GameBounds3;
  readonly impactShake?: boolean;
  readonly smoothing?: number;
  readonly deadZone?: number;
  readonly reducedMotion?: boolean;
  /** §7.2 R-12: `true` pins the legacy snapshot director even under `A3D_QR_CAMERA`. */
  readonly legacySpec?: boolean;
  /** Resolved QR flag set; unset = flag off. */
  readonly flags?: QrFlags;
}

export interface GameCameraTarget {
  readonly id?: string;
  readonly position: GameVec3;
}

export interface GameCameraSnapshot {
  readonly kind: "aura-game-camera-director";
  readonly position: GameVec3;
  readonly target: GameVec3;
  readonly fov: number;
  readonly zoom: number;
  readonly shake: number;
  readonly reducedMotion: boolean;
  readonly mode?: GameCameraDirectorMode;
  readonly targetIds?: readonly string[];
}

export interface GameCameraDirector {
  update(dt: number, targets: readonly GameCameraTarget[]): GameCameraSnapshot;
  impact(intensity?: number, duration?: number): void;
  special(target?: GameVec3, duration?: number): void;
  snapshot(): GameCameraSnapshot;
}

export type { GameEffectKind, GameEffectsOptions } from "./vfx/gameEffects.js";

export interface GameEffectOptions {
  readonly color?: string;
  readonly intensity?: number;
  readonly duration?: number;
  readonly radius?: number;
  readonly ownerId?: string;
  readonly attachment?: GameEffectAttachment;
}

export interface GameEffectPreset {
  readonly kind: GameEffectKind;
  readonly options?: GameEffectOptions;
}

export interface GameEffectAttachment {
  readonly id?: string;
  readonly targetId?: string;
  readonly offset?: GameVec3;
  readonly getPosition?: () => GameVec3;
}

export interface GameEffectInstance extends Required<Omit<GameEffectOptions, "ownerId" | "attachment">> {
  readonly id: string;
  readonly kind: GameEffectKind;
  readonly position: GameVec3;
  readonly ownerId?: string;
  readonly attachmentId?: string;
  readonly attachmentOffset?: GameVec3;
  readonly age: number;
}

export interface GameEffectsSnapshot {
  readonly kind: "aura-game-effects";
  readonly active: number;
  readonly spawned: number;
  readonly pooled: number;
  readonly reducedMotion: boolean;
  readonly reducedFlash: boolean;
  readonly effects: readonly GameEffectInstance[];
}

export interface GameEffectsController {
  spawn(kind: GameEffectKind, position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  emit(events: readonly GameCombatEvent[], options?: GameEffectOptions): readonly GameEffectInstance[];
  hitSpark(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  blockSpark(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  impactDecal(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  groundDust(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  dashTrail(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  slashTrail(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  impactFlash(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  auraBurst(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  shockwave(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  ringShockwave(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  superFlash(position: GameVec3, options?: GameEffectOptions): GameEffectInstance;
  update(dt: number): GameEffectsSnapshot;
  snapshot(): GameEffectsSnapshot;
  nodes(): readonly any[];
  clear(): void;
}

export interface GameDebugOverlayMetric {
  readonly id: string;
  readonly label: string;
  readonly value: string | number | boolean;
  readonly severity?: "info" | "warn" | "error";
}

export interface GameDebugOverlaySection {
  readonly id: string;
  readonly title: string;
  readonly metrics: readonly GameDebugOverlayMetric[];
}

export interface GameDebugOverlayOptions {
  readonly runtime?: {
    readonly frame: number;
    readonly time: number;
    readonly paused?: boolean;
  };
  readonly input?: GameInputController | GameInputSnapshot;
  readonly bodies?: readonly GameKinematicBody[];
  readonly bodySnapshots?: readonly GameKinematicBodySnapshot[];
  readonly combat?: GameCombatWorld | GameCombatWorldSnapshot;
  readonly effects?: GameEffectsController | GameEffectsSnapshot;
  readonly camera?: GameCameraDirector | GameCameraSnapshot;
  readonly colliders?: readonly GameCollider[];
  readonly hitboxes?: readonly GameCollisionBox[];
  readonly labels?: Record<string, string | number | boolean>;
  readonly warnings?: readonly string[];
}

export interface GameDebugOverlayData {
  readonly kind: "aura-game-debug-overlay";
  readonly frame: number;
  readonly time: number;
  readonly paused: boolean;
  readonly sections: readonly GameDebugOverlaySection[];
  readonly geometry: readonly GameDebugGeometryNode[];
  readonly labels: Record<string, string | number | boolean>;
  readonly warnings: readonly string[];
}

export type GameDebugScenePrimitive = "box" | "sphere" | "capsule" | "plane";

export interface GameDebugSceneNode {
  readonly kind: "primitive" | "label";
  readonly primitive?: GameDebugScenePrimitive;
  readonly name: string;
  readonly position: GameVec3;
  readonly scale?: number | GameVec3;
  readonly material?: {
    readonly color: string;
    readonly emissive?: string;
    readonly emissiveIntensity?: number;
    readonly opacity?: number;
    readonly transparent?: boolean;
    readonly wireframe?: boolean;
  };
  readonly text?: string;
  readonly color?: string;
  readonly background?: string;
  readonly size?: number;
  readonly runtime?: {
    readonly id: string;
    readonly mutable: boolean;
    readonly tags: readonly string[];
  };
  readonly debug?: {
    readonly source: string;
    readonly tags: readonly string[];
    readonly aabb: GameAabb;
  };
}

export interface GameDebugSceneNodeOptions {
  readonly runtimePrefix?: string;
  readonly includeLabels?: boolean;
}

export interface GameCombatEventRuntimeBridgeOptions {
  readonly combat?: GameCombatWorld | GameCombatWorldSnapshot;
  readonly effects?: GameEffectsController;
  readonly camera?: GameCameraDirector;
  /** §6.6: app.time target for combat hitStop events (seconds). */
  readonly time?: Pick<AuraTimeController, "hitStop">;
  /** Set false to opt out of auto hitStop forwarding (default true). */
  readonly autoHitStop?: boolean;
  readonly hudBindings?: readonly GameHudBinding[];
  readonly round?: Record<string, unknown>;
  readonly rules?: Record<string, unknown>;
  readonly input?: GameInputController | GameInputSnapshot;
  readonly runtime?: Record<string, unknown>;
  readonly debug?: Record<string, unknown>;
  readonly appState?: Record<string, unknown>;
}

export interface GameCombatEventRuntimeBridgeResult {
  readonly kind: "aura-game-combat-event-runtime-bridge";
  readonly events: readonly GameCombatEvent[];
  readonly effectIds: readonly string[];
  readonly cameraImpacts: number;
  readonly hud?: GameHudSnapshot;
}

export function createGameLoopPlan(options: Partial<Omit<GameLoopPlan, "kind">> = {}): GameLoopPlan {
  return {
    kind: "aura-game-loop-plan",
    fixedDt: options.fixedDt ?? 1 / 60,
    maxSubSteps: options.maxSubSteps ?? 5,
    timeScale: options.timeScale ?? 1
  };
}

export function createGameJumpAssist(options: GameJumpAssistOptions = {}): GameJumpAssistController {
  const coyoteMs = Math.max(0, options.coyoteMs ?? 100);
  const bufferMs = Math.max(0, options.bufferMs ?? 120);
  const coyoteSeconds = coyoteMs / 1000;
  const bufferSeconds = bufferMs / 1000;
  let time = 0;
  let grounded = false;
  let lastGroundedAt = Number.NEGATIVE_INFINITY;
  let lastJumpRequestedAt = Number.NEGATIVE_INFINITY;
  let consumed = false;
  const coyoteAvailable = () => grounded || time - lastGroundedAt <= coyoteSeconds;
  const jumpBuffered = () => time - lastJumpRequestedAt <= bufferSeconds;
  const snapshot = (): GameJumpAssistSnapshot => ({
    kind: "aura-game-jump-assist",
    time,
    grounded,
    coyoteMs,
    bufferMs,
    lastGroundedAt,
    lastJumpRequestedAt,
    coyoteAvailable: coyoteAvailable(),
    jumpBuffered: jumpBuffered(),
    consumed,
    canJump: coyoteAvailable() && jumpBuffered() && !consumed
  });
  return {
    kind: "aura-game-jump-assist",
    update(dt, state) {
      time += Math.max(0, dt);
      grounded = state.grounded;
      if (grounded) {
        lastGroundedAt = time;
        consumed = false;
      }
      if (state.jumpPressed || state.jumpRequested) lastJumpRequestedAt = time;
      return snapshot();
    },
    requestJump() {
      lastJumpRequestedAt = time;
    },
    canJump() {
      return coyoteAvailable() && jumpBuffered() && !consumed;
    },
    consume() {
      if (!this.canJump()) return false;
      consumed = true;
      lastJumpRequestedAt = Number.NEGATIVE_INFINITY;
      return true;
    },
    reset(state = {}) {
      time = 0;
      grounded = state.grounded ?? false;
      lastGroundedAt = grounded ? 0 : Number.NEGATIVE_INFINITY;
      lastJumpRequestedAt = state.jumpPressed || state.jumpRequested ? 0 : Number.NEGATIVE_INFINITY;
      consumed = false;
      return snapshot();
    },
    snapshot
  };
}

export function createGameInputReplay(
  events: readonly GameInputReplayEvent[],
  options: GameInputReplayOptions = {}
): GameInputReplayPlan {
  if (options.fps !== undefined && !Number.isFinite(options.fps)) {
    throw new RangeError("Game input replay fps must be finite.");
  }
  const fps = Math.max(1, options.fps ?? 60);
  const seed = options.seed ?? 0;
  const normalized = normalizeReplayEvents(events);
  const deviceState = options.deviceState === undefined ? undefined : normalizeDeviceRecording(options.deviceState);
  const frameCount = Math.max(
    normalized.reduce((max, event) => Math.max(max, event.frame), 0),
    deviceState?.frames.reduce((max, sample) => Math.max(max, sample.frame), 0) ?? 0
  );
  const duration = Math.max(
    normalized.reduce((max, event) => Math.max(max, event.time), frameCount / fps),
    deviceState?.frames.reduce((max, sample) => Math.max(max, sample.time), 0) ?? 0
  );
  const checksum = replayChecksum(normalized, seed, fps, deviceState);
  return {
    kind: "aura-game-input-replay",
    label: options.label,
    fps,
    seed,
    frameCount,
    duration,
    checksum,
    events: normalized,
    ...(deviceState ? { deviceState } : {})
  };
}

export function gameInputReplayEventsAt(
  replay: GameInputReplayPlan,
  frame: number
): readonly GameInputReplayEvent[] {
  return replay.events.filter((event) => event.frame === frame).map((event) => ({ ...event }));
}

export function exportGameInputReplay(
  replay: GameInputReplayPlan,
  options: GameInputReplayExportOptions = {}
): GameInputReplayExport {
  return {
    kind: "aura-game-input-replay-export",
    schemaVersion: replay.deviceState === undefined ? "aura-game-input-replay/v1" : "aura-game-input-replay/v2",
    ...(options.exportedAt ? { exportedAt: options.exportedAt } : {}),
    replay: createGameInputReplay(replay.events, {
      fps: replay.fps,
      seed: replay.seed,
      label: replay.label,
      deviceState: replay.deviceState
    }),
    ...(options.simulation ? { simulation: options.simulation } : {})
  };
}

export function importGameInputReplay(input: GameInputReplayExport | string): GameInputReplayPlan {
  const parsed = typeof input === "string" ? JSON.parse(input) as GameInputReplayExport : input;
  if (!parsed || parsed.kind !== "aura-game-input-replay-export" ||
      (parsed.schemaVersion !== "aura-game-input-replay/v1" && parsed.schemaVersion !== "aura-game-input-replay/v2") ||
      !parsed.replay || (parsed.schemaVersion === "aura-game-input-replay/v1" && parsed.replay.deviceState !== undefined) ||
      (parsed.schemaVersion === "aura-game-input-replay/v2" && parsed.replay.deviceState === undefined)) {
    throw new Error("Unsupported game input replay export.");
  }
  return createGameInputReplay(parsed.replay.events, {
    fps: parsed.replay.fps,
    seed: parsed.replay.seed,
    label: parsed.replay.label,
    deviceState: parsed.replay.deviceState
  });
}

interface GameInputReplayAccess {
  step(
    owner: object,
    events: readonly GameInputReplayEvent[],
    deviceFrame: GameInputDeviceFrame | undefined,
    dt: number,
    frames: number
  ): GameInputSnapshot;
  reset(owner: object): void;
}

const gameInputReplayAccess = new WeakMap<GameInputController, GameInputReplayAccess>();

export function createGameInputReplayDriver(
  input: GameInputController,
  replay: GameInputReplayPlan
): GameInputReplayDriver {
  if (!Number.isFinite(replay.fps) || replay.fps <= 0) {
    throw new RangeError("Game input replay fps must be positive and finite.");
  }
  const fps = replay.fps;
  const events = normalizeReplayEvents(replay.events);
  const deviceFrames = replay.deviceState === undefined ? [] : normalizeDeviceRecording(replay.deviceState).frames;
  const frameCount = Math.max(
    events.reduce((max, event) => Math.max(max, event.frame), 0),
    deviceFrames.reduce((max, sample) => Math.max(max, sample.frame), 0)
  );
  const access = gameInputReplayAccess.get(input);
  if (replay.deviceState !== undefined && !access) {
    throw new Error("Game input device replay requires a controller created by createGameInput.");
  }
  const checksum = replay.checksum;
  const owner = {};
  const fallbackEvents: GameInputReplayEvent[] = [];
  let frame = 0;
  let time = 0;
  let cursor = 0;
  let deviceCursor = 0;
  let initialized = false;
  const secondsFor = (dt: number): number => {
    if (!Number.isFinite(dt)) throw new RangeError("Game input replay dt must be finite.");
    const seconds = Math.max(0, dt);
    if (!Number.isFinite(seconds * 1000)) throw new RangeError("Game input replay elapsed time is too large.");
    return seconds;
  };
  const resetInput = (): void => {
    cursor = 0;
    deviceCursor = 0;
    fallbackEvents.length = 0;
    if (access) access.reset(owner);
    else input.replay([], 0);
  };
  const advance = (untilFrame: number, dt: number, frames = 1): GameInputSnapshot => {
    let end = cursor;
    while (end < events.length && events[end]!.frame <= untilFrame) end += 1;
    let deviceEnd = deviceCursor;
    while (deviceEnd < deviceFrames.length && deviceFrames[deviceEnd]!.frame <= untilFrame) deviceEnd += 1;
    if (deviceEnd - deviceCursor > 1) throw new Error("Game input device frames must be advanced individually.");
    const nextEvents = events.slice(cursor, end);
    const deviceFrame = deviceEnd > deviceCursor ? deviceFrames[deviceCursor] : undefined;
    const result = access
      ? access.step(owner, nextEvents, deviceFrame, dt, frames)
      : input.replay([...fallbackEvents, ...nextEvents], dt * frames);
    if (!access) fallbackEvents.push(...nextEvents);
    cursor = end;
    deviceCursor = deviceEnd;
    return result;
  };
  const nextRecordedFrame = (): number =>
    Math.min(events[cursor]?.frame ?? Infinity, deviceFrames[deviceCursor]?.frame ?? Infinity);
  const seek = (targetFrame: number, dt = 1 / fps): GameInputSnapshot => {
    if (!Number.isFinite(targetFrame)) throw new RangeError("Game input replay frame must be finite.");
    const target = Math.max(0, Math.floor(targetFrame));
    if (!Number.isSafeInteger(target + 1)) throw new RangeError("Game input replay frame is too large.");
    const seconds = secondsFor(dt);
    if (!Number.isFinite((target + 1) * seconds * 1000) || !Number.isFinite(target / fps * 1000)) {
      throw new RangeError("Game input replay elapsed time is too large.");
    }
    resetInput();
    let nextFrame = 0;
    while (nextRecordedFrame() < target) {
      const eventFrame = nextRecordedFrame();
      if (eventFrame > nextFrame) {
        const gap = eventFrame - nextFrame;
        advance(eventFrame - 1, seconds, gap);
      }
      advance(eventFrame, seconds);
      nextFrame = eventFrame + 1;
    }
    if (target > nextFrame) {
      const gap = target - nextFrame;
      advance(target - 1, seconds, gap);
    }
    const result = advance(target, seconds);
    frame = target;
    time = frame / fps;
    initialized = true;
    return result;
  };
  return {
    kind: "aura-game-input-replay-driver",
    replay,
    step(dt = 1 / fps) {
      const seconds = secondsFor(dt);
      const target = initialized ? frame + 1 : 0;
      const nextTime = time + (initialized ? seconds : 0);
      if (!Number.isSafeInteger(target + 1)) throw new RangeError("Game input replay frame is too large.");
      if (!Number.isFinite(nextTime * 1000)) throw new RangeError("Game input replay elapsed time is too large.");
      const result = advance(target, seconds);
      frame = target;
      time = nextTime;
      initialized = true;
      return result;
    },
    seek,
    reset() {
      resetInput();
      frame = 0;
      time = 0;
      initialized = false;
    },
    snapshot() {
      return {
        kind: "aura-game-input-replay-driver",
        frame,
        time,
        checksum,
        complete: (events.length === 0 && deviceFrames.length === 0) || (initialized && frame >= frameCount)
      };
    }
  };
}

function stableSimulationValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableSimulationValue);
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  return Object.keys(record)
    .sort()
    .reduce<Record<string, unknown>>((sorted, key) => {
      sorted[key] = stableSimulationValue(record[key]);
      return sorted;
    }, {});
}

function stableSimulationHash(value: unknown): string {
  const json = JSON.stringify(stableSimulationValue(value));
  let hash = 2166136261;
  for (let index = 0; index < json.length; index += 1) {
    hash ^= json.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function normalizeSimulationStepResult<TState>(
  result: TState | GameSimulationStepResult<TState>
): GameSimulationStepResult<TState> {
  if (
    result &&
    typeof result === "object" &&
    Object.prototype.hasOwnProperty.call(result, "state")
  ) {
    return result as GameSimulationStepResult<TState>;
  }
  return { state: result as TState };
}

export function runGameSimulation<TState, TSnapshot>(
  options: GameSimulationOptions<TState, TSnapshot>
): GameSimulationResult<TSnapshot> {
  const fps = Math.max(1, options.fps ?? 60);
  const dt = Math.max(0, options.dt ?? 1 / fps);
  const frameCount = Math.max(0, Math.floor(options.frames ?? 60));
  const label = options.label ?? "game-simulation";
  const hash = options.hash ?? stableSimulationHash;
  const frames: GameSimulationFrame<TSnapshot>[] = [];
  let state = options.initialState;
  let eventCount = 0;

  for (let frame = 0; frame <= frameCount; frame += 1) {
    const context: GameSimulationStepContext<TState> = {
      frame,
      time: frame * dt,
      dt,
      state
    };
    const snapshot = options.snapshot(state, context);
    frames.push({
      kind: "aura-game-simulation-frame",
      frame,
      time: context.time,
      snapshot,
      hash: hash(snapshot)
    });

    if (frame === frameCount) break;
    const nextContext: GameSimulationStepContext<TState> = {
      frame: frame + 1,
      time: (frame + 1) * dt,
      dt,
      state
    };
    const next = normalizeSimulationStepResult(options.update(nextContext));
    eventCount += next.events?.length ?? 0;
    state = next.state;
  }

  const finalFrame = frames[frames.length - 1];
  return {
    kind: "aura-game-simulation-result",
    label,
    fps,
    dt,
    frameCount,
    deterministic: true,
    frames,
    finalSnapshot: finalFrame.snapshot,
    finalHash: finalFrame.hash,
    eventCount
  };
}

export function createGameSimulation<TState, TSnapshot>(
  options: GameSimulationOptions<TState, TSnapshot>
): GameSimulation<TSnapshot> {
  return {
    kind: "aura-game-simulation",
    run() {
      return runGameSimulation(options);
    }
  };
}

export function createGameTouchControlLayout(options: GameTouchControlLayoutOptions): GameTouchControlLayout {
  const width = Math.max(1, options.width);
  const height = Math.max(1, options.height);
  const safeArea = {
    top: options.safeArea?.top ?? 0,
    right: options.safeArea?.right ?? 0,
    bottom: options.safeArea?.bottom ?? 0,
    left: options.safeArea?.left ?? 0
  };
  const scale = options.scale ?? clamp(Math.min(width, height) / 720, 0.72, 1.35);
  const gap = options.gap ?? 16 * scale;
  const margin = 32 * scale;
  const controls: GameTouchControlRegion[] = [];
  const bindings: Record<string, string> = {};
  const addControl = (request: GameTouchControlRequest, center: GameVec2, anchor: GameTouchControlAnchor, zIndex: number) => {
    const kind = request.kind ?? "button";
    const radius = request.radius ?? (request.size ?? (kind === "button" ? 58 : 72)) * scale;
    const id = request.id ?? request.action ?? `touch-${controls.length + 1}`;
    const binding = request.binding ?? `Touch:${id}`;
    const label = request.label ?? request.action ?? id;
    const region: GameTouchControlRegion = {
      id,
      kind,
      action: request.action,
      label,
      binding,
      anchor,
      center,
      radius,
      rect: [center[0] - radius, center[1] - radius, radius * 2, radius * 2],
      zIndex
    };
    controls.push(region);
    if (request.action) bindings[request.action] = binding;
  };
  if (options.stick !== false) {
    const stick = options.stick ?? {};
    const radius = stick.radius ?? (stick.size ?? 76) * scale;
    addControl(
      { id: "move", kind: "stick", label: "Move", binding: "TouchStickMove", ...stick },
      [safeArea.left + margin + radius, height - safeArea.bottom - margin - radius],
      "bottom-left",
      10
    );
  }
  const buttons = options.buttons ?? [
    { action: "jump", label: "Jump", binding: "TouchJump" },
    { action: "light", label: "Light", binding: "TouchLight" },
    { action: "special", label: "Special", binding: "TouchSpecial" }
  ];
  buttons.forEach((button, index) => {
    const radius = button.radius ?? (button.size ?? 54) * scale;
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x = width - safeArea.right - margin - radius - column * (radius * 2 + gap);
    const y = height - safeArea.bottom - margin - radius - row * (radius * 2 + gap);
    addControl(button, [x, y], "bottom-right", 20 + index);
  });
  return {
    kind: "aura-game-touch-layout",
    width,
    height,
    safeArea,
    controls,
    bindings
  };
}

export function createGameInput(
  options: GameInputOptions
): GameInputController & { recordedDeviceState(): GameInputDeviceRecording | undefined } {
  const recordDeviceState = options.recordDeviceState;
  if (recordDeviceState !== undefined && recordDeviceState !== "aura-game-input-device-state/v1") {
    throw new RangeError("Unsupported game input device recording version.");
  }
  const actions = options.actions;
  const axes = options.axes ?? {};
  const axisDefaults = options.axisDefaults ?? {};
  const bufferMsOption = options.bufferMs ?? 120;
  const bufferMs = typeof bufferMsOption === "number" ? bufferMsOption : 120;
  // I-5: per-action windows — record overrides, then 130/150/120 defaults.
  const bufferFor = (action: string): number =>
    typeof bufferMsOption === "object"
      ? bufferMsOption[action] ?? 120
      : bufferMsOption ?? (action === "jump" ? 130 : action === "attack" ? 150 : 120);
  type InputState = {
    activeBindings: Set<string>;
    activeActionOverrides: Set<string>;
    pendingPressedBindings: Set<string>;
    pendingPressedActions: Set<string>;
    previousHeld: Map<string, boolean>;
    currentHeld: Map<string, boolean>;
    pressedEdges: Set<string>;
    releasedEdges: Set<string>;
    lastPressedAt: Map<string, number>;
    actionPressHistory: { readonly action: string; readonly timeMs: number }[];
    gamepadBindings: Set<string>;
    axisValues: Map<string, number>;
    frame: number;
    time: number;
    clockBase: number;
    clockStep: number;
    clockSteps: number;
    pointer: GamePointerSnapshot;
    latestGamepads: GamepadSnapshot[];
    latestSnapshot: GameInputSnapshot;
  };
  const createState = (): InputState => {
    const pointer: GamePointerSnapshot = { active: false, x: 0, y: 0, dx: 0, dy: 0, buttons: [] };
    return {
      activeBindings: new Set(),
      activeActionOverrides: new Set(),
      pendingPressedBindings: new Set(),
      pendingPressedActions: new Set(),
      previousHeld: new Map(),
      currentHeld: new Map(),
      pressedEdges: new Set(),
      releasedEdges: new Set(),
      lastPressedAt: new Map(),
      actionPressHistory: [],
      gamepadBindings: new Set(),
      axisValues: new Map(),
      frame: 0,
      time: 0,
      clockBase: 0,
      clockStep: 0,
      clockSteps: 0,
      pointer,
      latestGamepads: [],
      latestSnapshot: {
        kind: "aura-game-input-snapshot",
        frame: 0,
        time: 0,
        activeBindings: [],
        actions: {},
        axes: {},
        pointer: copyGamePointer(pointer),
        gamepads: []
      }
    };
  };
  const liveState = createState();
  let state = liveState;
  let replayStates = new WeakMap<object, InputState>();
  const directReplayOwner = {};
  let directReplayEvents: GameInputReplayEvent[] = [];
  let directReplayDeviceFrames: GameInputDeviceFrame[] = [];
  let directReplayHasDeviceState = false;
  let directNeedsRestart = false;
  let disposed = false;
  let activeBindings = state.activeBindings;
  let activeActionOverrides = state.activeActionOverrides;
  let pendingPressedBindings = state.pendingPressedBindings;
  let pendingPressedActions = state.pendingPressedActions;
  let previousHeld = state.previousHeld;
  let currentHeld = state.currentHeld;
  let pressedEdges = state.pressedEdges;
  let releasedEdges = state.releasedEdges;
  let lastPressedAt = state.lastPressedAt;
  let actionPressHistory = state.actionPressHistory;
  const replayEvents: GameInputReplayEvent[] = [];
  const recordedDeviceFrames: GameInputDeviceFrame[] = [];
  let gamepadBindings = state.gamepadBindings;
  let axisValues = state.axisValues;
  let frame = state.frame;
  let time = state.time;
  let clockBase = state.clockBase;
  let clockStep = state.clockStep;
  let clockSteps = state.clockSteps;
  let pointer = state.pointer;
  // E5: previous event's pointer-lock state, so the first unlocked move
  // after exiting lock re-origins instead of spiking from a stale clientX.
  let wasPointerLocked = false;
  let latestGamepads = state.latestGamepads;
  let latestSnapshot = state.latestSnapshot;
  const activate = (next: InputState): void => {
    if (state === next) return;
    state.frame = frame;
    state.time = time;
    state.clockBase = clockBase;
    state.clockStep = clockStep;
    state.clockSteps = clockSteps;
    state.pointer = pointer;
    state.latestGamepads = latestGamepads;
    state.latestSnapshot = latestSnapshot;
    state = next;
    activeBindings = state.activeBindings;
    activeActionOverrides = state.activeActionOverrides;
    pendingPressedBindings = state.pendingPressedBindings;
    pendingPressedActions = state.pendingPressedActions;
    previousHeld = state.previousHeld;
    currentHeld = state.currentHeld;
    pressedEdges = state.pressedEdges;
    releasedEdges = state.releasedEdges;
    lastPressedAt = state.lastPressedAt;
    actionPressHistory = state.actionPressHistory;
    gamepadBindings = state.gamepadBindings;
    axisValues = state.axisValues;
    frame = state.frame;
    time = state.time;
    clockBase = state.clockBase;
    clockStep = state.clockStep;
    clockSteps = state.clockSteps;
    pointer = state.pointer;
    latestGamepads = state.latestGamepads;
    latestSnapshot = state.latestSnapshot;
  };
  const replayState = (owner: object): InputState => {
    if (disposed) throw new Error("Cannot replay disposed game input.");
    let next = replayStates.get(owner);
    if (!next) {
      next = createState();
      replayStates.set(owner, next);
    }
    return next;
  };
  const withLiveState = (fn: () => void): void => {
    const previous = state;
    activate(liveState);
    try {
      fn();
    } finally {
      activate(previous);
    }
  };

  const resolveHeld = (action: string): boolean => {
    if (activeActionOverrides.has(action)) return true;
    const bindings = actions[action] ?? [];
    return bindings.some((binding) => activeBindings.has(binding));
  };
  const isActionHeld = (action: string): boolean => currentHeld.get(action) ?? resolveHeld(action);
  const MAX_LIVE_REPLAY_EVENTS = 4096;
  const record = (type: GameInputReplayEvent["type"], binding: string, source?: GameInputReplayEvent["source"]) => {
    replayEvents.push({ frame, time, type, binding, ...(source ? { source } : {}) });
    if (!recordDeviceState && replayEvents.length > MAX_LIVE_REPLAY_EVENTS) {
      replayEvents.splice(0, replayEvents.length - MAX_LIVE_REPLAY_EVENTS);
    }
  };
  const pressBinding = (binding: string, shouldRecord = true) => {
    activeBindings.add(binding);
    pendingPressedBindings.add(binding);
    if (actions[binding]) {
      activeActionOverrides.add(binding);
      pendingPressedActions.add(binding);
    }
    if (shouldRecord) record("press", binding);
  };
  const releaseBinding = (binding: string, shouldRecord = true) => {
    activeBindings.delete(binding);
    activeActionOverrides.delete(binding);
    if (shouldRecord) record("release", binding);
  };
  const applyReplayEvent = (event: GameInputReplayEvent): void => {
    if (event.source === "action") {
      if (event.type === "press") {
        activeActionOverrides.add(event.binding);
        pendingPressedActions.add(event.binding);
      } else {
        activeActionOverrides.delete(event.binding);
      }
    } else if (event.type === "press") {
      pressBinding(event.binding, false);
    } else {
      releaseBinding(event.binding, false);
    }
  };
  const applyDeviceFrame = (sample: GameInputDeviceFrame): void => {
    pointer = copyGamePointer(sample.pointer);
    latestGamepads = copyGamepads(sample.gamepads);
  };
  // I-3: last device kind that produced input (for prompt()).
  let lastDevice: GameInputDeviceKind | undefined;
  const markDevice = (kind: GameInputDeviceKind) => {
    lastDevice = kind;
  };
  const pollGamepads = () => {
    for (const binding of gamepadBindings) activeBindings.delete(binding);
    gamepadBindings.clear();
    if (state !== liveState) {
      // Playback uses only recorded projected names, never the host's navigator.
      for (const pad of latestGamepads) {
        for (const binding of pad.buttons) {
          activeBindings.add(binding);
          gamepadBindings.add(binding);
        }
      }
      return;
    }
    latestGamepads = [];
    if (options.gamepad === false || typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return;
    const requestedIndex = typeof options.gamepad === "object" ? options.gamepad.index : undefined;
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (!pad || pad.connected !== true || (requestedIndex !== undefined && pad.index !== requestedIndex)) continue;
      const buttonNames: string[] = [];
      pad.buttons.forEach((button, index) => {
        if (!button.pressed) return;
        const names = gamepadButtonNames(index, pad.index);
        for (const name of names) {
          activeBindings.add(name);
          gamepadBindings.add(name);
          buttonNames.push(name);
        }
      });
      if (buttonNames.length > 0) markDevice("gamepad");
      latestGamepads.push({
        connected: true,
        index: pad.index,
        axes: [...pad.axes],
        buttons: buttonNames
      });
    }
  };
  const resolveAxisRaw = (
    name: string,
    negativeAction?: string,
    positiveAction?: string,
    framePointer: GamePointerSnapshot = latestSnapshot.pointer ?? pointer
  ): number => {
    const binding = axes[name];
    const negative = negativeAction ?? binding?.negative;
    const positive = positiveAction ?? binding?.positive;
    const digital = (positive && isActionHeld(positive) ? 1 : 0) - (negative && isActionHeld(negative) ? 1 : 0);
    const gamepadAxis = binding?.gamepadAxis;
    const pad = latestGamepads.find((snapshot) => binding?.gamepadIndex === undefined || snapshot.index === binding.gamepadIndex);
    const deadzone = binding?.deadzone ?? axisDefaults.deadzone ?? 0.18;
    const deadzoneMode = binding?.deadzoneMode ?? axisDefaults.deadzoneMode ?? "axial";
    const analog = gamepadAxis === undefined ? 0 : applyDeadzone(pad?.axes[gamepadAxis] ?? 0, deadzone, deadzoneMode);
    const pointerAxis = binding?.pointerDelta === "x" ? framePointer.dx : binding?.pointerDelta === "y" ? framePointer.dy : 0;
    if (!binding && !negative && !positive) return isActionHeld(name) ? 1 : 0;
    const invert = binding?.invert ?? axisDefaults.invert ?? false;
    const scale = binding?.scale ?? axisDefaults.scale ?? 1;
    return clamp((digital || analog || pointerAxis / 96) * scale * (invert ? -1 : 1), -1, 1);
  };
  const smoothAxis = (name: string, raw: number, dt: number): number => {
    const binding = axes[name];
    const smoothing = binding?.smoothing ?? axisDefaults.smoothing ?? 0;
    const previous = axisValues.get(name) ?? 0;
    const snap = binding?.snap ?? axisDefaults.snap ?? false;
    if (smoothing <= 0 || dt <= 0 || (snap && Math.sign(previous) !== 0 && Math.sign(raw) !== 0 && Math.sign(previous) !== Math.sign(raw))) return raw;
    const t = 1 - Math.exp(-smoothing * dt);
    return clamp(previous + (raw - previous) * t, -1, 1);
  };
  const toSnapshot = (framePointer: GamePointerSnapshot, axesSnapshot: Record<string, number>): GameInputSnapshot => {
    const actionStates: Record<string, GameInputActionState> = {};
    const nowMs = time * 1000;
    for (const action of Object.keys(actions)) {
      const held = currentHeld.get(action) ?? false;
      actionStates[action] = {
        pressed: pressedEdges.has(action),
        held,
        released: releasedEdges.has(action),
        buffered: pressedEdges.has(action) || nowMs - (lastPressedAt.get(action) ?? Number.NEGATIVE_INFINITY) <= bufferMs,
        value: held ? 1 : 0
      };
    }
    return {
      kind: "aura-game-input-snapshot",
      frame,
      time,
      activeBindings: [...activeBindings].sort(),
      actions: actionStates,
      axes: axesSnapshot,
      pointer: copyGamePointer(framePointer),
      gamepads: copyGamepads(latestGamepads)
    };
  };
  const update = (dt = 1 / 60, frames = 1): GameInputSnapshot => {
    if (disposed) return latestSnapshot;
    const seconds = Math.max(0, dt);
    const sampledFrame = frame;
    const sampledTime = time;
    frame += frames;
    if (seconds !== clockStep) {
      clockBase = time;
      clockStep = seconds;
      clockSteps = 0;
    }
    clockSteps += frames;
    time = clockBase + clockSteps * seconds;
    const framePointer = pointer;
    pollGamepads();
    if (state === liveState && recordDeviceState) {
      const sample = normalizeDeviceRecording({
        schemaVersion: recordDeviceState,
        frames: [{ frame: sampledFrame, time: sampledTime, pointer: framePointer, gamepads: latestGamepads }]
      }).frames[0]!;
      recordedDeviceFrames.push(sample);
    }
    pressedEdges.clear();
    releasedEdges.clear();
    for (const action of Object.keys(actions)) {
      const held = resolveHeld(action);
      const wasHeld = previousHeld.get(action) ?? false;
      const pendingPressed = pendingPressedActions.has(action) || (actions[action] ?? []).some((binding) => pendingPressedBindings.has(binding));
      currentHeld.set(action, held);
      if ((held && !wasHeld) || pendingPressed) {
        pressedEdges.add(action);
        const nowMs = time * 1000;
        lastPressedAt.set(action, nowMs);
        actionPressHistory.push({ action, timeMs: nowMs });
        while (actionPressHistory.length > 64) actionPressHistory.shift();
      }
      if (!held && wasHeld) releasedEdges.add(action);
      previousHeld.set(action, held);
    }
    pendingPressedBindings.clear();
    pendingPressedActions.clear();
    const axesSnapshot: Record<string, number> = {};
    for (const axisName of Object.keys(axes)) {
      const raw = resolveAxisRaw(axisName, undefined, undefined, framePointer);
      const value = smoothAxis(axisName, raw, seconds * frames);
      axisValues.set(axisName, value);
      axesSnapshot[axisName] = value;
    }
    latestSnapshot = toSnapshot(framePointer, axesSnapshot);
    pointer = { ...pointer, dx: 0, dy: 0 };
    return latestSnapshot;
  };
  const target = options.target ?? (typeof window !== "undefined" ? window : undefined);
  const fallbackCodeForKey = (key: string | undefined): string | undefined => {
    if (!key) return undefined;
    if (key === " " || key === "Spacebar") return "Space";
    if (key === "Shift") return "ShiftLeft";
    if (key.length === 1 && /[a-z]/i.test(key)) return `Key${key.toUpperCase()}`;
    if (key.length === 1 && /[0-9]/.test(key)) return `Digit${key}`;
    return undefined;
  };
  const onKeyDown = (event: Event) => withLiveState(() => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.repeat || isOverlayKey(keyboard)) return;
    markDevice("keyboard");
    const code = keyboard.code || fallbackCodeForKey(keyboard.key);
    if (code) pressBinding(code);
    if (keyboard.key && keyboard.key !== code) {
      pressBinding(keyboard.key);
      if (keyboard.key.length === 1) pressBinding(keyboard.key.toLowerCase());
    }
  });
  const onKeyUp = (event: Event) => withLiveState(() => {
    const keyboard = event as KeyboardEvent;
    const code = keyboard.code || fallbackCodeForKey(keyboard.key);
    if (code) releaseBinding(code);
    if (keyboard.key && keyboard.key !== code) {
      releaseBinding(keyboard.key);
      if (keyboard.key.length === 1) {
        releaseBinding(keyboard.key.toLowerCase());
        releaseBinding(keyboard.key.toUpperCase());
      }
    }
  });
  // E5: under pointer lock, clientX/clientY freeze at the lock point and
  // only movementX/movementY carry the delta — the old clientX-diff math
  // accumulated exactly zero, so pointer-locked look could not turn.
  const accumulatePointerDelta = (next: PointerEvent): void => {
    const locked = typeof document !== "undefined" && document.pointerLockElement !== null;
    let dx = pointer.dx;
    let dy = pointer.dy;
    if (locked) {
      dx += Number.isFinite(next.movementX) ? next.movementX : 0;
      dy += Number.isFinite(next.movementY) ? next.movementY : 0;
    } else if (!wasPointerLocked) {
      dx += next.clientX - pointer.x;
      dy += next.clientY - pointer.y;
    }
    wasPointerLocked = locked;
    pointer = { ...pointer, x: next.clientX, y: next.clientY, dx, dy };
  };
  // Multi-pointer & multi-touch state: lifting 1 of 2 fingers or cancelling a
  // pointer must never clobber the remaining active finger's held bindings.
  const activePointers = new Map<number, { button: number; x: number; y: number }>();
  let primaryPointerId: number | null = null;
  const activeTouches = new Set<number>();

  const pointerKeyOf = (ev: PointerEvent): number =>
    typeof ev.pointerId === "number" ? ev.pointerId : -1 - (ev.button ?? 0);

  const syncPointerButtons = (): number[] => {
    const uniq = new Set<number>();
    for (const info of activePointers.values()) uniq.add(info.button);
    return [...uniq].sort((a, b) => a - b);
  };

  const releasePointerById = (next: PointerEvent, updateDelta: boolean): void => {
    const pid = pointerKeyOf(next);
    const removed = activePointers.get(pid);
    activePointers.delete(pid);
    const button = removed?.button ?? (next.button ?? 0);
    let buttonStillHeld = false;
    for (const info of activePointers.values()) {
      if (info.button === button) { buttonStillHeld = true; break; }
    }
    if (!buttonStillHeld) {
      releaseBinding(button === 2 ? "PointerSecondary" : "PointerPrimary");
      releaseBinding(`PointerButton${button}`);
    }
    if (updateDelta && (primaryPointerId === null || pid === primaryPointerId)) {
      accumulatePointerDelta(next);
    }
    if (pid === primaryPointerId) {
      const nextEntry = activePointers.entries().next();
      if (!nextEntry.done) {
        primaryPointerId = nextEntry.value[0];
        pointer = {
          ...pointer,
          active: true,
          x: nextEntry.value[1].x,
          y: nextEntry.value[1].y,
          buttons: syncPointerButtons()
        };
        return;
      }
      primaryPointerId = null;
    }
    const buttons = syncPointerButtons();
    pointer = { ...pointer, active: activePointers.size > 0 || activeTouches.size > 0, buttons };
  };

  const onPointerDown = (event: Event) => withLiveState(() => {
    if (options.pointer === false) return;
    const next = event as PointerEvent;
    const pid = pointerKeyOf(next);
    const button = next.button ?? 0;
    markDevice(next.pointerType === "touch" ? "touch" : "pointer");
    activePointers.set(pid, { button, x: next.clientX, y: next.clientY });
    if (primaryPointerId === null) primaryPointerId = pid;
    pressBinding(button === 2 ? "PointerSecondary" : "PointerPrimary");
    pressBinding(`PointerButton${button}`);
    if (pid === primaryPointerId) {
      pointer = {
        active: true,
        x: next.clientX,
        y: next.clientY,
        // Preserve this frame's accumulated delta: a click mid-flick must not
        // wipe the look movement already earned in the same frame.
        dx: pointer.dx,
        dy: pointer.dy,
        buttons: syncPointerButtons()
      };
    } else {
      pointer = { ...pointer, active: true, buttons: syncPointerButtons() };
    }
  });
  const onPointerMove = (event: Event) => withLiveState(() => {
    if (options.pointer === false) return;
    const next = event as PointerEvent;
    if (typeof next.pointerId === "number" && activePointers.has(next.pointerId)) {
      const prev = activePointers.get(next.pointerId)!;
      activePointers.set(next.pointerId, { button: prev.button, x: next.clientX, y: next.clientY });
      if (primaryPointerId !== null && next.pointerId !== primaryPointerId) return;
    } else if (typeof next.pointerId === "number" && activePointers.size > 0 && next.pointerType === "touch") {
      return;
    }
    accumulatePointerDelta(next);
  });
  const onPointerUp = (event: Event) => withLiveState(() => {
    if (options.pointer === false) return;
    releasePointerById(event as PointerEvent, true);
  });
  const onPointerCancel = (event: Event) => withLiveState(() => {
    if (options.pointer === false) return;
    releasePointerById(event as PointerEvent, false);
  });
  const syncTouchSet = (ev: TouchEvent): number => {
    if (ev.touches && typeof ev.touches.length === "number") {
      activeTouches.clear();
      for (let i = 0; i < ev.touches.length; i += 1) {
        const t = ev.touches[i];
        if (t) activeTouches.add(typeof t.identifier === "number" ? t.identifier : i);
      }
      return activeTouches.size;
    }
    return 0;
  };
  const onTouchStart = (event: Event) => withLiveState(() => {
    if (options.touch === false) return;
    markDevice("touch");
    const te = event as TouchEvent;
    const wasEmpty = activeTouches.size === 0;
    if (te.touches && typeof te.touches.length === "number") {
      syncTouchSet(te);
    } else {
      activeTouches.add(0);
    }
    const touch = te.touches?.[0];
    if (wasEmpty || !activeBindings.has("TouchPrimary")) {
      pressBinding("TouchPrimary");
    }
    if (touch && wasEmpty) {
      pointer = { active: true, x: touch.clientX, y: touch.clientY, dx: 0, dy: 0, buttons: [0] };
    } else if (touch) {
      pointer = { ...pointer, active: true };
    }
  });
  const onTouchEnd = (event: Event) => withLiveState(() => {
    if (options.touch === false) return;
    const te = event as TouchEvent | undefined;
    let remaining = 0;
    if (te && te.touches && typeof te.touches.length === "number") {
      remaining = syncTouchSet(te);
    } else if (te && te.changedTouches && typeof te.changedTouches.length === "number") {
      for (let i = 0; i < te.changedTouches.length; i += 1) {
        const t = te.changedTouches[i];
        activeTouches.delete(typeof t?.identifier === "number" ? t.identifier : 0);
      }
      remaining = activeTouches.size;
    } else {
      activeTouches.clear();
      remaining = 0;
    }
    if (remaining > 0) {
      const primary = te?.touches?.[0];
      if (primary) {
        pointer = { ...pointer, active: true, x: primary.clientX, y: primary.clientY };
      }
      return;
    }
    releaseBinding("TouchPrimary");
    pointer = { ...pointer, active: activePointers.size > 0, buttons: syncPointerButtons() };
  });
  const releaseAllLiveInputs = () => withLiveState(() => {
    activePointers.clear();
    primaryPointerId = null;
    activeTouches.clear();
    for (const binding of [...activeBindings]) {
      if (!gamepadBindings.has(binding)) releaseBinding(binding);
    }
    pointer = { ...pointer, active: false, dx: 0, dy: 0, buttons: [] };
  });
  const onVisibilityLost = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      releaseAllLiveInputs();
    }
  };
  const docTarget =
    options.autoListen !== false && typeof document !== "undefined" && typeof document.addEventListener === "function"
      ? document
      : undefined;
  if (options.autoListen !== false && target?.addEventListener) {
    // Keys are read in the capture phase so a page script or browser extension that stops a key event during
    // bubbling (seen on a real Chrome profile: keydown reached a window capture listener but never the game) cannot
    // starve the game of input. Hosts that only take two arguments ignore the third.
    target.addEventListener("keydown", onKeyDown, KEY_LISTENER_OPTIONS);
    target.addEventListener("keyup", onKeyUp, KEY_LISTENER_OPTIONS);
    target.addEventListener("pointerdown", onPointerDown);
    target.addEventListener("pointermove", onPointerMove);
    target.addEventListener("pointerup", onPointerUp);
    target.addEventListener("pointercancel", onPointerCancel);
    target.addEventListener("touchstart", onTouchStart);
    target.addEventListener("touchend", onTouchEnd);
    target.addEventListener("touchcancel", onTouchEnd);
    target.addEventListener("blur", releaseAllLiveInputs);
  }
  docTarget?.addEventListener("visibilitychange", onVisibilityLost);

  const controller: GameInputController & { recordedDeviceState(): GameInputDeviceRecording | undefined } = {
    kind: "aura-game-input-plan",
    actions,
    axes,
    bufferMs,
    update,
    snapshot() {
      return latestSnapshot;
    },
    pressed(action) {
      return pressedEdges.has(action);
    },
    held(action) {
      return currentHeld.get(action) ?? resolveHeld(action);
    },
    released(action) {
      return releasedEdges.has(action);
    },
    buffered(action, windowMs = bufferFor(action)) {
      return pressedEdges.has(action) || time * 1000 - (lastPressedAt.get(action) ?? Number.NEGATIVE_INFINITY) <= windowMs;
    },
    consume(action) {
      const had = pressedEdges.has(action) || lastPressedAt.has(action);
      pressedEdges.delete(action);
      lastPressedAt.delete(action);
      return had;
    },
    activeDevice() {
      return lastDevice;
    },
    prompt(action, device = lastDevice) {
      const bindings = actions[action] ?? [];
      const deviceOf = (binding: string): GameInputDeviceKind => {
        if (/^(pad:|gamepad)/i.test(binding)) return "gamepad";
        if (/^touch/i.test(binding)) return "touch";
        if (/^pointer/i.test(binding)) return "pointer";
        return "keyboard";
      };
      const gamepadLabel = (binding: string): string => {
        const tail = binding.replace(/^pad:/i, "");
        const named: Record<string, string> = {
          GamepadA: "A", GamepadB: "B", GamepadX: "X", GamepadY: "Y",
          GamepadLB: "LB", GamepadRB: "RB", GamepadLT: "LT", GamepadRT: "RT",
          GamepadStart: "Start", GamepadBack: "Back"
        };
        if (named[binding]) return named[binding];
        const buttonMatch = /Button(\d+)$/.exec(binding);
        if (buttonMatch) return `Button ${buttonMatch[1]}`;
        return `pad-${tail.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
      };
      const pick = bindings.find((binding) => deviceOf(binding) === device);
      if (!pick) return undefined;
      if (device === "gamepad") return gamepadLabel(pick);
      if (device === "touch") {
        const label = pick.replace(/^touch:?/i, "");
        return label.length > 0 && !/^touch/i.test(pick) ? label : action.charAt(0).toUpperCase() + action.slice(1);
      }
      return pick;
    },
    touch: {
      press(binding) {
        activate(liveState);
        markDevice("touch");
        pressBinding(binding);
      },
      release(binding) {
        activate(liveState);
        releaseBinding(binding);
      },
      setAxis(name, value) {
        activate(liveState);
        markDevice("touch");
        axisValues.set(name, clamp(value, -1, 1));
      }
    },
    combo(sequence, windowMs = bufferMs * Math.max(1, sequence.length)) {
      if (sequence.length === 0) return false;
      const nowMs = time * 1000;
      const recent = actionPressHistory.filter((entry) => nowMs - entry.timeMs <= windowMs);
      let cursor = sequence.length - 1;
      for (let index = recent.length - 1; index >= 0 && cursor >= 0; index -= 1) {
        if (recent[index]?.action === sequence[cursor]) cursor -= 1;
      }
      return cursor < 0;
    },
    axis(name, negativeAction, positiveAction) {
      if (!negativeAction && !positiveAction && axisValues.has(name)) return axisValues.get(name) ?? 0;
      return resolveAxisRaw(name, negativeAction, positiveAction, latestSnapshot.pointer ?? pointer);
    },
    press(binding) {
      activate(liveState);
      pressBinding(binding);
    },
    release(binding) {
      activate(liveState);
      releaseBinding(binding);
    },
    setAction(action, held) {
      activate(liveState);
      if (held) {
        activeActionOverrides.add(action);
        pendingPressedActions.add(action);
        record("press", action, "action");
      } else {
        activeActionOverrides.delete(action);
        record("release", action, "action");
      }
    },
    recorded() {
      return replayEvents.map((event) => ({ ...event }));
    },
    recordedDeviceState() {
      if (!recordDeviceState) return undefined;
      return {
        schemaVersion: recordDeviceState,
        frames: recordedDeviceFrames.map(copyDeviceFrame)
      };
    },
    replay(events, dt = 0, deviceState) {
      if (!Number.isFinite(dt)) throw new RangeError("Game input replay dt must be finite.");
      const seconds = Math.max(0, dt);
      const normalized = normalizeReplayEvents(events);
      const samples = deviceState === undefined ? [] : normalizeDeviceRecording(deviceState).frames;
      const nextState = replayState(directReplayOwner);
      const eventExtension = directReplayEvents.length <= normalized.length && directReplayEvents.every((event, index) => {
        const next = normalized[index];
        return next !== undefined && event.frame === next.frame && event.time === next.time &&
          event.type === next.type && event.binding === next.binding && event.source === next.source;
      });
      const deviceExtension = directReplayDeviceFrames.length <= samples.length &&
        directReplayDeviceFrames.every((sample, index) => samples[index] !== undefined && sameDeviceFrame(sample, samples[index]!));
      const wasEmpty = directReplayEvents.length === 0 && directReplayDeviceFrames.length === 0;
      const extension = eventExtension && deviceExtension &&
        (directReplayHasDeviceState === (deviceState !== undefined) || wasEmpty);
      const isEmpty = normalized.length === 0 && samples.length === 0;
      const clearing = !extension && isEmpty;
      const restart = !clearing && (!extension || (directNeedsRestart && !isEmpty));
      const startFrame = restart ? 0 : state === nextState ? frame : nextState.frame;
      const startTime = restart ? 0 : state === nextState ? time : nextState.time;
      const lastFrame = Math.max(startFrame, normalized.at(-1)?.frame ?? startFrame, samples.at(-1)?.frame ?? startFrame);
      if (!Number.isSafeInteger(lastFrame + 1) ||
          !Number.isFinite((startTime + (lastFrame - startFrame + 1) * seconds) * 1000)) {
        throw new RangeError("Game input replay advance is too large.");
      }
      activate(nextState);
      if (clearing) {
        activeBindings.clear();
        activeActionOverrides.clear();
        pendingPressedBindings.clear();
        pendingPressedActions.clear();
        gamepadBindings.clear();
        latestGamepads = [];
        pointer = { active: false, x: 0, y: 0, dx: 0, dy: 0, buttons: [] };
        directReplayEvents = [];
        directReplayDeviceFrames = [];
        directReplayHasDeviceState = deviceState !== undefined;
        directNeedsRestart = true;
        return update(seconds);
      }
      if (restart) {
        replayStates.delete(directReplayOwner);
        activate(liveState);
        activate(replayState(directReplayOwner));
        directReplayEvents = [];
        directReplayDeviceFrames = [];
        directNeedsRestart = false;
      }
      let index = directReplayEvents.length;
      let deviceIndex = directReplayDeviceFrames.length;
      let result: GameInputSnapshot | undefined;
      // A zero-delta direct replay historically applies the supplied recording in
      // one input frame. Keep that public behavior without replaying an existing
      // prefix. The last unseen device sample is that batch's sampled state.
      if (seconds === 0 && (index < normalized.length || deviceIndex < samples.length)) {
        for (; index < normalized.length; index += 1) applyReplayEvent(normalized[index]!);
        if (deviceIndex < samples.length) applyDeviceFrame(samples[samples.length - 1]!);
        deviceIndex = samples.length;
        result = update(seconds);
      }
      while (index < normalized.length || deviceIndex < samples.length) {
        const nextFrame = Math.min(normalized[index]?.frame ?? Infinity, samples[deviceIndex]?.frame ?? Infinity);
        const eventFrame = Math.max(frame, nextFrame);
        const gap = eventFrame - frame;
        if (gap > 0) update(seconds, gap);
        while (index < normalized.length && normalized[index]!.frame <= eventFrame) {
          const event = normalized[index++]!;
          applyReplayEvent(event);
        }
        while (deviceIndex < samples.length && samples[deviceIndex]!.frame <= eventFrame) {
          applyDeviceFrame(samples[deviceIndex++]!);
        }
        result = update(seconds);
      }
      directReplayEvents = [...normalized];
      directReplayDeviceFrames = [...samples];
      directReplayHasDeviceState = deviceState !== undefined;
      if (isEmpty) directNeedsRestart = true;
      return result ?? update(seconds);
    },
    clearReplay() {
      replayEvents.length = 0;
      recordedDeviceFrames.length = 0;
    },
    dispose() {
      disposed = true;
      if (target?.removeEventListener) {
        target.removeEventListener("keydown", onKeyDown, KEY_LISTENER_OPTIONS);
        target.removeEventListener("keyup", onKeyUp, KEY_LISTENER_OPTIONS);
        target.removeEventListener("pointerdown", onPointerDown);
        target.removeEventListener("pointermove", onPointerMove);
        target.removeEventListener("pointerup", onPointerUp);
        target.removeEventListener("pointercancel", onPointerCancel);
        target.removeEventListener("touchstart", onTouchStart);
        target.removeEventListener("touchend", onTouchEnd);
        target.removeEventListener("touchcancel", onTouchEnd);
        target.removeEventListener("blur", releaseAllLiveInputs);
      }
      docTarget?.removeEventListener?.("visibilitychange", onVisibilityLost);
      activePointers.clear();
      primaryPointerId = null;
      activeTouches.clear();
      activate(liveState);
      activeBindings.clear();
      activeActionOverrides.clear();
      pendingPressedBindings.clear();
      pendingPressedActions.clear();
      previousHeld.clear();
      currentHeld.clear();
      pressedEdges.clear();
      releasedEdges.clear();
      gamepadBindings.clear();
      axisValues.clear();
      actionPressHistory.length = 0;
      lastPressedAt.clear();
      pointer = { ...pointer, active: false, dx: 0, dy: 0, buttons: [] };
      latestGamepads = [];
      latestSnapshot = toSnapshot(pointer, Object.fromEntries(Object.keys(axes).map((name) => [name, 0])));
      lastDevice = undefined;
      recordedDeviceFrames.length = 0;
      directReplayEvents = [];
      directReplayDeviceFrames = [];
      directReplayHasDeviceState = false;
      directNeedsRestart = false;
      replayStates = new WeakMap();
      gameInputReplayAccess.delete(controller);
    }
  };
  gameInputReplayAccess.set(controller, {
    step(owner, events, deviceFrame, dt, frames) {
      const nextState = replayState(owner);
      const nextTime = state === nextState ? time : nextState.time;
      const nextFrame = state === nextState ? frame : nextState.frame;
      if (!Number.isFinite((nextTime + dt * frames) * 1000) || !Number.isSafeInteger(nextFrame + frames)) {
        throw new RangeError("Game input replay advance is too large.");
      }
      activate(nextState);
      for (const event of events) applyReplayEvent(event);
      if (deviceFrame) applyDeviceFrame(deviceFrame);
      return update(dt, frames);
    },
    reset(owner) {
      const owned = replayStates.get(owner);
      replayStates.delete(owner);
      if (owned && state === owned) activate(liveState);
    }
  });
  return controller;
}

/** V-2/V-3/V-4: "bicycle" delegates to the V-1 slip-angle BicycleModel. */
function createBicycleArcadeVehicle(options: GameArcadeVehicleOptions): GameArcadeVehicle {
  const maxSpeed = Math.max(0.001, options.maxSpeed);
  const model: BicycleModel = createBicycleModel({
    maxSpeed,
    mass: options.mass,
    cgToFront: options.cgToFront,
    cgToRear: options.cgToRear,
    yawInertia: options.yawInertia,
    maxSteer: options.maxSteer,
    steerReferenceSpeed: options.steerReferenceSpeed,
    tyre: options.tyre,
    handbrakeRearGrip: options.handbrakeRearGrip,
    dragCoefficient: options.dragCoefficient,
    rollingResistance: options.rollingResistance,
    torqueCurve: options.torqueCurve,
    steerAssist: options.steerAssist
  });
  // Heading conventions differ: GameArcadeVehicle (and every racing kit,
  // surface query and chassis) moves along (cos h, sin h) on the (x, z) plane,
  // while BicycleModel moves along (sin h, cos h). The two are mirror images
  // (h_model = PI/2 - h), so heading, steer and every signed lateral/yaw
  // quantity cross this adapter mirrored. Passing headings straight through
  // drove the car at 90 degrees to its heading (sideways off the track).
  const toModelHeading = (heading: number): number => Math.PI / 2 - heading;
  const snapshot = (): GameArcadeVehicleState => {
    const s = model.snapshot();
    return {
      x: s.x,
      z: s.z,
      heading: toModelHeading(s.heading),
      speed: s.vLong,
      drift: Math.min(1, Math.abs(s.rearSlipAngle) / 0.12),
      lateralVelocity: -s.vLat,
      yawRate: -s.yawRate,
      slipAngle: -s.slipAngle,
      drifting: s.drifting,
      rpm: s.rpm,
      lateralG: -s.lateralG
    };
  };
  return {
    kind: "aura-game-arcade-vehicle",
    step(dt, input = {}) {
      model.step(clamp(dt, 0, 0.05), {
        steer: -clamp(input.steer ?? 0, -1, 1),
        throttle: input.throttle,
        brake: input.brake,
        handbrake: input.handbrake === true || input.drifting === true
      });
      return snapshot();
    },
    constrain(constraint) {
      model.setPoseState({
        x: constraint.x,
        z: constraint.z,
        heading: constraint.heading === undefined ? undefined : toModelHeading(constraint.heading)
      });
      const speedScale = Math.max(0, constraint.speedMultiplier ?? 1);
      model.scaleVelocity(speedScale * clamp(constraint.driftMultiplier ?? 1, 0.5, 1));
      return snapshot();
    },
    reset(next = {}) {
      model.reset({ x: next.x, z: next.z, heading: toModelHeading(next.heading ?? 0) });
      model.setVelocity(next.speed ?? 0);
      return snapshot();
    },
    snapshot
  };
}

export function createGameArcadeVehicle(options: GameArcadeVehicleOptions): GameArcadeVehicle {
  if (options.model === "bicycle") return createBicycleArcadeVehicle(options);
  const maxSpeed = Math.max(0.001, options.maxSpeed);
  const acceleration = options.acceleration ?? 16;
  const brakeStrength = options.brakeStrength ?? 24;
  const reverseSpeed = options.reverseSpeed ?? 4;
  const drag = options.drag ?? 2.4;
  const steerRate = options.steerRate ?? 2.7;
  const boostAcceleration = options.boostAcceleration ?? 9;
  let state: GameArcadeVehicleState = { x: 0, z: 0, heading: 0, speed: 0, drift: 0 };
  const snapshot = (): GameArcadeVehicleState => ({ ...state });

  return {
    kind: "aura-game-arcade-vehicle",
    step(dt, input = {}) {
      const seconds = clamp(dt, 0, 0.05);
      let speed = state.speed
        + clamp(input.throttle ?? 0, 0, 1) * acceleration * seconds
        - clamp(input.brake ?? 0, 0, 1) * brakeStrength * seconds;
      if (input.boost && state.drift > 0.18) speed += boostAcceleration * seconds;
      speed -= Math.sign(speed) * Math.min(Math.abs(speed), drag * seconds);
      speed = clamp(speed, -reverseSpeed, maxSpeed);
      const steer = clamp(input.steer ?? 0, -1, 1);
      const drift = clamp(
        state.drift + (input.drifting && Math.abs(steer) > 0.1 && speed > 2 ? seconds * 1.8 : -seconds * 1.2),
        0,
        1
      );
      const heading = state.heading
        + steer * steerRate * (0.28 + Math.min(1, Math.abs(speed) / maxSpeed))
        * (1 + drift * 0.55) * seconds * (speed < 0 ? -1 : 1);
      state = {
        x: state.x + Math.cos(heading) * speed * seconds,
        z: state.z + Math.sin(heading) * speed * seconds,
        heading,
        speed,
        drift
      };
      return snapshot();
    },
    constrain(constraint) {
      state = {
        ...state,
        x: constraint.x ?? state.x,
        z: constraint.z ?? state.z,
        heading: constraint.heading ?? state.heading,
        // Contact resolution may either dissipate speed (<1) or transfer momentum
        // into this vehicle (>1). Keep the result inside the vehicle's configured
        // forward/reverse limits instead of silently flattening every multiplier to 1.
        speed: clamp(state.speed * Math.max(0, constraint.speedMultiplier ?? 1), -reverseSpeed, maxSpeed),
        drift: state.drift * clamp(constraint.driftMultiplier ?? 1, 0, 1)
      };
      return snapshot();
    },
    reset(next = {}) {
      state = {
        x: next.x ?? 0,
        z: next.z ?? 0,
        heading: next.heading ?? 0,
        speed: next.speed ?? 0,
        drift: next.drift ?? 0
      };
      return snapshot();
    },
    snapshot
  };
}

export function createGameKinematicBody(options: GameKinematicBodyOptions = {}): GameKinematicBody {
  let position = vec3(options.position, [0, options.groundY ?? 0, 0]);
  let velocity = vec3(options.velocity, [0, 0, 0]);
  // P-1 (§6.9): accel-limited horizontal movement under A3D_QR_CAMERA.
  // `move` records the intent; updateBody integrates vx toward it.
  const accelOn = options.instantVelocity !== true && options.flags?.on("A3D_QR_CAMERA") === true;
  const groundAccel = options.groundAccel ?? 60;
  const groundDecel = options.groundDecel ?? 70;
  const turnAccel = options.turnAccel ?? 110;
  const airControl = options.airControl ?? 0.65;
  let targetVx: number | undefined;
  const size = vec3(options.size ?? kinematicSizeFromCollider(options.collider), [0.72, 1.7, 0.42]);
  const gravity = typeof options.gravity === "boolean" ? (options.gravity ? -18 : 0) : options.gravity ?? -18;
  const groundY = options.groundY ?? 0;
  const friction = options.friction ?? 10;
  const maxSpeed = options.maxSpeed ?? 5;
  const jumpVelocity = options.jumpVelocity ?? 7.5;
  const bounds = options.bounds ?? {};
  const definedMoves = new Map<string, GameCombatMove>();
  let grounded = position[1] <= groundY + 0.0001;
  let facing: 1 | -1 = 1;
  let elapsed = 0;
  const coyoteSeconds = Math.max(0, options.coyoteMs ?? 0) / 1000;
  const jumpBufferSeconds = Math.max(0, options.jumpBufferMs ?? 0) / 1000;
  let lastGroundedAt = grounded ? 0 : Number.NEGATIVE_INFINITY;
  let lastJumpRequestedAt = Number.NEGATIVE_INFINITY;
  let jumpConsumed = false;

  const snapshot = (): GameKinematicBodySnapshot => ({
    kind: "aura-game-kinematic-body",
    id: options.id,
    position,
    velocity,
    size,
    collider: options.collider,
    grounded,
    facing,
    coyoteAvailable: canUseGroundedJump(),
    jumpBuffered: hasBufferedJump()
  });
  const hasBufferedJump = () => elapsed - lastJumpRequestedAt <= jumpBufferSeconds;
  const canUseGroundedJump = () => !jumpConsumed && (grounded || elapsed - lastGroundedAt <= coyoteSeconds);
  const startJump = (nextVelocity: number): boolean => {
    if (!canUseGroundedJump()) return false;
    grounded = false;
    jumpConsumed = true;
    lastJumpRequestedAt = Number.NEGATIVE_INFINITY;
    velocity = [velocity[0], nextVelocity, velocity[2]];
    return true;
  };
  const clampPosition = () => {
    position = [
      clamp(position[0], bounds.minX ?? Number.NEGATIVE_INFINITY, bounds.maxX ?? Number.POSITIVE_INFINITY),
      clamp(position[1], bounds.minY ?? Number.NEGATIVE_INFINITY, bounds.maxY ?? Number.POSITIVE_INFINITY),
      clamp(position[2], bounds.minZ ?? Number.NEGATIVE_INFINITY, bounds.maxZ ?? Number.POSITIVE_INFINITY)
    ];
  };
  const dashBody = (direction: GameVec3, speed = maxSpeed * 1.8): void => {
    const normalized = normalizeVec3(direction);
    velocity = [normalized[0] * speed, velocity[1], normalized[2] * speed];
    if (Math.abs(normalized[0]) > 0.01) facing = normalized[0] >= 0 ? 1 : -1;
  };
  const applyBodyKnockback = (nextVelocity: GameVec3): void => {
    velocity = addVec3(velocity, nextVelocity);
    if (Math.abs(nextVelocity[0]) > 0.01) facing = nextVelocity[0] >= 0 ? -1 : 1;
    grounded = false;
  };
  const updateBody = (dt: number): GameKinematicBodySnapshot => {
    const seconds = Math.max(0, dt);
    elapsed += seconds;
    if (!grounded || velocity[1] > 0) velocity = [velocity[0], velocity[1] + gravity * seconds, velocity[2]];
    position = addVec3(position, scaleVec3(velocity, seconds));
    if (position[1] <= groundY) {
      position = [position[0], groundY, position[2]];
      velocity = [velocity[0], Math.max(0, velocity[1]), velocity[2]];
      grounded = true;
      lastGroundedAt = elapsed;
      jumpConsumed = false;
    } else {
      grounded = false;
    }
    if (accelOn && targetVx !== undefined) {
      const current = velocity[0];
      const reversing =
        Math.sign(targetVx) !== Math.sign(current) && Math.abs(current) > 0.01 && Math.abs(targetVx) > 0.01;
      const rate = !grounded
        ? groundAccel * airControl
        : reversing
          ? turnAccel
          : Math.abs(targetVx) > Math.abs(current)
            ? groundAccel
            : groundDecel;
      const dv = clamp(targetVx - current, -rate * seconds, rate * seconds);
      velocity = [current + dv, velocity[1], velocity[2]];
    } else if (grounded && friction > 0) {
      const damping = Math.max(0, 1 - friction * seconds);
      velocity = [velocity[0] * damping, velocity[1], velocity[2] * damping];
    }
    clampPosition();
    return snapshot();
  };
  return {
    id: options.id,
    get position() {
      return position;
    },
    set position(next) {
      position = vec3(next, position);
      grounded = position[1] <= groundY + 0.0001;
      if (grounded) {
        lastGroundedAt = elapsed;
        jumpConsumed = false;
      }
    },
    get velocity() {
      return velocity;
    },
    set velocity(next) {
      velocity = vec3(next, velocity);
    },
    size,
    collider: options.collider,
    get grounded() {
      return grounded;
    },
    get facing() {
      return facing;
    },
    move(axisOrCommand, speedOrDt) {
      if (typeof axisOrCommand === "number") {
        const next = clamp(axisOrCommand, -1, 1);
        const target = next * (speedOrDt ?? maxSpeed);
        if (accelOn) {
          targetVx = target;
        } else {
          velocity = [target, velocity[1], velocity[2]];
        }
        if (Math.abs(next) > 0.01) facing = next >= 0 ? 1 : -1;
        return undefined;
      }
      const command = axisOrCommand;
      const horizontal =
        command.axis !== undefined
          ? clamp(command.axis, -1, 1) * (command.speed ?? maxSpeed)
          : command.x !== undefined
            ? clamp(command.x, -maxSpeed, maxSpeed)
            : velocity[0];
      if (accelOn) {
        targetVx = horizontal;
        velocity = [
          velocity[0],
          command.y !== undefined ? command.y : velocity[1],
          command.z !== undefined ? clamp(command.z, -maxSpeed, maxSpeed) : velocity[2]
        ];
      } else {
        velocity = [
          horizontal,
          command.y !== undefined ? command.y : velocity[1],
          command.z !== undefined ? clamp(command.z, -maxSpeed, maxSpeed) : velocity[2]
        ];
      }
      if (Math.abs(horizontal) > 0.01) facing = horizontal >= 0 ? 1 : -1;
      if (command.jump) {
        lastJumpRequestedAt = elapsed;
        startJump(command.jumpVelocity ?? jumpVelocity);
      }
      if (command.dash) dashBody(typeof command.dash === "boolean" ? [facing, 0, 0] : command.dash, command.dashSpeed);
      if (command.knockback) {
        const knockback: GameVec3 =
          command.knockback.length === 2
            ? [command.knockback[0], command.knockback[1], 0]
            : command.knockback;
        applyBodyKnockback(knockback);
      }
      return speedOrDt !== undefined ? updateBody(speedOrDt) : snapshot();
    },
    jump(nextVelocity = jumpVelocity) {
      return startJump(nextVelocity);
    },
    requestJump() {
      lastJumpRequestedAt = elapsed;
    },
    canJump() {
      return canUseGroundedJump();
    },
    consumeJump(nextVelocity = jumpVelocity) {
      if (!hasBufferedJump()) return false;
      return startJump(nextVelocity);
    },
    dash(direction, speed = maxSpeed * 1.8) {
      dashBody(direction, speed);
    },
    applyKnockback(nextVelocity) {
      applyBodyKnockback(nextVelocity);
    },
    defineMove(id, move) {
      const nextMove: GameCombatMove = { ...move, id: move.id ?? id };
      definedMoves.set(id, nextMove);
      return nextMove;
    },
    attack(moveId) {
      return definedMoves.get(moveId);
    },
    moves() {
      return [...definedMoves.values()];
    },
    update: updateBody,
    snapToGround(nextGroundY = groundY) {
      position = [position[0], nextGroundY, position[2]];
      velocity = [velocity[0], Math.max(0, velocity[1]), velocity[2]];
      grounded = true;
      lastGroundedAt = elapsed;
      jumpConsumed = false;
    },
    bounds() {
      return aabb(position, size);
    },
    snapshot
  };
}

/** @internal Bind a collision world to one entry's physics access. */
export function createGameCollisionWorldWithPhysicsWorldAccess(
  access: PhysicsWorldAccess,
  descriptor: PhysicsWorldDescriptor = {}
): GameCollisionWorld {
  return createGameCollisionWorldWithConstructor(access.requireReady(), descriptor);
}

function createGameCollisionWorldWithConstructor(
  World: PhysicsWorldConstructor,
  descriptor: PhysicsWorldDescriptor
): GameCollisionWorld {
  let world = new World(descriptor);
  const handlesById = new Map<string, GameCollisionBodyHandle>();
  const handlesByBodyId = new Map<number, GameCollisionBodyHandle>();
  const handlesByColliderId = new Map<number, GameCollisionBodyHandle>();
  let lastEvents: readonly GameCollisionEvent[] = [];

  const register = (handle: GameCollisionBodyHandle): GameCollisionBodyHandle => {
    handlesById.set(handle.id, handle);
    handlesByBodyId.set(handle.body.id, handle);
    handlesByColliderId.set(handle.collider.id, handle);
    return handle;
  };

  const createHandle = (id: string, tags: readonly string[], body: RigidBody, collider: Collider): GameCollisionBodyHandle => {
    const assertActive = (): void => {
      if (handlesById.get(id) !== handle) throw new Error(`game.collisionWorld body '${id}' has been removed.`);
    };
    const snapshot = (): GameCollisionBodySnapshot => {
      assertActive();
      return {
        id,
        bodyId: body.id,
        colliderId: collider.id,
        type: body.type,
        position: toGameVec3(body.position),
        velocity: toGameVec3(body.velocity),
        shape: collider.shape,
        sensor: collider.sensor,
        tags,
        layer: collider.filter.layer,
        mask: collider.filter.mask
      };
    };
    const handle: GameCollisionBodyHandle = {
      kind: "aura-game-collision-body",
      id,
      body,
      collider,
      tags,
      get position() {
        assertActive();
        return toGameVec3(body.position);
      },
      get velocity() {
        assertActive();
        return toGameVec3(body.velocity);
      },
      setPosition(position) {
        assertActive();
        body.setPosition(vec3(position, body.position));
        return snapshot();
      },
      setVelocity(velocity) {
        assertActive();
        body.setVelocity(vec3(velocity, body.velocity));
        return snapshot();
      },
      setRotation(rotation) {
        assertActive();
        body.setRotation(rotation);
        return snapshot();
      },
      translate(delta) {
        assertActive();
        body.setPosition(addVec3(body.position, vec3(delta, [0, 0, 0])));
        return snapshot();
      },
      snapshot
    };
    return handle;
  };

  const add = (options: GameCollisionBodyOptions): GameCollisionBodyHandle => {
    const id = options.id.trim();
    if (!id) {
      throw new Error("game.collisionWorld body id must be a non-empty string.");
    }
    if (handlesById.has(id)) {
      throw new Error(`game.collisionWorld already has a body named '${id}'.`);
    }
    const body = world.createRigidBody({
      ...options.rigidBody,
      type: options.type ?? "dynamic",
      position: vec3(options.position, [0, 0, 0]),
      velocity: vec3(options.velocity, [0, 0, 0])
    });
    let collider: Collider;
    try {
      collider = world.createCollider(body, {
        shape: options.shape ?? PhysicsShapeFactory.box(0.5, 0.5, 0.5),
        sensor: options.sensor ?? false,
        filter: {
          layer: options.layer ?? 1,
          mask: options.mask ?? 0xffffffff
        },
        material: options.material
      });
    } catch (error) {
      world.removeRigidBody(body.id);
      throw error;
    }
    return register(createHandle(id, [...(options.tags ?? [])], body, collider));
  };

  const requireBody = (id: string): GameCollisionBodyHandle => {
    const handle = handlesById.get(id);
    if (!handle) {
      throw new Error(`game.collisionWorld missing body '${id}'.`);
    }
    return handle;
  };

  const mapContact = (contact: Contact, type?: CollisionEvent["type"]): GameCollisionContact | undefined => {
    const a = handlesByColliderId.get(contact.colliderA);
    const b = handlesByColliderId.get(contact.colliderB);
    if (!a || !b) {
      return undefined;
    }
    return {
      kind: "aura-game-collision-contact",
      pairKey: gameCollisionPairKey(contact.colliderA, contact.colliderB),
      type,
      a: gameCollisionParticipant(a),
      b: gameCollisionParticipant(b),
      normal: toGameVec3(contact.normal),
      penetration: contact.penetration,
      sensor: contact.sensor,
      contact
    };
  };

  const mapEvent = (event: CollisionEvent): GameCollisionEvent | undefined => {
    const contact = mapContact(event.contact, event.type);
    if (!contact) {
      return undefined;
    }
    return {
      ...contact,
      type: event.type
    };
  };

  const currentContacts = (filter: GameCollisionQueryFilter = {}): readonly GameCollisionContact[] => {
    const contacts: GameCollisionContact[] = [];
    for (const contact of world.snapshot().contacts) {
      const mapped = mapContact(contact);
      if (mapped && gameCollisionContactMatchesFilter(mapped, filter)) {
        contacts.push(mapped);
      }
    }
    return contacts;
  };

  return {
    kind: "aura-game-collision-world",
    add,
    addBox(id, halfExtents, options = {}) {
      return add({
        ...options,
        id,
        shape: PhysicsShapeFactory.box(halfExtents[0], halfExtents[1], halfExtents[2])
      });
    },
    addSphere(id, radius, options = {}) {
      return add({
        ...options,
        id,
        shape: PhysicsShapeFactory.sphere(radius)
      });
    },
    addCapsule(id, radius, halfHeight, options = {}) {
      return add({
        ...options,
        id,
        shape: PhysicsShapeFactory.capsule(radius, halfHeight)
      });
    },
    get(id) {
      return handlesById.get(id);
    },
    require: requireBody,
    remove(id) {
      const handle = handlesById.get(id);
      if (!handle) {
        return false;
      }
      handlesById.delete(id);
      handlesByBodyId.delete(handle.body.id);
      handlesByColliderId.delete(handle.collider.id);
      world.removeRigidBody(handle.body.id);
      return true;
    },
    clear() {
      const next = new World(descriptor);
      const previous = world;
      world = next;
      handlesById.clear();
      handlesByBodyId.clear();
      handlesByColliderId.clear();
      lastEvents = [];
      previous.dispose();
    },
    step(dt) {
      const events = dt === undefined ? world.step() : world.step(dt);
      lastEvents = events.map(mapEvent).filter(isDefined);
      return lastEvents;
    },
    events(filter = {}) {
      return lastEvents.filter((event) => gameCollisionContactMatchesFilter(event, filter));
    },
    overlaps: currentContacts,
    sweep(id, direction, distance, options = {}) {
      const source = requireBody(id);
      if (!Number.isFinite(distance) || distance <= 0) {
        throw new Error("game.collisionWorld.sweep distance must be a finite positive number.");
      }
      const castRadius = options.radius ?? gameCollisionSweepRadius(source.collider.shape);
      const hits = world.sphereCastAll(source.body.position, castRadius, direction, {
        maxDistance: distance,
        mask: options.mask ?? source.collider.filter.mask,
        includeSensors: options.includeSensors ?? true,
        includeBackfaces: options.includeBackfaces
      });
      const sourceParticipant = gameCollisionParticipant(source);
      const mapped: GameCollisionSweepHit[] = [];
      for (const hit of hits) {
        if (options.includeSelf !== true && hit.colliderId === source.collider.id) {
          continue;
        }
        const target = handlesByColliderId.get(hit.colliderId);
        if (!target || !gameCollisionParticipantMatchesFilter(target, options)) {
          continue;
        }
        mapped.push({
          kind: "aura-game-collision-sweep-hit",
          source: sourceParticipant,
          target: gameCollisionParticipant(target),
          point: toGameVec3(hit.point),
          normal: toGameVec3(hit.normal),
          distance: hit.distance,
          castCenter: toGameVec3(hit.castCenter),
          castRadius: hit.castRadius,
          hit
        });
      }
      return mapped;
    },
    resolve(id, filter = {}) {
      const handle = requireBody(id);
      let position = handle.position;
      for (const contact of currentContacts({ ...filter, includeSensors: false })) {
        if (contact.contact.colliderA !== handle.collider.id && contact.contact.colliderB !== handle.collider.id) {
          continue;
        }
        const direction = contact.contact.colliderA === handle.collider.id ? -1 : 1;
        const correction = scaleVec3(contact.normal, direction * (contact.penetration + 0.0001));
        position = addVec3(position, correction);
      }
      handle.body.setPosition(position);
      return handle.snapshot();
    },
    snapshot() {
      const physicsSnapshot = world.snapshot();
      return {
        kind: "aura-game-collision-world",
        backend: physicsSnapshot.backend,
        bodies: Array.from(handlesById.values()).map((handle) => handle.snapshot()),
        contacts: currentContacts(),
        stats: physicsSnapshot.stats
      };
    }
  };
}

/** @internal Bind a planar collision world to one entry's physics access. */
export function createGamePlanarCollisionWorldWithPhysicsWorldAccess(
  access: PhysicsWorldAccess,
  descriptor: Omit<PhysicsWorldDescriptor, "gravity"> = {}
): GameCollisionWorld {
  return createGameCollisionWorldWithPhysicsWorldAccess(access, { ...descriptor, gravity: [0, 0, 0] });
}

export function createGameFighting2DRules(options: GameFighting2DRulesOptions = {}): GameFighting2DRules {
  return {
    kind: "aura-game-fighting-2d-rules",
    gravity: options.gravity ?? 24,
    roundSeconds: options.roundSeconds ?? 90,
    maxHealth: options.maxHealth ?? 100,
    maxGuard: options.maxGuard ?? 100,
    maxMeter: options.maxMeter ?? 100,
    stageBounds: options.stageBounds ?? { minX: -4.5, maxX: 4.5, minZ: -0.72, maxZ: 0.72 },
    fps: options.fps ?? 60,
    pushboxSeparation: options.pushboxSeparation ?? true
  };
}

export function createCombatWorld(options: GameCombatWorldOptions = {}): GameCombatWorld {
  const actors = new Map<string, MutableCombatActor>();
  const fighterBodies = new Map<string, GameKinematicBody>();
  const moves = new Map<string, Map<string, GameCombatMove>>();
  const activeAttacks: MutableAttack[] = [];
  const rules = options.rules ?? createGameFighting2DRules();
  const stageBounds = options.stageBounds ?? rules.stageBounds;
  let events: GameCombatEvent[] = [];
  let frame = 0;
  let time = 0;
  let roundLocked = false;

  const snapshot = (): GameCombatWorldSnapshot => ({
    kind: "aura-game-combat-world",
    frame,
    time,
    roundLocked,
    actors: [...actors.values()].map(actorSnapshot),
    activeAttacks: activeAttacks.map((attack) => {
      const activeFrames = moveActiveFrames(attack.move, rules.fps);
      const durationFrames = moveDurationFrames(attack.move, activeFrames, rules.fps);
      return {
        attackerId: attack.attackerId,
        moveId: attack.move.id,
        frame: attack.frame,
        activeFrames,
        durationFrames,
        active: attack.frame >= activeFrames[0] && attack.frame <= activeFrames[1],
        hitboxes: moveHitboxes(attack.move),
        hitTargets: [...attack.hitTargets].sort()
      };
    }),
    events: [...events]
  });
  const controller: GameCombatWorld = {
    addActor(actor) {
      const normalized = normalizeActor(actor);
      actors.set(actor.id, {
        ...normalized,
        health: actor.health ?? rules.maxHealth,
        guard: actor.guard ?? rules.maxGuard,
        meter: actor.meter ?? 0
      });
    },
    setActor(id, patch) {
      const actor = actors.get(id);
      if (!actor) {
        actors.set(id, normalizeActor({ id, ...patch }));
        return;
      }
      const stun = actor.stun;
      const recovery = actor.recovery;
      const knockedOut = actor.knockedOut || patch.knockedOut === true;
      Object.assign(actor, normalizeActor({ ...actorSnapshot(actor), ...patch, id }));
      actor.stun = stun;
      actor.recovery = recovery;
      actor.knockedOut = knockedOut || actor.health <= 0;
      if (actor.knockedOut) actor.guarding = false;
    },
    removeActor(id) {
      actors.delete(id);
      fighterBodies.delete(id);
      moves.delete(id);
    },
    defineMove(actorId, move) {
      const actorMoves = moves.get(actorId) ?? new Map<string, GameCombatMove>();
      actorMoves.set(move.id, normalizeCombatMove(move));
      moves.set(actorId, actorMoves);
    },
    attack(attackerId, move) {
      const resolvedMove = typeof move === "string" ? moves.get(attackerId)?.get(move) ?? fighterBodies.get(attackerId)?.attack(move) : move;
      if (resolvedMove) this.beginAttack(attackerId, resolvedMove);
    },
    beginAttack(attackerId, move) {
      const attacker = actors.get(attackerId);
      if (roundLocked || !attacker || attacker.knockedOut) return;
      activeAttacks.push({ attackerId, move: normalizeCombatMove(move), frame: 0, hitTargets: new Set<string>() });
    },
    update(dt) {
      frame += 1;
      time += Math.max(0, dt);
      events = [];
      syncActorsFromBodies(fighterBodies, actors);
      if (roundLocked) {
        syncBodiesFromActors(fighterBodies, actors);
        return snapshot();
      }
      for (const actor of actors.values()) {
        if (actor.knockedOut) continue;
        actor.stun = Math.max(0, actor.stun - 1);
        actor.recovery = Math.max(0, actor.recovery - 1);
      }
      if (rules.pushboxSeparation) resolvePushboxSeparation(actors, stageBounds, frame, time, events);
      for (let index = activeAttacks.length - 1; index >= 0; index -= 1) {
        const attack = activeAttacks[index];
        attack.frame += 1;
        const attacker = actors.get(attack.attackerId);
        if (!attacker) {
          activeAttacks.splice(index, 1);
          continue;
        }
        const [activeStart, activeEnd] = moveActiveFrames(attack.move, rules.fps);
        if (attack.frame >= activeStart && attack.frame <= activeEnd) {
          if (resolveAttack(attacker, attack, actors, stageBounds, frame, time, events)) {
            roundLocked = true;
            activeAttacks.length = 0;
            break;
          }
        }
        if (attack.frame >= moveDurationFrames(attack.move, [activeStart, activeEnd], rules.fps)) {
          if (attack.hitTargets.size === 0) {
            events.push({
              type: "whiff",
              frame,
              time,
              attackerId: attacker.id,
              moveId: attack.move.id,
              position: attacker.position
            });
          }
          activeAttacks.splice(index, 1);
        }
      }
      syncBodiesFromActors(fighterBodies, actors);
      return snapshot();
    },
    step(dt) {
      return this.update(dt).events;
    },
    events() {
      return [...events];
    },
    consumeEvents() {
      const consumed = [...events];
      events = [];
      return consumed;
    },
    snapshot,
    reset(nextActors) {
      activeAttacks.length = 0;
      events = [];
      frame = 0;
      time = 0;
      roundLocked = false;
      if (nextActors) {
        actors.clear();
        fighterBodies.clear();
        moves.clear();
        for (const actor of nextActors) this.addActor(actor);
      } else {
        for (const actor of actors.values()) {
          actor.health = rules.maxHealth;
          actor.guard = rules.maxGuard;
          actor.meter = 0;
          actor.guarding = false;
          actor.stun = 0;
          actor.recovery = 0;
          actor.knockedOut = false;
        }
      }
      events = [
        {
          type: "round-reset",
          frame,
          time,
          attackerId: "system",
          position: [0, 0, 0]
        }
      ];
      return snapshot();
    },
    clear() {
      actors.clear();
      activeAttacks.length = 0;
      events = [];
      frame = 0;
      time = 0;
      roundLocked = false;
    }
  };
  for (const [index, fighter] of (options.fighters ?? []).entries()) {
    if (isGameKinematicBody(fighter)) {
      const id = fighter.id ?? `fighter-${index + 1}`;
      fighterBodies.set(id, fighter);
      controller.addActor({ id, position: fighter.position, facing: fighter.facing });
      for (const move of fighter.moves()) controller.defineMove(id, move);
    } else {
      controller.addActor(fighter);
    }
  }
  return controller;
}

export function createGameCameraDirector(options: GameCameraDirectorOptions = {}): GameCameraDirector {
  // R-12: flag-on returns a real camera-controller director (rigs.fighting +
  // shake layer); it structurally implements GameCameraDirector and adds
  // `bind(app)` for presenting through `app.camera.setPose`.
  if (options.legacySpec !== true && options.flags?.on("A3D_QR_CAMERA") === true) {
    return createQrGameCameraDirector(options);
  }
  const baseFov = options.baseFov ?? 42;
  const baseDistance = options.distance ?? 6.2;
  const targetY = options.targetY ?? 0.95;
  const minZoom = options.minZoom ?? 0.86;
  const maxZoom = options.maxZoom ?? 1.24;
  const reducedMotion = options.reducedMotion ?? false;
  const mode = options.mode ?? "side-fighter";
  const stageBounds = options.stageBounds ?? options.bounds;
  const impactShake = options.impactShake ?? true;
  let state: GameCameraSnapshot = {
    kind: "aura-game-camera-director",
    position: [0, 1.35, baseDistance],
    target: [0, targetY, 0],
    fov: baseFov,
    zoom: 1,
    shake: 0,
    reducedMotion,
    mode,
    targetIds: options.targetIds
  };
  let shakeRemaining = 0;
  let shakeIntensity = 0;
  let specialRemaining = 0;
  let specialTarget: GameVec3 | undefined;
  return {
    update(dt, targets) {
      const seconds = Math.max(0, dt);
      shakeRemaining = Math.max(0, shakeRemaining - seconds);
      specialRemaining = Math.max(0, specialRemaining - seconds);
      const positions = targets.length ? targets.map((target) => target.position) : [state.target];
      const minX = Math.min(...positions.map((position) => position[0]));
      const maxX = Math.max(...positions.map((position) => position[0]));
      const centerX = clamp((minX + maxX) / 2, stageBounds?.minX ?? -100, stageBounds?.maxX ?? 100);
      const distance = Math.max(1, maxX - minX);
      const zoom = clamp(1 + (distance - 2.2) * 0.08, minZoom, maxZoom);
      const focus = specialRemaining > 0 && specialTarget ? specialTarget : [centerX, targetY, 0] as const;
      const shake = reducedMotion ? 0 : shakeRemaining > 0 ? shakeIntensity * (shakeRemaining / Math.max(0.001, shakeRemaining + seconds)) : 0;
      state = {
        kind: "aura-game-camera-director",
        target: focus,
        position: [focus[0] + shake * 0.04, focus[1] + 0.42 + shake * 0.02, baseDistance * zoom],
        fov: baseFov / zoom,
        zoom,
        shake,
        reducedMotion,
        mode,
        targetIds: options.targetIds ?? targets.map((target) => target.id).filter((id): id is string => Boolean(id))
      };
      return state;
    },
    impact(intensity = 1, duration = 0.16) {
      if (reducedMotion || !impactShake) return;
      shakeIntensity = Math.max(shakeIntensity, intensity);
      shakeRemaining = Math.max(shakeRemaining, duration);
    },
    special(target, duration = 0.8) {
      specialTarget = target;
      specialRemaining = duration;
    },
    snapshot() {
      return state;
    }
  };
}

export { createGameEffects } from "./vfx/gameEffects.js";

export function applyGameCombatEventsToRuntime(
  events: readonly GameCombatEvent[],
  options: GameCombatEventRuntimeBridgeOptions = {}
): GameCombatEventRuntimeBridgeResult {
  const effectIds: string[] = [];
  let cameraImpacts = 0;
  const forwardHitStop = (event: GameCombatEvent): void => {
    if (options.autoHitStop === false || !options.time || !event.hitStop || event.hitStop <= 0) return;
    options.time.hitStop(event.hitStop, {
      scope: event.targetId ? [event.attackerId, event.targetId] : [event.attackerId]
    });
  };
  for (const event of events) {
    if (event.type === "hit") {
      const effect = options.effects?.hitSpark(event.position, { ownerId: event.attackerId });
      if (effect) effectIds.push(effect.id);
      forwardHitStop(event);
      options.camera?.impact(1.1);
      if (options.camera) cameraImpacts += 1;
    } else if (event.type === "blocked") {
      forwardHitStop(event);
      const effect = options.effects?.blockSpark(event.position, { ownerId: event.attackerId });
      if (effect) effectIds.push(effect.id);
      options.camera?.impact(0.55);
      if (options.camera) cameraImpacts += 1;
    } else if (event.type === "push") {
      const effect = options.effects?.groundDust(event.position, { ownerId: event.attackerId, intensity: 0.45, duration: 0.14 });
      if (effect) effectIds.push(effect.id);
    }
  }
  const hud =
    options.hudBindings && options.combat
      ? createGameHudSnapshot({
        bindings: options.hudBindings,
        combat: options.combat,
        events,
        round: options.round,
        rules: options.rules,
        input: options.input,
        runtime: options.runtime,
        debug: options.debug,
        appState: options.appState
      })
      : undefined;
  return {
    kind: "aura-game-combat-event-runtime-bridge",
    events: [...events],
    effectIds,
    cameraImpacts,
    hud
  };
}

export function createGameBoxCollider(options: GameBoxColliderOptions = {}): GameBoxCollider {
  const size = size3(options.size, [
    options.width ?? 1,
    options.height ?? 1,
    options.depth ?? (options.dimension === 2 ? 0 : 1)
  ]);
  return {
    ...colliderBase(options, size[2] === 0 ? 2 : 3),
    kind: "box",
    size
  };
}

export function createGameSphereCollider(options: GameSphereColliderOptions = {}): GameSphereCollider {
  const radius = Math.max(0, options.radius ?? 0.5);
  return {
    ...colliderBase(options, options.dimension ?? 3),
    kind: "sphere",
    radius
  };
}

export function createGameCapsuleCollider(options: GameCapsuleColliderOptions = {}): GameCapsuleCollider {
  return {
    ...colliderBase(options, options.dimension ?? 3),
    kind: "capsule",
    radius: Math.max(0, options.radius ?? 0.35),
    height: Math.max(0, options.height ?? 1.7),
    axis: options.axis ?? "y"
  };
}

export function createGameRectCollider(options: GameRectColliderOptions = {}): GameRectCollider {
  return {
    ...colliderBase(options, 2),
    kind: "rect",
    size: vec2(options.size, [options.width ?? 1, options.height ?? 1]),
    plane: options.plane ?? "xy"
  };
}

export const gameColliders = {
  box: createGameBoxCollider,
  sphere: createGameSphereCollider,
  capsule: createGameCapsuleCollider,
  rect: createGameRectCollider
} as const;

export function createGameCollisionBox(options: GameCollisionBoxFactoryOptions = {}, tag = "hitbox"): GameCollisionBox {
  const size = size3(options.size, [options.width ?? 1, options.height ?? 1, options.depth ?? 0.5]);
  return {
    id: options.id,
    offset: vec3Flexible(options.offset, [0, 0, 0]),
    center: options.center ? vec3Flexible(options.center, [0, 0, 0]) : undefined,
    size,
    tags: [...(options.tags ?? []), tag]
  };
}

export function createGameHitboxRect(options: GameCollisionBoxFactoryOptions = {}): GameCollisionBox {
  return createGameCollisionBox(options, "hitbox");
}

export function createGameHurtboxRect(options: GameCollisionBoxFactoryOptions = {}): GameCollisionBox {
  return createGameCollisionBox(options, "hurtbox");
}

export function createGameGuardboxRect(options: GameCollisionBoxFactoryOptions = {}): GameCollisionBox {
  return createGameCollisionBox(options, "guardbox");
}

export function createGamePushboxRect(options: GameCollisionBoxFactoryOptions = {}): GameCollisionBox {
  return createGameCollisionBox(options, "pushbox");
}

export const gameHitboxes = {
  rect: createGameHitboxRect,
  box: createGameHitboxRect
} as const;

export const gameHurtboxes = {
  rect: createGameHurtboxRect,
  box: createGameHurtboxRect
} as const;

export const gameGuardboxes = {
  rect: createGameGuardboxRect,
  box: createGameGuardboxRect
} as const;

export const gamePushboxes = {
  rect: createGamePushboxRect,
  box: createGamePushboxRect
} as const;

export const gameTriggerVolumes = {
  box: (options: GameBoxColliderOptions = {}): GameBoxCollider => createGameBoxCollider({ ...options, sensor: true, tags: [...(options.tags ?? []), "trigger"] }),
  sphere: (options: GameSphereColliderOptions = {}): GameSphereCollider => createGameSphereCollider({ ...options, sensor: true, tags: [...(options.tags ?? []), "trigger"] }),
  capsule: (options: GameCapsuleColliderOptions = {}): GameCapsuleCollider => createGameCapsuleCollider({ ...options, sensor: true, tags: [...(options.tags ?? []), "trigger"] }),
  rect: (options: GameRectColliderOptions = {}): GameRectCollider => createGameRectCollider({ ...options, sensor: true, tags: [...(options.tags ?? []), "trigger"] })
} as const;

export const gameEffectPresets = {
  hitSpark: (options: GameEffectOptions = {}): GameEffectPreset => ({ kind: "hit-spark", options }),
  blockSpark: (options: GameEffectOptions = {}): GameEffectPreset => ({ kind: "block-spark", options }),
  groundDust: (options: GameEffectOptions = {}): GameEffectPreset => ({ kind: "ground-dust", options }),
  dashTrail: (options: GameEffectOptions = {}): GameEffectPreset => ({ kind: "dash-trail", options }),
  slashTrail: (options: GameEffectOptions = {}): GameEffectPreset => ({ kind: "slash-trail", options }),
  shockwave: (options: GameEffectOptions = {}): GameEffectPreset => ({ kind: "shockwave", options }),
  auraBurst: (options: GameEffectOptions = {}): GameEffectPreset => ({ kind: "aura-burst", options }),
  superBurst: (options: GameEffectOptions = {}): GameEffectPreset => ({ kind: "super-flash", options })
} as const;

export function gameColliderAabb(collider: GameCollider): GameAabb {
  if (collider.kind === "box") return aabb(collider.center, collider.size);
  if (collider.kind === "sphere") {
    const diameter = collider.radius * 2;
    return aabb(collider.center, [diameter, diameter, collider.dimension === 2 ? 0 : diameter]);
  }
  if (collider.kind === "capsule") {
    const diameter = collider.radius * 2;
    const size: GameVec3 =
      collider.axis === "x"
        ? [collider.height, diameter, collider.dimension === 2 ? 0 : diameter]
        : collider.axis === "z"
          ? [diameter, diameter, collider.height]
          : [diameter, collider.height, collider.dimension === 2 ? 0 : diameter];
    return aabb(collider.center, size);
  }
  const size: GameVec3 =
    collider.plane === "xz"
      ? [collider.size[0], 0, collider.size[1]]
      : collider.plane === "yz"
        ? [0, collider.size[0], collider.size[1]]
        : [collider.size[0], collider.size[1], 0];
  return aabb(collider.center, size);
}

export function createGameColliderDebugGeometry(
  colliders: readonly GameCollider[],
  options: GameDebugGeometryOptions = {}
): readonly GameDebugGeometryNode[] {
  return colliders.map((collider, index) => debugGeometryFromCollider(collider, options, index));
}

export function createGameHitboxDebugGeometry(
  hitboxes: readonly GameCollisionBox[],
  options: GameDebugGeometryOptions = {}
): readonly GameDebugGeometryNode[] {
  const origin = vec3(options.origin, [0, 0, 0]);
  const facing = options.facing ?? 1;
  const mirrorX = options.mirrorX ?? true;
  return hitboxes.map((hitbox, index) => {
    const offset = vec3(hitbox.offset ?? hitbox.center, [0, 0, 0]);
    const center = addVec3(origin, [offset[0] * (mirrorX ? facing : 1), offset[1], offset[2]]);
    return debugGeometryFromCollider(
      createGameBoxCollider({
        id: hitbox.id,
        center,
        size: hitbox.size,
        tags: hitbox.tags,
        dimension: hitbox.size[2] === 0 ? 2 : 3
      }),
      { color: "#ff5c8a", source: "hitbox", ...options },
      index
    );
  });
}

export function createGameCombatDebugGeometry(
  snapshot: GameCombatWorldSnapshot,
  options: GameDebugGeometryOptions = {}
): readonly GameDebugGeometryNode[] {
  const nodes: GameDebugGeometryNode[] = [];
  for (const actor of snapshot.actors) {
    nodes.push(
      ...createGameHitboxDebugGeometry(actor.hurtboxes, {
        color: "#47d16c",
        source: `${actor.id}:hurtbox`,
        origin: actor.position,
        facing: actor.facing,
        ...options
      })
    );
    nodes.push(
      ...createGameHitboxDebugGeometry(actor.guardboxes, {
        color: "#5cc8ff",
        source: `${actor.id}:guardbox`,
        origin: actor.position,
        facing: actor.facing,
        ...options
      })
    );
    nodes.push(
      ...createGameHitboxDebugGeometry(actor.pushboxes, {
        color: "#ffd166",
        source: `${actor.id}:pushbox`,
        origin: actor.position,
        facing: actor.facing,
        ...options
      })
    );
  }
  for (const attack of snapshot.activeAttacks) {
    const actor = snapshot.actors.find((candidate) => candidate.id === attack.attackerId);
    if (!actor) continue;
    const source = `${attack.attackerId}:${attack.moveId}:${attack.active ? "active-hitbox" : "inactive-hitbox"}`;
    const activeTags = [
      "attack-hitbox",
      attack.active ? "active-frame" : "inactive-frame",
      `move:${attack.moveId}`,
      `frame:${attack.frame}`,
      `active:${attack.activeFrames[0]}-${attack.activeFrames[1]}`
    ];
    nodes.push(
      ...createGameHitboxDebugGeometry(attack.hitboxes, {
        color: attack.active ? "#ff5c8a" : "#7c2d12",
        source,
        origin: actor.position,
        facing: actor.facing,
        ...options
      }).map((node) => ({
        ...node,
        tags: [...node.tags, ...activeTags]
      }))
    );
  }
  snapshot.events.forEach((event, index) => {
    nodes.push(
      debugGeometryFromCollider(
        createGameSphereCollider({
          id: `contact:${event.frame}:${event.attackerId}:${event.targetId ?? "none"}:${index}`,
          center: event.position,
          radius: event.type === "hit" || event.type === "blocked" ? 0.075 : 0.045,
          tags: ["contact-point", `event:${event.type}`, `attacker:${event.attackerId}`, event.targetId ? `target:${event.targetId}` : "target:none"]
        }),
        {
          color: event.type === "blocked" ? "#5cc8ff" : event.type === "hit" ? "#ffffff" : "#ffd166",
          opacity: 0.82,
          wireframe: false,
          source: `contact:${event.type}`,
          ...options
        },
        index
      )
    );
  });
  return nodes;
}

export function createGameDebugOverlayData(options: GameDebugOverlayOptions = {}): GameDebugOverlayData {
  const inputSnapshot =
    options.input && "kind" in options.input && options.input.kind === "aura-game-input-snapshot"
      ? options.input
      : options.input && "snapshot" in options.input
        ? options.input.snapshot()
        : undefined;
  const bodySnapshots = options.bodySnapshots ?? options.bodies?.map((body) => body.snapshot()) ?? [];
  const combatSnapshot =
    options.combat && "kind" in options.combat && options.combat.kind === "aura-game-combat-world"
      ? options.combat
      : options.combat && "snapshot" in options.combat
        ? options.combat.snapshot()
        : undefined;
  const effectsSnapshot =
    options.effects && "kind" in options.effects && options.effects.kind === "aura-game-effects"
      ? options.effects
      : options.effects && "snapshot" in options.effects
        ? options.effects.snapshot()
        : undefined;
  const cameraSnapshot =
    options.camera && "kind" in options.camera && options.camera.kind === "aura-game-camera-director"
      ? options.camera
      : options.camera && "snapshot" in options.camera
        ? options.camera.snapshot()
        : undefined;
  const sections: GameDebugOverlaySection[] = [];
  if (options.runtime) {
    sections.push({
      id: "runtime",
      title: "Runtime",
      metrics: [
        { id: "frame", label: "Frame", value: options.runtime.frame },
        { id: "time", label: "Time", value: round(options.runtime.time, 3) },
        { id: "paused", label: "Paused", value: options.runtime.paused ?? false }
      ]
    });
  }
  if (inputSnapshot) {
    sections.push({
      id: "input",
      title: "Input",
      metrics: [
        { id: "inputFrame", label: "Input frame", value: inputSnapshot.frame },
        { id: "bindings", label: "Active bindings", value: inputSnapshot.activeBindings.join(", ") || "none" },
        { id: "actions", label: "Held actions", value: Object.entries(inputSnapshot.actions).filter(([, state]) => state.held).map(([action]) => action).join(", ") || "none" }
      ]
    });
  }
  if (bodySnapshots.length) {
    sections.push({
      id: "physics",
      title: "Physics",
      metrics: [
        { id: "bodies", label: "Bodies", value: bodySnapshots.length },
        { id: "grounded", label: "Grounded", value: bodySnapshots.filter((body) => body.grounded).length },
        { id: "bufferedJumps", label: "Buffered jumps", value: bodySnapshots.filter((body) => body.jumpBuffered).length }
      ]
    });
  }
  if (combatSnapshot) {
    sections.push({
      id: "combat",
      title: "Combat",
      metrics: [
        { id: "actors", label: "Actors", value: combatSnapshot.actors.length },
        { id: "activeAttacks", label: "Active attacks", value: combatSnapshot.activeAttacks.length },
        { id: "activeFrames", label: "Active frames", value: combatSnapshot.activeAttacks.filter((attack) => attack.active).map((attack) => `${attack.moveId}:${attack.frame}/${attack.activeFrames[0]}-${attack.activeFrames[1]}`).join(", ") || "none" },
        { id: "contactPoints", label: "Contact points", value: combatSnapshot.events.filter((event) => event.type === "hit" || event.type === "blocked" || event.type === "push").length },
        { id: "events", label: "Events", value: combatSnapshot.events.length }
      ]
    });
  }
  if (effectsSnapshot) {
    sections.push({
      id: "effects",
      title: "Effects",
      metrics: [
        { id: "active", label: "Active", value: effectsSnapshot.active },
        { id: "spawned", label: "Spawned", value: effectsSnapshot.spawned },
        { id: "pooled", label: "Pool", value: effectsSnapshot.pooled }
      ]
    });
  }
  if (cameraSnapshot) {
    sections.push({
      id: "camera",
      title: "Camera",
      metrics: [
        { id: "fov", label: "FOV", value: round(cameraSnapshot.fov, 2) },
        { id: "zoom", label: "Zoom", value: round(cameraSnapshot.zoom, 3) },
        { id: "shake", label: "Shake", value: round(cameraSnapshot.shake, 3) }
      ]
    });
  }
  const geometry = [
    ...createGameColliderDebugGeometry(options.colliders ?? [], { source: "collider" }),
    ...createGameHitboxDebugGeometry(options.hitboxes ?? [], { source: "hitbox" }),
    ...(combatSnapshot ? createGameCombatDebugGeometry(combatSnapshot) : [])
  ];
  return {
    kind: "aura-game-debug-overlay",
    frame: options.runtime?.frame ?? inputSnapshot?.frame ?? combatSnapshot?.frame ?? 0,
    time: options.runtime?.time ?? inputSnapshot?.time ?? combatSnapshot?.time ?? 0,
    paused: options.runtime?.paused ?? false,
    sections,
    geometry,
    labels: options.labels ?? {},
    warnings: options.warnings ?? []
  };
}

export function createGameDebugSceneNodes(
  debug: GameDebugOverlayData | readonly GameDebugGeometryNode[],
  options: GameDebugSceneNodeOptions = {}
): readonly GameDebugSceneNode[] {
  const geometry: readonly GameDebugGeometryNode[] = Array.isArray(debug)
    ? debug
    : (debug as GameDebugOverlayData).geometry;
  const runtimePrefix = options.runtimePrefix ?? "debug";
  const primitives: GameDebugSceneNode[] = geometry.map((node: GameDebugGeometryNode) => ({
    kind: "primitive",
    primitive: debugScenePrimitive(node.primitive),
    name: `${runtimePrefix}:${node.id}`,
    position: node.position,
    scale: debugSceneScale(node),
    material: {
      color: node.color,
      emissive: node.color,
      emissiveIntensity: node.tags.includes("contact-point") ? 0.95 : 0.38,
      opacity: node.opacity,
      transparent: node.opacity < 1,
      wireframe: node.wireframe
    },
    runtime: {
      id: `${runtimePrefix}:${node.id}`,
      mutable: true,
      tags: ["debug", "game-runtime", node.source, ...node.tags]
    },
    debug: {
      source: node.source,
      tags: node.tags,
      aabb: node.aabb
    }
  }));
  if (!options.includeLabels) return primitives;
  const labels: GameDebugSceneNode[] = geometry
    .filter((node: GameDebugGeometryNode) => node.tags.includes("active-frame") || node.tags.includes("contact-point"))
    .map((node: GameDebugGeometryNode) => ({
      kind: "label",
      name: `${runtimePrefix}:${node.id}:label`,
      position: [node.position[0], node.position[1] + Math.max(0.08, node.scale[1] * 0.5 + 0.08), node.position[2]] as GameVec3,
      text: node.tags.includes("contact-point") ? node.source : `${node.source} ${node.tags.find((tag) => tag.startsWith("frame:")) ?? ""}`.trim(),
      color: node.color,
      background: "#07111f",
      size: 0.12,
      runtime: {
        id: `${runtimePrefix}:${node.id}:label`,
        mutable: true,
        tags: ["debug", "game-runtime", "label", node.source, ...node.tags]
      },
      debug: {
        source: node.source,
        tags: node.tags,
        aabb: node.aabb
      }
    }));
  return [...primitives, ...labels];
}

interface MutableCombatActor {
  id: string;
  team: string;
  position: GameVec3;
  facing: 1 | -1;
  health: number;
  guard: number;
  meter: number;
  hurtboxes: readonly GameCollisionBox[];
  guardboxes: readonly GameCollisionBox[];
  pushboxes: readonly GameCollisionBox[];
  guarding: boolean;
  stun: number;
  recovery: number;
  knockedOut: boolean;
}

interface MutableAttack {
  readonly attackerId: string;
  readonly move: GameCombatMove;
  frame: number;
  readonly hitTargets: Set<string>;
}







function normalizeActor(actor: GameCombatActorOptions): MutableCombatActor {
  return {
    id: actor.id,
    team: actor.team ?? actor.id,
    position: vec3(actor.position, [0, 0, 0]),
    facing: actor.facing ?? 1,
    health: actor.health ?? 100,
    guard: actor.guard ?? 100,
    meter: actor.meter ?? 0,
    hurtboxes: actor.hurtboxes ?? [{ id: "body", offset: [0, 0.85, 0], size: [0.62, 1.55, 0.48] }],
    guardboxes: actor.guardboxes ?? [{ id: "guard", offset: [0.22, 0.92, 0], size: [0.54, 1.35, 0.54] }],
    pushboxes: actor.pushboxes ?? [{ id: "push", offset: [0, 0.72, 0], size: [0.72, 1.2, 0.52] }],
    guarding: actor.guarding ?? false,
    stun: 0,
    recovery: 0,
    knockedOut: actor.knockedOut ?? (actor.health ?? 100) <= 0
  };
}

function normalizeCombatMove(move: GameCombatMove): GameCombatMove {
  return {
    ...move,
    hitboxes: moveHitboxes(move)
  };
}

function moveHitboxes(move: GameCombatMove): readonly GameCollisionBox[] {
  return move.hitboxes ?? (move.hitbox ? [move.hitbox] : []);
}

function moveActiveFrames(move: GameCombatMove, fps: number): readonly [number, number] {
  if (move.activeFrames) return move.activeFrames;
  if (move.startup !== undefined || move.active !== undefined) {
    const startupFrames = Math.max(0, Math.round((move.startup ?? 0) * fps));
    const activeFrames = Math.max(1, Math.round((move.active ?? 1 / fps) * fps));
    return [startupFrames + 1, startupFrames + activeFrames];
  }
  return [1, move.durationFrames ?? 12];
}

function moveDurationFrames(move: GameCombatMove, activeFrames: readonly [number, number], fps: number): number {
  if (move.durationFrames !== undefined) return move.durationFrames;
  const secondsMode = move.startup !== undefined || move.active !== undefined;
  const recoveryFrames = secondsMode ? Math.max(0, Math.round((move.recovery ?? 0) * fps)) : move.recovery ?? 8;
  return activeFrames[1] + recoveryFrames;
}

function isGameKinematicBody(fighter: GameKinematicBody | GameCombatActorOptions): fighter is GameKinematicBody {
  return typeof (fighter as GameKinematicBody).update === "function" && typeof (fighter as GameKinematicBody).snapshot === "function";
}

function syncActorsFromBodies(bodies: Map<string, GameKinematicBody>, actors: Map<string, MutableCombatActor>): void {
  for (const [id, body] of bodies) {
    const actor = actors.get(id);
    if (!actor) continue;
    actor.position = body.position;
    actor.facing = body.facing;
  }
}

function syncBodiesFromActors(bodies: Map<string, GameKinematicBody>, actors: Map<string, MutableCombatActor>): void {
  for (const [id, body] of bodies) {
    const actor = actors.get(id);
    if (actor) body.position = actor.position;
  }
}

function gameCollisionParticipant(handle: GameCollisionBodyHandle): GameCollisionParticipant {
  return {
    id: handle.id,
    bodyId: handle.body.id,
    colliderId: handle.collider.id,
    type: handle.body.type,
    position: handle.position,
    tags: handle.tags,
    sensor: handle.collider.sensor,
    layer: handle.collider.filter.layer,
    mask: handle.collider.filter.mask
  };
}

function gameCollisionPairKey(colliderA: number, colliderB: number): string {
  return colliderA < colliderB ? `${colliderA}:${colliderB}` : `${colliderB}:${colliderA}`;
}

function gameCollisionSweepRadius(shape: PhysicsShape): number {
  if (shape.kind === "sphere") return shape.radius;
  if (shape.kind === "capsule") return shape.radius;
  if (shape.kind === "box") return Math.max(0.05, Math.min(shape.halfExtents[0], shape.halfExtents[1], shape.halfExtents[2]));
  return 0.1;
}

function gameCollisionContactMatchesFilter(contact: GameCollisionContact, filter: GameCollisionQueryFilter): boolean {
  if (filter.includeSensors === false && contact.sensor) return false;
  if (filter.includeSolids === false && !contact.sensor) return false;
  if (filter.ids?.length && !filter.ids.includes(contact.a.id) && !filter.ids.includes(contact.b.id)) return false;
  if (filter.tags?.length && !hasAnyGameTag(contact.a.tags, filter.tags) && !hasAnyGameTag(contact.b.tags, filter.tags)) return false;
  if (filter.layerMask !== undefined && (contact.a.layer & filter.layerMask) === 0 && (contact.b.layer & filter.layerMask) === 0) return false;
  return true;
}

function gameCollisionParticipantMatchesFilter(handle: GameCollisionBodyHandle, filter: GameCollisionQueryFilter): boolean {
  if (filter.includeSensors === false && handle.collider.sensor) return false;
  if (filter.includeSolids === false && !handle.collider.sensor) return false;
  if (filter.ids?.length && !filter.ids.includes(handle.id)) return false;
  if (filter.tags?.length && !hasAnyGameTag(handle.tags, filter.tags)) return false;
  if (filter.layerMask !== undefined && (handle.collider.filter.layer & filter.layerMask) === 0) return false;
  return true;
}

function hasAnyGameTag(source: readonly string[], expected: readonly string[]): boolean {
  return expected.some((tag) => source.includes(tag));
}

function toGameVec3(value: readonly [number, number, number]): GameVec3 {
  return [value[0], value[1], value[2]];
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function resolvePushboxSeparation(
  actors: Map<string, MutableCombatActor>,
  stageBounds: GameBounds3,
  frame: number,
  time: number,
  events: GameCombatEvent[]
): void {
  const actorList = [...actors.values()];
  for (let leftIndex = 0; leftIndex < actorList.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < actorList.length; rightIndex += 1) {
      const left = actorList[leftIndex];
      const right = actorList[rightIndex];
      if (!left || !right || left.team === right.team || left.knockedOut || right.knockedOut) continue;
      const leftBox = left.pushboxes[0] ? worldBox(left, left.pushboxes[0], false) : undefined;
      const rightBox = right.pushboxes[0] ? worldBox(right, right.pushboxes[0], false) : undefined;
      if (!leftBox || !rightBox || !intersects(leftBox, rightBox)) continue;
      const overlap = Math.min(leftBox.max[0] - rightBox.min[0], rightBox.max[0] - leftBox.min[0]);
      if (overlap <= 0) continue;
      const direction = left.position[0] <= right.position[0] ? -1 : 1;
      left.position = clampVec3ToBounds([left.position[0] + direction * overlap * 0.5, left.position[1], left.position[2]], stageBounds);
      right.position = clampVec3ToBounds([right.position[0] - direction * overlap * 0.5, right.position[1], right.position[2]], stageBounds);
      events.push({
        type: "push",
        frame,
        time,
        attackerId: left.id,
        targetId: right.id,
        position: [(left.position[0] + right.position[0]) / 2, (left.position[1] + right.position[1]) / 2 + 0.72, (left.position[2] + right.position[2]) / 2]
      });
    }
  }
}

function actorSnapshot(actor: MutableCombatActor): GameCombatActorSnapshot {
  return {
    id: actor.id,
    team: actor.team,
    position: actor.position,
    facing: actor.facing,
    health: actor.health,
    guard: actor.guard,
    meter: actor.meter,
    hurtboxes: actor.hurtboxes,
    guardboxes: actor.guardboxes,
    pushboxes: actor.pushboxes,
    guarding: actor.guarding,
    stun: actor.stun,
    recovery: actor.recovery,
    knockedOut: actor.knockedOut
  };
}

function resolveAttack(
  attacker: MutableCombatActor,
  attack: MutableAttack,
  actors: Map<string, MutableCombatActor>,
  stageBounds: GameBounds3,
  frame: number,
  time: number,
  events: GameCombatEvent[]
): boolean {
  for (const target of actors.values()) {
    if (target.id === attacker.id || target.team === attacker.team || attack.hitTargets.has(target.id) || target.knockedOut) continue;
    for (const hitbox of moveHitboxes(attack.move)) {
      const worldHitbox = worldBox(attacker, hitbox, true);
      const guarded =
        target.guarding &&
        attack.move.blockable !== false &&
        target.guardboxes.some((guardbox) => intersects(worldHitbox, worldBox(target, guardbox, false)));
      const hurt = target.hurtboxes.some((hurtbox) => intersects(worldHitbox, worldBox(target, hurtbox, false)));
      if (!guarded && !hurt) continue;
      attack.hitTargets.add(target.id);
      const position: GameVec3 = [
        (attacker.position[0] + target.position[0]) / 2,
        (attacker.position[1] + target.position[1]) / 2 + 0.9,
        (attacker.position[2] + target.position[2]) / 2
      ];
      if (guarded) {
        const guardDamage = attack.move.guardDamage ?? Math.ceil((attack.move.damage ?? 8) * 0.4);
        target.guard = Math.max(0, target.guard - guardDamage);
        target.stun = Math.max(target.stun, attack.move.blockStun ?? 8);
        events.push({
          type: "blocked",
          frame,
          time,
          attackerId: attacker.id,
          targetId: target.id,
          moveId: attack.move.id,
          guardDamage,
          hitStop: attack.move.hitStop ?? 0.045,
          stun: target.stun,
          position
        });
      } else {
        const damage = attack.move.damage ?? 8;
        const baseKnockback = vec3Flexible(attack.move.knockback, [0.08, 0, 0]);
        const knockback: GameVec3 = [baseKnockback[0] * attacker.facing, baseKnockback[1], baseKnockback[2]];
        target.health = Math.max(0, target.health - damage);
        target.stun = Math.max(target.stun, attack.move.hitStun ?? 12);
        target.recovery = Math.max(target.recovery, attack.move.recovery ?? 8);
        target.position = clampVec3ToBounds(addVec3(target.position, knockback), stageBounds);
        attacker.meter += attack.move.meterGain ?? damage * 0.15;
        events.push({
          type: "hit",
          frame,
          time,
          attackerId: attacker.id,
          targetId: target.id,
          moveId: attack.move.id,
          damage,
          hitStop: attack.move.hitStop ?? 0.06,
          stun: target.stun,
          knockback,
          position
        });
        if (target.health <= 0) {
          target.knockedOut = true;
          target.guarding = false;
          target.stun = 0;
          target.recovery = 0;
          events.push({
            type: "knockout",
            frame,
            time,
            attackerId: attacker.id,
            targetId: target.id,
            moveId: attack.move.id,
            position
          });
          return true;
        }
      }
      return false;
    }
  }
  return false;
}

function worldBox(actor: MutableCombatActor, box: GameCollisionBox, mirrorX: boolean): GameAabb {
  const offset = vec3(box.offset ?? box.center, [0, 0, 0]);
  const signedOffset: GameVec3 = [offset[0] * (mirrorX ? actor.facing : 1), offset[1], offset[2]];
  return aabb(addVec3(actor.position, signedOffset), box.size);
}

function normalizeReplayEvents(events: readonly GameInputReplayEvent[]): readonly GameInputReplayEvent[] {
  return [...events]
    .map((event) => {
      if (!Number.isFinite(event.frame) || !Number.isFinite(event.time)) {
        throw new RangeError("Game input replay event frame and time must be finite.");
      }
      if (event.source !== undefined && event.source !== "action" && event.source !== "binding") {
        throw new RangeError("Game input replay event source is invalid.");
      }
      const frame = Math.max(0, Math.floor(event.frame));
      if (!Number.isSafeInteger(frame + 1)) throw new RangeError("Game input replay event frame is too large.");
      return {
        frame,
        time: Math.max(0, event.time),
        type: event.type,
        binding: event.binding,
        ...(event.source ? { source: event.source } : {})
      };
    })
    .sort((a, b) => a.frame - b.frame || a.time - b.time);
}

function copyGamePointer(pointer: GamePointerSnapshot): GamePointerSnapshot {
  return { active: pointer.active, x: pointer.x, y: pointer.y, dx: pointer.dx, dy: pointer.dy, buttons: [...pointer.buttons] };
}

function copyGamepads(gamepads: readonly GamepadSnapshot[]): GamepadSnapshot[] {
  return gamepads.map((pad) => ({
    connected: pad.connected,
    ...(pad.index === undefined ? {} : { index: pad.index }),
    axes: [...pad.axes],
    buttons: [...pad.buttons]
  }));
}

function copyDeviceFrame(sample: GameInputDeviceFrame): GameInputDeviceFrame {
  return {
    frame: sample.frame,
    time: sample.time,
    pointer: copyGamePointer(sample.pointer),
    gamepads: copyGamepads(sample.gamepads)
  };
}

function sameDeviceFrame(left: GameInputDeviceFrame, right: GameInputDeviceFrame): boolean {
  const a = left.pointer;
  const b = right.pointer;
  if (left.frame !== right.frame || left.time !== right.time ||
      a.active !== b.active || a.x !== b.x || a.y !== b.y || a.dx !== b.dx || a.dy !== b.dy ||
      a.buttons.length !== b.buttons.length || a.buttons.some((button, index) => button !== b.buttons[index]) ||
      left.gamepads.length !== right.gamepads.length) return false;
  return left.gamepads.every((pad, index) => {
    const other = right.gamepads[index]!;
    return pad.connected === other.connected && pad.index === other.index &&
      pad.axes.length === other.axes.length && pad.axes.every((axis, axisIndex) => axis === other.axes[axisIndex]) &&
      pad.buttons.length === other.buttons.length && pad.buttons.every((button, buttonIndex) => button === other.buttons[buttonIndex]);
  });
}

function normalizeDeviceRecording(recording: GameInputDeviceRecording): GameInputDeviceRecording {
  if (!recording || typeof recording !== "object" ||
      recording.schemaVersion !== "aura-game-input-device-state/v1" || !Array.isArray(recording.frames)) {
    throw new RangeError("Unsupported game input device recording.");
  }
  const frames = Array.from(recording.frames, (sample) => {
    if (!sample || typeof sample !== "object" || !Number.isSafeInteger(sample.frame) || sample.frame < 0 ||
        !Number.isSafeInteger(sample.frame + 1) || !Number.isFinite(sample.time) || sample.time < 0) {
      throw new RangeError("Game input device frame and time must be finite, non-negative, and valid.");
    }
    const pointer = sample.pointer;
    if (!pointer || typeof pointer !== "object" || typeof pointer.active !== "boolean" ||
        !Number.isFinite(pointer.x) || !Number.isFinite(pointer.y) ||
        !Number.isFinite(pointer.dx) || !Number.isFinite(pointer.dy) || !Array.isArray(pointer.buttons) ||
        Array.from(pointer.buttons).some((button) =>
          typeof button !== "number" || !Number.isSafeInteger(button) || button < 0)) {
      throw new RangeError("Game input device pointer state is invalid.");
    }
    if (!Array.isArray(sample.gamepads)) throw new RangeError("Game input device gamepads are invalid.");
    const indices = new Set<number>();
    for (const pad of sample.gamepads) {
      if (!pad || typeof pad !== "object" || pad.connected !== true ||
          typeof pad.index !== "number" || !Number.isSafeInteger(pad.index) || pad.index < 0 ||
          indices.has(pad.index) || !Array.isArray(pad.axes) ||
          Array.from(pad.axes).some((axis) =>
            typeof axis !== "number" || !Number.isFinite(axis) || axis < -1 || axis > 1) ||
          !Array.isArray(pad.buttons) || Array.from(pad.buttons).some((button) => typeof button !== "string" || button.length === 0)) {
        throw new RangeError("Game input device gamepad state is invalid.");
      }
      indices.add(pad.index);
    }
    return copyDeviceFrame(sample);
  }).sort((a, b) => a.frame - b.frame);
  for (let index = 1; index < frames.length; index += 1) {
    if (frames[index]!.frame === frames[index - 1]!.frame || frames[index]!.time < frames[index - 1]!.time) {
      throw new RangeError("Game input device frames must be unique and have nondecreasing times.");
    }
  }
  return { schemaVersion: "aura-game-input-device-state/v1", frames };
}

function replayChecksum(
  events: readonly GameInputReplayEvent[],
  seed: number,
  fps: number,
  deviceState?: GameInputDeviceRecording
): string {
  let hash = 2166136261 ^ seed ^ Math.floor(fps * 1000);
  const add = (chunk: string): void => {
    for (let index = 0; index < chunk.length; index += 1) {
      hash ^= chunk.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
  };
  for (const event of events) {
    add(`${event.frame}:${event.time.toFixed(6)}:${event.type}:${event.binding}${event.source ? `:${event.source}` : ""}`);
  }
  if (deviceState) add(`:device-state:${JSON.stringify(deviceState)}`);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function colliderBase(options: GameColliderFactoryOptions, fallbackDimension: GameColliderDimension): Omit<GameColliderBase, "kind"> {
  return {
    id: options.id,
    center: vec3(options.center ?? options.offset, [0, 0, 0]),
    offset: options.offset,
    tags: options.tags ?? [],
    dimension: options.dimension ?? fallbackDimension,
    sensor: options.sensor ?? false
  };
}

function debugGeometryFromCollider(
  collider: GameCollider,
  options: GameDebugGeometryOptions,
  index: number
): GameDebugGeometryNode {
  const aabbBox = gameColliderAabb(collider);
  return {
    kind: "aura-game-debug-geometry",
    id: collider.id ?? `${options.source ?? collider.kind}:${index}`,
    primitive: collider.kind,
    position: collider.center,
    scale: debugGeometryScale(collider),
    radius: collider.kind === "sphere" || collider.kind === "capsule" ? collider.radius : undefined,
    height: collider.kind === "capsule" ? collider.height : undefined,
    axis: collider.kind === "capsule" ? collider.axis : undefined,
    plane: collider.kind === "rect" ? collider.plane : undefined,
    color: options.color ?? defaultDebugColor(options.source ?? collider.kind),
    opacity: options.opacity ?? 0.35,
    wireframe: options.wireframe ?? true,
    source: options.source ?? collider.kind,
    tags: collider.tags,
    aabb: aabbBox
  };
}

function debugGeometryScale(collider: GameCollider): GameVec3 {
  if (collider.kind === "box") return collider.size;
  if (collider.kind === "sphere") {
    const diameter = collider.radius * 2;
    return [diameter, diameter, collider.dimension === 2 ? 0 : diameter];
  }
  if (collider.kind === "capsule") return gameColliderAabb(collider).size;
  if (collider.plane === "xz") return [collider.size[0], 0, collider.size[1]];
  if (collider.plane === "yz") return [0, collider.size[0], collider.size[1]];
  return [collider.size[0], collider.size[1], 0];
}

function debugScenePrimitive(primitive: GameDebugGeometryPrimitive): GameDebugScenePrimitive {
  return primitive === "rect" ? "plane" : primitive;
}

function debugSceneScale(node: GameDebugGeometryNode): number | GameVec3 {
  if (node.primitive === "sphere") return node.radius ? node.radius * 2 : node.scale;
  return node.scale;
}

function defaultDebugColor(source: string): string {
  if (source.includes("hurt")) return "#47d16c";
  if (source.includes("guard")) return "#5cc8ff";
  if (source.includes("push")) return "#ffd166";
  if (source.includes("hit")) return "#ff5c8a";
  if (source.includes("sensor")) return "#b78cff";
  return "#7dd3fc";
}

function aabb(center: GameVec3, size: GameVec3): GameAabb {
  const half: GameVec3 = [size[0] / 2, size[1] / 2, size[2] / 2];
  return {
    center,
    size,
    min: [center[0] - half[0], center[1] - half[1], center[2] - half[2]],
    max: [center[0] + half[0], center[1] + half[1], center[2] + half[2]]
  };
}

function intersects(a: GameAabb, b: GameAabb): boolean {
  return (
    a.min[0] <= b.max[0] &&
    a.max[0] >= b.min[0] &&
    a.min[1] <= b.max[1] &&
    a.max[1] >= b.min[1] &&
    a.min[2] <= b.max[2] &&
    a.max[2] >= b.min[2]
  );
}

function vec3Flexible(value: GameVec2 | GameVec3 | undefined, fallback: GameVec3): GameVec3 {
  if (!value) return fallback;
  return value.length === 2 ? [value[0], value[1], fallback[2]] : [value[0], value[1], value[2]];
}

function vec2(value: GameVec2 | undefined, fallback: GameVec2): GameVec2 {
  return value ? [value[0], value[1]] : fallback;
}

function size3(value: GameVec3 | GameVec2 | undefined, fallback: GameVec3): GameVec3 {
  if (!value) return fallback;
  return value.length === 2 ? [value[0], value[1], 0] : [value[0], value[1], value[2]];
}

function kinematicSizeFromCollider(collider: GameCollider | undefined): GameVec3 | undefined {
  if (!collider) return undefined;
  return gameColliderAabb(collider).size;
}

function scaleVec3(value: GameVec3, scale: number): GameVec3 {
  return [value[0] * scale, value[1] * scale, value[2] * scale];
}

function normalizeVec3(value: GameVec3): GameVec3 {
  const length = Math.hypot(value[0], value[1], value[2]);
  return length <= 0.0001 ? [0, 0, 0] : [value[0] / length, value[1] / length, value[2] / length];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampVec3ToBounds(value: GameVec3, bounds: GameBounds3): GameVec3 {
  return [
    clamp(value[0], bounds.minX ?? Number.NEGATIVE_INFINITY, bounds.maxX ?? Number.POSITIVE_INFINITY),
    clamp(value[1], bounds.minY ?? Number.NEGATIVE_INFINITY, bounds.maxY ?? Number.POSITIVE_INFINITY),
    clamp(value[2], bounds.minZ ?? Number.NEGATIVE_INFINITY, bounds.maxZ ?? Number.POSITIVE_INFINITY)
  ];
}

export function round(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function applyDeadzone(value: number, deadzone: number, mode: GameInputDeadzoneMode = "axial"): number {
  const nextDeadzone = clamp(deadzone, 0, 0.99);
  const magnitude = Math.abs(value);
  if (magnitude < nextDeadzone) return 0;
  if (mode === "scaled") return Math.sign(value) * clamp((magnitude - nextDeadzone) / (1 - nextDeadzone), 0, 1);
  return value;
}

const KEY_LISTENER_OPTIONS = { capture: true } as const;

function gamepadButtonNames(index: number, gamepadIndex: number): readonly string[] {
  const names = [
    "GamepadA",
    "GamepadB",
    "GamepadX",
    "GamepadY",
    "GamepadLB",
    "GamepadRB",
    "GamepadLT",
    "GamepadRT",
    "GamepadBack",
    "GamepadStart",
    "GamepadLStick",
    "GamepadRStick",
    "GamepadDPadUp",
    "GamepadDPadDown",
    "GamepadDPadLeft",
    "GamepadDPadRight"
  ];
  return [`GamepadButton${index}`, `Gamepad${gamepadIndex}:Button${index}`, names[index] ?? `GamepadButton${index}`];
}









export function createGameEventLog(options: GameEventLogOptions = {}): GameEventLog {
  const label = options.label ?? "game events";
  const maxEvents = Math.max(1, options.maxEvents ?? 64);
  let sequence = 0;
  let records: GameEventRecord[] = [];
  const snapshot = (): GameEventLogSnapshot => ({
    kind: "aura-game-event-log",
    label,
    count: records.length,
    events: [...records],
    types: [...new Set(records.map((event) => event.type))].sort(),
    last: records[records.length - 1]
  });
  return {
    kind: "aura-game-event-log",
    push(event) {
      sequence += 1;
      const record: GameEventRecord = {
        kind: "aura-game-event",
        id: `${event.type}:${sequence}`,
        type: event.type,
        label: event.label ?? event.type,
        targetId: event.targetId,
        value: event.value,
        tags: [...(event.tags ?? [])],
        severity: event.severity ?? "info",
        frame: event.frame ?? sequence,
        time: event.time ?? 0
      };
      records = [...records, record].slice(-maxEvents);
      return record;
    },
    events() {
      return [...records];
    },
    consume() {
      const consumed = [...records];
      records = [];
      return consumed;
    },
    clear() {
      records = [];
    },
    snapshot
  };
}

export function createGameHudHealthBinding(options: GameHudActorBindingOptions): GameHudBinding {
  return createGameHudBinding({
    binding: "health",
    id: options.id ?? `hud:${options.actorId}:health`,
    label: options.label ?? `${options.actorId} health`,
    source: "combat",
    targetId: options.actorId,
    valuePath: options.valuePath ?? `combat.actors.${options.actorId}.health`,
    maxPath: options.maxPath ?? "rules.maxHealth",
    format: "percent",
    a11yLabel: options.a11yLabel ?? `${options.actorId} health value`,
    visibleWhen: options.visibleWhen
  });
}

export function createGameHudMeterBinding(options: GameHudActorBindingOptions): GameHudBinding {
  return createGameHudBinding({
    binding: "meter",
    id: options.id ?? `hud:${options.actorId}:meter`,
    label: options.label ?? `${options.actorId} meter`,
    source: "combat",
    targetId: options.actorId,
    valuePath: options.valuePath ?? `combat.actors.${options.actorId}.meter`,
    maxPath: options.maxPath ?? "rules.maxMeter",
    format: "percent",
    a11yLabel: options.a11yLabel ?? `${options.actorId} super meter value`,
    visibleWhen: options.visibleWhen
  });
}

export function createGameHudTimerBinding(options: GameHudTimerBindingOptions = {}): GameHudBinding {
  return createGameHudBinding({
    binding: "timer",
    id: options.id ?? "hud:round:timer",
    label: options.label ?? "round timer",
    source: "round",
    valuePath: options.valuePath ?? "round.timeRemaining",
    format: "clock",
    a11yLabel: options.a11yLabel ?? "round timer",
    visibleWhen: options.visibleWhen
  });
}

export function createGameHudComboBinding(options: GameHudComboBindingOptions = {}): GameHudBinding {
  const targetId = options.actorId;
  return createGameHudBinding({
    binding: "combo",
    id: options.id ?? (targetId ? `hud:${targetId}:combo` : "hud:combo"),
    label: options.label ?? (targetId ? `${targetId} combo` : "combo counter"),
    source: "combat",
    targetId,
    valuePath: options.valuePath ?? (targetId ? `combat.actors.${targetId}.combo` : "combat.combo"),
    format: "number",
    a11yLabel: options.a11yLabel ?? (targetId ? `${targetId} combo counter` : "combo counter"),
    visibleWhen: options.visibleWhen
  });
}

export function createGameHudRoundBinding(options: GameHudRoundBindingOptions = {}): GameHudBinding {
  return createGameHudBinding({
    binding: "round",
    id: options.id ?? "hud:round:index",
    label: options.label ?? "round",
    source: "round",
    valuePath: options.valuePath ?? "round.index",
    format: "number",
    a11yLabel: options.a11yLabel ?? "current round",
    visibleWhen: options.visibleWhen
  });
}

export function createGameHudDebugToggleBinding(options: GameHudDebugToggleBindingOptions = {}): GameHudBinding {
  return createGameHudBinding({
    binding: "debug-toggle",
    id: options.id ?? "hud:debug:toggle",
    label: options.label ?? "debug overlay",
    source: "debug",
    valuePath: options.statePath ?? "debug.visible",
    format: "boolean",
    a11yLabel: options.a11yLabel ?? "debug overlay toggle",
    debugOnly: true,
    interactive: true,
    visibleWhen: options.visibleWhen ?? options.action
  });
}

export function createGameHudValueBinding(options: GameHudValueBindingOptions): GameHudBinding {
  return createGameHudBinding({
    binding: options.binding ?? "value",
    id: options.id ?? `hud:${options.binding ?? "value"}:${options.valuePath.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}`,
    label: options.label ?? options.binding ?? "value",
    source: options.source ?? "app-state",
    targetId: options.targetId,
    valuePath: options.valuePath,
    maxPath: options.maxPath,
    format: options.format ?? "text",
    a11yLabel: options.a11yLabel ?? options.label ?? options.binding ?? "value",
    debugOnly: options.debugOnly,
    interactive: options.interactive,
    visibleWhen: options.visibleWhen
  });
}

export function createGameHudScoreBinding(options: GameHudScoreBindingOptions = {}): GameHudBinding {
  return createGameHudValueBinding({
    ...options,
    binding: "score",
    id: options.id ?? "hud:score",
    label: options.label ?? "score",
    valuePath: options.valuePath ?? "appState.score",
    format: options.format ?? "number",
    a11yLabel: options.a11yLabel ?? "score"
  });
}

export function createGameHudLivesBinding(options: GameHudScoreBindingOptions = {}): GameHudBinding {
  return createGameHudValueBinding({
    ...options,
    binding: "lives",
    id: options.id ?? "hud:lives",
    label: options.label ?? "lives",
    valuePath: options.valuePath ?? "appState.lives",
    format: options.format ?? "number",
    a11yLabel: options.a11yLabel ?? "lives remaining"
  });
}

export function createGameHudObjectiveBinding(options: GameHudObjectiveBindingOptions = {}): GameHudBinding {
  return createGameHudValueBinding({
    ...options,
    binding: "objective",
    id: options.id ?? "hud:objective",
    label: options.label ?? "objective",
    valuePath: options.valuePath ?? "appState.objective",
    format: options.format ?? "text",
    a11yLabel: options.a11yLabel ?? "current objective"
  });
}

export function createGameHudCheckpointBinding(options: GameHudObjectiveBindingOptions = {}): GameHudBinding {
  return createGameHudValueBinding({
    ...options,
    binding: "checkpoint",
    id: options.id ?? "hud:checkpoint",
    label: options.label ?? "checkpoint",
    valuePath: options.valuePath ?? "appState.checkpoint",
    format: options.format ?? "text",
    a11yLabel: options.a11yLabel ?? "current checkpoint"
  });
}

export function createGameHudEventLogBinding(options: GameHudEventLogBindingOptions = {}): GameHudBinding {
  return createGameHudValueBinding({
    ...options,
    binding: "event-log",
    id: options.id ?? "hud:event-log",
    label: options.label ?? "event log",
    valuePath: options.valuePath ?? "appState.events",
    format: options.format ?? "text",
    a11yLabel: options.a11yLabel ?? "game event log",
    debugOnly: options.debugOnly ?? true
  });
}

export function createGameHudBindings(bindings: readonly GameHudBinding[]): readonly GameHudBinding[] {
  return [...bindings];
}

export function createGameHudSnapshot(options: GameHudSnapshotOptions): GameHudSnapshot {
  const combatSnapshot =
    options.combat && "kind" in options.combat && options.combat.kind === "aura-game-combat-world"
      ? options.combat
      : options.combat && "snapshot" in options.combat
        ? options.combat.snapshot()
        : undefined;
  const inputSnapshot =
    options.input && "kind" in options.input && options.input.kind === "aura-game-input-snapshot"
      ? options.input
      : options.input && "snapshot" in options.input
        ? options.input.snapshot()
        : undefined;
  const events = options.events ?? combatSnapshot?.events ?? [];
  const data = createGameHudDataContext({
    combat: combatSnapshot,
    round: options.round,
    rules: options.rules,
    input: inputSnapshot,
    runtime: options.runtime,
    debug: options.debug,
    appState: options.appState
  });
  const values = options.bindings.map((binding) => {
    const value = readGameValuePath(data, binding.valuePath);
    const max = binding.maxPath ? readGameValuePath(data, binding.maxPath) : undefined;
    const changed = gameHudBindingChanged(binding, events);
    return {
      kind: "aura-game-hud-value" as const,
      id: binding.id,
      binding: binding.binding,
      label: binding.label,
      source: binding.source,
      targetId: binding.targetId,
      valuePath: binding.valuePath,
      value,
      max,
      formatted: formatGameHudValue(value, max, binding.format),
      changed,
      debugOnly: binding.debugOnly,
      interactive: binding.interactive,
      a11yLabel: binding.a11yLabel
    };
  });
  return {
    kind: "aura-game-hud-snapshot",
    frame: combatSnapshot?.frame ?? inputSnapshot?.frame ?? 0,
    time: combatSnapshot?.time ?? inputSnapshot?.time ?? 0,
    values,
    changedIds: values.filter((value) => value.changed).map((value) => value.id),
    events
  };
}

export function createGameAccessibilityLabel(options: GameAccessibilityLabelOptions): GameAccessibilitySource {
  return {
    kind: "aura-game-accessibility-source",
    feature: "label",
    id: options.id ?? `a11y:${options.targetId}:label`,
    owner: "app",
    label: options.label,
    targetId: options.targetId,
    role: options.role ?? "status",
    actions: [],
    source: "dom",
    evidence: options.live
      ? "App owns an aria-live label for this gameplay target."
      : "App owns a readable label for this gameplay target."
  };
}

export function createGameAccessibilityFocus(options: GameAccessibilityFocusOptions): GameAccessibilitySource {
  return {
    kind: "aura-game-accessibility-source",
    feature: "focus",
    id: options.id ?? `a11y:${options.scopeId}:focus`,
    owner: "app",
    label: options.label ?? `${options.scopeId} focus scope`,
    targetId: options.scopeId,
    actions: options.targets ?? [],
    source: "dom",
    evidence: "App owns keyboard focus order and focus restoration for this gameplay UI scope."
  };
}

export function createGameReducedMotionSource(options: GameAccessibilityPreferenceOptions = {}): GameAccessibilitySource {
  return {
    kind: "aura-game-accessibility-source",
    feature: "reduced-motion",
    id: options.id ?? "a11y:prefers-reduced-motion",
    owner: "shared",
    label: options.label ?? "prefers reduced motion",
    actions: [],
    enabled: options.enabled,
    source: "media-query",
    evidence: "App reads the user preference; Aura3D camera and effects helpers consume reducedMotion flags."
  };
}

export function createGameReducedFlashSource(options: GameAccessibilityPreferenceOptions = {}): GameAccessibilitySource {
  return {
    kind: "aura-game-accessibility-source",
    feature: "reduced-flash",
    id: options.id ?? "a11y:reduced-flash",
    owner: "shared",
    label: options.label ?? "reduced flash",
    actions: [],
    enabled: options.enabled,
    source: "app-state",
    evidence: "App stores the flash preference; Aura3D effects helpers consume reducedFlash flags."
  };
}

export function createGameHighContrastSource(options: GameAccessibilityPreferenceOptions = {}): GameAccessibilitySource {
  return {
    kind: "aura-game-accessibility-source",
    feature: "high-contrast",
    id: options.id ?? "a11y:high-contrast",
    owner: "app",
    label: options.label ?? "high contrast HUD",
    actions: [],
    enabled: options.enabled,
    source: "app-state",
    evidence: "App owns high-contrast CSS/theme state for HUD, menus, labels, and focus rings."
  };
}

export function createGamePauseControlsSource(options: GameAccessibilityPauseControlsOptions = {}): GameAccessibilitySource {
  const actions = options.actions ?? ["pause", "Escape", "GamepadStart"];
  return {
    kind: "aura-game-accessibility-source",
    feature: "pause-controls",
    id: options.id ?? "a11y:pause-controls",
    owner: "shared",
    label: options.label ?? "pause and resume controls",
    targetId: options.menuId,
    actions: [...actions, ...(options.resumeActions ?? [])],
    source: "input",
    evidence: "App maps pause/resume input and calls Aura3D app.pause(), app.resume(), or app.step() without remounting the scene."
  };
}

export function createGameAccessibilityRuntimeSettings(
  sources: readonly GameAccessibilitySource[] = [],
  options: GameAccessibilityRuntimeSettingsOptions = {}
): GameAccessibilityRuntimeSettings {
  const sourceEnabled = (feature: GameAccessibilitySourceKind): boolean =>
    sources.some((source) => source.feature === feature && source.enabled === true);
  const reducedMotion = options.reducedMotion ?? sourceEnabled("reduced-motion");
  const reducedFlash = options.reducedFlash ?? sourceEnabled("reduced-flash");
  const highContrast = options.highContrast ?? sourceEnabled("high-contrast");
  return {
    kind: "aura-game-accessibility-runtime-settings",
    reducedMotion,
    reducedFlash,
    highContrast,
    camera: { reducedMotion },
    effects: { reducedMotion, reducedFlash },
    evidence: [
      reducedMotion
        ? "Reduced-motion preference is forwarded to game.cameraDirector({ reducedMotion: true }) and game.effects({ reducedMotion: true })."
        : "Camera and effects keep normal motion because reduced-motion is not enabled.",
      reducedFlash
        ? "Reduced-flash preference is forwarded to game.effects({ reducedFlash: true }) to cap flash intensity."
        : "Effects keep normal flash intensity because reduced-flash is not enabled.",
      highContrast
        ? "High-contrast preference is available for HUD/menu rendering without querying WebGL state."
        : "HUD/menu rendering can use the default contrast theme."
    ]
  };
}

function createGameHudDataContext(options: {
  readonly combat?: GameCombatWorldSnapshot;
  readonly round?: Record<string, unknown>;
  readonly rules?: Record<string, unknown>;
  readonly input?: GameInputSnapshot;
  readonly runtime?: Record<string, unknown>;
  readonly debug?: Record<string, unknown>;
  readonly appState?: Record<string, unknown>;
}): Record<string, unknown> {
  const actors: Record<string, unknown> = {};
  for (const actor of options.combat?.actors ?? []) actors[actor.id] = actor;
  return {
    combat: {
      ...(options.combat ?? {}),
      actors,
      events: options.combat?.events ?? []
    },
    round: options.round ?? {},
    rules: {
      maxHealth: 100,
      maxGuard: 100,
      maxMeter: 100,
      ...(options.rules ?? {})
    },
    input: options.input ?? {},
    runtime: options.runtime ?? {},
    debug: options.debug ?? {},
    appState: options.appState ?? {}
  };
}

function readGameValuePath(source: unknown, path: string): GameHudResolvedValue {
  const value = path.split(".").reduce<unknown>((current, key) => {
    if (current === undefined || current === null) return undefined;
    if (typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[key];
  }, source);
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean" || value === undefined) return value;
  return JSON.stringify(value);
}

function formatGameHudValue(value: GameHudResolvedValue, max: GameHudResolvedValue, format: GameHudValueFormat): string {
  if (value === undefined) return "";
  if (format === "boolean") return value ? "on" : "off";
  if (format === "clock") return formatClockValue(value);
  if (format === "percent") {
    const numericValue = Number(value);
    const numericMax = Number(max ?? 100);
    if (!Number.isFinite(numericValue) || !Number.isFinite(numericMax) || numericMax <= 0) return String(value);
    return `${Math.round(clamp(numericValue / numericMax, 0, 1) * 100)}%`;
  }
  if (format === "number" && typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(2);
  return String(value);
}

function formatClockValue(value: GameHudResolvedValue): string {
  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return String(value);
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  const remaining = Math.floor(Math.max(0, seconds) % 60);
  return `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function gameHudBindingChanged(binding: GameHudBinding, events: readonly GameCombatEvent[]): boolean {
  if (!events.length) return false;
  if (binding.binding === "health" || binding.binding === "combo") {
    return events.some((event) => event.targetId === binding.targetId && (event.damage ?? 0) > 0);
  }
  if (binding.binding === "meter") {
    return events.some((event) => event.attackerId === binding.targetId && (event.damage ?? event.guardDamage ?? 0) > 0);
  }
  if (binding.binding === "debug-toggle") return events.some((event) => event.type === "hit" || event.type === "blocked");
  return events.length > 0;
}

function createGameHudBinding(options: Omit<GameHudBinding, "kind" | "owner" | "debugOnly" | "interactive"> & {
  readonly debugOnly?: boolean;
  readonly interactive?: boolean;
}): GameHudBinding {
  return {
    kind: "aura-game-hud-binding",
    owner: "app",
    debugOnly: options.debugOnly ?? false,
    interactive: options.interactive ?? false,
    ...options
  };
}
