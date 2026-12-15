import { Fn, If, Loop, TSL_MAX_STATIC_LOOP, construct, op, toNode, tslError, type TslInput, type TslNode } from "./ir.js";
import { tslBsdf } from "./bsdf.js";

function checked(input: TslInput, type: "vec2" | "vec3" | "float"): TslNode {
  const x = toNode(input);
  return x.type === type ? x : tslError("tsl-type-mismatch", `Expected ${type}, got ${x.type}`);
}
function positive(input: TslInput): TslNode {
  const x = checked(input, "float");
  if (x.data.k === "const" && x.data.value[0]! <= 0) return tslError("invalid-tsl-graph", "Distance must be positive");
  return x.max(1e-7);
}
export interface Ray {
  /** World-space origin relative to the environment capture position. */
  readonly origin: TslInput;
  readonly direction: TslInput;
}

/** Intersect the sky sphere and the plane y=-height and sample the nearer surface.
 * The camera must be inside the sphere and above the ground. */
function groundedSkybox({ origin, direction, height, radius }: Ray & { height: TslInput; radius: TslInput }): TslNode {
  const o = checked(origin, "vec3"), d = checked(direction, "vec3").normalize();
  const h = positive(height), r = positive(radius);
  const b = o.dot(d);
  const sphere = b.mul(b).add(r.mul(r)).sub(o.dot(o)).max(0).sqrt().sub(b);
  const plane = o.y.add(h).div(d.y.negate().max(1e-7));
  const t = op("select", d.y.lessThan(0), plane.min(sphere), sphere);
  return o.add(d.mul(t)).normalize();
}

/** Signed-distance sphere tracing. Return the hit distance or -1 after exhausting
 * the budget. The callback runs at most maxSteps times per ray on the GPU. */
function raymarch({ origin, direction, distance, maxSteps, maxDistance, epsilon = 0.001 }: Ray & {
  distance: (position: TslNode) => TslInput;
  maxSteps: number;
  maxDistance: TslInput;
  epsilon?: TslInput;
}): TslNode {
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > TSL_MAX_STATIC_LOOP) {
    return tslError("invalid-tsl-graph", `maxSteps must be an integer from 1 to ${TSL_MAX_STATIC_LOOP}`);
  }
  const o = checked(origin, "vec3"), d = checked(direction, "vec3").normalize();
  const limit = positive(maxDistance), threshold = positive(epsilon);
  return Fn(() => {
    const t = toNode(0).toVar(), hit = toNode(-1).toVar();
    Loop(maxSteps, () => {
      If(t.lessThanEqual(limit).and(hit.lessThan(0)), () => {
        const step = checked(distance(o.add(d.mul(t))), "float").toVar();
        If(step.lessThanEqual(threshold), () => { hit.assign(t); }).Else(() => { t.addAssign(step); });
      });
    });
    return hit;
  })();
}

/** Low-discrepancy R2 sequence in the unit square. */
function rNoise(index: TslInput): TslNode {
  const g = 1.324717957244746;
  return checked(index, "float").mul([1 / g, 1 / (g * g)]).add(0.5).fract();
}

/** Offset in UV units. Explicit pixel offsets let all temporal passes reuse a camera sample. */
function taaJitter(resolution: TslInput, offsetPixels: TslInput): TslNode {
  return checked(offsetPixels, "vec2").div(checked(resolution, "vec2").max(1));
}

/** Positive linear view depths in the same units as fadeDistance. */
function softParticleFade(sceneDepth: TslInput, particleDepth: TslInput, fadeDistance: TslInput): TslNode {
  return checked(sceneDepth, "float").sub(checked(particleDepth, "float")).div(positive(fadeDistance)).saturate();
}

function specularBRDF(options: {
  normal: TslInput; viewDirection: TslInput; lightDirection: TslInput; roughness: TslInput; f0: TslInput;
}): TslNode {
  const n = checked(options.normal, "vec3").normalize(), v = checked(options.viewDirection, "vec3").normalize();
  const l = checked(options.lightDirection, "vec3").normalize(), sum = v.add(l);
  const h = sum.div(sum.length().max(1e-7));
  const dotNL = n.dot(l), dotNV = n.dot(v), roughness = checked(options.roughness, "float").saturate();
  const brdf = tslBsdf.BRDF_GGX({ f0: options.f0, alpha: roughness.mul(roughness), dotNL, dotNV, dotNH: n.dot(h), dotVH: v.dot(h) });
  return op("select", dotNL.min(dotNV).greaterThan(0), brdf, brdf.type === "vec3" ? construct("vec3", [0]) : 0);
}

export const viewMath = { groundedSkybox, raymarch, rNoise, taaJitter, softParticleFade, specularBRDF };
