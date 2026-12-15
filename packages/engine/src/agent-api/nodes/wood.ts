import { tsl, type TslNode } from "./tsl/index.js";

export interface AuraWoodOptions {
  /** Ring cycles per unit radius around the local Y axis. */
  readonly ring?: number;
  readonly grain?: number;
  readonly knot?: number;
  readonly scale?: number;
  readonly seed?: number;
  readonly light?: string;
  readonly dark?: string;
}

/** A continuous solid texture. Local position alone determines the cross-section, including at UV seams. */
export function woodNode({ ring = 7, grain = 0.2, knot = 0.65, scale = 1, seed = 0,
  light = "#dba974", dark = "#673721" }: AuraWoodOptions = {}): TslNode {
  if (![ring, grain, knot, scale].every(value => Number.isFinite(value) && value >= 0) || scale === 0 ||
      !Number.isSafeInteger(seed) || seed < -2147483648 || seed > 4294967295) {
    throw new RangeError("material.wood expects positive scale, nonnegative ring, grain and knot, and a 32-bit seed");
  }
  const phase = ((Math.imul(seed, 0x9e3779b1) >>> 0) / 4294967296) * Math.PI * 2;
  const p = tsl.positionLocal.mul(scale);
  const x = p.x.add(p.y.mul(1.6).add(phase).sin().mul(0.035));
  const r = x.mul(x).add(p.z.mul(p.z)).sqrt();
  const dx = x.sub(Math.cos(phase) * 0.3);
  const dy = p.y.sub(Math.sin(phase) * 0.35);
  const knotRadius = dx.mul(dx).add(dy.mul(dy).mul(0.45));
  const bend = tsl.float(knot).div(knotRadius.mul(96).add(1));
  const rings = r.mul(ring).add(bend).mul(2 * Math.PI).add(phase);
  const fibre = x.mul(170).add(p.z.mul(93)).add(p.y.mul(3)).add(bend.mul(12)).sin();
  const weight = rings.sin().mul(0.45).add(0.5).add(fibre.mul(grain)).clamp(0, 1);
  return tsl.mix(tsl.color(light), tsl.color(dark), weight);
}
