import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { assets } from "../../src/aura-assets.route";

const publicDir = new URL("../../public/", import.meta.url);

it.each(Object.values(assets))("ships the model and any advertised variants for $id", (asset) => {
  const bytes = readFileSync(new URL(`.${asset.url}`, publicDir));
  expect(bytes.length).toBe(asset.sizeBytes);
  expect(`sha256-${createHash("sha256").update(bytes).digest("hex")}`).toBe(asset.hash);

  for (const url of [asset.colliderUrl, ...Object.values(asset.variants ?? {})]) {
    if (url) expect(readFileSync(new URL(`.${url}`, publicDir)).length).toBeGreaterThan(0);
  }
});
