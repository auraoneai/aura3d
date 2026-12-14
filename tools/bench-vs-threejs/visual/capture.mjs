import { createHash } from "node:crypto";

const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const pngEnd = Buffer.from("0000000049454e44ae426082", "hex");

export function captureDigest(bytes) {
  if (!bytes.subarray(0, pngSignature.length).equals(pngSignature) ||
      !bytes.subarray(-pngEnd.length).equals(pngEnd)) {
    throw new Error("expected a complete lossless PNG");
  }
  return createHash("sha256").update(bytes).digest("hex");
}
