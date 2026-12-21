import type { createAuraApp as createApp } from "../agent-api/app/createAuraApp.js";
import { AuraNodeBuilder } from "../agent-api/nodes/builder.js";
import { camera } from "../agent-api/nodes/camera.js";
import { material } from "../agent-api/nodes/materialTslBridge.js";
import { ignoredOptionsNote } from "../agent-api/nodes/optionDiagnostics.js";
import { primitive } from "../agent-api/nodes/primitives.js";
import { scene } from "../agent-api/nodes/scene.js";
import { assertPureAuraColorOption } from "../agent-api/sceneMathCore.js";
import type { AuraAppTarget, AuraBuiltinPrimitive, AuraLightNode, AuraVec3 } from "../agent-api/nodes/types.js";
import type { StageOptions, MountedStage } from "./defineStage.js";

const AMBIENT_KEYS = ["name", "intensity", "color"] as const;
const DIRECTIONAL_KEYS = ["name", "position", "targetHandle", "target", "intensity", "color", "shadow", "castShadow"] as const;

function buildAmbientLight(intensity: number): AuraNodeBuilder<AuraLightNode> {
  const options = { intensity };
  return new AuraNodeBuilder<AuraLightNode>({
    kind: "light",
    light: "ambient",
    ...ignoredOptionsNote("lights.ambient", options, AMBIENT_KEYS),
    name: undefined,
    intensity: options.intensity ?? 0.28,
    color: "#ffffff"
  });
}

function buildDirectionalLight(options: NonNullable<StageOptions["directional"]>): AuraNodeBuilder<AuraLightNode> {
  assertPureAuraColorOption(options.color, "lights.directional({ color })");
  let targetHandlePart: Pick<AuraLightNode, "targetHandle"> = {};
  if (options.targetHandle !== undefined) {
    if (options.target !== undefined) throw new TypeError("Specify either target or targetHandle.");
    const id = options.targetHandle?.id;
    if (typeof id !== "string" || !id.trim()) throw new TypeError("A light targetHandle requires a runtime id.");
    targetHandlePart = { targetHandle: { id } };
  }
  const shadow = options.shadow !== undefined ? options.shadow : options.castShadow === true ? true : undefined;
  return new AuraNodeBuilder<AuraLightNode>({
    kind: "light",
    light: "directional",
    ...targetHandlePart,
    ...ignoredOptionsNote("lights.directional", options, DIRECTIONAL_KEYS),
    name: options.name,
    position: options.position ?? [3, 4, 3],
    ...(options.target !== undefined ? { target: options.target } : {}),
    intensity: options.intensity ?? 1.5,
    color: options.color ?? "#ffffff",
    shadow
  });
}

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

/** Creates the stage's app: `createAuraApp` itself, or a loader that imports the full runtime only when needed. */
export type StageAppFactory = (...args: Parameters<typeof createApp>) => ReturnType<typeof createApp> | Promise<ReturnType<typeof createApp>>;

export function defineStageWithApp(createAuraApp: StageAppFactory, options: StageOptions): (target: AuraAppTarget) => Promise<MountedStage> {
  return async target => {
    const world = scene();
    if (options.background !== undefined) world.background(options.background);
    if (options.camera !== undefined) world.camera(camera.perspective(options.camera));
    if (options.ambient !== undefined) world.add(buildAmbientLight(options.ambient));
    if (options.directional !== undefined) world.add(buildDirectionalLight(options.directional));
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
    const app = await createAuraApp(target, {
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
