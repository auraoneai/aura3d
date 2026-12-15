import type { createAuraApp as createApp } from "../agent-api/app/createAuraApp.js";
import { camera } from "../agent-api/nodes/camera.js";
import { lights } from "../agent-api/nodes/lights.js";
import { material } from "../agent-api/nodes/material.js";
import { primitive } from "../agent-api/nodes/primitives.js";
import { scene } from "../agent-api/nodes/scene.js";
import type { AuraAppTarget, AuraBuiltinPrimitive, AuraVec3 } from "../agent-api/nodes/types.js";
import type { StageOptions, MountedStage } from "./defineStage.js";

// An isolated convex primitive has no contact pairs or concave recesses.
// The built-in colour material is non-metallic with roughness 0.55. Keep
// preview colours neutral and leave MSAA and target selection to the app.
const convexShapes: ReadonlySet<AuraBuiltinPrimitive> = new Set([
  "box", "roundedBox", "sphere", "cylinder", "capsule", "cone", "plane", "circle"
]);

function stageEffects(options: StageOptions): StageOptions["effects"] {
  if (options.effects !== undefined) return options.effects;
  if (options.quality === "production" || options.quality === "cinematic") return;
  if (options.directional !== undefined || options.ambient === undefined || !(options.ambient > 0 && options.ambient <= 1)) return;
  const objects = Object.values(options.objects);
  const object = objects[0];
  if (objects.length !== 1 || !object || !convexShapes.has(object.shape) || object.params !== undefined ||
      object.color === undefined || object.material !== undefined || object.castShadow || object.receiveShadow) return;
  // Honour page-level production/cinematic and visual-default comparisons.
  if (typeof location !== "undefined") {
    const query = new URLSearchParams(location.search);
    const mode = query.get("aura3d-render");
    if (query.has("aura3d-defaults") || mode === "production" || mode === "cinematic" ||
        ["aura3d-tonemap", "tm", "aura3d-exp", "exp"].some(key => query.has(key))) return;
  }
  return false;
}

export function defineStageWithApp(createAuraApp: typeof createApp, options: StageOptions): (target: AuraAppTarget) => Promise<MountedStage> {
  return async target => {
    const world = scene();
    if (options.background !== undefined) world.background(options.background);
    if (options.camera !== undefined) world.camera(camera.perspective(options.camera));
    if (options.ambient !== undefined) world.add(lights.ambient({ intensity: options.ambient }));
    if (options.directional !== undefined) world.add(lights.directional(options.directional));
    const moving: { id: string; spin: AuraVec3; rotation: AuraVec3 }[] = [];
    for (const [id, { shape, color, spin, ...settings }] of Object.entries(options.objects)) {
      if (!id.trim()) throw new TypeError("Stage objects require a nonempty runtime ID");
      if (color !== undefined && settings.material !== undefined) throw new TypeError(`Choose color or material for ${id}`);
      if (spin !== undefined) {
        if (!Array.isArray(spin) || spin.length !== 3 || !spin.every(Number.isFinite)) {
          throw new TypeError(`Expected three finite spin rates for ${id}`);
        }
        moving.push({ id, spin, rotation: settings.rotation ?? [0, 0, 0] });
      }
      world.add(primitive(shape, {
        ...settings, ...(color !== undefined && { material: material.pbr({ color }) })
      }).runtime({ id }));
    }
    const effects = stageEffects(options);
    const app = createAuraApp(target, {
      autoStart: false, scene: world,
      ...(effects !== undefined && { effects }),
      ...(options.pixelRatio !== undefined && { pixelRatio: options.pixelRatio }),
      ...(options.quality !== undefined && { quality: options.quality })
    });
    try {
      await app.ready();
      const tracks = moving.map(({ id, spin, rotation }) => ({ node: app.nodes.require(id), spin, rotation }));
      let elapsed = 0;
      let disposal: Promise<void> | undefined;
      return {
        app,
        frame(dt) {
          if (disposal) throw new Error("Cannot advance a disposed stage");
          if (!Number.isFinite(dt) || dt < 0) throw new RangeError("Expected a finite nonnegative frame duration");
          elapsed += dt;
          for (const { node, spin, rotation } of tracks) {
            node.setRotation(rotation[0] + elapsed * spin[0], rotation[1] + elapsed * spin[1], rotation[2] + elapsed * spin[2]);
          }
          app.step(dt);
        },
        dispose() { return disposal ??= app.disposeAsync(); }
      };
    } catch (error) {
      await app.disposeAsync();
      throw error;
    }
  };
}
