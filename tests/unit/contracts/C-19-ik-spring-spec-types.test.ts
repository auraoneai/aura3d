import { describe, expect, expectTypeOf, it } from "vitest";
import {
  StubActorAnimationApi,
  type AuraActorAnimationApi,
  type AuraIkConstraintSpec,
  type AuraSpringBonesSpec
} from "../../../packages/engine/src/contracts/animation";
import type {
  Prd06ConstraintSpec,
  Prd06SpringBonesSpec
} from "../../../packages/engine/src/production-runtime/actor/TypedGLBActorAnimationSeams";

// C-19: `ik.add` / `springBones.add` take the specs the PRD-06 implementation
// accepts, not `unknown` (a typo'd kind or missing bone list fails to compile).
describe("C-19 actor animation ik/springBones spec types", () => {
  it("types the add() parameters with the implementation's spec shapes", () => {
    expectTypeOf<Parameters<AuraActorAnimationApi["ik"]["add"]>[0]>().toEqualTypeOf<AuraIkConstraintSpec>();
    expectTypeOf<AuraIkConstraintSpec>().toEqualTypeOf<Prd06ConstraintSpec>();
    expectTypeOf<Parameters<AuraActorAnimationApi["springBones"]["add"]>[0]>().toEqualTypeOf<AuraSpringBonesSpec>();
    expectTypeOf<AuraSpringBonesSpec>().toEqualTypeOf<Prd06SpringBonesSpec>();
    expectTypeOf<Parameters<AuraActorAnimationApi["ik"]["add"]>[0]>().not.toBeUnknown();
  });

  it("accepts real specs and rejects malformed ones", () => {
    const api: AuraActorAnimationApi = new StubActorAnimationApi(undefined);
    const removeIk = api.ik.add({ kind: "two-bone", root: "upper", mid: "lower", tip: "hand", target: [0, 0, 1], pole: "auto" });
    api.ik.add({ kind: "look-at", target: { socket: "head" }, bones: [{ bone: "neck", weight: 0.3 }, { bone: "head", weight: 0.7 }] });
    api.ik.add({ kind: "ccd", chain: ["a", "b", "c"], target: "reach" });
    const removeSpring = api.springBones.add({ chains: [{ bones: ["tail0", "tail1"], preset: "hair" }] });
    // @ts-expect-error unknown constraint kind
    api.ik.add({ kind: "fabrik", chain: ["a", "b"] });
    // @ts-expect-error two-bone needs root/mid/tip
    api.ik.add({ kind: "two-bone", target: [0, 0, 1] });
    // @ts-expect-error spring specs are `{ chains }`, not a bare chain
    api.springBones.add({ bones: ["tail0", "tail1"] });
    expect(typeof removeIk).toBe("function");
    expect(typeof removeSpring).toBe("function");
  });
});
