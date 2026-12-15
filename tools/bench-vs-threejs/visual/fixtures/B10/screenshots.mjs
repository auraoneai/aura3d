// Node-side only. A canvas PNG does not include controls painted by the browser.
import sharp from "sharp";
import { captureDigest } from "../../capture.mjs";

export async function captureMobileOverlays(page) {
  const set = mode => page.evaluate(pass => globalThis.matchedScene.setOverlayPass(pass), mode);
  const result = {};
  try {
    for (const [mode, name] of [["visible", "visible"], ["text-hidden", "textHidden"], ["safe-edge", "safeEdge"]]) {
      await set(mode);
      const png = await page.screenshot({ type: "png", scale: "device", fullPage: false, caret: "hide" });
      captureDigest(png);
      const { data, info } = await sharp(png, { failOn: "warning", limitInputPixels: 16_777_216 })
        .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      if (info.channels !== 4 || info.depth !== "uchar" || (result.width &&
          (info.width !== result.width || info.height !== result.height))) throw new Error("B10 invalid overlay screenshot");
      result.width = info.width;
      result.height = info.height;
      result[name] = data;
      result[name + "Png"] = png;
    }
    return result;
  } finally {
    await set("visible");
  }
}
