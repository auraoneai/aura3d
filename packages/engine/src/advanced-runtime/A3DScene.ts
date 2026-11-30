import { Scene, type Mesh, type MeshOptions } from "@aura3d/scene";
import type { RenderSource, Geometry, RenderMaterial, MorphTargetDelta } from "@aura3d/rendering";

/**
 * Options of `A3DScene.createRenderableMesh`: the mesh options plus what to draw. `geometry` and
 * `material` are either the id of a resource already added to the scene or the resource itself, which is
 * then stored under `geometryId` / `materialId` or a generated id (`geometry:1`, `material:1`, ...).
 */
export interface A3DSceneMeshOptions extends Omit<MeshOptions, "renderable"> {
  readonly geometry: string | Geometry;
  readonly material: string | RenderMaterial;
  readonly geometryId?: string;
  readonly materialId?: string;
}

/**
 * Options of `A3DScene.toRenderSource`: any `RenderSource` setting except the scene itself. The three
 * library fields replace the scene's own libraries when given.
 */
export interface A3DSceneRenderSourceOptions extends Omit<RenderSource, "scene" | "geometryLibrary" | "materialLibrary" | "morphTargetLibrary"> {
  readonly geometryLibrary?: RenderSource["geometryLibrary"];
  readonly materialLibrary?: RenderSource["materialLibrary"];
  readonly morphTargetLibrary?: RenderSource["morphTargetLibrary"];
}

/**
 * A `Scene` that keeps its geometries, materials and morph targets next to its nodes, so it can be
 * rendered without separate libraries. `createRenderableMesh` registers the resources, creates the mesh
 * and adds it under `root`; `toRenderSource()` returns the source to pass to `Renderer.render`
 * (auto-framed and frustum-culled unless overridden). `dispose()` disposes the nodes and every geometry
 * and material in the libraries, so do not share those with another scene.
 *
 * @example
 * ```ts
 * import { A3DScene, Geometry, Renderer, UnlitMaterial } from "@aura3d/engine/renderer";
 *
 * const scene = new A3DScene();
 * const crate = scene.createRenderableMesh({ name: "crate", geometry: Geometry.cube(1), material: new UnlitMaterial() });
 * crate.transform.setPosition(0, 0.5, 0);
 * const renderer = await Renderer.create({ backend: "mock", width: 320, height: 180 });
 * console.log(renderer.render(scene.toRenderSource()).drawCalls); // 1
 * scene.dispose();
 * ```
 */
export class A3DScene extends Scene {
  readonly geometryLibrary = new Map<string, Geometry>();
  readonly materialLibrary = new Map<string, RenderMaterial>();
  readonly morphTargetLibrary = new Map<string, readonly MorphTargetDelta[]>();

  private generatedGeometryId = 0;
  private generatedMaterialId = 0;

  addGeometry(id: string, geometry: Geometry): this {
    if (!id.trim()) throw new Error("A3DScene geometry id is required.");
    this.geometryLibrary.set(id, geometry);
    return this;
  }

  addMaterial(id: string, material: RenderMaterial): this {
    if (!id.trim()) throw new Error("A3DScene material id is required.");
    this.materialLibrary.set(id, material);
    return this;
  }

  addMorphTargets(id: string, morphTargets: readonly MorphTargetDelta[]): this {
    if (!id.trim()) throw new Error("A3DScene morph target id is required.");
    this.morphTargetLibrary.set(id, morphTargets);
    return this;
  }

  createRenderableMesh(options: A3DSceneMeshOptions): Mesh {
    const geometry = this.resolveGeometryHandle(options.geometry, options.geometryId);
    const material = this.resolveMaterialHandle(options.material, options.materialId);
    const mesh = this.createMesh({
      ...options,
      renderable: { geometry, material }
    });
    this.root.addChild(mesh);
    return mesh;
  }

  toRenderSource(options: A3DSceneRenderSourceOptions = {}): RenderSource {
    return {
      cameraPolicy: "auto-frame",
      frustumCulling: true,
      ...options,
      scene: this,
      geometryLibrary: options.geometryLibrary ?? this.geometryLibrary,
      materialLibrary: options.materialLibrary ?? this.materialLibrary,
      morphTargetLibrary: options.morphTargetLibrary ?? this.morphTargetLibrary
    };
  }

  override dispose(): void {
    super.dispose();
    for (const geometry of this.geometryLibrary.values()) geometry.dispose();
    for (const material of this.materialLibrary.values()) {
      if (isDisposableResource(material)) material.dispose();
    }
    this.geometryLibrary.clear();
    this.materialLibrary.clear();
    this.morphTargetLibrary.clear();
  }

  private resolveGeometryHandle(geometry: string | Geometry, preferredId?: string): string {
    if (typeof geometry === "string") {
      if (!this.geometryLibrary.has(geometry)) throw new Error(`A3DScene missing geometry resource: ${geometry}`);
      return geometry;
    }
    const id = preferredId ?? `geometry:${++this.generatedGeometryId}`;
    this.addGeometry(id, geometry);
    return id;
  }

  private resolveMaterialHandle(material: string | RenderMaterial, preferredId?: string): string {
    if (typeof material === "string") {
      if (!this.materialLibrary.has(material)) throw new Error(`A3DScene missing material resource: ${material}`);
      return material;
    }
    const id = preferredId ?? `material:${++this.generatedMaterialId}`;
    this.addMaterial(id, material);
    return id;
  }
}

function isDisposableResource(value: unknown): value is { dispose(): void } {
  return typeof value === "object" && value !== null && "dispose" in value && typeof value.dispose === "function";
}
