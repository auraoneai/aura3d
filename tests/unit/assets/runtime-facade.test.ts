import { expect, it } from "vitest";
import * as runtime from "@aura3d/assets/runtime";
import * as browser from "@aura3d/assets/browser";

it("shares the engine's synchronous asset bindings with browser consumers", () => {
  const names = Object.keys(runtime) as (keyof typeof runtime)[];
  expect(names).toContain("createAssetDecoderRegistry");
  expect(names).toContain("AssetManager");
  expect(names).not.toContain("GLTFLoader");
  expect(names).not.toContain("EXRLoader");
  for (const name of names) {
    expect(runtime[name], name).toBe(browser[name]);
  }
});
