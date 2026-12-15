import {
  composeExportScene, sceneFromGLTFAsset, sceneFromRenderItems, throwIfExportAborted,
  type AuraExportCamera, type AuraExportDependency, type AuraExportLight, type AuraExportNode,
  type AuraExportScene, type AuraExportWarning
} from "@aura3d/assets/exporters";
import type { Texture } from "@aura3d/rendering";
import type { AuraRuntimeNodeRegistry, AuraSceneNode, AuraSceneSnapshot, WebGLRenderController } from "../nodes/types.js";
import { createCameraProjection, resolveCameraClipping } from "../RootRuntimeSupport.js";
import { colorToLinearRgba } from "../colorUtils.js";
import { localMatrixOf, lookAtWorldQuaternion } from "../sceneGraph.js";
import { shouldNormalizeModelNode } from "../sceneMath.js";
import { productionActorModelBounds } from "../compiler/actors.js";
import { sampleCameraFrame } from "../compiler/camera.js";
import { createModelMatrixV2, sourceSceneNodeOf } from "../compiler/sceneGraph.js";
import { createProductionInstanceColors, createProductionInstanceTransforms, createProductionInstanceTransformsFromMatrices,
  createProductionModelInstanceTransforms } from "../compiler/primitives.js";
import { runtimeNodeHandleForSceneNode } from "./runtimeNodes.js";

type Resources = ReturnType<NonNullable<WebGLRenderController["exportResources"]>>;

// Primitive bitmaps may be shared and owned by the renderer. Copy pixels
// synchronously before relinquishing the current resource generation.
function encodeBitmap(texture: Texture, index: number): AuraExportDependency | undefined {
  if (typeof document === "undefined" || texture.format !== "rgba8") return;
  const canvas = document.createElement("canvas");
  canvas.width = texture.width;
  canvas.height = texture.height;
  try {
    const context = canvas.getContext("2d");
    if (!context) return;
    if (texture.data instanceof Uint8Array || texture.data instanceof Uint8ClampedArray) {
      context.putImageData(new ImageData(Uint8ClampedArray.from(texture.data), canvas.width, canvas.height), 0, 0);
    } else if (texture.source) context.drawImage(texture.source as CanvasImageSource, 0, 0);
    else return;
    const url = canvas.toDataURL("image/png");
    if (!url.startsWith("data:image/png;base64,")) return;
    const data = Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), c => c.charCodeAt(0));
    return { name: `texture-${index}.png`, mimeType: "image/png", data };
  } catch {
    // The render-item bridge reports unreadable/tainted textures by slot.
    return;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** Use mounted, app-local pre-draw resources, including culled/off-camera nodes. */
export function snapshotAppScene(snapshot: AuraSceneSnapshot, resources: Resources, registry: AuraRuntimeNodeRegistry,
  aspect: number, time: number, signal?: AbortSignal): AuraExportScene {
  throwIfExportAborted(signal);
  const nodes: AuraExportNode[] = [], lights: AuraExportLight[] = [], sourceWarnings: AuraExportWarning[] = [];
  const attachments: { parent: number; scene: AuraExportScene }[] = [];
  const warn = (path: string, message: string) => sourceWarnings.push({ path, code: "APP_EXPORT_PARTIAL", message });
  const camera = snapshot.camera;
  const { near: znear, far: zfar } = resolveCameraClipping(camera);
  const projection = createCameraProjection(camera, aspect);
  const { eye, target } = sampleCameraFrame(snapshot, camera, time, registry);
  const active: AuraExportCamera = camera.mode === "orthographic" || camera.mode === "isometric"
    ? { type: "orthographic", orthographic: { xmag: 1 / projection[0]!, ymag: 1 / projection[5]!, znear, zfar } }
    : { type: "perspective", perspective: { aspectRatio: aspect, yfov: 2 * Math.atan(1 / projection[5]!), znear, zfar } };
  nodes.push({ name: "AppCamera", camera: 0, translation: [...eye], rotation: [...lookAtWorldQuaternion(eye, target, camera.up)] });
  if (camera.viewOffset || camera.filmOffset) warn("camera", "Off-axis projection is approximated by a centred frustum.");

  // A flattened entry can map back to its source via the compiler's WeakMap.
  // Legacy mounts without identity links keep the order within each kind.
  function lookup<T extends { node: AuraSceneNode }>(entries: readonly T[]) {
    const remaining = new Set(entries);
    const sources = new Map(entries.map(entry => [sourceSceneNodeOf(entry.node) ?? entry.node, entry]));
    return (node: AuraSceneNode) => {
      const id = "runtime" in node && node.runtime?.id;
      const direct = sources.get(node);
      const entry = direct && remaining.has(direct) ? direct : [...remaining].find(({ node: candidate }) =>
        id ? "runtime" in candidate && candidate.runtime?.id === id :
          "name" in candidate && "name" in node && candidate.name === node.name);
      if (entry) remaining.delete(entry);
      return entry;
    };
  }
  const actorFor = lookup(resources.actors), primitiveFor = lookup(resources.primitives);
  const visit = (source: AuraSceneNode): number[] => {
    throwIfExportAborted(signal);
    if (source.kind !== "model" && source.kind !== "primitive" && source.kind !== "group" && source.kind !== "light") {
      warn(source.kind, "This app node has no interchange representation.");
      return [];
    }
    const id = "runtime" in source ? source.runtime?.id : undefined;
    const live = (runtimeNodeHandleForSceneNode(registry, source) ?? (id ? registry.get(id) : undefined))?.snapshot();
    const pose = live ? { position: live.position, rotation: live.rotation, scale: live.scale, pivot: live.pivot } : {};
    const name = source.name ?? id ?? source.kind;
    const parent = nodes.length;
    let metadata: Record<string, unknown> | undefined;
    if (source.userData) {
      try { metadata = structuredClone(source.userData); }
      catch { warn(name, "Non-cloneable app metadata omitted."); }
    }
    if (live?.visible === false || (source.kind === "model" && !source.visible))
      warn(name, "Hidden geometry was included because interchange does not preserve app visibility.");
    nodes.push({ name, metadata });
    if (source.kind === "group") {
      nodes[parent] = { name, metadata, matrix: [...localMatrixOf({ ...source, ...pose }, new Float32Array(16))], children: source.children.flatMap(visit) };
    } else if (source.kind === "light") {
      if (source.light !== "directional" && source.light !== "spot" && source.light !== "point") {
        warn(name, `${source.light} lighting cannot be represented as a punctual light.`);
        nodes.pop();
        return [];
      }
      const [r, g, b] = colorToLinearRgba(source.color ?? "#ffffff");
      const outer = source.angle ?? Math.PI / 4;
      const light = lights.push({ name, type: source.light, intensity: source.intensity, color: [r, g, b],
        ...(source.light !== "directional" && source.distance ? { range: source.distance } : {}),
        ...(source.light === "spot" ? { spot: { outerConeAngle: outer, innerConeAngle: outer * (1 - (source.penumbra ?? 0)) } } : {}) }) - 1;
      const quaternion = source.target ? lookAtWorldQuaternion(live?.position ?? source.position ?? [0, 0, 0], source.target) : source.quaternion;
      nodes[parent] = { name, metadata, light, matrix: [...localMatrixOf({ ...source, ...pose, quaternion }, new Float32Array(16))] };
    } else if (source.kind === "model") {
      const entry = actorFor(source);
      if (!entry) { warn(name, "Model has no mounted asset."); return [parent]; }
      const { pipeline } = entry.actor;
      const bounds = productionActorModelBounds(source.asset, entry.actor);
      const model = { ...source, ...pose };
      const instances = live?.instances ?? source.instances;
      const attach = (index: number, instance?: number) => {
        const scene = sceneFromGLTFAsset(pipeline.asset, pipeline.resources.scene);
        const color = instance === undefined ? undefined : source.instanceColors?.[instance];
        if (color !== undefined) {
          const tint = colorToLinearRgba(color);
          // Keep the identity of the detached material for pointer tracks.
          for (const material of scene.materials ?? []) {
            const base = material.baseColor ?? [1, 1, 1, 1];
            Object.assign(material, { baseColor: tint.map((v, i) => v * base[i]!) });
          }
        }
        attachments.push({ parent: index, scene });
      };
      if (instances) {
        const transforms = createProductionModelInstanceTransforms(instances, model, bounds, time);
        const children = instances.map((_, i) => {
          throwIfExportAborted(signal);
          const child = nodes.push({ name: `${name}_${i}`, matrix: [...transforms.subarray(i * 16, i * 16 + 16)] }) - 1;
          attach(child, i);
          return child;
        });
        nodes[parent] = { name, metadata, children };
        if (source.instanceColors && source.instanceColorTarget && source.instanceColorTarget !== "base") warn(name, "Model instance tints use the base colour target.");
      } else {
        nodes[parent] = { name, metadata, matrix: [...createModelMatrixV2(model, bounds, shouldNormalizeModelNode(model), time)] };
        attach(parent);
      }
      if (source.material) warn(name, "Imported materials retain asset values before app overrides.");
    } else {
      const entry = primitiveFor(source);
      const resource = entry?.resources[entry.currentLodIndex] ?? entry?.resources[0];
      if (!resource) { warn(name, "Primitive has no mounted geometry."); return [parent]; }
      const instances = live?.instances ?? source.instances;
      const instanceTransforms = live?.instanceMatrices ? createProductionInstanceTransformsFromMatrices(live.instanceMatrices, source)
        : instances ? createProductionInstanceTransforms(instances, source) : undefined;
      const instanceColors = live?.instanceRgba ?? (instanceTransforms ? createProductionInstanceColors(source.instanceColors, instanceTransforms.length / 16) : undefined);
      const primitive = { ...source, ...pose, ...(instanceTransforms ? { size: 1 } : {}) };
      nodes[parent] = { name, metadata, matrix: [...createModelMatrixV2(primitive, resource.bounds, false, time)] };
      let nextImage = 0;
      attachments.push({ parent, scene: sceneFromRenderItems([{ geometry: resource.geometry, material: resource.texturedMaterial ?? resource.material,
        label: resource.name, instanceTransforms, instanceColors }], { encodeTexture: texture => encodeBitmap(texture, nextImage++) }) });
      if (resource.textureStatus === "pending" || resource.textureStatus === "fallback") warn(name, `Primitive texture status: ${resource.textureStatus}`);
    }
    return [parent];
  };
  const roots = [0, ...snapshot.nodes.flatMap(visit)];
  return composeExportScene({ nodes, roots, cameras: [active], lights, sourceWarnings }, attachments);
}
