import type { WebXRDepthSample } from "@aura3d/input";

export function readXRDepthMeters(depth: WebXRDepthSample, x: number, y: number): number | null {
  const { data, dataFormat, transform: m, width, height, rawValueToMeters } = depth;
  if (!data || !dataFormat || !m || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
  const w = m[3]! * x + m[7]! * y + m[15]!;
  const u = (m[0]! * x + m[4]! * y + m[12]!) / w;
  const v = (m[1]! * x + m[5]! * y + m[13]!) / w;
  if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) return null;
  const bytes = ArrayBuffer.isView(data) ? new DataView(data.buffer, data.byteOffset, data.byteLength) : new DataView(data);
  const stride = dataFormat === "float32" ? 4 : 2;
  const offset = (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width))) * stride;
  if (offset + stride > bytes.byteLength) return null;
  const raw = dataFormat === "float32" ? bytes.getFloat32(offset, true) : bytes.getUint16(offset, true);
  const meters = raw * rawValueToMeters;
  return raw > 0 && Number.isFinite(meters) && meters > 0 ? meters : null;
}
