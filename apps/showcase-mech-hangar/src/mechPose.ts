// Pure quaternion helpers for the socketed mech (no engine imports): runtime handles take Euler rotations in the
// engine's default "ZYX" order (three.js Euler semantics), so socket quaternions are converted here. The unit test
// round-trips quatToEulerZYX through the engine's own orderedEulerToQuat.
export type Quat = readonly [number, number, number, number];

export function quatMul(a: Quat, b: Quat): [number, number, number, number] {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz
  ];
}

/** Rotation of `angle` radians about the parent-frame X axis applied after `q` (shoulder pitch in the mech frame). */
export function pitchAfter(q: Quat, angle: number): [number, number, number, number] {
  return quatMul([Math.sin(angle / 2), 0, 0, Math.cos(angle / 2)], q);
}

/** Quaternion -> Euler in "ZYX" order with three.js `Euler.setFromRotationMatrix` semantics. */
export function quatToEulerZYX([x, y, z, w]: Quat): [number, number, number] {
  const m11 = 1 - 2 * (y * y + z * z), m21 = 2 * (x * y + w * z), m31 = 2 * (x * z - w * y);
  const m32 = 2 * (y * z + w * x), m33 = 1 - 2 * (x * x + y * y), m12 = 2 * (x * y - w * z), m22 = 1 - 2 * (x * x + z * z);
  const ey = Math.asin(Math.min(1, Math.max(-1, -m31)));
  if (Math.abs(m31) < 0.9999999) return [Math.atan2(m32, m33), ey, Math.atan2(m21, m11)];
  return [0, ey, Math.atan2(-m12, m22)];
}

/** Rotate vector `v` by unit quaternion `q`. */
export function rotateVec(q: Quat, v: readonly [number, number, number]): [number, number, number] {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
