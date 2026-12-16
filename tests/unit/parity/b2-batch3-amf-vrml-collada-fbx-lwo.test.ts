import { describe, expect, it } from "vitest";
import { parseAMF, parseVRML } from "../../../packages/assets/src/loaders/LegacySceneLoaders";
import { parseCollada } from "../../../packages/assets/src/loaders/ColladaLoader";
import { parseFBX } from "../../../packages/assets/src/loaders/FBXLoader";
import { parseLWO } from "../../../packages/assets/src/loaders/LWOLoader";

// Helper to build minimal binary LWO2/LWO3 chunks
const ascii = (s: string) => [...new TextEncoder().encode(s)];
const lwoStr = (s: string) => {
  const bytes = ascii(s);
  return [...bytes, 0, ...(bytes.length % 2 ? [] : [0])];
};
const u16be = (v: number) => [(v >> 8) & 255, v & 255];
const u32be = (v: number) => [...u16be(v >>> 16), ...u16be(v & 0xffff)];
const f32be = (...values: number[]) =>
  values.flatMap((v) => {
    const ab = new ArrayBuffer(4);
    new DataView(ab).setFloat32(0, v, false);
    return [...new Uint8Array(ab)];
  });
function lwoChunk(tag: string, body: number[], short = false) {
  return [...ascii(tag), ...(short ? u16be : u32be)(body.length), ...body, ...(body.length % 2 ? [0] : [])];
}
const lwoForm = (tag: string, body: number[]) => lwoChunk("FORM", [...ascii(tag), ...body]);

// Valid 1x1 PNG bytes for embedded FBX / Collada texture tests
const ONE_PX_PNG = Uint8Array.from(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
);

// Valid minimal 1x1 WebP (VP8L lossless) bytes for FBX non-PNG/JPEG texture support
const ONE_PX_WEBP = Uint8Array.from(
  Buffer.from("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=", "base64"),
);

describe("Workstream B2 Batch 3: AMF, VRML, Collada, FBX, and LWO parity closures", () => {
  it("#45 AMFLoader: supports <constellation>/<instance>, vertex & triangle colors, and <texture>/<texmap>", async () => {
    // 2x2 grayscale texture (4 bytes = 0, 85, 170, 255) base64 encoded
    const texB64 = Buffer.from([0, 85, 170, 255]).toString("base64");
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<amf unit="meter" version="1.1">
  <texture id="1" width="2" height="2" depth="1" type="grayscale">${texB64}</texture>
  <object id="10">
    <mesh>
      <vertices>
        <vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates><color><r>1</r><g>0</g><b>0</b><a>1</a></color></vertex>
        <vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates><color><r>0</r><g>1</g><b>0</b><a>1</a></color></vertex>
        <vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates><color><r>0</r><g>0</g><b>1</b><a>1</a></color></vertex>
      </vertices>
      <volume>
        <triangle>
          <v1>0</v1><v2>1</v2><v3>2</v3>
          <texmap rtexid="1"><utex1>0</utex1><vtex1>0</vtex1><utex2>1</utex2><vtex2>0</vtex2><utex3>0</utex3><vtex3>1</vtex3></texmap>
        </triangle>
        <triangle>
          <v1>0</v1><v2>2</v2><v3>1</v3>
          <color><r>0.2</r><g>0.4</g><b>0.6</b><a>0.8</a></color>
        </triangle>
      </volume>
    </mesh>
  </object>
  <constellation id="20">
    <instance objectid="10">
      <deltax>2</deltax><deltay>3</deltay><deltaz>4</deltaz>
      <rx>0</rx><ry>0</ry><rz>90</rz>
    </instance>
  </constellation>
</amf>`;

    const result = await parseAMF(xml);
    expect(result.format).toBe("amf");
    expect(result.diagnostics).toEqual([]);
    // Constellation node should exist as a scene root referencing an instance child with Z-up -> Y-up 4x4 matrix
    const nodes = result.gltf.nodes as Array<{ name?: string; children?: number[]; matrix?: number[]; mesh?: number }>;
    const constellationNode = nodes.find((n) => n.name === "constellation:20");
    expect(constellationNode).toBeDefined();
    expect(constellationNode?.children?.length).toBe(1);
    const instNode = nodes[constellationNode!.children![0]!]!;
    // AMF Z-up (2, 3, 4) -> glTF Y-up (2, 4, -3) in matrix translation column [12..14]
    expect(instNode.matrix).toHaveLength(16);
    expect(instNode.matrix?.[12]).toBeCloseTo(2);
    expect(instNode.matrix?.[13]).toBeCloseTo(4);
    expect(instNode.matrix?.[14]).toBeCloseTo(-3);

    // Check embedded PNG data URI texture and TEXCOORD_0 + COLOR_0 attributes
    const amfGltf = result.gltf as Record<string, any>;
    expect(amfGltf.images?.length).toBe(1);
    expect(amfGltf.images?.[0]?.uri).toMatch(/^data:image\/png;base64,/);
    const meshes = result.gltf.meshes as Array<{ primitives: Array<{ attributes: Record<string, number>; material?: number }> }>;
    const allPrims = meshes.flatMap((m) => m.primitives);
    expect(allPrims.some((p) => p.attributes.TEXCOORD_0 !== undefined)).toBe(true);
    expect(allPrims.some((p) => p.attributes.COLOR_0 !== undefined)).toBe(true);
  });

  it("#50 VRMLLoader: supports Transform center/scaleOrientation, concave faces, IndexedLineSet, PointSet, ElevationGrid, Extrusion", () => {
    const vrml = `#VRML V2.0 utf8
Transform {
  translation 1 2 3
  center 0.5 0 0
  rotation 0 1 0 1.5707963
  scale 2 1 1
  scaleOrientation 0 0 1 0.78539816
  children [
    Shape {
      geometry IndexedFaceSet {
        convex FALSE
        coord Coordinate { point [ 0 0 0, 2 0 0, 2 2 0, 1 1 0, 0 2 0 ] }
        coordIndex [ 0 1 2 3 4 -1 ]
      }
    }
    Shape {
      geometry IndexedLineSet {
        coord Coordinate { point [ 0 0 0, 1 0 0, 1 1 0 ] }
        coordIndex [ 0 1 2 -1 ]
      }
    }
    Shape {
      geometry PointSet {
        coord Coordinate { point [ 0 0 0, 0 1 0, 0 2 0 ] }
      }
    }
    Shape {
      geometry ElevationGrid {
        xDimension 2
        zDimension 2
        xSpacing 1.0
        zSpacing 1.0
        height [ 0, 0.5, 0.5, 1.0 ]
      }
    }
    Shape {
      geometry Extrusion {
        crossSection [ -0.5 -0.5, 0.5 -0.5, 0.5 0.5, -0.5 0.5, -0.5 -0.5 ]
        spine [ 0 0 0, 0 2 0 ]
        beginCap TRUE
        endCap TRUE
      }
    }
  ]
}`;
    const result = parseVRML(vrml);
    const nodes = result.gltf.nodes as Array<{ matrix?: number[]; children?: number[]; mesh?: number }>;
    // Transform with center + scaleOrientation emits exact 4x4 matrix
    expect(nodes[0]?.matrix).toHaveLength(16);
    expect(nodes[0]?.children?.length).toBe(5);

    const vrmlGltf = result.gltf as Record<string, any>;
    const meshes = vrmlGltf.meshes as Array<{ primitives: Array<{ mode?: number; attributes: Record<string, number>; indices?: number }> }>;
    expect(meshes).toHaveLength(5);
    // Concave pentagon -> 3 triangles (9 indices)
    const concaveIndices = vrmlGltf.accessors![meshes[0]!.primitives[0]!.indices!]!;
    expect(concaveIndices.count).toBe(9);
    // IndexedLineSet -> mode 1 (LINES)
    expect(meshes[1]!.primitives[0]!.mode).toBe(1);
    // PointSet -> mode 0 (POINTS)
    expect(meshes[2]!.primitives[0]!.mode).toBe(0);
    // ElevationGrid -> 2 triangles (6 indices)
    expect(vrmlGltf.accessors![meshes[3]!.primitives[0]!.indices!]!.count).toBe(6);
    // Extrusion -> side quads + begin/end caps
    expect(vrmlGltf.accessors![meshes[4]!.primitives[0]!.indices!]!.count).toBeGreaterThanOrEqual(24);
  });

  it("#46 ColladaLoader: supports non-diffuse textures (emissive/specular/bump), vertex COLOR, morph controllers, trifans/tristrips, and lookat/skew", () => {
    const dae = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset><up_axis>Y_UP</up_axis></asset>
  <library_images>
    <image id="img-diff"><init_from>diff.png</init_from></image>
    <image id="img-emis"><init_from>emis.png</init_from></image>
    <image id="img-spec"><init_from>spec.png</init_from></image>
    <image id="img-bump"><init_from>bump.png</init_from></image>
  </library_images>
  <library_effects>
    <effect id="fx1">
      <profile_COMMON>
        <newparam sid="s-diff"><surface type="2D"><init_from>img-diff</init_from></surface></newparam>
        <newparam sid="p-diff"><sampler2D><source>s-diff</source></sampler2D></newparam>
        <newparam sid="s-emis"><surface type="2D"><init_from>img-emis</init_from></surface></newparam>
        <newparam sid="p-emis"><sampler2D><source>s-emis</source></sampler2D></newparam>
        <newparam sid="s-spec"><surface type="2D"><init_from>img-spec</init_from></surface></newparam>
        <newparam sid="p-spec"><sampler2D><source>s-spec</source></sampler2D></newparam>
        <newparam sid="s-bump"><surface type="2D"><init_from>img-bump</init_from></surface></newparam>
        <newparam sid="p-bump"><sampler2D><source>s-bump</source></sampler2D></newparam>
        <technique sid="common">
          <phong>
            <emission><texture texture="p-emis" texcoord="UV0"/></emission>
            <diffuse><texture texture="p-diff" texcoord="UV0"/></diffuse>
            <specular><texture texture="p-spec" texcoord="UV0"/></specular>
            <shininess><float>32</float></shininess>
          </phong>
          <extra><technique profile="FCOLLADA"><bump><texture texture="p-bump" texcoord="UV0"/></bump></technique></extra>
        </technique>
      </profile_COMMON>
    </effect>
  </library_effects>
  <library_materials>
    <material id="mat1"><instance_effect url="#fx1"/></material>
  </library_materials>
  <library_geometries>
    <geometry id="base-geo">
      <mesh>
        <source id="base-pos"><float_array id="base-pos-arr" count="12">0 0 0 1 0 0 1 1 0 0 1 0</float_array><technique_common><accessor source="#base-pos-arr" count="4" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
        <source id="base-col"><float_array id="base-col-arr" count="12">1 0 0 0 1 0 0 0 1 1 1 0</float_array><technique_common><accessor source="#base-col-arr" count="4" stride="3"><param name="R" type="float"/><param name="G" type="float"/><param name="B" type="float"/></accessor></technique_common></source>
        <source id="base-uv"><float_array id="base-uv-arr" count="8">0 0 1 0 1 1 0 1</float_array><technique_common><accessor source="#base-uv-arr" count="4" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>
        <vertices id="base-v"><input semantic="POSITION" source="#base-pos"/></vertices>
        <trifans count="1" material="mat1">
          <input semantic="VERTEX" source="#base-v" offset="0"/>
          <input semantic="COLOR" source="#base-col" offset="0"/>
          <input semantic="TEXCOORD" source="#base-uv" offset="0"/>
          <p>0 1 2 3</p>
        </trifans>
      </mesh>
    </geometry>
    <geometry id="target-geo">
      <mesh>
        <source id="target-pos"><float_array id="target-pos-arr" count="12">0 0 0.5 1 0 0.5 1 1 0.5 0 1 0.5</float_array><technique_common><accessor source="#target-pos-arr" count="4" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
        <vertices id="target-v"><input semantic="POSITION" source="#target-pos"/></vertices>
        <tristrips count="1" material="mat1">
          <input semantic="VERTEX" source="#target-v" offset="0"/>
          <p>0 1 3 2</p>
        </tristrips>
      </mesh>
    </geometry>
  </library_geometries>
  <library_controllers>
    <controller id="morph1">
      <morph method="NORMALIZED" source="#base-geo">
        <source id="m-targets"><IDREF_array id="m-targets-arr" count="1">target-geo</IDREF_array><technique_common><accessor source="#m-targets-arr" count="1" stride="1"><param name="MORPH_TARGET" type="IDREF"/></accessor></technique_common></source>
        <source id="m-weights"><float_array id="m-weights-arr" count="1">0.75</float_array><technique_common><accessor source="#m-weights-arr" count="1" stride="1"><param name="MORPH_WEIGHT" type="float"/></accessor></technique_common></source>
        <targets>
          <input semantic="MORPH_TARGET" source="#m-targets"/>
          <input semantic="MORPH_WEIGHT" source="#m-weights"/>
        </targets>
      </morph>
    </controller>
  </library_controllers>
  <library_visual_scenes>
    <visual_scene id="Scene">
      <node id="n1" name="MorphedFan">
        <lookat>0 0 5 0 0 0 0 1 0</lookat>
        <skew>45 1 0 0 0 1 0</skew>
        <instance_controller url="#morph1"/>
      </node>
      <node id="n2" name="TriStripNode">
        <instance_geometry url="#target-geo"/>
      </node>
    </visual_scene>
  </library_visual_scenes>
  <scene><instance_visual_scene url="#Scene"/></scene>
</COLLADA>`;

    const result = parseCollada(dae, { baseUrl: "https://example.test/scene.dae" });
    expect(result.dependencies).toEqual([
      "https://example.test/diff.png",
      "https://example.test/emis.png",
      "https://example.test/spec.png",
      "https://example.test/bump.png",
    ]);
    const mat = result.gltf.materials?.[0] as Record<string, any>;
    expect(mat.pbrMetallicRoughness.baseColorTexture).toBeDefined();
    expect(mat.emissiveTexture).toBeDefined();
    expect(mat.normalTexture).toBeDefined();
    expect(mat.extensions?.KHR_materials_specular?.specularColorTexture).toBeDefined();

    // Check COLOR_0, trifans triangulation, morph target + weights, and lookat+skew matrix
    const mesh0 = result.gltf.meshes?.[0] as Record<string, any>;
    expect(mesh0.primitives[0].attributes.COLOR_0).toBeDefined();
    expect(mesh0.primitives[0].targets).toHaveLength(1);
    expect(mesh0.weights).toEqual([0.75]);
    const node0 = result.gltf.nodes?.[0] as Record<string, any>;
    expect(node0.matrix).toHaveLength(16);
    // Skew (45 deg along X wrt Y) produces non-zero M[4] (col 1, row 0) = tan(45 deg) = 1
    expect(Math.abs(node0.matrix[4]!)).toBeGreaterThan(0.5);

    // Check tristrips primitive generated 2 triangles (6 expanded vertices)
    const mesh1 = result.gltf.meshes?.[1] as Record<string, any>;
    expect(result.gltf.accessors![mesh1.primitives[0].attributes.POSITION]!.count).toBe(6);
  });

  it("#47 FBXLoader: supports non-PNG/JPEG textures (WebP), roughness/metallic/specular/occlusion/alpha maps, and AnimationLayer blending", async () => {
    const fbx = `; FBX 7.4.0 project file
FBXHeaderExtension: {
  FBXHeaderVersion: 1003
  FBXVersion: 7400
}
Objects: {
  Geometry: 100, "Geometry::Quad", "Mesh" {
    Vertices: *12 { a: 0,0,0, 1,0,0, 1,1,0, 0,1,0 }
    PolygonVertexIndex: *4 { a: 0,1,2,-4 }
    LayerElementUV: 0 {
      MappingInformationType: "ByVertice"
      ReferenceInformationType: "Direct"
      UV: *8 { a: 0,0, 1,0, 1,1, 0,1 }
    }
  }
  Model: 200, "Model::Node", "Mesh" {
    Properties70: {
      P: "Lcl Translation", "Lcl Translation", "", "A", 0, 0, 0
    }
  }
  Material: 300, "Material::PBR", "" {
    Properties70: {
      P: "DiffuseColor", "Color", "", "A", 1, 1, 1
      P: "Roughness", "Number", "", "A", 0.5
      P: "Metallic", "Number", "", "A", 0.2
    }
  }
  Video: 499, "Video::DiffWebP", "Clip" {
    Content: "${Buffer.from(ONE_PX_WEBP).toString("base64")}"
  }
  Texture: 401, "Texture::DiffTex", "" { RelativeFilename: "diff.webp" }
  Texture: 402, "Texture::RoughTex", "" { RelativeFilename: "rough.png" }
  Texture: 403, "Texture::SpecTex", "" { RelativeFilename: "spec.png" }
  Texture: 404, "Texture::AoTex", "" { RelativeFilename: "ao.png" }
  Texture: 405, "Texture::AlphaTex", "" { RelativeFilename: "alpha.png" }
  AnimationStack: 500, "AnimStack::BlendStack", "" {}
  AnimationLayer: 501, "AnimLayer::Base", "" {
    Properties70: {
      P: "Weight", "Number", "", "A", 100
      P: "BlendMode", "enum", "", "", 0
    }
  }
  AnimationLayer: 502, "AnimLayer::Add", "" {
    Properties70: {
      P: "Weight", "Number", "", "A", 50
      P: "BlendMode", "enum", "", "", 1
    }
  }
  AnimationCurveNode: 601, "AnimCurveNode::T", "" {
    Properties70: {
      P: "d|X", "Number", "", "A", 0
      P: "d|Y", "Number", "", "A", 0
      P: "d|Z", "Number", "", "A", 0
    }
  }
  AnimationCurveNode: 602, "AnimCurveNode::T", "" {
    Properties70: {
      P: "d|X", "Number", "", "A", 0
      P: "d|Y", "Number", "", "A", 0
      P: "d|Z", "Number", "", "A", 0
    }
  }
  AnimationCurve: 701, "AnimCurve::TX1", "" {
    KeyTime: *2 { a: 0, 46186158000 }
    KeyValueFloat: *2 { a: 0, 10 }
  }
  AnimationCurve: 702, "AnimCurve::TX2", "" {
    KeyTime: *2 { a: 0, 46186158000 }
    KeyValueFloat: *2 { a: 0, 4 }
  }
}
Connections: {
  C: "OO", 100, 200
  C: "OO", 300, 200
  C: "OO", 499, 401
  C: "OP", 401, 300, "DiffuseColor"
  C: "OP", 402, 300, "Roughness"
  C: "OP", 403, 300, "SpecularColor"
  C: "OP", 404, 300, "AmbientOcclusion"
  C: "OP", 405, 300, "TransparentColor"
  C: "OO", 501, 500
  C: "OO", 502, 500
  C: "OO", 601, 501
  C: "OO", 602, 502
  C: "OP", 601, 200, "Lcl Translation"
  C: "OP", 602, 200, "Lcl Translation"
  C: "OP", 701, 601, "d|X"
  C: "OP", 702, 602, "d|X"
}`;

    const result = await parseFBX(new TextEncoder().encode(fbx));
    const fbxGltf = result.gltf as Record<string, any>;

    const mat = fbxGltf.materials?.[0] as Record<string, any>;
    expect(mat.pbrMetallicRoughness.baseColorTexture).toBeDefined();
    expect(mat.pbrMetallicRoughness.metallicRoughnessTexture).toBeDefined();
    expect(mat.occlusionTexture).toBeDefined();
    expect(mat.alphaMode).toBe("BLEND");
    expect(mat.extensions?.KHR_materials_specular?.specularColorTexture).toBeDefined();
    // WebP image decoded with data:image/webp URI (embedded Video) and external texture dependencies preserved
    expect((fbxGltf.images as Array<{ uri?: string }>)?.some((img) => img.uri?.startsWith("data:image/webp;base64,"))).toBe(true);
    expect(result.dependencies).toEqual(["rough.png", "spec.png", "ao.png", "alpha.png"]);

    // Multi-layer AnimationLayer blend: at t=1s (final keyframe), Base=10 (w=1.0) overridden by Add=4 (w=0.5, BlendMode=1) -> 7.0
    expect(fbxGltf.animations).toHaveLength(1);
    const anim = fbxGltf.animations![0]!;
    expect(anim.channels).toHaveLength(1);
    const outAccessor = fbxGltf.accessors![anim.samplers[0]!.output]!;
    const outView = fbxGltf.bufferViews![outAccessor.bufferView!]!;
    const bin = Buffer.from(fbxGltf.buffers![0]!.uri!.split(",")[1]!, "base64");
    const lastOffset = outView.byteOffset! + (outAccessor.count - 1) * 12;
    const txAtT1 = bin.readFloatLE(lastOffset);
    expect(txAtT1).toBeCloseTo(7.0, 4);

    // Also verify BlendMode=0 (Additive): Base=10 + 0.5 * 4 = 12.0
    const additiveFbx = fbx.replace('P: "BlendMode", "enum", "", "", 1', 'P: "BlendMode", "enum", "", "", 0');
    const addResult = await parseFBX(new TextEncoder().encode(additiveFbx));
    const addGltf = addResult.gltf as Record<string, any>;
    const addOut = addGltf.accessors![addGltf.animations![0]!.samplers[0]!.output]!;
    const addView = addGltf.bufferViews![addOut.bufferView!]!;
    const addBin = Buffer.from(addGltf.buffers![0]!.uri!.split(",")[1]!, "base64");
    expect(addBin.readFloatLE(addView.byteOffset! + (addOut.count - 1) * 12)).toBeCloseTo(12.0, 4);
  });

  it("#48 LWOLoader: supports PBR surface scalars, multi-channel BLOK maps, secondary UV sets, and PTCH/SUBP/CURV polygons", () => {
    const field = (tag: string, body: number[]) => lwoChunk(tag, body, true);
    const blok = (channel: string, clipId: number, vmap?: string) =>
      field("BLOK", [
        ...field("IMAP", [
          ...lwoStr("\x80"),
          ...field("CHAN", ascii(channel)),
          ...field("ENAB", u16be(1)),
        ]),
        ...field("IMAG", u16be(clipId)),
        ...(vmap ? field("VMAP", lwoStr(vmap)) : []),
      ]);

    const lwo = Uint8Array.from(
      lwoForm("LWO2", [
        ...lwoChunk("TAGS", [...lwoStr("pbrMat")]),
        ...lwoChunk("SURF", [
          ...lwoStr("pbrMat"),
          ...lwoStr(""),
          ...field("COLR", [...f32be(0.8, 0.6, 0.4), ...u16be(0)]),
          ...field("METL", [...f32be(0.75), ...u16be(0)]),
          ...field("ROUG", [...f32be(0.25), ...u16be(0)]),
          ...field("LUMI", [...f32be(0.5), ...u16be(0)]),
          ...field("TRAN", [...f32be(0.2), ...u16be(0)]),
          ...blok("COLR", 1, "uv0"),
          ...blok("BUMP", 2, "uv1"),
          ...blok("LUMI", 3, "uv0"),
          ...blok("ROUG", 4, "uv0"),
          ...blok("OCCL", 5, "uv1"),
        ]),
        ...lwoChunk("CLIP", [...u32be(1), ...field("STIL", lwoStr("diff.png"))]),
        ...lwoChunk("CLIP", [...u32be(2), ...field("STIL", lwoStr("norm.png"))]),
        ...lwoChunk("CLIP", [...u32be(3), ...field("STIL", lwoStr("emis.png"))]),
        ...lwoChunk("CLIP", [...u32be(4), ...field("STIL", lwoStr("mr.png"))]),
        ...lwoChunk("CLIP", [...u32be(5), ...field("STIL", lwoStr("ao.png"))]),
        ...lwoChunk("LAYR", [...u16be(0), ...u16be(0), ...f32be(0, 0, 0), ...lwoStr("meshLayer")]),
        ...lwoChunk("PNTS", f32be(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0)),
        // SubPatch quad (4 vertices -> centroid subdivided into 4 triangles = 12 vertices)
        ...lwoChunk("POLS", [...ascii("PTCH"), ...[4, 0, 1, 2, 3].flatMap(u16be)]),
        // Curve polyline (3 vertices -> 2 segments = 4 vertices, mode 1)
        ...lwoChunk("POLS", [...ascii("CURV"), ...[3, 0, 1, 2].flatMap(u16be)]),
        ...lwoChunk("PTAG", [...ascii("SURF"), ...[0, 0, 1, 0].flatMap(u16be)]),
        ...lwoChunk("VMAP", [...ascii("TXUV"), ...u16be(2), ...lwoStr("uv0"), ...u16be(0), ...f32be(0, 0), ...u16be(1), ...f32be(1, 0)]),
        ...lwoChunk("VMAP", [...ascii("TXUV"), ...u16be(2), ...lwoStr("uv1"), ...u16be(0), ...f32be(0.25, 0.25), ...u16be(2), ...f32be(0.75, 0.75)]),
      ]),
    );

    const parsed = parseLWO(lwo);
    expect(parsed.format).toBe("LWO2");
    expect(parsed.dependencies).toEqual(["diff.png", "norm.png", "emis.png", "mr.png", "ao.png"]);

    const mat = parsed.gltf.materials?.[0] as Record<string, any>;
    expect(mat.pbrMetallicRoughness.metallicFactor).toBeCloseTo(0.75);
    expect(mat.pbrMetallicRoughness.roughnessFactor).toBeCloseTo(0.25);
    expect(mat.pbrMetallicRoughness.baseColorFactor[3]).toBeCloseTo(0.8);
    expect(mat.alphaMode).toBe("BLEND");
    expect(mat.pbrMetallicRoughness.baseColorTexture).toEqual({ index: 0 });
    expect(mat.normalTexture).toEqual({ index: 1, texCoord: 1 });
    expect(mat.emissiveTexture).toEqual({ index: 2 });
    expect(mat.emissiveFactor[0]).toBeCloseTo(0.4);
    expect(mat.pbrMetallicRoughness.metallicRoughnessTexture).toEqual({ index: 3 });
    expect(mat.occlusionTexture).toEqual({ index: 4, texCoord: 1 });

    // Both UV sets emitted + PTCH triangles & CURV lines primitives
    const prims = parsed.gltf.meshes?.[0]?.primitives ?? [];
    expect(prims).toHaveLength(2);
    const triPrim = prims.find((p) => p.mode === undefined || p.mode === 4)!;
    const linePrim = prims.find((p) => p.mode === 1)!;
    expect(triPrim.attributes.TEXCOORD_0).toBeDefined();
    expect(triPrim.attributes.TEXCOORD_1).toBeDefined();
    expect(parsed.gltf.accessors![triPrim.attributes.POSITION!]!.count).toBe(12); // 4 centroid-subdivided triangles
    expect(parsed.gltf.accessors![linePrim.attributes.POSITION!]!.count).toBe(4); // 2 line segments
  });
});
