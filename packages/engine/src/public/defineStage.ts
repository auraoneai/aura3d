import { createAuraApp } from "../agent-api/app/createAuraApp.js";
import { camera } from "../agent-api/nodes/camera.js";
import { lights } from "../agent-api/nodes/lights.js";
import { material } from "../agent-api/nodes/material.js";
import { primitive } from "../agent-api/nodes/primitives.js";
import { scene } from "../agent-api/nodes/scene.js";
import type {
  AuraApp, AuraAppTarget, AuraBuiltinPrimitive, AuraCameraSpec, AuraColor, AuraCreateAppOptions,
  AuraPrimitiveOptions, AuraVec3
} from "../agent-api/nodes/types.js";

export interface StageObject extends Pick<AuraPrimitiveOptions,
  "size" | "params" | "position" | "rotation" | "scale" | "castShadow" | "receiveShadow" | "material"> {
  readonly shape: AuraBuiltinPrimitive;
  /** PBR base color shorthand. Use either color or a complete material. */
  readonly color?: AuraColor;
  /** Euler rotation rates in radians per second, relative to the initial rotation. */
  readonly spin?: AuraVec3;
}

export interface StageOptions extends Pick<AuraCreateAppOptions, "effects" | "pixelRatio"> {
  readonly background?: AuraColor;
  readonly camera?: Omit<AuraCameraSpec, "mode">;
  readonly ambient?: number;
  /** Optional key light. Use shadow to control filtering, resolution and the shadow box. */
  readonly directional?: Parameters<typeof lights.directional>[0];
  /** Keys are the runtime IDs used by app.nodes. */
  readonly objects: Readonly<Record<string, StageObject>>;
}

export interface MountedStage {
  readonly app: AuraApp;
  /** Advance by the given number of seconds and draw once. */
  frame(dt: number): void;
  dispose(): Promise<void>;
}

/**
 * Make a reusable, externally clocked scene for previews, scrubbers and render loops.
 * Each mount owns an independent app and clock. Await dispose() before reusing a canvas.
 *
 * @example
 * const mount = defineStage({
 *   ambient: 0.7,
 *   directional: { position: [3, 4, 0], intensity: 3, shadow: true },
 *   objects: { globe: { shape: "sphere", spin: [0, 0.2, 0] }, floor: { shape: "plane", position: [0, -1, 0] } }
 * });
 * const preview = await mount(canvas);
 * preview.frame(1 / 60);
 * await preview.dispose();
 */
export function defineStage(options: StageOptions): (target: AuraAppTarget) => Promise<MountedStage> {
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
    const app = createAuraApp(target, {
      autoStart: false, scene: world,
      ...(options.effects !== undefined && { effects: options.effects }),
      ...(options.pixelRatio !== undefined && { pixelRatio: options.pixelRatio })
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
