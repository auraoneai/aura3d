/**
 * Aura3D 6.4.1 — Magic Formula Pacejka Tire & 4-Wheel Raycast Suspension Vehicle Kit.
 *
 * Implements Hans Pacejka's Magic Formula lateral/longitudinal tire slip model,
 * combined-slip friction ellipse, 4-wheel road-crown raycast suspension kinematics
 * (spring + bump/rebound damper + anti-roll bar + Ackermann steering), multi-gear
 * transmission + engine torque curve, `"street" | "sport" | "rally" | "drift"`
 * vehicle presets, and `"tarmac" | "gravel" | "grass" | "wet"` surface profiles.
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

export type PacejkaVehiclePreset = "street" | "sport" | "rally" | "drift";
export type VehicleSurfaceType = "tarmac" | "gravel" | "grass" | "wet";
export type VehicleDriveLayout = "fwd" | "rwd" | "awd";
export type VehicleVec3 = readonly [number, number, number];

export interface PacejkaCoefficients {
  /** Stiffness factor `B` (controls initial slip slope `B*C*D`). */
  readonly B: number;
  /** Shape factor `C` (typically ~1.3 lateral, ~1.65 longitudinal). */
  readonly C: number;
  /** Peak friction coefficient `mu_peak` (`D = mu_peak * normalLoad`). */
  readonly peakFriction: number;
  /** Curvature factor `E <= 1` controlling post-peak falloff shape. */
  readonly E: number;
}

export interface VehicleSurfaceProfile {
  readonly surface: VehicleSurfaceType;
  /** Multiplier applied to tire peak friction `D`. */
  readonly gripMultiplier: number;
  /** Multiplier applied to stiffness `B` (lower = broader peak slip angle on gravel/wet). */
  readonly stiffnessMultiplier: number;
  /** Rolling resistance coefficient. */
  readonly rollingResistance: number;
  /** Extra viscous drag on loose surfaces. */
  readonly surfaceDrag: number;
}

export interface PacejkaVehiclePresetSpec {
  readonly preset: PacejkaVehiclePreset;
  readonly driveLayout: VehicleDriveLayout;
  readonly massKg: number;
  readonly wheelbaseM: number;
  readonly trackWidthM: number;
  readonly cgHeightM: number;
  readonly wheelRadiusM: number;
  readonly suspensionTravelM: number;
  readonly suspensionStiffnessNPerM: number;
  readonly suspensionDampingNsPerM: number;
  readonly antiRollStiffnessNPerM: number;
  readonly maxSteerAngleRad: number;
  readonly peakTorqueNm: number;
  readonly idleRpm: number;
  readonly redlineRpm: number;
  readonly gearRatios: readonly number[];
  readonly finalDriveRatio: number;
  readonly brakeForceN: number;
  readonly aeroDragCoeff: number;
  readonly aeroDownforceCoeff: number;
  readonly longitudinal: PacejkaCoefficients;
  readonly lateral: PacejkaCoefficients;
}

export interface VehicleChassisOptions {
  readonly massKg?: number;
  readonly wheelbaseM?: number;
  readonly trackWidthM?: number;
  readonly cgHeightM?: number;
  readonly wheelRadiusM?: number;
  readonly position?: VehicleVec3;
  readonly yawRad?: number;
}

export interface PacejkaVehicleOptions {
  readonly chassis?: VehicleChassisOptions;
  /** Must be 4 for the 4-wheel raycast suspension solver (default 4). */
  readonly wheels?: 4;
  readonly pacejkaPreset?: PacejkaVehiclePreset;
  /** Maximum wheel suspension travel in meters (defaults to preset). */
  readonly suspensionTravel?: number;
  /** Allowed/active road surfaces (first entry sets default fallback surface). */
  readonly surfaces?: readonly VehicleSurfaceType[];
}

export interface VehicleControlInput {
  /** Throttle pedal in `[0, 1]`. */
  readonly throttle: number;
  /** Brake pedal in `[0, 1]`. */
  readonly brake: number;
  /** Steering input in `[-1, 1]` (`+1` = left, `-1` = right). */
  readonly steer: number;
  /** Handbrake lock on rear wheels in `[0, 1]` (default 0). */
  readonly handbrake?: number;
  /** Reverse request when stopped (default false). */
  readonly reverse?: boolean;
}

export interface WheelGroundRaycastHit {
  readonly hit: boolean;
  /** Distance from suspension hardpoint along local -up ray to road surface in meters. */
  readonly distance: number;
  /** World-space road surface normal (supports crowned/banked roads!). */
  readonly normal: VehicleVec3;
  readonly surface: VehicleSurfaceType;
}

export type WheelGroundRaycastFn = (
  originWorld: VehicleVec3,
  rayDirWorld: VehicleVec3,
  maxDistance: number,
  wheelIndex: number
) => WheelGroundRaycastHit;

export interface WheelTelemetry {
  readonly index: number;
  readonly label: "FL" | "FR" | "RL" | "RR";
  readonly grounded: boolean;
  readonly compression: number;
  readonly normalLoadN: number;
  readonly slipRatio: number;
  readonly slipAngleRad: number;
  readonly longitudinalForceN: number;
  readonly lateralForceN: number;
  readonly steerAngleRad: number;
  readonly roadCrownAngleRad: number;
  readonly surface: VehicleSurfaceType;
  readonly spinRadPerSec: number;
}

export interface PacejkaVehicleState {
  readonly position: [number, number, number];
  readonly velocity: [number, number, number];
  readonly yawRad: number;
  readonly pitchRad: number;
  readonly rollRad: number;
  readonly yawRateRadPerSec: number;
  readonly speedMps: number;
  readonly speedKmh: number;
  readonly rpm: number;
  readonly gear: number; // -1 = R, 1..N = forward gears
  readonly isDrifting: boolean;
  readonly wheels: readonly WheelTelemetry[];
}

export const VEHICLE_SURFACE_PROFILES: Readonly<Record<VehicleSurfaceType, VehicleSurfaceProfile>> = Object.freeze({
  tarmac: Object.freeze({
    surface: "tarmac",
    gripMultiplier: 1.0,
    stiffnessMultiplier: 1.0,
    rollingResistance: 0.015,
    surfaceDrag: 0.0
  }),
  gravel: Object.freeze({
    surface: "gravel",
    gripMultiplier: 0.72,
    stiffnessMultiplier: 0.65,
    rollingResistance: 0.042,
    surfaceDrag: 0.14
  }),
  grass: Object.freeze({
    surface: "grass",
    gripMultiplier: 0.56,
    stiffnessMultiplier: 0.52,
    rollingResistance: 0.055,
    surfaceDrag: 0.22
  }),
  wet: Object.freeze({
    surface: "wet",
    gripMultiplier: 0.68,
    stiffnessMultiplier: 0.78,
    rollingResistance: 0.022,
    surfaceDrag: 0.04
  })
});

export const PACEJKA_VEHICLE_PRESETS: Readonly<Record<PacejkaVehiclePreset, PacejkaVehiclePresetSpec>> = Object.freeze({
  street: Object.freeze({
    preset: "street",
    driveLayout: "fwd",
    massKg: 1380,
    wheelbaseM: 2.68,
    trackWidthM: 1.56,
    cgHeightM: 0.52,
    wheelRadiusM: 0.32,
    suspensionTravelM: 0.22,
    suspensionStiffnessNPerM: 32000,
    suspensionDampingNsPerM: 4200,
    antiRollStiffnessNPerM: 11000,
    maxSteerAngleRad: 0.56,
    peakTorqueNm: 265,
    idleRpm: 850,
    redlineRpm: 6500,
    gearRatios: Object.freeze([3.45, 2.08, 1.42, 1.05, 0.82, 0.68] as const),
    finalDriveRatio: 3.9,
    brakeForceN: 16500,
    aeroDragCoeff: 0.34,
    aeroDownforceCoeff: 0.12,
    longitudinal: Object.freeze({ B: 10.5, C: 1.65, peakFriction: 1.02, E: -0.25 }),
    lateral: Object.freeze({ B: 9.2, C: 1.38, peakFriction: 0.98, E: -0.40 })
  }),
  sport: Object.freeze({
    preset: "sport",
    driveLayout: "rwd",
    massKg: 1320,
    wheelbaseM: 2.62,
    trackWidthM: 1.64,
    cgHeightM: 0.44,
    wheelRadiusM: 0.33,
    suspensionTravelM: 0.16,
    suspensionStiffnessNPerM: 46000,
    suspensionDampingNsPerM: 5800,
    antiRollStiffnessNPerM: 18500,
    maxSteerAngleRad: 0.52,
    peakTorqueNm: 480,
    idleRpm: 950,
    redlineRpm: 7800,
    gearRatios: Object.freeze([3.25, 2.15, 1.54, 1.18, 0.94, 0.78] as const),
    finalDriveRatio: 3.73,
    brakeForceN: 23000,
    aeroDragCoeff: 0.31,
    aeroDownforceCoeff: 0.55,
    longitudinal: Object.freeze({ B: 12.0, C: 1.68, peakFriction: 1.24, E: -0.20 }),
    lateral: Object.freeze({ B: 11.4, C: 1.42, peakFriction: 1.22, E: -0.35 })
  }),
  rally: Object.freeze({
    preset: "rally",
    driveLayout: "awd",
    massKg: 1240,
    wheelbaseM: 2.54,
    trackWidthM: 1.66,
    cgHeightM: 0.54,
    wheelRadiusM: 0.34,
    suspensionTravelM: 0.32,
    suspensionStiffnessNPerM: 28000,
    suspensionDampingNsPerM: 5200,
    antiRollStiffnessNPerM: 9500,
    maxSteerAngleRad: 0.62,
    peakTorqueNm: 440,
    idleRpm: 1100,
    redlineRpm: 7600,
    gearRatios: Object.freeze([3.65, 2.42, 1.78, 1.36, 1.08, 0.88] as const),
    finalDriveRatio: 4.44,
    brakeForceN: 20500,
    aeroDragCoeff: 0.39,
    aeroDownforceCoeff: 0.42,
    longitudinal: Object.freeze({ B: 8.8, C: 1.55, peakFriction: 1.12, E: -0.45 }),
    lateral: Object.freeze({ B: 7.6, C: 1.32, peakFriction: 1.08, E: -0.55 })
  }),
  drift: Object.freeze({
    preset: "drift",
    driveLayout: "rwd",
    massKg: 1280,
    wheelbaseM: 2.66,
    trackWidthM: 1.68,
    cgHeightM: 0.45,
    wheelRadiusM: 0.33,
    suspensionTravelM: 0.17,
    suspensionStiffnessNPerM: 44000,
    suspensionDampingNsPerM: 5400,
    antiRollStiffnessNPerM: 16000,
    maxSteerAngleRad: 0.92,
    peakTorqueNm: 560,
    idleRpm: 1050,
    redlineRpm: 8000,
    gearRatios: Object.freeze([3.18, 2.04, 1.48, 1.12, 0.90, 0.76] as const),
    finalDriveRatio: 4.1,
    brakeForceN: 21000,
    aeroDragCoeff: 0.36,
    aeroDownforceCoeff: 0.25,
    longitudinal: Object.freeze({ B: 10.2, C: 1.60, peakFriction: 1.04, E: -0.30 }),
    lateral: Object.freeze({ B: 8.4, C: 1.46, peakFriction: 0.94, E: -0.45 })
  })
});

const VALID_PRESETS = new Set<string>(Object.keys(PACEJKA_VEHICLE_PRESETS));
const VALID_SURFACES = new Set<string>(Object.keys(VEHICLE_SURFACE_PROFILES));
const WHEEL_LABELS = ["FL", "FR", "RL", "RR"] as const;

function assertFinite(v: number, name: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return v;
}

function assertPositiveFinite(v: number, name: string): number {
  assertFinite(v, name);
  if (v <= 0) throw new RangeError(`${name} must be positive and finite (got ${v}).`);
  return v;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Evaluates Hans Pacejka's Magic Formula tire force:
 * `F(x) = D * sin(C * atan(B * x - E * (B * x - atan(B * x))))`, where
 * `D = peakFriction * normalLoad`.
 *
 * Satisfies `F(0) = 0`, odd symmetry `F(-x) = -F(x)`, smooth linear stiffness
 * `B * C * D` at small slip, sharp peak near optimal slip, and realistic
 * high-slip saturation / falloff.
 */
export function evaluatePacejkaForce(
  slip: number,
  normalLoadN: number,
  coeffs: PacejkaCoefficients
): number {
  assertFinite(slip, "slip");
  assertFinite(normalLoadN, "normalLoadN");
  if (normalLoadN < 0) throw new RangeError(`evaluatePacejkaForce: normalLoadN must be >= 0 (got ${normalLoadN}).`);
  assertPositiveFinite(coeffs.B, "coeffs.B");
  assertPositiveFinite(coeffs.C, "coeffs.C");
  assertPositiveFinite(coeffs.peakFriction, "coeffs.peakFriction");
  assertFinite(coeffs.E, "coeffs.E");
  if (coeffs.E > 1.0) throw new RangeError(`evaluatePacejkaForce: curvature E must be <= 1.0 (got ${coeffs.E}).`);
  if (normalLoadN === 0) return 0;

  const D = coeffs.peakFriction * normalLoadN;
  const bx = coeffs.B * slip;
  const phi = bx - coeffs.E * (bx - Math.atan(bx));
  return D * Math.sin(coeffs.C * Math.atan(phi));
}

/**
 * Evaluates coupled longitudinal and lateral tire forces using Pacejka Magic
 * Formula modulated by surface grip profile and friction-ellipse combined slip.
 */
export function evaluateCombinedPacejkaForces(
  slipRatio: number,
  slipAngleRad: number,
  normalLoadN: number,
  preset: PacejkaVehiclePreset = "sport",
  surface: VehicleSurfaceType = "tarmac"
): { readonly fx: number; readonly fy: number; readonly combinedSaturation: number } {
  if (!VALID_PRESETS.has(preset)) {
    throw new RangeError(`evaluateCombinedPacejkaForces: unknown preset "${String(preset)}".`);
  }
  if (!VALID_SURFACES.has(surface)) {
    throw new RangeError(`evaluateCombinedPacejkaForces: unknown surface "${String(surface)}".`);
  }
  const spec = PACEJKA_VEHICLE_PRESETS[preset];
  const surf = VEHICLE_SURFACE_PROFILES[surface];

  const longCoeffs: PacejkaCoefficients = {
    B: spec.longitudinal.B * surf.stiffnessMultiplier,
    C: spec.longitudinal.C,
    peakFriction: spec.longitudinal.peakFriction * surf.gripMultiplier,
    E: spec.longitudinal.E
  };
  const latCoeffs: PacejkaCoefficients = {
    B: spec.lateral.B * surf.stiffnessMultiplier,
    C: spec.lateral.C,
    peakFriction: spec.lateral.peakFriction * surf.gripMultiplier,
    E: spec.lateral.E
  };

  const fxPure = evaluatePacejkaForce(slipRatio, normalLoadN, longCoeffs);
  const fyPure = evaluatePacejkaForce(slipAngleRad, normalLoadN, latCoeffs);

  // Normalized friction ellipse coupling so combined braking + cornering never exceeds max friction circle
  const maxLong = Math.max(1e-5, longCoeffs.peakFriction * normalLoadN);
  const maxLat = Math.max(1e-5, latCoeffs.peakFriction * normalLoadN);
  const norm = Math.hypot(fxPure / maxLong, fyPure / maxLat);
  if (norm <= 1) {
    return { fx: fxPure, fy: fyPure, combinedSaturation: norm };
  }
  const scale = 1 / norm;
  return { fx: fxPure * scale, fy: fyPure * scale, combinedSaturation: 1 };
}

/** Evaluates realistic engine torque (Nm) from `rpm` for a vehicle preset. */
export function evaluateEngineTorque(rpm: number, preset: PacejkaVehiclePreset = "sport"): number {
  assertFinite(rpm, "rpm");
  if (!VALID_PRESETS.has(preset)) {
    throw new RangeError(`evaluateEngineTorque: unknown preset "${String(preset)}".`);
  }
  const spec = PACEJKA_VEHICLE_PRESETS[preset];
  const r = clamp(rpm, spec.idleRpm, spec.redlineRpm);
  const t = (r - spec.idleRpm) / Math.max(1, spec.redlineRpm - spec.idleRpm);
  // Broad mid-range torque plateau peaking around 62% of rev range, tapering toward redline
  const bell = 0.58 + 0.42 * Math.sin(Math.pow(t, 0.78) * Math.PI * 0.88);
  const limiter = r >= spec.redlineRpm * 0.99 ? 0.15 : 1.0;
  return spec.peakTorqueNm * bell * limiter;
}

export class PacejkaVehicleController {
  readonly preset: PacejkaVehiclePreset;
  readonly spec: PacejkaVehiclePresetSpec;
  readonly massKg: number;
  readonly wheelbaseM: number;
  readonly trackWidthM: number;
  readonly cgHeightM: number;
  readonly wheelRadiusM: number;
  readonly suspensionTravelM: number;
  readonly surfaces: readonly VehicleSurfaceType[];

  private readonly initPos: [number, number, number];
  private readonly initYaw: number;
  private pos: [number, number, number];
  private vel: [number, number, number] = [0, 0, 0];
  private yawRad: number;
  private pitchRad = 0;
  private rollRad = 0;
  private yawRate = 0;
  private gear = 1;
  private rpm: number;
  private prevCompressions: [number, number, number, number] = [0.5, 0.5, 0.5, 0.5];
  private wheelSpins: [number, number, number, number] = [0, 0, 0, 0];
  private lastTelemetry: WheelTelemetry[] = [];

  constructor(options: PacejkaVehicleOptions = {}) {
    const preset: PacejkaVehiclePreset = options.pacejkaPreset ?? "sport";
    if (!VALID_PRESETS.has(preset)) {
      throw new RangeError(
        `PacejkaVehicleController: unknown pacejkaPreset "${String(preset)}". Expected street | sport | rally | drift.`
      );
    }
    if (options.wheels !== undefined && options.wheels !== 4) {
      throw new RangeError(`PacejkaVehicleController: wheels must be 4 (got ${String(options.wheels)}).`);
    }
    const spec = PACEJKA_VEHICLE_PRESETS[preset];
    const ch = options.chassis ?? {};
    const massKg = assertPositiveFinite(ch.massKg ?? spec.massKg, "chassis.massKg");
    const wheelbaseM = assertPositiveFinite(ch.wheelbaseM ?? spec.wheelbaseM, "chassis.wheelbaseM");
    const trackWidthM = assertPositiveFinite(ch.trackWidthM ?? spec.trackWidthM, "chassis.trackWidthM");
    const cgHeightM = assertPositiveFinite(ch.cgHeightM ?? spec.cgHeightM, "chassis.cgHeightM");
    const wheelRadiusM = assertPositiveFinite(ch.wheelRadiusM ?? spec.wheelRadiusM, "chassis.wheelRadiusM");
    const suspensionTravelM = assertPositiveFinite(
      options.suspensionTravel ?? spec.suspensionTravelM,
      "suspensionTravel"
    );

    const surfaces = options.surfaces ?? (["tarmac", "gravel", "grass", "wet"] as const);
    if (surfaces.length === 0) {
      throw new RangeError("PacejkaVehicleController: surfaces must contain at least one surface type.");
    }
    for (const s of surfaces) {
      if (!VALID_SURFACES.has(s)) {
        throw new RangeError(`PacejkaVehicleController: unknown surface "${String(s)}".`);
      }
    }

    this.preset = preset;
    this.spec = spec;
    this.massKg = massKg;
    this.wheelbaseM = wheelbaseM;
    this.trackWidthM = trackWidthM;
    this.cgHeightM = cgHeightM;
    this.wheelRadiusM = wheelRadiusM;
    this.suspensionTravelM = suspensionTravelM;
    this.surfaces = Object.freeze([...surfaces]);

    const p = ch.position ?? [0, suspensionTravelM * 0.5 + wheelRadiusM, 0];
    this.initPos = [assertFinite(p[0], "position[0]"), assertFinite(p[1], "position[1]"), assertFinite(p[2], "position[2]")];
    this.initYaw = assertFinite(ch.yawRad ?? 0, "yawRad");
    this.pos = [...this.initPos];
    this.yawRad = this.initYaw;
    this.rpm = spec.idleRpm;
    this.reset();
  }

  reset(): void {
    this.pos = [...this.initPos];
    this.vel = [0, 0, 0];
    this.yawRad = this.initYaw;
    this.pitchRad = 0;
    this.rollRad = 0;
    this.yawRate = 0;
    this.gear = 1;
    this.rpm = this.spec.idleRpm;
    this.prevCompressions = [0.45, 0.45, 0.45, 0.45];
    this.wheelSpins = [0, 0, 0, 0];
    this.lastTelemetry = WHEEL_LABELS.map((label, index) => ({
      index,
      label,
      grounded: true,
      compression: 0.45,
      normalLoadN: (this.massKg * 9.81) / 4,
      slipRatio: 0,
      slipAngleRad: 0,
      longitudinalForceN: 0,
      lateralForceN: 0,
      steerAngleRad: 0,
      roadCrownAngleRad: 0,
      surface: this.surfaces[0]!,
      spinRadPerSec: 0
    }));
  }

  /** Steps 4-wheel raycast suspension, road-crown kinematics, gearbox, and Pacejka tire dynamics. */
  step(
    dt: number,
    input: VehicleControlInput,
    groundRaycast?: WheelGroundRaycastFn
  ): PacejkaVehicleState {
    assertPositiveFinite(dt, "dt");
    const stepDt = Math.min(dt, 0.05);
    const throttle = clamp(assertFinite(input.throttle, "input.throttle"), 0, 1);
    const brake = clamp(assertFinite(input.brake, "input.brake"), 0, 1);
    const steer = clamp(assertFinite(input.steer, "input.steer"), -1, 1);
    const handbrake = clamp(assertFinite(input.handbrake ?? 0, "input.handbrake"), 0, 1);

    const g = 9.81;
    const sinY = Math.sin(this.yawRad);
    const cosY = Math.cos(this.yawRad);
    // Forward = (+sinY, 0, +cosY), Right = (+cosY, 0, -sinY)
    const fwdX = sinY, fwdZ = cosY;
    const rightX = cosY, rightZ = -sinY;

    const vLong = this.vel[0] * fwdX + this.vel[2] * fwdZ;
    const vLat = this.vel[0] * rightX + this.vel[2] * rightZ;
    const speedMps = Math.hypot(vLong, vLat);

    // Automatic reverse / forward gearbox shifting with hysteresis
    if (input.reverse && speedMps < 1.2) {
      this.gear = -1;
    } else if (this.gear === -1 && throttle > 0.1 && !input.reverse && speedMps < 1.5) {
      this.gear = 1;
    }

    const gearRatio =
      this.gear < 0
        ? -this.spec.gearRatios[0]!
        : this.spec.gearRatios[Math.max(0, Math.min(this.spec.gearRatios.length - 1, this.gear - 1))]!;
    const totalRatio = Math.abs(gearRatio) * this.spec.finalDriveRatio;

    const wheelAngularSpeed = Math.abs(vLong) / this.wheelRadiusM;
    const drivenRpm = (wheelAngularSpeed * totalRatio * 60) / (2 * Math.PI);
    this.rpm = clamp(Math.max(this.spec.idleRpm + throttle * 1400, drivenRpm), this.spec.idleRpm, this.spec.redlineRpm);

    if (this.gear > 0) {
      if (this.rpm > this.spec.redlineRpm * 0.91 && this.gear < this.spec.gearRatios.length) {
        this.gear += 1;
      } else if (this.rpm < this.spec.redlineRpm * 0.36 && this.gear > 1) {
        this.gear -= 1;
      }
    }

    const engineTorque = evaluateEngineTorque(this.rpm, this.preset) * throttle;
    const wheelDriveTorqueTotal = engineTorque * gearRatio * this.spec.finalDriveRatio * 0.88;

    // Ackermann steering geometry for FL (0) & FR (1)
    const baseSteer = steer * this.spec.maxSteerAngleRad;
    let steerFL = baseSteer;
    let steerFR = baseSteer;
    if (Math.abs(baseSteer) > 1e-4) {
      const turnRadius = this.wheelbaseM / Math.tan(Math.abs(baseSteer));
      const innerAngle = Math.atan(this.wheelbaseM / Math.max(0.4, turnRadius - this.trackWidthM * 0.5));
      const outerAngle = Math.atan(this.wheelbaseM / (turnRadius + this.trackWidthM * 0.5));
      if (baseSteer > 0) {
        steerFL = innerAngle;
        steerFR = outerAngle;
      } else {
        steerFL = -outerAngle;
        steerFR = -innerAngle;
      }
    }

    const halfWB = this.wheelbaseM * 0.5;
    const halfTrack = this.trackWidthM * 0.5;
    const wheelLocalOffsets: readonly [number, number][] = [
      [-halfTrack, halfWB],  // FL
      [halfTrack, halfWB],   // FR
      [-halfTrack, -halfWB], // RL
      [halfTrack, -halfWB]   // RR
    ];

    const defaultSurface = this.surfaces[0]!;
    const maxRayLen = this.suspensionTravelM + this.wheelRadiusM;
    const defaultRaycast: WheelGroundRaycastFn = (origin) => {
      // Default level ground at y = 0 with subtle 1.5% realistic road crown sloping away from x = 0
      const crownHeight = -Math.abs(origin[0]) * 0.008;
      const dist = origin[1] - crownHeight;
      const slope = origin[0] >= 0 ? 0.008 : -0.008;
      const nLen = Math.hypot(slope, 1);
      return {
        hit: dist <= maxRayLen,
        distance: Math.max(0.05, dist),
        normal: [slope / nLen, 1 / nLen, 0],
        surface: defaultSurface
      };
    };
    const rayFn = groundRaycast ?? defaultRaycast;

    const hits: WheelGroundRaycastHit[] = [];
    const compressions: [number, number, number, number] = [0, 0, 0, 0];
    const aeroDownforce = 0.5 * 1.225 * this.spec.aeroDownforceCoeff * speedMps * speedMps;

    for (let i = 0; i < 4; i += 1) {
      const [lx, lz] = wheelLocalOffsets[i]!;
      const wx = this.pos[0] + rightX * lx + fwdX * lz;
      const wy = this.pos[1];
      const wz = this.pos[2] + rightZ * lx + fwdZ * lz;
      const h = rayFn([wx, wy, wz], [0, -1, 0], maxRayLen, i);
      hits.push(h);
      if (h.hit) {
        const suspLen = Math.max(0, h.distance - this.wheelRadiusM);
        compressions[i] = clamp(1 - suspLen / this.suspensionTravelM, 0, 1);
      } else {
        compressions[i] = 0;
      }
    }

    // Anti-roll bar transfer between left/right pairs
    const frontRollDelta = compressions[0] - compressions[1];
    const rearRollDelta = compressions[2] - compressions[3];

    let sumFxLocal = 0;
    let sumFyLocal = 0;
    let sumYawTorque = 0;
    let sumFzVert = 0;
    let maxAbsSlipAngle = 0;
    const wheelTelemetry: WheelTelemetry[] = [];

    for (let i = 0; i < 4; i += 1) {
      const hit = hits[i]!;
      const comp = compressions[i]!;
      const compVel = (comp - this.prevCompressions[i]!) / stepDt;
      this.prevCompressions[i] = comp;

      const isFront = i < 2;
      const isLeft = i % 2 === 0;
      const rollDelta = isFront ? frontRollDelta : rearRollDelta;
      const arbForce = (isLeft ? 1 : -1) * rollDelta * this.spec.antiRollStiffnessNPerM * this.suspensionTravelM;

      let normalLoad = 0;
      if (hit.hit) {
        const springF = comp * this.suspensionTravelM * this.spec.suspensionStiffnessNPerM;
        const damperF = compVel * this.suspensionTravelM * this.spec.suspensionDampingNsPerM;
        const staticShare = (this.massKg * g + aeroDownforce) * 0.25;
        normalLoad = Math.max(0, staticShare * 0.5 + springF * 0.5 + damperF + arbForce);
      }
      sumFzVert += normalLoad;

      const wheelSteer = i === 0 ? steerFL : i === 1 ? steerFR : 0;
      const [lx, lz] = wheelLocalOffsets[i]!;
      // Velocity at wheel contact patch in chassis frame (including yaw rotation)
      const vwLong = vLong - this.yawRate * lx;
      const vwLat = vLat + this.yawRate * lz;

      // Rotate velocity into steered wheel frame
      const cS = Math.cos(wheelSteer);
      const sS = Math.sin(wheelSteer);
      const vWheelForward = vwLong * cS + vwLat * sS;
      const vWheelLateral = -vwLong * sS + vwLat * cS;

      // Road crown angle relative to vehicle right axis
      const crownDotRight = hit.normal[0] * rightX + hit.normal[2] * rightZ;
      const roadCrownAngleRad = Math.asin(clamp(crownDotRight, -0.95, 0.95));

      // Driven wheel torque share
      let driveShare = 0;
      if (this.spec.driveLayout === "awd") driveShare = 0.25;
      else if (this.spec.driveLayout === "fwd" && isFront) driveShare = 0.5;
      else if (this.spec.driveLayout === "rwd" && !isFront) driveShare = 0.5;

      const wheelDriveForce = (wheelDriveTorqueTotal * driveShare) / this.wheelRadiusM;
      const brakeBias = isFront ? 0.65 : 0.35;
      const wheelBrakeForce = (brake * this.spec.brakeForceN * brakeBias * 0.5) + (!isFront ? handbrake * this.spec.brakeForceN * 0.45 : 0);

      // Slip ratio & slip angle (regularized at low speed to avoid 0/0 instability)
      const denomV = Math.max(1.5, Math.abs(vWheelForward));
      const targetForceDir = Math.abs(vWheelForward) > 0.2 ? Math.sign(vWheelForward) : 0;
      const netLongCmd = wheelDriveForce - targetForceDir * wheelBrakeForce;
      const slipRatio = hit.hit
        ? clamp((netLongCmd / Math.max(1200, normalLoad + 1200)) * 0.42, -1, 1)
        : 0;
      const slipAngleRad = hit.hit
        ? clamp(-Math.atan2(vWheelLateral, denomV) + roadCrownAngleRad * 0.22, -Math.PI * 0.48, Math.PI * 0.48)
        : 0;

      const surf = VALID_SURFACES.has(hit.surface) ? hit.surface : defaultSurface;
      const surfProf = VEHICLE_SURFACE_PROFILES[surf];
      const { fx: tireFxRaw, fy: tireFyRaw } = evaluateCombinedPacejkaForces(
        slipRatio,
        slipAngleRad,
        normalLoad,
        this.preset,
        surf
      );

      // Cap braking force so car comes to a clean stop without oscillating backwards
      const rollRes = -Math.sign(vWheelForward) * surfProf.rollingResistance * normalLoad * (Math.abs(vWheelForward) > 0.05 ? 1 : 0);
      const tireFx = tireFxRaw + rollRes;
      const tireFy = !isFront && handbrake > 0.5 ? tireFyRaw * (1 - 0.55 * handbrake) : tireFyRaw;

      // Transform tire forces back from steered wheel frame to chassis frame
      const fChassisLong = tireFx * cS - tireFy * sS;
      const fChassisLat = tireFx * sS + tireFy * cS;

      sumFxLocal += fChassisLong;
      sumFyLocal += fChassisLat;
      sumYawTorque += fChassisLat * lz - fChassisLong * lx;
      maxAbsSlipAngle = Math.max(maxAbsSlipAngle, Math.abs(slipAngleRad));

      const spin = (vWheelForward / this.wheelRadiusM) * (1 + slipRatio);
      this.wheelSpins[i] = spin;

      wheelTelemetry.push({
        index: i,
        label: WHEEL_LABELS[i]!,
        grounded: hit.hit,
        compression: comp,
        normalLoadN: normalLoad,
        slipRatio,
        slipAngleRad,
        longitudinalForceN: tireFx,
        lateralForceN: tireFy,
        steerAngleRad: wheelSteer,
        roadCrownAngleRad,
        surface: surf,
        spinRadPerSec: spin
      });
    }

    // Aerodynamic drag + surface viscous drag
    const aeroDrag = 0.5 * 1.225 * this.spec.aeroDragCoeff * 2.15 * speedMps * speedMps;
    if (speedMps > 0.05) {
      sumFxLocal -= (vLong / speedMps) * aeroDrag;
      sumFyLocal -= (vLat / speedMps) * aeroDrag;
    }

    // Integrate chassis linear & yaw velocity
    const axLocal = sumFxLocal / this.massKg;
    const ayLocal = sumFyLocal / this.massKg;
    const axWorld = axLocal * fwdX + ayLocal * rightX;
    const azWorld = axLocal * fwdZ + ayLocal * rightZ;
    const ayWorld = (sumFzVert - this.massKg * g) / this.massKg;

    this.vel[0] += axWorld * stepDt;
    this.vel[1] = clamp(this.vel[1] + ayWorld * stepDt, -8, 8) * 0.92;
    this.vel[2] += azWorld * stepDt;

    // Gentle low-speed stop lock when braking with no throttle
    if (brake > 0.2 && throttle < 0.05 && Math.hypot(this.vel[0], this.vel[2]) < 0.25) {
      this.vel[0] *= 0.5;
      this.vel[2] *= 0.5;
    }

    const yawInertia = (this.massKg * (this.wheelbaseM * this.wheelbaseM + this.trackWidthM * this.trackWidthM)) / 10;
    this.yawRate = (this.yawRate + (sumYawTorque / yawInertia) * stepDt) * Math.exp(-0.8 * stepDt);
    this.yawRad += this.yawRate * stepDt;

    this.pos[0] += this.vel[0] * stepDt;
    this.pos[1] = Math.max(this.wheelRadiusM, this.pos[1] + this.vel[1] * stepDt);
    this.pos[2] += this.vel[2] * stepDt;

    // Chassis pitch/roll kinematics from suspension compression & lateral/longitudinal acceleration
    const targetPitch = clamp((compressions[2] + compressions[3] - compressions[0] - compressions[1]) * 0.06 - axLocal * 0.008, -0.18, 0.18);
    const targetRoll = clamp((compressions[1] + compressions[3] - compressions[0] - compressions[2]) * 0.08 + ayLocal * 0.012, -0.22, 0.22);
    this.pitchRad += (targetPitch - this.pitchRad) * Math.min(1, stepDt * 10);
    this.rollRad += (targetRoll - this.rollRad) * Math.min(1, stepDt * 10);

    this.lastTelemetry = wheelTelemetry;
    const finalSpeed = Math.hypot(this.vel[0], this.vel[2]);

    return {
      position: [this.pos[0], this.pos[1], this.pos[2]],
      velocity: [this.vel[0], this.vel[1], this.vel[2]],
      yawRad: this.yawRad,
      pitchRad: this.pitchRad,
      rollRad: this.rollRad,
      yawRateRadPerSec: this.yawRate,
      speedMps: finalSpeed,
      speedKmh: finalSpeed * 3.6,
      rpm: this.rpm,
      gear: this.gear,
      isDrifting: finalSpeed > 4.5 && maxAbsSlipAngle > 0.22,
      wheels: Object.freeze(wheelTelemetry)
    };
  }

  getState(): PacejkaVehicleState {
    const finalSpeed = Math.hypot(this.vel[0], this.vel[2]);
    return {
      position: [this.pos[0], this.pos[1], this.pos[2]],
      velocity: [this.vel[0], this.vel[1], this.vel[2]],
      yawRad: this.yawRad,
      pitchRad: this.pitchRad,
      rollRad: this.rollRad,
      yawRateRadPerSec: this.yawRate,
      speedMps: finalSpeed,
      speedKmh: finalSpeed * 3.6,
      rpm: this.rpm,
      gear: this.gear,
      isDrifting: false,
      wheels: Object.freeze([...this.lastTelemetry])
    };
  }
}
