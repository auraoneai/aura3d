import type { Page } from "@playwright/test";
import { emitFile, gitSha, receiptRenderer, sha256, writeReceipt } from "./receipts-lib";
import { analyzePng, comparePngBuffers, decodePng } from "./showcase-visual-quality";

/** Use composited canvas pixels so a blank presentation cannot pass on draw calls alone. */
export async function reactFrame(page: Page) {
  const canvas = page.locator("canvas.scene");
  const renderer = await canvas.evaluate(element => {
    const gl = (element as HTMLCanvasElement).getContext("webgl2");
    if (!gl || gl.isContextLost()) throw new Error("No active React WebGL2 context");
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    return String(gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
  });
  const png = await canvas.screenshot({ type: "png", scale: "css" });
  const stats = analyzePng(png);
  if (stats.width !== 320 || stats.height !== 192 || stats.nonBackgroundRatio < 0.001 || stats.lumaVariance < 1) {
    throw new Error(`React triangle scene was blank or failed to resize: ${JSON.stringify(stats)}`);
  }
  const { data, channels, width, height } = decodePng(png);
  let nonBlack = 0;
  for (let i = 0; i < data.length; i += channels) {
    if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) > 8) nonBlack++;
  }
  return { png, renderer, meanLuma: stats.lumaMean, nonBlackRatio: nonBlack / (width * height) };
}

type Frame = Awaited<ReturnType<typeof reactFrame>>;

export function recordReactLifecycle(
  before: Frame, after: Frame, version: string,
  checks: Readonly<Record<string, string | number | boolean>> & { reactVersion: string }
): void {
  const capability = "react-" + checks.reactVersion.split(".")[0] + "-lifecycle";
  const delta = comparePngBuffers(before.png, after.png);
  if (before.renderer !== after.renderer || delta.meanChannelDelta < 1) {
    throw new Error(`React scene update did not change visible pixels on the same renderer: ${JSON.stringify(delta)}`);
  }
  const frames = [before, after].map(({ png, meanLuma, nonBlackRatio }, index) => {
    const label = index === 0 ? "hydrated" : "updated";
    const file = `evidence/receipts/${capability}/${version}/${label}.png`;
    emitFile(file, png);
    return { file, label, sha256: sha256(png), meanLuma, nonBlackRatio };
  });
  writeReceipt({
    capability, version, gitSha: gitSha(), renderer: receiptRenderer(before.renderer),
    scene: "Packed StrictMode AuraCanvas with two GLB triangles, resized after hydration and updated in place",
    frames, tests: ["tests/browser/native-react-lifecycle.spec.ts"], date: new Date().toISOString(),
    checks: { ...checks, meanChannelDelta: delta.meanChannelDelta }
  });
}
