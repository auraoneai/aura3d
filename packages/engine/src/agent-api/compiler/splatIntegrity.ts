// SHA-256 integrity comparison shared by the splat and scalar-volume asset leases.
import type { AssetIntegrity } from "@aura3d/assets/browser";

export function canonicalSplatDigest(value: string): string {
  const digest = value.replace(/^sha256-/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error("Invalid asset SHA-256 digest");
  return `sha256-${digest}`;
}

export function sameSplatIntegrity(a: AssetIntegrity, b: AssetIntegrity): boolean {
  if (a.version !== 1 || b.version !== 1 || canonicalSplatDigest(a.digest) !== canonicalSplatDigest(b.digest)) return false;
  const left = Object.entries(a.dependencies ?? {}).sort(([x], [y]) => x.localeCompare(y));
  const right = Object.entries(b.dependencies ?? {}).sort(([x], [y]) => x.localeCompare(y));
  return left.length === right.length && left.every(([key, value], index) =>
    key === right[index]?.[0] && canonicalSplatDigest(value) === canonicalSplatDigest(right[index]![1]));
}
