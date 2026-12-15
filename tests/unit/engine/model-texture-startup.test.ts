import { expect, it, vi } from "vitest";
import * as root from "../../../packages/engine/src/public/index";
import { ModelTextureShareRegistry } from "../../../packages/engine/src/production-runtime/actor/ModelTextureShare";

// The root character clone API needs the texture registry before any model loads.
// Any eager glTF dependency should fail here even when a bundler can shake it.
vi.mock("../../../packages/assets/src/GLTFLoader", () => { throw new Error("eager glTF loader"); });
vi.mock("../../../packages/assets/src/GLTFAnimationRuntime", () => { throw new Error("eager glTF animation"); });
vi.mock("../../../packages/assets/src/GLTFRenderResources", () => { throw new Error("eager glTF render resources"); });

it("shares model texture leases without initializing the glTF pipeline", () => {
  expect(root.createAuraApp).toBeTypeOf("function");
  const registry = new ModelTextureShareRegistry();
  const first = registry.acquire("model");
  const second = registry.acquire("model");
  expect(second.cache).toBe(first.cache);
  first.release();
  second.release();
  expect(registry.size).toBe(0);
});
