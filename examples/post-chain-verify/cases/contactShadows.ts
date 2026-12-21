/**
 * GPU verification cases for audit row 23 (`effects.contactShadows` with spot and point lights, and on glTF-extension
 * PBR receivers). Mounted by `examples/post-chain-verify/main.ts`, which reads `?case=<id>&backend=webgl2|webgpu`,
 * builds `contactShadowCases[id]({ contact })`, and sets `data-aura3d-ready` after the first complete frame plus
 * `settleSeconds`. `?contact=off` builds the same frame without the effect: pass criteria compare the two captures.
 *
 * Every case puts a 1 m subject on a floor so its base meets the floor inside the march length. The subject does not cast
 * into the shadow maps (a map shadow would already cover the whole march length), so the pair isolates the effect. The pass
 * criteria and frame budgets are listed in `examples/post-chain-verify/cases-contact-shadows.json`.
 */
import { camera, effects, lights, material, primitives, scene, type AuraSceneBuilder } from "@aura3d/engine";

export interface ContactShadowCaseContext {
  /** false for the reference capture (`?contact=off`): the same scene without `effects.contactShadows()`. */
  readonly contact: boolean;
}

export interface ContactShadowCase {
  readonly settleSeconds: number;
  readonly scene: AuraSceneBuilder;
}

const CONTACT = { length: 0.35, thickness: 0.04, steps: 16, intensity: 1 } as const;

function stage(floorMaterial = material.pbr({ color: "#9aa2ae", roughness: 0.85 })): AuraSceneBuilder {
  return scene()
    .camera(camera.perspective({ position: [0, 2.4, 5.2], target: [0, 0.4, 0], fov: 42 }))
    .add(lights.ambient({ name: "fill", intensity: 0.08 }))
    .add(primitives.plane({ name: "floor", size: [10, 10], material: floorMaterial, castShadow: false, receiveShadow: true }));
}

/** The subject stays out of the shadow maps, so every dark floor pixel beside it comes from the contact march. */
const subject = (x = 0, color = "#e2e8f0") =>
  primitives.box({ name: `subject-${x}`, size: [1, 1, 1], material: material.pbr({ color, roughness: 0.6 }), castShadow: false }).position(x, 0.5, 0);

const withContact = (builder: AuraSceneBuilder, ctx: ContactShadowCaseContext): AuraSceneBuilder =>
  ctx.contact ? builder.add(effects.contactShadows(CONTACT)) : builder;

export const contactShadowCases: Record<string, (ctx: ContactShadowCaseContext) => ContactShadowCase> = {
  /** Spot only: no directional light at all. Before row 23 this frame was identical with and without the effect. */
  "contact-spot-only": (ctx) => ({
    settleSeconds: 0.6,
    scene: withContact(stage()
      .add(lights.spot({ name: "key-spot", position: [1.2, 5, 1.5], target: [0, 0, 0], angle: Math.PI / 7, penumbra: 0.4, intensity: 80, distance: 14, shadow: true }))
      .add(subject()), ctx)
  }),
  /** Point only. */
  "contact-point-only": (ctx) => ({
    settleSeconds: 0.6,
    scene: withContact(stage()
      .add(lights.point({ name: "key-point", position: [1.4, 3.2, 1.2], intensity: 30, distance: 12, shadow: true }))
      .add(subject()), ctx)
  }),
  /** Directional + two shadow-casting points: three mask channels, each darkening only its own light. */
  "contact-mixed-dir-2-points": (ctx) => ({
    settleSeconds: 0.8,
    scene: withContact(stage()
      .add(lights.directional({ name: "sun", position: [4, 7, 3], target: [0, 0, 0], intensity: 1.2, shadow: true }))
      .add(lights.point({ name: "warm", position: [-2, 2.6, 1], intensity: 18, distance: 10, color: "#ffb070", shadow: true }))
      .add(lights.point({ name: "cool", position: [2.2, 2.6, 1], intensity: 18, distance: 10, color: "#7fb2ff", shadow: true }))
      .add(subject(-1.1, "#f1f5f9"))
      .add(subject(1.1, "#f1f5f9")), ctx)
  }),
  /** glTF-extension receiver: the floor is a clearcoat (KHR_materials_clearcoat) + sheen surface, lit by a spot. */
  "contact-extension-receiver": (ctx) => ({
    settleSeconds: 0.8,
    scene: withContact(stage(material.clearcoat({ color: "#8b94a3", roughness: 0.55, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.4 }))
      .add(lights.spot({ name: "key-spot", position: [-1.2, 5, 1.5], target: [0, 0, 0], angle: Math.PI / 7, penumbra: 0.4, intensity: 80, distance: 14, shadow: true }))
      .add(subject()), ctx)
  })
};
