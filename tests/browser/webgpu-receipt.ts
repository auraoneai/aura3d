import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { capabilitySlug, minorOf, validateReceipt } from "../../tools/receipts/check.mjs";
import { classifyWebGpuEvidence } from "../../tools/receipts/webgpu-evidence.mjs";
import { decodePng } from "./showcase-visual-quality";

interface T4Capture {
  gitSha: string;
  primary: { vendorId: number; deviceId: number; deviceString: string } | undefined;
  adapter: { vendor: string; architecture: string; device: string; description: string; isFallbackAdapter: boolean | undefined };
  backend: string;
  png: string;
  dispatch: { workgroups: readonly number[]; invocations: number };
  outputValues: readonly number[];
}

// The directory is a self-contained receipt bundle, not the checkout's evidence tree.
export function writeT4Receipt(root: string, capture: T4Capture): string {
  const { gitSha, primary, adapter, backend, dispatch, outputValues } = capture;
  if (!/^[0-9a-f]{40}$/.test(gitSha)) throw new Error("Expected full candidate SHA");
  if (primary?.vendorId !== 0x10de || (primary.deviceId !== 0x1eb8 && !/\bT4\b/i.test(primary.deviceString)) ||
      adapter.vendor.toLowerCase() !== "nvidia" || adapter.architecture.toLowerCase() !== "turing" ||
      adapter.isFallbackAdapter !== false) throw new Error("Expected a physical NVIDIA T4 and active Turing device");
  if (dispatch.invocations !== 8 || dispatch.workgroups.join(",") !== "1,1,1" ||
      outputValues.length !== 8 || !outputValues.every(value => value === 0.75)) throw new Error("Invalid compute readback");
  const bytes = Buffer.from(capture.png, "base64");
  const { width, height, data, channels } = decodePng(bytes);
  if (width !== 96 || height !== 96) throw new Error("Unexpected WebGPU frame size");
  let sum = 0, visible = 0;
  for (let i = 0; i < data.length; i += channels) {
    const alpha = channels === 4 ? data[i + 3]! / 255 : 1;
    const luma = alpha * (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!);
    sum += luma;
    if (luma > 0) visible++;
  }
  const center = (48 * width + 48) * channels;
  if (data[center + 2]! <= data[center]! || data[center + 1]! <= data[center]!) {
    throw new Error("Missing TSL color at frame center");
  }
  const pixels = { meanLuma: sum / (width * height), nonBlackRatio: visible / (width * height) };
  const evidence = { adapter, backend, dispatch: { ...dispatch, outputValues, readbackExact: true }, render: { frames: 1 }, pixels };
  const { claim } = classifyWebGpuEvidence(evidence);
  if (claim !== "real-gpu") throw new Error("Incomplete physical WebGPU evidence");
  const version: string = JSON.parse(readFileSync("packages/engine/package.json", "utf8")).version;
  const minor = minorOf(version);
  const capability = "tsl, compute, WebGPU backend";
  const slug = capabilitySlug(capability);
  const dir = join("evidence", "receipts", slug);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const file = join(dir, sha256 + ".png");
  const spec = "tests/browser/native-shader-graph.spec.ts";
  const receipt = {
    capability, version, gitSha, renderer: "WebGPU NVIDIA Tesla T4", primary, claim, evidence,
    scene: "native shader graph TSL cube and serialized compute", date: new Date().toISOString(),
    frames: [{ file, sha256, ...pixels }], tests: [spec], scope: "workspace"
  };
  mkdirSync(join(root, dir), { recursive: true });
  mkdirSync(join(root, dirname(spec)), { recursive: true });
  copyFileSync(spec, join(root, spec));
  writeFileSync(join(root, file), bytes, { flag: "wx" });
  const validation = { repoRoot: root, minor, slug };
  const problems = validateReceipt(receipt, validation);
  if (problems.length) throw new Error(problems.join("\n"));
  const output = join(root, dir, version + ".json");
  writeFileSync(output, JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
  return output;
}
