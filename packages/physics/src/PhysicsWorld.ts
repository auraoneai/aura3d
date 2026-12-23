import {
  createRapierPhysicsSync,
  type RapierBodyHandle,
  type RapierColliderHandle,
  type RapierJointHandle,
  type RapierPhysicsWorld,
  type RapierVehicleControllerHandle,
  type RapierCharacterControllerHandle
} from "@aura3d/physics-rapier/runtime";
import { Collider, type ColliderDescriptor } from "./Collider.js";
import { CollisionEventQueue, type CollisionEvent, type Contact } from "./CollisionEvents.js";
import { Constraint, type ConstraintDescriptor } from "./Constraint.js";
import type { RaycastHit, RaycastOptions, SphereCastHit } from "./Raycast.js";
import { RigidBody, type RigidBodyDescriptor, type RigidBodySnapshot } from "./RigidBody.js";
import type { PhysicsCharacterController, PhysicsCharacterControllerDescriptor } from "./PhysicalCharacterController.js";
import { normalizePhysicsVehiclePose, normalizePhysicsWheelSpec, validatePhysicsVehicleAxes, validatePhysicsVehicleStep, validatePhysicsWheelCommand, validatePhysicsWheelTuning, type PhysicsVehicleController } from "./PhysicalVehicleController.js";
import { Shape, cloneVec3, dotVec3, lengthVec3, normalizeVec3, rotateVec3ByQuat, scaleVec3, subVec3, validateFiniteVec3, type Bounds, type PhysicsShape, type Vec3 } from "./Shape.js";
import { sweptBoundsTimeOfImpact } from "./TimeOfImpactBounds.js";

export type PhysicsContinuousCollisionDescriptor = {
  /**
   * Bounds the travel of every moving collider by splitting a requested step.
   * The wrapper bounds motion in addition to Rapier's native CCD.
   */
  readonly mode: "adaptive-substeps";
  /**
   * Maximum internal Rapier steps allowed for one public `step()` call.
   * The default overflow policy throws rather than silently losing the CCD
   * guarantee.
   */
  readonly maxSubSteps?: number;
  /**
   * Maximum travel per internal step as a fraction of the smallest finite
   * collider feature in the world. Defaults to 0.5.
   */
  readonly motionThreshold?: number;
  readonly onSubstepLimit?: "error" | "clamp";
};

export type PhysicsContinuousCollisionSelection = {
  readonly active: boolean;
  readonly mode: "disabled" | "adaptive-substeps";
  readonly provider: "none" | "rapier-native-ccd+adaptive-substeps";
  readonly maxSubSteps: number;
  readonly motionThreshold: number;
  readonly onSubstepLimit: "error" | "clamp";
  readonly lastSubSteps: number;
  readonly lastRequiredSubSteps: number;
  readonly lastMaxMotion: number;
  readonly lastMinColliderFeature?: number;
  readonly lastTimeOfImpact?: number;
  readonly limitExceeded: boolean;
};

export type PhysicsWorldDescriptor = {
  readonly backend?: PhysicsBackendPreference;
  readonly gravity?: Vec3;
  readonly fixedDelta?: number;
  readonly solverIterations?: number;
  readonly enableSleeping?: boolean;
  /**
   * Repeatability seed (H1 promotion).
   *
   * Rapier stepping is deterministic for an identical descriptor + fixed-dt call
   * sequence, so the seed carries no hidden RNG branch: it is recorded provenance,
   * reported in every snapshot backend selection, and the repeatability contract is
   * "same seed + same descriptors + same step calls ⇒ identical snapshots", pinned
   * by `h1-root-promotions.test.ts`. Pass a seed whenever a test or replay needs to
   * name the run it is reproducing.
   */
  readonly seed?: number;
  /** @deprecated Rapier owns its native sleep thresholds. Retained for source compatibility. */
  readonly sleepVelocityThreshold?: number;
  /** @deprecated Rapier owns its native sleep delay. Retained for source compatibility. */
  readonly sleepDelay?: number;
  readonly continuousCollision?: PhysicsContinuousCollisionDescriptor;
};

/**
 * The one production solver.
 *
 * The backend bake-off and subsequent 1.6 replatform selected Rapier as the single
 * physical owner. The former in-house and Cannon paths have been removed.
 *
 * Keeping two solvers was not a safety net, it was the defect generator: every
 * behaviour implemented by only one branch shipped as a silent divergence. The stable
 * public descriptors now delegate joints, forces, contacts, sleep, CCD, and all supported
 * collider shapes to the same selected adapter.
 *
 * One solver means a passing test and a shipped route execute the same code. Per R12 this
 * capability now has exactly one owner.
 */
export type PhysicsBackend = "rapier";
export type PhysicsBackendPreference = PhysicsBackend | "auto";

export type PhysicsBackendSelection = {
  readonly requested: PhysicsBackendPreference;
  readonly active: PhysicsBackend;
  readonly deterministic: boolean;
  readonly continuousCollision: PhysicsContinuousCollisionSelection;
  /** The repeatability seed from the world descriptor, when one was supplied. */
  readonly seed?: number;
};

export type PhysicsStepStats = {
  readonly steps: number;
  readonly bodies: number;
  readonly colliders: number;
  readonly constraints: number;
  readonly broadphasePairs: number;
  readonly broadphaseFiniteColliders: number;
  readonly broadphaseInfiniteColliders: number;
  readonly broadphaseCandidateTests: number;
  readonly broadphaseActiveMax: number;
  readonly broadphaseRejectedByBounds: number;
  readonly contacts: number;
  readonly events: number;
  readonly sleepingBodies: number;
  readonly kineticEnergy: number;
  readonly maxContactPenetration: number;
};

export type PhysicsSnapshot = {
  readonly backend: PhysicsBackendSelection;
  readonly bodies: readonly RigidBodySnapshot[];
  readonly contacts: readonly Contact[];
  readonly stats: PhysicsStepStats;
};

export class PhysicsWorld {
  readonly gravity: [number, number, number];
  readonly fixedDelta: number;
  private readonly solverIterations: number;
  private readonly enableSleeping: boolean;
  private readonly continuousCollision: NormalizedContinuousCollisionDescriptor;
  private readonly bodiesById = new Map<number, RigidBody>();
  private readonly collidersById = new Map<number, Collider>();
  private readonly constraintsList: Constraint[] = [];
  private readonly bodyColliders = new Map<number, Set<number>>();
  private readonly eventQueue = new CollisionEventQueue();
  private readonly requestedBackend: PhysicsBackendPreference;
  private backendSelection: PhysicsBackendSelection;
  private readonly rapierWorld: RapierPhysicsWorld;
  /** Repeatability seed from the descriptor. Recorded provenance; see the field docs. */
  readonly seed?: number;
  private readonly rapierBodiesByAuraId = new Map<number, RapierBodyHandle>();
  private readonly rapierCollidersByAuraId = new Map<number, RapierColliderHandle>();
  private readonly rapierJointsByConstraint = new Map<Constraint, RapierJointHandle>();
  private readonly fixedJointFrames = new Map<Constraint, { readonly anchorA: Vec3; readonly rotationA: readonly [number, number, number, number]; readonly preserveOffset: boolean }>();
  private readonly jointAxisFrames = new Map<Constraint, { readonly axisA: Vec3; readonly rotationBFromA: readonly [number, number, number, number] }>();
  private readonly vehicleControllers = new Map<RapierVehicleControllerHandle, number>();
  private readonly characterControllers = new Map<RapierCharacterControllerHandle, { bodyId: number; colliderId: number }>();
  private nextBodyId = 1;
  private nextColliderId = 1;
  private lastEvents: readonly CollisionEvent[] = [];
  private lastBroadphasePairs = 0;
  private lastBroadphaseProfile: BroadphaseProfile = emptyBroadphaseProfile();
  private lastContinuousCollisionStep: ContinuousCollisionStepPlan = emptyContinuousCollisionStepPlan();
  private steps = 0;
  private disposed = false;

  constructor(descriptor: PhysicsWorldDescriptor = {}) {
    this.requestedBackend = descriptor.backend ?? "auto";
    this.gravity = cloneVec3(descriptor.gravity ?? [0, -9.81, 0]);
    validateFiniteVec3(this.gravity, "world gravity");
    this.fixedDelta = descriptor.fixedDelta ?? 1 / 60;
    // Keep the established public default while configuring Rapier's native solver.
    this.solverIterations = descriptor.solverIterations ?? 10;
    this.enableSleeping = descriptor.enableSleeping ?? true;
    this.continuousCollision = normalizeContinuousCollisionDescriptor(descriptor.continuousCollision);
    if (!Number.isFinite(this.fixedDelta) || this.fixedDelta <= 0) {
      throw new Error("fixedDelta must be a finite positive number.");
    }
    if (!Number.isInteger(this.solverIterations) || this.solverIterations <= 0) {
      throw new Error("solverIterations must be a positive integer.");
    }
    if (descriptor.sleepVelocityThreshold !== undefined && (!Number.isFinite(descriptor.sleepVelocityThreshold) || descriptor.sleepVelocityThreshold < 0)) {
      throw new Error("sleepVelocityThreshold must be finite and non-negative.");
    }
    if (descriptor.sleepDelay !== undefined && (!Number.isFinite(descriptor.sleepDelay) || descriptor.sleepDelay < 0)) {
      throw new Error("sleepDelay must be finite and non-negative.");
    }
    if (descriptor.seed !== undefined && (!Number.isFinite(descriptor.seed) || !Number.isInteger(descriptor.seed))) {
      throw new Error("seed must be a finite integer when supplied.");
    }
    this.seed = descriptor.seed;
    if (this.requestedBackend !== "auto" && this.requestedBackend !== "rapier") {
      // Reached from JavaScript callers and from code compiled against 1.5.x, where
      // `"aura-js"` was a selectable backend. Failing loudly is the point: the previous
      // behaviour of that string was "quietly run a different solver".
      throw new Error(
        `Unknown physics backend '${String(this.requestedBackend)}'. Aura3D 2.0 has one ` +
          "production solver, 'rapier'; the legacy 'aura-js' and 'cannon-es' backends were removed " +
          "(see docs/architecture/physics-backend-decision.md). Omit `backend` or pass " +
          "'rapier'."
      );
    }
    this.backendSelection = {
      requested: this.requestedBackend,
      active: "rapier",
      deterministic: true,
      continuousCollision: this.continuousCollisionSelection(true),
      ...(this.seed === undefined ? {} : { seed: this.seed })
    };
    this.rapierWorld = createRapierPhysicsSync({ gravity: this.gravity });
    this.rapierWorld.unsafeRapierWorld().integrationParameters.numSolverIterations = this.solverIterations;
  }

  createRigidBody(descriptor: RigidBodyDescriptor = {}): RigidBody {
    this.assertAlive();
    const body = new RigidBody(this.nextBodyId, descriptor);
    const rapierBody = this.rapierWorld.createRigidBody({
      type: body.type === "static" ? "fixed" : body.type === "kinematic" ? "kinematic-position" : "dynamic",
      position: body.position,
      rotation: body.rotation,
      linearVelocity: body.velocity,
      angularVelocity: body.angularVelocity,
      linearDamping: body.linearDamping,
      angularDamping: body.angularDamping,
      ccd: body.type === "dynamic",
      canSleep: this.enableSleeping,
      ...(body.type === "dynamic" ? { mass: body.mass } : {}),
      ...(body.declaredInertia ? { principalAngularInertia: body.declaredInertia } : {})
    });
    if (body.sleeping) rapierBody.sleep();
    this.nextBodyId += 1;
    this.bodiesById.set(body.id, body);
    this.bodyColliders.set(body.id, new Set());
    this.rapierBodiesByAuraId.set(body.id, rapierBody);
    return body;
  }

  createCollider(body: RigidBody | number, descriptor: ColliderDescriptor): Collider {
    this.assertAlive();
    const owner = this.requireBody(body, "create collider");
    const bodyId = owner.id;
    const shape = Shape.clone(descriptor.shape);
    if (owner.type !== "static" && ["plane", "mesh", "heightfield"].includes(shape.kind)) {
      throw new Error(`Collider shape '${shape.kind}' is supported only on static bodies; body ${bodyId} is '${owner.type}'.`);
    }
    const collider = new Collider(this.nextColliderId, bodyId, { ...descriptor, shape });
    validateCollisionFilter(collider.filter.layer, collider.filter.mask);
    // Runtime collision groups and broadphase geometry must not diverge from
    // descriptors exposed as readonly on the public collider.
    Object.freeze(collider.filter);
    Object.freeze(collider.material);
    Object.freeze(collider);
    const rapierBody = this.rapierBodiesByAuraId.get(bodyId);
    if (!rapierBody) throw new Error(`Missing Rapier body for Aura body ${bodyId}.`);
    const rapierCollider = this.rapierWorld.createCollider(rapierBody, {
      shape: collider.shape,
      density: 0,
      friction: collider.material.friction,
      restitution: collider.material.restitution,
      sensor: collider.sensor,
      collisionGroups: encodeRapierCollisionGroups(collider.filter.layer, collider.filter.mask)
    });
    this.nextColliderId += 1;
    this.collidersById.set(collider.id, collider);
    this.bodyColliders.get(bodyId)?.add(collider.id);
    this.rapierCollidersByAuraId.set(collider.id, rapierCollider);
    return collider;
  }

  createConstraint(descriptor: ConstraintDescriptor): Constraint {
    this.assertAlive();
    if (!descriptor || this.bodiesById.get(descriptor.bodyA?.id) !== descriptor.bodyA || this.bodiesById.get(descriptor.bodyB?.id) !== descriptor.bodyB) {
      throw new Error("Cannot create a constraint for bodies outside this PhysicsWorld.");
    }
    const constraint = new Constraint(descriptor);
    if (constraint.type === "fixed") {
      const rotationA = constraint.bodyA.rotation;
      this.fixedJointFrames.set(constraint, {
        anchorA: rotateVec3ByQuat(constraint.restOffset, [-rotationA[0], -rotationA[1], -rotationA[2], rotationA[3]]),
        rotationA: relativeRotation(rotationA, constraint.bodyB.rotation),
        preserveOffset: descriptor.localAnchorA === undefined && descriptor.localAnchorB === undefined
      });
    }
    if (constraint.type === "hinge" || constraint.type === "slider" || constraint.type === "motorised-hinge") {
      const rotationA = constraint.bodyA.rotation;
      this.jointAxisFrames.set(constraint, {
        axisA: rotateVec3ByQuat(constraint.axis, [-rotationA[0], -rotationA[1], -rotationA[2], rotationA[3]]),
        rotationBFromA: relativeRotation(constraint.bodyB.rotation, rotationA)
      });
    }
    let joint: RapierJointHandle;
    try { joint = this.createRapierJoint(constraint); }
    catch (error) { this.fixedJointFrames.delete(constraint); this.jointAxisFrames.delete(constraint); throw error; }
    this.constraintsList.push(constraint);
    this.rapierJointsByConstraint.set(constraint, joint);
    return constraint;
  }

  /**
   * Attach a suspension-backed vehicle to a chassis body.
   *
   * The returned controller is the transform authority for the chassis: a game
   * calls `step(dt)` then `world.step()` and renders from the body, rather than
   * integrating its own velocity.
   */
  createVehicleController(chassis: RigidBody | number): PhysicsVehicleController {
    this.assertAlive();
    const body = this.requireBody(chassis, "create a vehicle");
    const bodyId = body.id;
    if (body.type !== "dynamic") {
      throw new Error(
        `Vehicle chassis body ${bodyId} is '${body.type}', but a suspension-backed vehicle needs a dynamic ` +
        "chassis. A static or kinematic chassis cannot be pushed by its own tyres, so the wheels would report " +
        "contact while the car stayed where the route put it — two transform authorities again."
      );
    }
    const rapierBody = this.rapierBodiesByAuraId.get(bodyId);
    if (!rapierBody) throw new Error(`Cannot create a vehicle for missing body ${bodyId}.`);
    const handle = this.rapierWorld.createVehicleController(rapierBody);
    const assertControllerAlive = (): void => {
      if (this.disposed || !this.vehicleControllers.has(handle)) throw new Error("Physics vehicle controller is disposed.");
    };
    let contactsValid = true;
    const controller: PhysicsVehicleController = {
      get wheelCount() { assertControllerAlive(); return handle.wheelCount(); },
      addWheel: (spec) => { assertControllerAlive(); handle.addWheel(normalizePhysicsWheelSpec(spec)); contactsValid = false; return controller; },
      setWheelTuning: (index, tuning) => { assertControllerAlive(); validatePhysicsWheelTuning(tuning); handle.setWheelTuning(index, tuning); return controller; },
      // Drive input clears the wrapper's sleep flag too. Rapier sleeps a chassis that
      // has been sitting still, and `syncRapierFromAura` pushes the wrapper's sleep
      // state onto the solver every step — so without this the world would immediately
      // put the car back to sleep and the throttle would do nothing.
      setWheelCommand: (index, command) => { assertControllerAlive(); validatePhysicsWheelCommand(command); handle.setWheelCommand(index, command); body.wake(); return controller; },
      setBrakes: (brake) => { assertControllerAlive(); validatePhysicsWheelCommand({ brake }); handle.setBrakes(brake); body.wake(); return controller; },
      setAxes: (up, forward) => { assertControllerAlive(); validatePhysicsVehicleAxes(up, forward); handle.upAxis = up; handle.forwardAxis = forward; contactsValid = false; return controller; },
      wheelState: (index) => {
        assertControllerAlive();
        const state = handle.wheelState(index);
        return {
          index: state.index,
          grounded: contactsValid && state.isInContact,
          contactPoint: contactsValid ? state.contactPoint : null,
          contactNormal: contactsValid ? state.contactNormal : null,
          engineForce: state.engineForce,
          brake: state.brake,
          steering: state.steering,
          suspensionLength: state.suspensionLength,
          rotation: state.rotation,
          frictionSlip: state.frictionSlip,
          suspensionForce: contactsValid ? state.suspensionForce : 0,
          forwardImpulse: contactsValid ? state.forwardImpulse : 0,
          sideImpulse: contactsValid ? state.sideImpulse : 0,
          groundColliderHandle: contactsValid && state.groundColliderHandle !== null
            ? this.auraColliderIdForRapierHandle(state.groundColliderHandle) ?? null
            : null,
        };
      },
      wheelStates: () => { assertControllerAlive(); return handle.wheelStates().map((state) => controller.wheelState(state.index)); },
      isGrounded: () => { assertControllerAlive(); return contactsValid && handle.isGrounded(); },
      groundedWheelCount: () => { assertControllerAlive(); return contactsValid ? handle.groundedWheelCount() : 0; },
      currentSpeed: () => { assertControllerAlive(); return handle.currentVehicleSpeed(); },
      step: (dt) => {
        assertControllerAlive();
        validatePhysicsVehicleStep(dt);
        // Wheel rays are scene queries, so a car built this frame would otherwise find
        // no road under any of its four tyres and drop through the circuit.
        this.rapierWorld.refreshQueries();
        handle.update(dt);
        contactsValid = true;
      },
      position: () => { assertControllerAlive(); return handle.chassisPosition(); },
      rotation: () => { assertControllerAlive(); return handle.chassisRotation(); },
      linearVelocity: () => { assertControllerAlive(); return handle.chassisLinearVelocity(); },
      angularVelocity: () => { assertControllerAlive(); return handle.chassisAngularVelocity(); },
      resetToPose: (pose) => {
        assertControllerAlive();
        const normalized = normalizePhysicsVehiclePose(pose);
        handle.setChassisPose(normalized.position, normalized.rotation, normalized.linearVelocity, normalized.angularVelocity);
        contactsValid = false;
        // The public wrapper copy has to agree with the solver immediately, or a route
        // reading `body.position` between the reset and the next step renders the old
        // crash pose for one frame.
        syncAuraFromRapier(rapierBody, body);
        body.previousPosition = cloneVec3(body.position);
        body.previousRotation = [...body.rotation];
        body.poseOverridden = false;
        body.velocityOverridden = false;
        body.clearForces();
        return controller;
      },
      clearCommands: () => { assertControllerAlive(); handle.clearWheelCommands(); return controller; },
      dispose: () => { if (this.vehicleControllers.delete(handle)) handle.dispose(); },
    };
    this.vehicleControllers.set(handle, bodyId);
    return controller;
  }

  /**
   * Attach a solver-backed character controller to a capsule body.
   *
   * `move` returns the displacement the world allowed; callers must render from
   * the reported position instead of applying their own request a second time.
   */
  createCharacterController(body: RigidBody | number, descriptor: PhysicsCharacterControllerDescriptor = {}): PhysicsCharacterController {
    this.assertAlive();
    const wrapper = this.requireBody(body, "create a character controller");
    const bodyId = wrapper.id;
    if (wrapper.type !== "kinematic") {
      throw new Error(
        `Character body ${bodyId} is '${wrapper.type}', but Aura3D's physical character controller is a kinematic ` +
        "character controller: the game supplies a desired displacement and Rapier resolves it against the world. " +
        "A dynamic body is moved by forces instead, which would give the transform two owners."
      );
    }
    const rapierBody = this.rapierBodiesByAuraId.get(bodyId);
    if (!rapierBody) throw new Error(`Cannot create a character controller for missing body ${bodyId}.`);
    const colliders = this.rapierCollidersOf(bodyId);
    if (colliders.length === 0) throw new Error(`Character body ${bodyId} needs a collider before it can move.`);
    const characterColliderId = [...(this.bodyColliders.get(bodyId) ?? [])][0]!;
    const handle = this.rapierWorld.createCharacterController(descriptor.offset ?? 0.01);
    try {
    if (descriptor.autoStepHeight !== undefined) {
      handle.enableAutostep(descriptor.autoStepHeight, descriptor.autoStepMinWidth ?? 0.2, descriptor.autoStepIncludeDynamicBodies ?? false);
    }
    if (descriptor.maxSlopeClimbAngle !== undefined) handle.setMaxSlopeClimbAngle(descriptor.maxSlopeClimbAngle);
    if (descriptor.minSlopeSlideAngle !== undefined) handle.setMinSlopeSlideAngle(descriptor.minSlopeSlideAngle);
    if (descriptor.snapToGroundDistance !== undefined) handle.enableSnapToGround(descriptor.snapToGroundDistance);
    if (descriptor.slideEnabled !== undefined) handle.setSlideEnabled(descriptor.slideEnabled);
    if (descriptor.characterMass !== undefined) handle.setCharacterMass(descriptor.characterMass);
    if (descriptor.applyImpulsesToDynamicBodies !== undefined) handle.setApplyImpulsesToDynamicBodies(descriptor.applyImpulsesToDynamicBodies);
    } catch (error) {
      handle.dispose();
      throw error;
    }
    this.characterControllers.set(handle, { bodyId, colliderId: characterColliderId });

    const characterCollider = colliders[0]!;
    const assertControllerAlive = (): void => {
      if (this.disposed || !this.characterControllers.has(handle)) throw new Error("Physics character controller is disposed.");
    };
    const controller: PhysicsCharacterController = {
      bodyId,
      setAutoStep: (height, minWidth, includeDynamicBodies) => { assertControllerAlive(); handle.enableAutostep(height, minWidth, includeDynamicBodies ?? false); return controller; },
      setMaxSlopeClimbAngle: (radians) => { assertControllerAlive(); handle.setMaxSlopeClimbAngle(radians); return controller; },
      setMinSlopeSlideAngle: (radians) => { assertControllerAlive(); handle.setMinSlopeSlideAngle(radians); return controller; },
      setSnapToGround: (distance) => { assertControllerAlive(); handle.enableSnapToGround(distance); return controller; },
      setSlideEnabled: (enabled) => { assertControllerAlive(); handle.setSlideEnabled(enabled); return controller; },
      setCharacterMass: (mass) => { assertControllerAlive(); handle.setCharacterMass(mass); return controller; },
      setApplyImpulsesToDynamicBodies: (enabled) => { assertControllerAlive(); handle.setApplyImpulsesToDynamicBodies(enabled); return controller; },
      move: (desired) => {
        assertControllerAlive();
        validateFiniteVec3(desired, "character movement");
        // Rapier only rebuilds its scene-query structure inside `step()`. Without this,
        // the first move after the character and level are created queries a world the
        // solver cannot see yet and walks the character straight through the floor it is
        // standing on — with no error, and with `grounded: false` to confirm it.
        this.rapierWorld.refreshQueries();
        const movement = handle.move(characterCollider, [desired[0], desired[1], desired[2]]);
        const position: Vec3 = [movement.nextPosition[0], movement.nextPosition[1], movement.nextPosition[2]];
        // The wrapper tracks the solver's answer in place rather than waiting for the
        // next `step()`, so a route that renders the character before stepping still
        // renders where the world said it is.
        wrapper.position = [position[0], position[1], position[2]];
        wrapper.poseOverridden = false;
        return {
          requested: [movement.requested[0], movement.requested[1], movement.requested[2]],
          applied: [movement.applied[0], movement.applied[1], movement.applied[2]],
          grounded: movement.grounded,
          collisions: movement.collisions,
          position
        };
      },
      position: () => {
        assertControllerAlive();
        const rapier = this.rapierBodiesByAuraId.get(bodyId);
        if (!rapier) throw new Error("Physics character controller is disposed.");
        const p = rapier.position();
        return [p[0], p[1], p[2]];
      },
      grounded: () => { assertControllerAlive(); return handle.lastGrounded; },
      resetTo: (position) => {
        assertControllerAlive();
        validateFiniteVec3(position, "character reset position");
        const reset = handle.setPosition(characterCollider, [position[0], position[1], position[2]]);
        wrapper.position = [reset[0], reset[1], reset[2]];
        wrapper.previousPosition = [reset[0], reset[1], reset[2]];
        wrapper.velocity = [0, 0, 0];
        wrapper.angularVelocity = [0, 0, 0];
        wrapper.poseOverridden = false;
        wrapper.velocityOverridden = false;
        return reset;
      },
      dispose: () => { if (this.characterControllers.delete(handle)) handle.dispose(); },
    };
    return controller;
  }

  private rapierCollidersOf(bodyId: number): RapierColliderHandle[] {
    const out: RapierColliderHandle[] = [];
    for (const colliderId of this.bodyColliders.get(bodyId) ?? []) {
      const rapier = this.rapierCollidersByAuraId.get(colliderId);
      if (rapier) out.push(rapier);
    }
    return out;
  }

  private auraColliderIdForRapierHandle(handle: number): number | undefined {
    for (const [id, collider] of this.rapierCollidersByAuraId) {
      if (collider.unsafeRapierCollider().handle === handle) return id;
    }
    return undefined;
  }

  /**
   * Change world gravity after construction.
   *
   * Needed for anything that flips or scales gravity at runtime — a low-gravity level, a
   * zero-g section, a game that inverts it as a mechanic. Without a setter the only way to
   * change it was to rebuild the world and lose every body.
   */
  setGravity(gravity: Vec3): void {
    this.assertAlive();
    validateFiniteVec3(gravity, "world gravity");
    this.gravity[0] = gravity[0];
    this.gravity[1] = gravity[1];
    this.gravity[2] = gravity[2];
    this.rapierWorld.setGravity(this.gravity);
  }

  getBody(id: number): RigidBody | undefined {
    this.assertAlive();
    return this.bodiesById.get(id);
  }

  getCollider(id: number): Collider | undefined {
    this.assertAlive();
    return this.collidersById.get(id);
  }

  bodies(): readonly RigidBody[] {
    this.assertAlive();
    return Array.from(this.bodiesById.values()).sort((a, b) => a.id - b.id);
  }

  colliders(): readonly Collider[] {
    this.assertAlive();
    return Array.from(this.collidersById.values()).sort((a, b) => a.id - b.id);
  }

  private bodyValues(): IterableIterator<RigidBody> {
    return this.bodiesById.values();
  }

  private colliderValues(): IterableIterator<Collider> {
    return this.collidersById.values();
  }

  constraints(): readonly Constraint[] {
    this.assertAlive();
    return [...this.constraintsList];
  }

  /** Remove a constraint and its native joint. Repeated removal is harmless. */
  removeConstraint(constraint: Constraint): void {
    this.assertAlive();
    const index = this.constraintsList.indexOf(constraint);
    if (index < 0) return;
    this.rapierJointsByConstraint.get(constraint)?.remove();
    this.rapierJointsByConstraint.delete(constraint);
    this.fixedJointFrames.delete(constraint);
    this.jointAxisFrames.delete(constraint);
    this.constraintsList.splice(index, 1);
  }

  removeRigidBody(id: number): void {
    this.assertAlive();
    if (!this.bodiesById.has(id)) return;
    for (const [handle, ownerId] of this.vehicleControllers) {
      if (ownerId === id) { this.vehicleControllers.delete(handle); handle.dispose(); }
    }
    for (const [handle, owner] of this.characterControllers) {
      if (owner.bodyId === id) { this.characterControllers.delete(handle); handle.dispose(); }
    }
    // Native joint handles become invalid when either body is removed, so explicitly
    // retire them first rather than trying to remove an already destroyed joint.
    for (let index = this.constraintsList.length - 1; index >= 0; index -= 1) {
      const constraint = this.constraintsList[index]!;
      if (constraint.bodyA.id === id || constraint.bodyB.id === id) {
        this.removeConstraint(constraint);
      }
    }
    const colliderIds = Array.from(this.bodyColliders.get(id) ?? []);
    for (const colliderId of colliderIds) {
      this.removeCollider(colliderId);
    }
    this.bodyColliders.delete(id);
    this.bodiesById.delete(id);
    const rapierBody = this.rapierBodiesByAuraId.get(id);
    if (rapierBody) {
      this.rapierWorld.removeBody(rapierBody);
      this.rapierBodiesByAuraId.delete(id);
    }
  }

  removeCollider(id: number): void {
    this.assertAlive();
    const collider = this.collidersById.get(id);
    if (!collider) {
      return;
    }
    for (const [handle, owner] of this.characterControllers) {
      if (owner.colliderId === id) { this.characterControllers.delete(handle); handle.dispose(); }
    }
    this.bodyColliders.get(collider.bodyId)?.delete(id);
    this.collidersById.delete(id);
    const rapierCollider = this.rapierCollidersByAuraId.get(id);
    if (rapierCollider) rapierCollider.remove();
    this.rapierCollidersByAuraId.delete(id);
    const removalEvents = this.eventQueue.removeCollider(id);
    if (removalEvents.length > 0) {
      this.lastEvents = [...this.lastEvents, ...removalEvents].sort((a, b) => a.pairKey.localeCompare(b.pairKey) || a.type.localeCompare(b.type));
    }
  }

  step(dt = this.fixedDelta): readonly CollisionEvent[] {
    this.assertAlive();
    if (!Number.isFinite(dt) || dt <= 0) {
      throw new Error("PhysicsWorld.step dt must be finite and positive.");
    }
    return this.stepProduction(dt);
  }

  drainEvents(): readonly CollisionEvent[] {
    this.assertAlive();
    const events = this.lastEvents;
    this.lastEvents = [];
    return events;
  }

  raycast(origin: Vec3, direction: Vec3, options: RaycastOptions = {}): RaycastHit | undefined {
    const normalized = normalizeVec3(direction);
    return this.raycastAll(origin, normalized, options)[0];
  }

  raycastAll(origin: Vec3, direction: Vec3, options: RaycastOptions = {}): readonly RaycastHit[] {
    this.assertAlive();
    validateQuery(origin, options);
    const normalized = normalizeVec3(direction);
    const hits: RaycastHit[] = [];
    for (const collider of this.colliderValues()) {
      const body = this.bodiesById.get(collider.bodyId);
      if (!body) {
        continue;
      }
      if (options.ignoreColliders?.includes(collider.id) || options.ignoreBodies?.includes(collider.bodyId)) {
        continue;
      }
      if ((collider.sensor && options.includeSensors !== true) ||
          (options.mask !== undefined && (collider.filter.layer & options.mask) === 0)) continue;
      this.syncQueryPose(body);
      const hit = this.rapierCollidersByAuraId.get(collider.id)?.castRay(origin, normalized, options.maxDistance, options.includeBackfaces);
      if (hit) {
        hits.push({ ...hit, colliderId: collider.id, bodyId: body.id });
      }
    }
    hits.sort((a, b) => a.distance - b.distance || a.colliderId - b.colliderId);
    return hits;
  }

  sphereCast(origin: Vec3, radius: number, direction: Vec3, options: RaycastOptions = {}): SphereCastHit | undefined {
    return this.sphereCastAll(origin, radius, direction, options)[0];
  }

  sphereCastAll(origin: Vec3, radius: number, direction: Vec3, options: RaycastOptions = {}): readonly SphereCastHit[] {
    this.assertAlive();
    validateQuery(origin, options);
    if (!Number.isFinite(radius) || radius <= 0) throw new Error("sphereCast radius must be a finite positive number.");
    const normalized = normalizeVec3(direction);
    const hits: SphereCastHit[] = [];
    for (const collider of this.colliderValues()) {
      const body = this.bodiesById.get(collider.bodyId);
      if (!body) {
        continue;
      }
      if (options.ignoreColliders?.includes(collider.id) || options.ignoreBodies?.includes(collider.bodyId)) {
        continue;
      }
      if ((collider.sensor && options.includeSensors !== true) ||
          (options.mask !== undefined && (collider.filter.layer & options.mask) === 0)) continue;
      this.syncQueryPose(body);
      const hit = this.rapierCollidersByAuraId.get(collider.id)?.castSphere(origin, radius, normalized, options.maxDistance, options.includeBackfaces);
      if (hit) {
        hits.push({ ...hit, colliderId: collider.id, bodyId: body.id, castRadius: radius });
      }
    }
    hits.sort((a, b) => a.distance - b.distance || a.colliderId - b.colliderId);
    return hits;
  }

  /** Return colliders whose real shapes intersect a world-aligned sphere or box. */
  overlapShape(center: Vec3, shape: Extract<PhysicsShape, { kind: "sphere" | "box" }>, options: RaycastOptions = {}): readonly Collider[] {
    this.assertAlive();
    validateQuery(center, options);
    // Validate even for an empty world, rather than depending on a collider query.
    const query = shape.kind === "sphere"
      ? Shape.sphere(shape.radius)
      : Shape.box(shape.halfExtents[0], shape.halfExtents[1], shape.halfExtents[2]);
    const hits: Collider[] = [];
    for (const collider of this.colliderValues()) {
      const body = this.bodiesById.get(collider.bodyId);
      if (!body || options.ignoreColliders?.includes(collider.id) || options.ignoreBodies?.includes(collider.bodyId)) continue;
      if ((collider.sensor && options.includeSensors === false) ||
          (options.mask !== undefined && (collider.filter.layer & options.mask) === 0)) continue;
      this.syncQueryPose(body);
      if (this.rapierCollidersByAuraId.get(collider.id)?.intersectsShape(center, query)) hits.push(collider);
    }
    return hits.sort((a, b) => a.id - b.id);
  }

  snapshot(): PhysicsSnapshot {
    this.assertAlive();
    const contacts = this.eventQueue.snapshotContacts();
    const bodies = this.bodies();
    return {
      backend: {
        ...this.backendSelection,
        continuousCollision: this.continuousCollisionSelection(true)
      },
      bodies: bodies.map((body) => body.snapshot()),
      contacts,
      stats: {
        steps: this.steps,
        bodies: this.bodiesById.size,
        colliders: this.collidersById.size,
        constraints: this.constraintsList.length,
        broadphasePairs: this.lastBroadphasePairs,
        broadphaseFiniteColliders: this.lastBroadphaseProfile.finiteColliders,
        broadphaseInfiniteColliders: this.lastBroadphaseProfile.infiniteColliders,
        broadphaseCandidateTests: this.lastBroadphaseProfile.candidateTests,
        broadphaseActiveMax: this.lastBroadphaseProfile.activeMax,
        broadphaseRejectedByBounds: this.lastBroadphaseProfile.rejectedByBounds,
        contacts: contacts.length,
        events: this.lastEvents.length,
        sleepingBodies: bodies.filter((body) => body.sleeping).length,
        kineticEnergy: totalKineticEnergy(bodies),
        maxContactPenetration: contacts.reduce((max, contact) => Math.max(max, contact.penetration), 0)
      }
    };
  }

  /** Release the selected native solver and every world-owned handle. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.rapierWorld.dispose();
    this.disposed = true;
    this.vehicleControllers.clear();
    this.characterControllers.clear();
    this.rapierJointsByConstraint.clear();
    this.fixedJointFrames.clear();
    this.jointAxisFrames.clear();
    this.rapierCollidersByAuraId.clear();
    this.rapierBodiesByAuraId.clear();
    this.constraintsList.length = 0;
    this.collidersById.clear();
    this.bodiesById.clear();
    this.bodyColliders.clear();
    this.lastEvents = [];
    this.eventQueue.update([]);
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error("PhysicsWorld is disposed.");
  }

  private syncQueryPose(body: RigidBody): void {
    const native = this.rapierBodiesByAuraId.get(body.id);
    if (!native) return;
    const raw = native.unsafeRapierBody();
    const position = raw.translation();
    const rotation = raw.rotation();
    const values = [position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w];
    const target = [...body.position, ...body.rotation];
    if (!body.poseOverridden && values.every((value, index) => Math.abs(value - target[index]!) <= 1e-7 * Math.max(1, Math.abs(value)))) return;
    validateFiniteVec3(body.position, "body position");
    if (body.rotation.length !== 4 || !body.rotation.every(Number.isFinite) || Math.hypot(...body.rotation) <= 1e-9) {
      throw new Error("body rotation must be a finite non-zero quaternion.");
    }
    raw.setTranslation(toRapierVector(body.position), false);
    raw.setRotation({ x: body.rotation[0], y: body.rotation[1], z: body.rotation[2], w: body.rotation[3] }, false);
    this.rapierWorld.markQueriesStale();
  }

  private requireBody(body: RigidBody | number, operation: string): RigidBody {
    const id = typeof body === "number" ? body : body?.id;
    const owned = id === undefined ? undefined : this.bodiesById.get(id);
    if (!owned || (typeof body !== "number" && body !== owned)) {
      throw new Error(`Cannot ${operation}: body ${String(id)} is missing or belongs to another PhysicsWorld.`);
    }
    return owned;
  }

  private detectContacts(): Contact[] {
    const potentialPairs = this.collectPotentialPairs();
    this.lastBroadphasePairs = potentialPairs.length;
    const contacts: Contact[] = [];
    for (const [a, bodyA, b, bodyB] of potentialPairs) {
      const colliderA = this.rapierCollidersByAuraId.get(a.id)?.unsafeRapierCollider();
      const colliderB = this.rapierCollidersByAuraId.get(b.id)?.unsafeRapierCollider();
      if (!colliderA || !colliderB) continue;
      if (a.sensor || b.sensor) {
        let overlapping = this.rapierWorld.unsafeRapierWorld().intersectionPair(colliderA, colliderB);
        if (!overlapping && isHeightfieldConvexPair(a.shape, b.shape)) {
          // Rapier's intersection query can miss heightfields against boxes,
          // capsules and convex hulls even while its contact query reports their
          // true overlap. Query the actual transformed shapes with no predictive
          // margin, after the same broadphase and filter checks as every pair.
          const contact = colliderA.contactCollider(colliderB, 0);
          overlapping = contact !== null && contact.distance <= 0;
        }
        if (!overlapping) continue;
        const separation = subVec3(bodyB.position, bodyA.position);
        const normal = lengthVec3(separation) > 1e-9 ? normalizeVec3(separation) : [0, 1, 0] as const;
        contacts.push({ colliderA: a.id, colliderB: b.id, bodyA: bodyA.id, bodyB: bodyB.id, normal, penetration: 0, sensor: true });
        continue;
      }
      let best: Contact | undefined;
      this.rapierWorld.unsafeRapierWorld().contactPair(colliderA, colliderB, (manifold, flipped) => {
        const normalValue = manifold.normal();
        const direction = flipped ? -1 : 1;
        const normal: Vec3 = [normalValue.x * direction, normalValue.y * direction, normalValue.z * direction];
        const count = Math.max(manifold.numSolverContacts(), manifold.numContacts());
        for (let index = 0; index < count; index += 1) {
          const distance = index < manifold.numSolverContacts() ? manifold.solverContactDist(index) : manifold.contactDist(index);
          const penetration = Math.max(0, -distance);
          const pointValue = index < manifold.numSolverContacts() ? manifold.solverContactPoint(index) : undefined;
          const candidate: Contact = {
            colliderA: a.id,
            colliderB: b.id,
            bodyA: bodyA.id,
            bodyB: bodyB.id,
            normal,
            penetration,
            ...(pointValue ? { point: [pointValue.x, pointValue.y, pointValue.z] as Vec3 } : {}),
            sensor: false
          };
          if (!best || candidate.penetration > best.penetration) best = candidate;
        }
      });
      if (best) contacts.push(best);
    }
    contacts.sort((a, b) => a.colliderA - b.colliderA || a.colliderB - b.colliderB);
    return contacts;
  }

  private collectPotentialPairs(): readonly PotentialPair[] {
    const finiteEntries: BroadphaseEntry[] = [];
    const infiniteEntries: BroadphaseEntry[] = [];
    const profile = emptyBroadphaseProfile();
    for (const collider of this.colliderValues()) {
      const body = this.bodiesById.get(collider.bodyId);
      if (!body) {
        continue;
      }
      const bounds = collider.bounds(body.position, body.rotation);
      const entry = { collider, body, bounds };
      if (isFiniteBounds(bounds)) {
        finiteEntries.push(entry);
        profile.finiteColliders += 1;
      } else {
        infiniteEntries.push(entry);
        profile.infiniteColliders += 1;
      }
    }

    finiteEntries.sort((a, b) => a.bounds.min[0] - b.bounds.min[0] || a.collider.id - b.collider.id);
    const pairs: PotentialPair[] = [];
    const active: BroadphaseEntry[] = [];

    for (const entry of finiteEntries) {
      for (let index = active.length - 1; index >= 0; index -= 1) {
        if (active[index]!.bounds.max[0] < entry.bounds.min[0]) {
          active.splice(index, 1);
        }
      }
      for (const other of active) {
        profile.candidateTests += 1;
        if (boundsOverlap(other.bounds, entry.bounds)) {
          pushPotentialPair(pairs, other, entry);
        } else {
          profile.rejectedByBounds += 1;
        }
      }
      for (const infinite of infiniteEntries) {
        profile.candidateTests += 1;
        pushPotentialPair(pairs, infinite, entry);
      }
      active.push(entry);
      profile.activeMax = Math.max(profile.activeMax, active.length);
    }

    for (let i = 0; i < infiniteEntries.length; i += 1) {
      for (let j = i + 1; j < infiniteEntries.length; j += 1) {
        profile.candidateTests += 1;
        pushPotentialPair(pairs, infiniteEntries[i]!, infiniteEntries[j]!);
      }
    }

    pairs.sort((a, b) => a[0].id - b[0].id || a[2].id - b[2].id);
    this.lastBroadphaseProfile = profile;
    return pairs;
  }

  private createRapierJoint(constraint: Constraint): RapierJointHandle {
    const bodyA = this.rapierBodiesByAuraId.get(constraint.bodyA.id);
    const bodyB = this.rapierBodiesByAuraId.get(constraint.bodyB.id);
    if (!bodyA || !bodyB) throw new Error("Cannot create a Rapier joint for missing bodies.");
    return this.rapierWorld.createJoint({
      type: constraint.type,
      localAnchorA:
        constraint.type === "fixed"
        && this.fixedJointFrames.get(constraint)!.preserveOffset
          ? this.fixedJointFrames.get(constraint)!.anchorA
          : constraint.localAnchorA,
      localAnchorB: constraint.localAnchorB,
      ...(constraint.type === "fixed" ? {
        localRotationA: this.fixedJointFrames.get(constraint)!.rotationA,
        localRotationB: [0, 0, 0, 1] as const
      } : {}),
      axis: this.jointAxisFrames.get(constraint)?.axisA ?? constraint.axis,
      ...(this.jointAxisFrames.has(constraint) ? { relativeFrameBFromA: this.jointAxisFrames.get(constraint)!.rotationBFromA } : {}),
      restLength: constraint.restLength,
      stiffness: constraint.stiffness,
      damping: constraint.damping,
      motorSpeed: constraint.motorSpeed(),
      maxMotorTorque: Number.isFinite(constraint.maxMotorTorque) ? constraint.maxMotorTorque : Number.MAX_VALUE,
      ...(constraint.limits ? { limits: constraint.limits } : {})
    }, bodyA, bodyB);
  }

  private synchronizeRapierJoints(): void {
    for (const constraint of this.constraintsList) {
      const existing = this.rapierJointsByConstraint.get(constraint);
      if (!constraint.isEnabled()) {
        if (existing) existing.remove();
        this.rapierJointsByConstraint.delete(constraint);
        continue;
      }
      const joint = existing ?? this.createRapierJoint(constraint);
      this.rapierJointsByConstraint.set(constraint, joint);
      if (constraint.type === "motorised-hinge") {
        joint.configureMotor(
          constraint.motorSpeed(),
          Number.isFinite(constraint.maxMotorTorque) ? constraint.maxMotorTorque : Number.MAX_VALUE
        );
      }
    }
  }

  private stepProduction(dt: number): readonly CollisionEvent[] {
    // A rejected step must not consume forces, teleports, or other pending state.
    validateFiniteVec3(this.gravity, "world gravity");
    const continuousStep = this.planContinuousCollisionStep(dt);
    this.lastContinuousCollisionStep = continuousStep;
    this.assertContinuousCollisionPlan(continuousStep);
    this.rapierWorld.setGravity(this.gravity);
    const stepForces = new Map<number, { readonly force: Vec3; readonly torque: Vec3 }>();
    for (const body of this.bodyValues()) {
      const rapierBody = this.rapierBodiesByAuraId.get(body.id);
      if (!rapierBody) continue;
      const force = body.pendingForce();
      const torque = body.pendingTorque();
      if (force[0] !== 0 || force[1] !== 0 || force[2] !== 0 || torque[0] !== 0 || torque[1] !== 0 || torque[2] !== 0) {
        stepForces.set(body.id, { force, torque });
        body.clearForces();
      }
      if (!body.sleeping) this.#parkedBodies.delete(body.id);
      else if (body.poseOverridden && body.type === "dynamic") this.#parkedBodies.add(body.id);
      syncRapierFromAura(body, rapierBody);
    }
    this.synchronizeRapierJoints();
    const subDelta = dt / continuousStep.subSteps;
    const rewoken = new Set<number>();
    const transitions: CollisionEvent[] = [];
    const stable = new Map<string, CollisionEvent>();
    const transitioned = new Set<string>();
    for (let index = 0; index < continuousStep.subSteps; index += 1) {
      for (const [bodyId, pending] of stepForces) {
        const raw = this.rapierBodiesByAuraId.get(bodyId)?.unsafeRapierBody();
        if (!raw) continue;
        raw.resetForces(false);
        raw.resetTorques(false);
        raw.addForce(toRapierVector(pending.force), true);
        raw.addTorque(toRapierVector(pending.torque), true);
      }
      this.rapierWorld.step(subDelta);
      for (const id of this.#parkedBodies) if (this.keepParkedBodyAsleep(id)) rewoken.add(id);
      for (const body of this.bodyValues()) {
        const rapierBody = this.rapierBodiesByAuraId.get(body.id);
        if (rapierBody) syncAuraFromRapier(rapierBody, body, index === 0);
      }
      // Observe each internal step: a fast body can enter and leave a sensor
      // within one public step, so checking only the final pose loses both events.
      for (const event of this.eventQueue.update(this.detectContacts())) {
        if (event.type === "stay") {
          if (!transitioned.has(event.pairKey)) stable.set(event.pairKey, event);
        } else {
          transitioned.add(event.pairKey);
          stable.delete(event.pairKey);
          transitions.push(event);
        }
      }
    }
    for (const bodyId of stepForces.keys()) {
      const raw = this.rapierBodiesByAuraId.get(bodyId)?.unsafeRapierBody();
      raw?.resetForces(false);
      raw?.resetTorques(false);
    }
    // A whole step without waking: the contacts it left are gone, and any later wake is a real one.
    for (const id of this.#parkedBodies) if (!rewoken.has(id)) this.#parkedBodies.delete(id);
    this.lastEvents = [...transitions, ...stable.values()];
    this.steps += 1;
    return this.lastEvents;
  }

  /** Bodies moved and put to sleep whose old contacts may still be ending in the solver. */
  readonly #parkedBodies = new Set<number>();

  /**
   * A body moved and put to sleep stays asleep where it was put. The solver wakes a body whose contacts end, and here
   * they end only because it was moved away: it would fall from its new place, and once falling freely it never sleeps
   * again and its speed sets the substep count of every later step. A moving body touching it at the new place still
   * wakes it. Returns whether the solver had woken the body.
   */
  private keepParkedBodyAsleep(bodyId: number): boolean {
    const body = this.bodiesById.get(bodyId);
    const raw = this.rapierBodiesByAuraId.get(bodyId)?.unsafeRapierBody();
    if (!body || !raw || raw.isSleeping()) return false;
    const world = this.rapierWorld.unsafeRapierWorld();
    let touched = false;
    for (const colliderId of this.bodyColliders.get(bodyId) ?? []) {
      const collider = this.rapierCollidersByAuraId.get(colliderId)?.unsafeRapierCollider();
      if (!collider) continue;
      world.contactPairsWith(collider, (other) => {
        const parent = other.parent();
        if (touched || !parent || parent.isFixed() || parent.isSleeping()) return;
        for (const parkedId of this.#parkedBodies) if (this.rapierBodiesByAuraId.get(parkedId)?.id === parent.handle) return;
        world.contactPair(collider, other, (manifold) => { if (manifold.numContacts() > 0) touched = true; });
      });
    }
    if (touched) {
      this.#parkedBodies.delete(bodyId);
      return true;
    }
    raw.setTranslation(toRapierVector(body.position), false);
    raw.setRotation({ x: body.rotation[0], y: body.rotation[1], z: body.rotation[2], w: body.rotation[3] }, false);
    raw.sleep(); // also clears its velocity
    return true;
  }

  private planContinuousCollisionStep(dt: number): ContinuousCollisionStepPlan {
    if (!this.continuousCollision.active) {
      return emptyContinuousCollisionStepPlan();
    }
    let maxMotion = 0;
    for (const body of this.bodyValues()) {
      if (body.type === "static" || body.sleeping) continue;
      const bodyRadius = this.bodyBoundingRadius(body.id);
      const force = body.pendingForce();
      const acceleration = body.type === "dynamic"
        ? [this.gravity[0] + force[0] * body.inverseMass, this.gravity[1] + force[1] * body.inverseMass, this.gravity[2] + force[2] * body.inverseMass] as const
        : [0, 0, 0] as const;
      const torque = body.pendingTorque();
      const angularAcceleration = body.type === "dynamic" ? body.multiplyInverseInertiaWorld(torque) : [0, 0, 0] as const;
      // Semi-implicit integration can travel v*dt + a*dt² over an outer step.
      const linearMotion = (lengthVec3(body.velocity) + lengthVec3(acceleration) * dt) * dt;
      const angularMotion = (lengthVec3(body.angularVelocity) + lengthVec3(angularAcceleration) * dt) * bodyRadius * dt;
      maxMotion = Math.max(maxMotion, linearMotion + angularMotion);
    }
    const minColliderFeature = this.smallestFiniteColliderFeature();
    const earliestImpact = this.earliestTimeOfImpact(dt);
    if (maxMotion <= 0 || minColliderFeature === undefined) {
      return {
        subSteps: 1,
        requiredSubSteps: 1,
        maxMotion,
        minColliderFeature,
        timeOfImpact: earliestImpact,
        limitExceeded: false
      };
    }
    const maxMotionPerSubstep = minColliderFeature * this.continuousCollision.motionThreshold;
    const requiredSubSteps = Math.max(1, Math.ceil(maxMotion / maxMotionPerSubstep));
    const limitExceeded = requiredSubSteps > this.continuousCollision.maxSubSteps;
    return {
      subSteps: Math.min(requiredSubSteps, this.continuousCollision.maxSubSteps),
      requiredSubSteps,
      maxMotion,
      minColliderFeature,
      timeOfImpact: earliestImpact,
      limitExceeded
    };
  }

  private earliestTimeOfImpact(dt: number): number | undefined {
    let earliest: number | undefined;
    const colliders = this.colliders();
    // `timeOfImpact` sweeps each shape's unrotated bounds at its body position; build them once per collider here, not
    // once per pair (a mesh collider's bounds walk every vertex). Built on first use, so the pairs that throw are unchanged.
    const sweptBounds: (Bounds | undefined)[] = new Array(colliders.length);
    const boundsAt = (index: number, collider: Collider, body: RigidBody): Bounds =>
      sweptBounds[index] ??= collider.bounds(body.position);
    for (let firstIndex = 0; firstIndex < colliders.length; firstIndex += 1) {
      const colliderA = colliders[firstIndex]!;
      const bodyA = this.bodiesById.get(colliderA.bodyId);
      if (!bodyA) continue;
      for (let secondIndex = firstIndex + 1; secondIndex < colliders.length; secondIndex += 1) {
        const colliderB = colliders[secondIndex]!;
        const bodyB = this.bodiesById.get(colliderB.bodyId);
        if (
          !bodyB ||
          bodyA.id === bodyB.id ||
          (bodyA.type !== "dynamic" && bodyB.type !== "dynamic") ||
          !colliderA.canCollideWith(colliderB)
        ) {
          continue;
        }
        validateFiniteVec3(bodyA.velocity, "timeOfImpact velocityA");
        validateFiniteVec3(bodyB.velocity, "timeOfImpact velocityB");
        const impact = sweptBoundsTimeOfImpact(
          boundsAt(firstIndex, colliderA, bodyA),
          bodyA.velocity,
          boundsAt(secondIndex, colliderB, bodyB),
          bodyB.velocity,
          dt
        );
        if (impact && (earliest === undefined || impact.time < earliest)) {
          earliest = impact.time;
        }
      }
    }
    return earliest;
  }

  private assertContinuousCollisionPlan(plan: ContinuousCollisionStepPlan): void {
    if (plan.limitExceeded && this.continuousCollision.onSubstepLimit === "error") {
      throw new Error(
        `PhysicsWorld adaptive-substep CCD requires ${plan.requiredSubSteps} substeps, ` +
        `above maxSubSteps ${this.continuousCollision.maxSubSteps}. Increase maxSubSteps, reduce dt, ` +
        "or use a swept movement query; the step was rejected so tunneling is not silently accepted."
      );
    }
  }

  private smallestFiniteColliderFeature(): number | undefined {
    let smallest: number | undefined;
    for (const collider of this.colliderValues()) {
      const feature = colliderFeatureSize(collider.shape);
      if (feature === undefined) continue;
      smallest = smallest === undefined ? feature : Math.min(smallest, feature);
    }
    return smallest;
  }

  private bodyBoundingRadius(bodyId: number): number {
    let radius = 0;
    for (const colliderId of this.bodyColliders.get(bodyId) ?? []) {
      const collider = this.collidersById.get(colliderId);
      if (collider) radius = Math.max(radius, colliderBoundingRadius(collider.shape));
    }
    return radius;
  }

  private continuousCollisionSelection(backendSupportsWrapper: boolean): PhysicsContinuousCollisionSelection {
    const active = this.continuousCollision.active && backendSupportsWrapper;
    return {
      active,
      mode: active ? "adaptive-substeps" : "disabled",
      provider: active ? "rapier-native-ccd+adaptive-substeps" : "none",
      maxSubSteps: this.continuousCollision.maxSubSteps,
      motionThreshold: this.continuousCollision.motionThreshold,
      onSubstepLimit: this.continuousCollision.onSubstepLimit,
      lastSubSteps: active ? this.lastContinuousCollisionStep.subSteps : 1,
      lastRequiredSubSteps: active ? this.lastContinuousCollisionStep.requiredSubSteps : 1,
      lastMaxMotion: active ? this.lastContinuousCollisionStep.maxMotion : 0,
      ...(active && this.lastContinuousCollisionStep.minColliderFeature !== undefined
        ? { lastMinColliderFeature: this.lastContinuousCollisionStep.minColliderFeature }
        : {}),
      ...(active && this.lastContinuousCollisionStep.timeOfImpact !== undefined
        ? { lastTimeOfImpact: this.lastContinuousCollisionStep.timeOfImpact }
        : {}),
      limitExceeded: active && this.lastContinuousCollisionStep.limitExceeded
    };
  }
}

type NormalizedContinuousCollisionDescriptor = {
  readonly active: boolean;
  readonly maxSubSteps: number;
  readonly motionThreshold: number;
  readonly onSubstepLimit: "error" | "clamp";
};

type ContinuousCollisionStepPlan = {
  readonly subSteps: number;
  readonly requiredSubSteps: number;
  readonly maxMotion: number;
  readonly minColliderFeature?: number;
  readonly timeOfImpact?: number;
  readonly limitExceeded: boolean;
};

function normalizeContinuousCollisionDescriptor(
  descriptor: PhysicsContinuousCollisionDescriptor | undefined
): NormalizedContinuousCollisionDescriptor {
  if (!descriptor) {
    return {
      active: false,
      maxSubSteps: 1,
      motionThreshold: 0.5,
      onSubstepLimit: "error"
    };
  }
  if (descriptor.mode !== "adaptive-substeps") {
    throw new Error(`Unsupported continuousCollision.mode '${String(descriptor.mode)}'; expected 'adaptive-substeps'.`);
  }
  const maxSubSteps = descriptor.maxSubSteps ?? 256;
  const motionThreshold = descriptor.motionThreshold ?? 0.5;
  const onSubstepLimit = descriptor.onSubstepLimit ?? "error";
  if (!Number.isInteger(maxSubSteps) || maxSubSteps < 1) {
    throw new Error("continuousCollision.maxSubSteps must be a positive integer.");
  }
  if (!Number.isFinite(motionThreshold) || motionThreshold <= 0 || motionThreshold > 1) {
    throw new Error("continuousCollision.motionThreshold must be finite and in the range (0, 1].");
  }
  if (onSubstepLimit !== "error" && onSubstepLimit !== "clamp") {
    throw new Error("continuousCollision.onSubstepLimit must be 'error' or 'clamp'.");
  }
  return {
    active: true,
    maxSubSteps,
    motionThreshold,
    onSubstepLimit
  };
}

function emptyContinuousCollisionStepPlan(): ContinuousCollisionStepPlan {
  return {
    subSteps: 1,
    requiredSubSteps: 1,
    maxMotion: 0,
    limitExceeded: false
  };
}

function colliderFeatureSize(shape: PhysicsShape): number | undefined {
  if (shape.kind === "box") return Math.min(shape.halfExtents[0], shape.halfExtents[1], shape.halfExtents[2]);
  if (shape.kind === "sphere" || shape.kind === "capsule") return shape.radius;
  return undefined;
}

function colliderBoundingRadius(shape: PhysicsShape): number {
  if (shape.kind === "box") return Math.hypot(shape.halfExtents[0], shape.halfExtents[1], shape.halfExtents[2]);
  if (shape.kind === "sphere") return shape.radius;
  if (shape.kind === "capsule") return shape.radius + shape.halfHeight;
  if (shape.kind === "mesh") {
    return shape.vertices.reduce((radius, vertex) => Math.max(radius, lengthVec3(vertex)), 0);
  }
  return 0;
}

function toRapierVector(value: Vec3): { x: number; y: number; z: number } {
  return { x: value[0], y: value[1], z: value[2] };
}

/** Local fixed frame of B in A: inverse(A) * B. */
function relativeRotation(a: readonly [number, number, number, number], b: readonly [number, number, number, number]): readonly [number, number, number, number] {
  const [x, y, z, w] = [-a[0], -a[1], -a[2], a[3]];
  return [
    w * b[0] + x * b[3] + y * b[2] - z * b[1],
    w * b[1] - x * b[2] + y * b[3] + z * b[0],
    w * b[2] + x * b[1] - y * b[0] + z * b[3],
    w * b[3] - x * b[0] - y * b[1] - z * b[2]
  ];
}

function encodeRapierCollisionGroups(layer: number, mask: number): number {
  return (((layer & 0xffff) << 16) | (mask & 0xffff)) >>> 0;
}

function validateCollisionFilter(layer: number, mask: number): void {
  // Native groups have 16 membership and 16 filter bits. 0xffffffff is the
  // established public default for "all" and maps exactly to all 16 groups.
  if (!Number.isInteger(layer) || layer < 0 || layer > 0xffff ||
      !Number.isInteger(mask) || mask < 0 || (mask > 0xffff && mask !== 0xffffffff)) {
    throw new Error("Physics collision layer and mask must fit 16 bits (mask 0xffffffff means all layers).");
  }
}

function validateQuery(origin: Vec3, options: RaycastOptions): void {
  validateFiniteVec3(origin, "query origin");
  if (options.maxDistance !== undefined && (Number.isNaN(options.maxDistance) || options.maxDistance < 0)) {
    throw new Error("query maxDistance must be non-negative.");
  }
  if (options.mask !== undefined && (!Number.isInteger(options.mask) || options.mask < 0 || options.mask > 0xffffffff)) {
    throw new Error("query mask must be a non-negative 32-bit mask.");
  }
}

/** Mirror the public Aura body state onto its sole physical-simulation owner. */
function syncRapierFromAura(body: RigidBody, rapierBody: RapierBodyHandle): void {
  const raw = rapierBody.unsafeRapierBody();
  // The pose is re-written every step; ONLY the velocity is gated behind an explicit
  // request. The distinction matters because the two writes have different meanings to
  // the solver. `setLinvel`/`setAngvel` overwrite the motion the solver integrated, so
  // pushing them unconditionally made the Aura wrapper the *velocity* authority and a
  // vehicle whose tyres had just written chassis velocity in Rapier never accelerated —
  // hence `velocityOverridden`, which keeps the solver authoritative for motion.
  //
  // `setTranslation`/`setRotation`, however, write the pose the solver itself produced
  // last step (the wrapper copy is re-read from Rapier at the end of every `step`), so
  // for a free body they are not a second authority — they are a per-step refresh of the
  // solver's own transform bookkeeping. Dropping them (an over-broad first pass at the
  // velocity fix) subtly changed how the multi-substep contact solver warm-started a
  // fast dynamic-on-dynamic impact, so a golf ball striking a crate stack no longer flung
  // the top crate into the pin. Pose is therefore always re-written; the `poseOverridden`
  // flag still marks an explicit teleport, but is not required for the routine refresh.
  raw.setTranslation(toRapierVector(body.position), false);
  raw.setRotation({ x: body.rotation[0], y: body.rotation[1], z: body.rotation[2], w: body.rotation[3] }, false);
  body.poseOverridden = false;
  if (body.velocityOverridden) {
    raw.setLinvel(toRapierVector(body.velocity), false);
    raw.setAngvel(toRapierVector(body.angularVelocity), false);
    body.velocityOverridden = false;
  }
  raw.setLinearDamping(body.linearDamping);
  raw.setAngularDamping(body.angularDamping);
  if (body.sleeping) raw.sleep();
  else if (raw.isSleeping()) raw.wakeUp();
}

/** Publish Rapier's solved transform and velocity through the stable Aura wrapper. */
function syncAuraFromRapier(rapierBody: RapierBodyHandle, body: RigidBody, advanceHistory = true): void {
  const raw = rapierBody.unsafeRapierBody();
  const position = raw.translation();
  const rotation = raw.rotation();
  const velocity = raw.linvel();
  const angularVelocity = raw.angvel();
  if (advanceHistory) {
    body.previousPosition = cloneVec3(body.position);
    body.previousRotation = [body.rotation[0], body.rotation[1], body.rotation[2], body.rotation[3]];
  }
  body.position = [position.x, position.y, position.z];
  body.rotation = [rotation.x, rotation.y, rotation.z, rotation.w];
  body.velocity = [velocity.x, velocity.y, velocity.z];
  body.angularVelocity = [angularVelocity.x, angularVelocity.y, angularVelocity.z];
  body.sleeping = raw.isSleeping();
}

function totalKineticEnergy(bodies: readonly RigidBody[]): number {
  let total = 0;
  for (const body of bodies) {
    if (body.type !== "dynamic") {
      continue;
    }
    const linearSpeedSquared = dotVec3(body.velocity, body.velocity);
    const angularEnergy = body.angularVelocity.reduce((sum, velocity, index) => {
      const inverseInertia = body.inverseInertia[index] ?? 0;
      return inverseInertia > 0 ? sum + 0.5 * velocity * velocity / inverseInertia : sum;
    }, 0);
    total += 0.5 * body.mass * linearSpeedSquared + angularEnergy;
  }
  return total;
}

type BroadphaseEntry = {
  readonly collider: Collider;
  readonly body: RigidBody;
  readonly bounds: Bounds;
};

type PotentialPair = readonly [Collider, RigidBody, Collider, RigidBody];

type BroadphaseProfile = {
  finiteColliders: number;
  infiniteColliders: number;
  candidateTests: number;
  activeMax: number;
  rejectedByBounds: number;
};

function addVectors(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function crossVectors(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function emptyBroadphaseProfile(): BroadphaseProfile {
  return {
    finiteColliders: 0,
    infiniteColliders: 0,
    candidateTests: 0,
    activeMax: 0,
    rejectedByBounds: 0
  };
}

function isFiniteBounds(bounds: Bounds): boolean {
  return isFiniteBoundValue(bounds.min[0]) && isFiniteBoundValue(bounds.min[1]) && isFiniteBoundValue(bounds.min[2]) &&
    isFiniteBoundValue(bounds.max[0]) && isFiniteBoundValue(bounds.max[1]) && isFiniteBoundValue(bounds.max[2]);
}

function isFiniteBoundValue(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) < Number.MAX_SAFE_INTEGER;
}

function boundsOverlap(a: Bounds, b: Bounds): boolean {
  return a.min[0] <= b.max[0] && a.max[0] >= b.min[0] &&
    a.min[1] <= b.max[1] && a.max[1] >= b.min[1] &&
    a.min[2] <= b.max[2] && a.max[2] >= b.min[2];
}

function isHeightfieldConvexPair(a: PhysicsShape, b: PhysicsShape): boolean {
  const other = a.kind === "heightfield" ? b : b.kind === "heightfield" ? a : undefined;
  return other !== undefined && (other.kind === "sphere" || other.kind === "box" || other.kind === "capsule" || other.kind === "convex-hull");
}

/** The sweep visits each pair of entries once, so no pair is pushed twice. */
function pushPotentialPair(pairs: PotentialPair[], a: BroadphaseEntry, b: BroadphaseEntry): void {
  if (a.collider.bodyId === b.collider.bodyId || !a.collider.canCollideWith(b.collider)) {
    return;
  }
  // A sensor is a question, not an impulse: a gameplay volume has to answer even when
  // the thing crossing it is a kinematic character or a scripted lift, neither of which
  // any solver will ever push. Requiring a dynamic partner here meant checkpoint,
  // pickup and hazard volumes reported nothing at all for the one body type a platformer
  // character actually uses.
  if (a.collider.sensor || b.collider.sensor) {
    // no motion requirement
  } else if (a.body.type !== "dynamic" && b.body.type !== "dynamic") {
    return;
  }
  const first = a.collider.id < b.collider.id ? a : b;
  const second = a.collider.id < b.collider.id ? b : a;
  pairs.push([first.collider, first.body, second.collider, second.body]);
}
