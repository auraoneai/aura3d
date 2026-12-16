import { describe, expect, it, vi } from "vitest";
import { CallbackLoader, loadObjectDocument, materials } from "../../../packages/assets/src/index";
import { Texture, TexturedPBRMaterial } from "../../../packages/rendering/src/index";
import { compileShaderGraph } from "../../../packages/rendering/src/program/ShaderGraphCompiler";
import { HemisphereLight, InstancedMesh, SkinnedMesh } from "../../../packages/scene/src/index";
import {
  NodeFrame, NodeLoader, NodeMaterialLoader, NodeMaterialObserver, NodeObjectLoader,
  importNodeObjects, loadNodeObjects
} from "../../../packages/engine/src/public/shader-graph-runtime";

describe("Workstream B2 Batch 2: Loaders, MaterialLoader, ObjectDocument, NodeObjectLoader", () => {
  it("L491/L493: exports CallbackLoader publicly and supports path/headers/credentials/crossOrigin", () => {
    class CustomLoader extends CallbackLoader<string> {
      override load(url: string, onLoad?: (v: string) => void): void {
        onLoad?.(this.path + url);
      }
    }
    const loader = new CustomLoader()
      .setPath("/assets/")
      .setCrossOrigin("use-credentials")
      .setWithCredentials(true)
      .setRequestHeader({ Authorization: "Bearer test" });
    expect(loader.path).toBe("/assets/");
    expect(loader.crossOrigin).toBe("use-credentials");
    expect(loader.withCredentials).toBe(true);
    expect(loader.requestHeader).toEqual({ Authorization: "Bearer test" });
    let loaded = "";
    loader.load("scene.json", (v) => { loaded = v; });
    expect(loaded).toBe("/assets/scene.json");
  });

  it("L494: MaterialLoader binds normal/metallicRoughness/occlusion/emissive maps and Lambert/Phong JSON", () => {
    const tex = (label: string) => new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]), label });
    const textures = new Map([
      ["base", tex("base")],
      ["norm", tex("norm")],
      ["mr", tex("mr")],
      ["ao", tex("ao")],
      ["em", tex("em")]
    ]);
    try {
      const std = materials.parse({
        type: "MeshStandardMaterial",
        color: 0xffffff,
        map: "base",
        normalMap: "norm",
        normalScale: [0.5, 0.5],
        roughnessMap: "mr",
        aoMap: "ao",
        aoMapIntensity: 0.7,
        emissiveMap: "em",
        emissive: 0x336699,
        side: 2
      }, { textures });
      expect(std.diagnostics).toEqual([]);
      const stdMat = std.createMaterial();
      expect(stdMat).toBeInstanceOf(TexturedPBRMaterial);
      expect(stdMat.renderState.cullMode).toBe("none");
      stdMat.dispose();

      const lambert = materials.parse({ type: "MeshLambertMaterial", color: 0xcc8844, normalMap: "norm", aoMap: "ao" }, { textures });
      expect(lambert.diagnostics).toEqual([]);
      expect(lambert.properties.metallic).toBe(0);
      expect(lambert.properties.roughness).toBe(1);
      lambert.createMaterial().dispose();

      const phong = materials.parse({ type: "MeshPhongMaterial", color: 0x224488, specular: 0xffffff, shininess: 64, emissiveMap: "em" }, { textures });
      expect(phong.diagnostics).toEqual([]);
      expect(phong.properties.metallic).toBe(0);
      expect(Number(phong.properties.roughness)).toBeLessThan(0.3);
      phong.createMaterial().dispose();
    } finally {
      for (const t of textures.values()) t.dispose();
    }
  });

  it("L437/L495: ObjectDocument supports images/textures, primitive geometries, SkinnedMesh, InstancedMesh, Line, Points, Sprite, LOD, HemisphereLight", () => {
    const doc = {
      metadata: { type: "Object", version: 4.7 },
      images: [{ uuid: "img1", url: { width: 1, height: 1, data: [255, 128, 64, 255] } }],
      textures: [{ uuid: "tex1", image: "img1", colorSpace: "srgb", name: "albedo" }],
      geometries: [
        { uuid: "plane", type: "PlaneGeometry", width: 2, height: 3 },
        { uuid: "cyl", type: "CylinderGeometry", radiusTop: 0.5, radiusBottom: 1, height: 2 },
        { uuid: "cone", type: "ConeGeometry", radius: 1, height: 2 },
        { uuid: "torus", type: "TorusGeometry", radius: 1, tube: 0.2 },
        { uuid: "circle", type: "CircleGeometry", radius: 1 },
        { uuid: "ring", type: "RingGeometry", innerRadius: 0.4, outerRadius: 1 },
        { uuid: "ico", type: "IcosahedronGeometry", radius: 1 },
        { uuid: "cap", type: "CapsuleGeometry", radius: 0.5, length: 1 }
      ],
      materials: [
        { uuid: "mat1", type: "MeshStandardMaterial", map: "tex1", color: 0xffffff }
      ],
      object: {
        uuid: "scene-root",
        type: "Scene",
        children: [
          { uuid: "bone0", type: "Bone", name: "pelvis" },
          { uuid: "skin0", type: "SkinnedMesh", geometry: "cap", material: "mat1", bindMode: "attached", bindMatrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] },
          { uuid: "inst0", type: "InstancedMesh", geometry: "cyl", material: "mat1", count: 2, instanceMatrix: { itemSize: 16, type: "Float32Array", array: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1, 1,0,0,0,0,1,0,0,0,0,1,0,2,0,0,1] } },
          { uuid: "line0", type: "Line", geometry: "plane", material: "mat1" },
          { uuid: "pts0", type: "Points", geometry: "ico", material: "mat1" },
          { uuid: "spr0", type: "Sprite", material: "mat1", center: [0.5, 0.25] },
          { uuid: "lod0", type: "LOD", autoUpdate: true, levels: [{ object: "lodChild", distance: 10 }], children: [{ uuid: "lodChild", type: "Mesh", geometry: "torus", material: "mat1" }] },
          { uuid: "hemi0", type: "HemisphereLight", color: 0x88ccff, groundColor: 0x443322, intensity: 1.2 },
          { uuid: "amb0", type: "AmbientLight", color: 0x222222, intensity: 0.5 }
        ]
      }
    };
    const first = loadObjectDocument(doc);
    try {
      expect(first.unsupported).toEqual([]);
      expect(first.textureLibrary.has("tex1")).toBe(true);
      expect(first.geometryLibrary.size).toBeGreaterThanOrEqual(8);
      expect(first.scene.getNodeById("skin0")).toBeInstanceOf(SkinnedMesh);
      expect(first.scene.getNodeById("inst0")).toBeInstanceOf(InstancedMesh);
      expect(first.scene.getNodeById("hemi0")).toBeInstanceOf(HemisphereLight);
      const roundTripped = loadObjectDocument(first.toJSON());
      try {
        expect(roundTripped.unsupported).toEqual([]);
        expect(roundTripped.scene.getNodeById("skin0")).toBeInstanceOf(SkinnedMesh);
        expect(roundTripped.scene.getNodeById("inst0")).toBeInstanceOf(InstancedMesh);
        expect(roundTripped.scene.getNodeById("hemi0")).toBeInstanceOf(HemisphereLight);
      } finally {
        roundTripped.dispose();
      }
    } finally {
      first.dispose();
    }
  });

  it("L32/L497: NodeLoader/NodeMaterialLoader/NodeObjectLoader support URL load, UVNode[3], MeshPhysicalNodeMaterial, extended nodes, NodeFrame & NodeMaterialObserver", async () => {
    const doc = {
      nodes: [
        { uuid: "uv3", type: "UVNode", index: 3 },
        { uuid: "u", type: "SplitNode", components: "x", inputNodes: { node: "uv3" } },
        { uuid: "pos", type: "PositionNode", scope: "world" },
        { uuid: "nrm", type: "NormalNode", scope: "world" },
        { uuid: "t", type: "TimerNode" },
        { uuid: "s", type: "MathNode", method: "sin", inputNodes: { aNode: "t" } },
        { uuid: "half", type: "ConstNode", nodeType: "float", value: 0.5 },
        { uuid: "cond", type: "OperatorNode", op: ">", inputNodes: { aNode: "u", bNode: "half" } },
        { uuid: "colA", type: "ColorNode", value: 0xff4422 },
        { uuid: "colB", type: "ConvertNode", convertTo: "vec3", inputNodes: { node: "s" } },
        { uuid: "finalColor", type: "CondNode", inputNodes: { condNode: "cond", ifNode: "colA", elseNode: "colB" } },
        { uuid: "cc", type: "VarNode", inputNodes: { node: "half" } },
        { uuid: "refCheck", type: "MathNode", method: "dot", inputNodes: { aNode: "pos", bNode: "nrm" } },
        { uuid: "bypass", type: "BypassNode", inputNodes: { outputNode: "finalColor", callNode: "refCheck" } }
      ],
      materials: [
        {
          uuid: "phys",
          type: "MeshPhysicalNodeMaterial",
          clearcoat: 0.8,
          clearcoatRoughness: 0.1,
          transmission: 0.2,
          ior: 1.45,
          inputNodes: { colorNode: "bypass", clearcoatNode: "cc" }
        },
        { uuid: "lambert", type: "MeshLambertNodeMaterial", inputNodes: { colorNode: "colA" } },
        { uuid: "phong", type: "MeshPhongNodeMaterial", shininess: 64, inputNodes: { colorNode: "colA" } },
        { uuid: "toon", type: "MeshToonNodeMaterial", inputNodes: { colorNode: "colA" } }
      ],
      object: {
        uuid: "root",
        children: [
          { uuid: "m1", material: "phys" },
          { uuid: "m2", material: "lambert" },
          { uuid: "m3", material: "phong" },
          { uuid: "m4", material: "toon" }
        ]
      }
    };
    const loaded = importNodeObjects(doc as never);
    expect(loaded.materials.size).toBe(4);
    const physGraph = loaded.graphs.get("phys")!.graph;
    for (const target of ["glsl", "wgsl"] as const) {
      const compiled = compileShaderGraph(physGraph, target);
      expect(compiled.vertex).toContain(target === "glsl" ? "a_uv3" : "@location(14) uv3");
      expect(compiled.fragment).toBeTruthy();
    }

    // URL load via loadNodeObjects & NodeObjectLoader
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(doc), { status: 200 })) as unknown as typeof fetch;
    const fromUrl = await loadNodeObjects("https://example.invalid/node-scene.json", { fetchImpl });
    expect(fromUrl.objects).toHaveLength(4);
    const objLoader = new NodeObjectLoader().setPath("https://example.invalid/");
    const viaLoader = await objLoader.load("node-scene.json", { fetchImpl });
    expect(viaLoader.objects).toHaveLength(4);

    // NodeMaterialLoader & NodeLoader
    const matLoader = new NodeMaterialLoader();
    const matSpec = matLoader.parseMaterial(doc.materials[0] as never, doc.nodes as never);
    expect(matSpec.kind).toBe("custom");
    expect(new NodeLoader().parse(doc as never).materials.size).toBe(4);

    // NodeFrame & NodeMaterialObserver
    const frame = new NodeFrame();
    const nodeObj = {};
    frame.update(0.016).beginRender();
    expect(frame.updateNode(nodeObj, "frame")).toBe(true);
    expect(frame.updateNode(nodeObj, "frame")).toBe(false);
    frame.update(0.016);
    expect(frame.updateNode(nodeObj, "frame")).toBe(true);

    const observer = new NodeMaterialObserver();
    expect(observer.needsRefresh("main", 1)).toBe(true);
    expect(observer.needsRefresh("main", 1)).toBe(false);
    observer.markDirty();
    expect(observer.needsRefresh("main", 1)).toBe(true);
  });
});
