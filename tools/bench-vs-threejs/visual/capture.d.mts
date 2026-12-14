import type { Buffer } from "node:buffer";

export function captureDigest(bytes: Buffer): string;
export function encodeRadiance(rgb: Float32Array, width: number, height: number): Buffer;
export function decodeRadiance(bytes: Buffer, width: number, height: number): Float32Array;
