import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { writeT4Receipt } from "../../browser/webgpu-receipt";

const example = {
  gitSha: "1".repeat(40), primary: { vendorId: 0x10de, deviceId: 0x1eb8, deviceString: "" },
  adapter: { vendor: "nvidia", architecture: "turing", device: "", description: "", isFallbackAdapter: false },
  backend: "webgpu", dispatch: { workgroups: [1, 1, 1], invocations: 8 }, outputValues: Array(8).fill(0.75)
};

describe("WebGPU physical receipt validation using synthetic input", () => {
  it("binds the PNG and decodes luminance and non-black coverage from its pixels", async () => {
    const root = mkdtempSync(join(tmpdir(), "t4-receipt-test-"));
    try {
      const bytes = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#000000" } })
        .composite([{ input: { create: { width: 48, height: 96, channels: 3, background: "#0080ff" } }, left: 48, top: 0 }])
        .png().toBuffer();
      const path = writeT4Receipt(root, { ...example, png: bytes.toString("base64") });
      const receipt = JSON.parse(readFileSync(path, "utf8"));
      expect(receipt.claim).toBe("real-gpu");
      expect(receipt.evidence.dispatch.readbackExact).toBe(true);
      expect(receipt.frames[0].meanLuma).toBeCloseTo((0.7152 * 128 + 0.0722 * 255) / 2, 6);
      expect(receipt.frames[0].nonBlackRatio).toBe(0.5);
      expect(receipt.frames[0].sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
      expect(readFileSync(join(root, receipt.frames[0].file))).toEqual(bytes);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("rejects a blank frame", async () => {
    const png = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#000000" } })
      .png().toBuffer();
    expect(() => writeT4Receipt("", { ...example, png: png.toString("base64") })).toThrow(/TSL color/);
  });

  it("rejects stale or unproven inputs before reading a screenshot", () => {
    for (const patch of [
      { gitSha: "unbound" }, { primary: undefined }, { primary: { ...example.primary, deviceId: 0 } },
      { adapter: { ...example.adapter, isFallbackAdapter: undefined } },
      { adapter: { ...example.adapter, isFallbackAdapter: true } },
      { adapter: { ...example.adapter, architecture: "swiftshader" } },
      { outputValues: [0.75] }, { outputValues: Array(8).fill(0.74) },
      { dispatch: { workgroups: [0, 1, 1], invocations: 8 } }
    ]) expect(() => writeT4Receipt("", { ...example, png: "", ...patch })).toThrow(/candidate|physical|compute/);
  });
});
