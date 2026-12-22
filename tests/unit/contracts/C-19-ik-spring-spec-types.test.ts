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

// C-19: `ik.add` / `springBones.add` offer the specs the PRD-06 implementation accepts. Both were typed `unknown` through
// 6.4.2, so a second, deprecated overload keeps code compiling that forwards an untyped or loosely typed spec; the runtime
// rejects a malformed one (`addPrd06ActorConstraint`).
describe("C-19 actor animation ik/springBones spec types", () => {
  type Overloads<T> = T extends { (spec: infer Typed): infer A; (spec: infer Loose): infer B } ? { readonly typed: Typed; readonly loose: Loose; readonly result: A | B } : never;

  it("types the first add() overload with the implementation's spec shapes and keeps the 6.4.2 one", () => {
    expectTypeOf<Overloads<AuraActorAnimationApi["ik"]["add"]>["typed"]>().toEqualTypeOf<AuraIkConstraintSpec>();
    expectTypeOf<AuraIkConstraintSpec>().toEqualTypeOf<Prd06ConstraintSpec>();
    expectTypeOf<Overloads<AuraActorAnimationApi["springBones"]["add"]>["typed"]>().toEqualTypeOf<AuraSpringBonesSpec>();
    expectTypeOf<AuraSpringBonesSpec>().toEqualTypeOf<Prd06SpringBonesSpec>();
    expectTypeOf<Overloads<AuraActorAnimationApi["ik"]["add"]>["loose"]>().toBeUnknown();
    expectTypeOf<Overloads<AuraActorAnimationApi["springBones"]["add"]>["result"]>().toEqualTypeOf<() => void>();
  });

  it("accepts real specs, and a loosely typed one as 6.4.2 did", () => {
    const api: AuraActorAnimationApi = new StubActorAnimationApi(undefined);
    const removeIk = api.ik.add({ kind: "two-bone", root: "upper", mid: "lower", tip: "hand", target: [0, 0, 1], pole: "auto" });
    api.ik.add({ kind: "look-at", target: { socket: "head" }, bones: [{ bone: "neck", weight: 0.3 }, { bone: "head", weight: 0.7 }] });
    api.ik.add({ kind: "ccd", chain: ["a", "b", "c"], target: "reach" });
    const removeSpring = api.springBones.add({ chains: [{ bones: ["tail0", "tail1"], preset: "hair" }] });
    const forwarded: { kind: string; chain: string[]; target: unknown } = { kind: "ccd", chain: ["a", "b"], target: "reach" };
    api.ik.add(forwarded);
    expect(typeof removeIk).toBe("function");
    expect(typeof removeSpring).toBe("function");
  });
});
