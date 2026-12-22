/**
 * FBX import conversions for blend shapes with in-between targets, cameras,
 * lights, extra UV sets, animated pivots and constraints. Each case loads a
 * committed fixture from fixtures/formats/fbx (written by
 * tools/fbx-fixtures/generate.mjs) and checks the converted result against an
 * independent evaluation of the FBX rules.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBuiltinFormatRegistry } from "../../../packages/assets/src/BuiltinFormatRegistry";
import type { GLTFAsset } from "../../../packages/assets/src/GLTFLoader";
import { FBXLoader, parseFBX, type FBXAsset } from "../../../packages/assets/src/loaders/FBXLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";

const ROOT = join(__dirname, "../../..");
const FIXTURES = join(ROOT, "fixtures/formats/fbx");
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");
type V3 = [number, number, number];
type Q = [number, number, number, number];

async function load(source: string): Promise<{ asset: FBXAsset; loader: FBXLoader }> {
  const loader = new FBXLoader();
  const asset = await loader.load({ url: "data:application/octet-stream," + encodeURIComponent(source), type: "fbx" }, new LoadContext());
  return { asset, loader };
}
const rotate = (q: Q, v: V3): V3 => {
  const [x, y, z, w] = q;
  const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0]! + y * t[2]! - z * t[1]!, v[1] + w * t[1]! + z * t[0]! - x * t[2]!, v[2] + w * t[2]! + x * t[1]! - y * t[0]!];
};
const mul = (a: Q, b: Q): Q => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];
const close = (a: readonly number[], b: readonly number[], digits = 4) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));
const track = (asset: FBXAsset, node: string, path: string) => {
  const clip = asset.animations[0]!;
  const nodes = (parsedNodes.get(asset) ?? []);
  const found = clip.tracks.find(t => t.target.endsWith("." + path) && nodes[asset.nodeIndexForTrack!(t)!] === node);
  if (!found) throw new Error(`no ${path} track for ${node}`);
  return (time: number) => found.sample(time) as number[];
};
const parsedNodes = new WeakMap<FBXAsset, string[]>();
async function loadFixture(name: string) {
  const source = fixture(name);
  const parsed = await parseFBX(source);
  const result = await load(source);
  parsedNodes.set(result.asset, (parsed.gltf.nodes as Array<{ name: string }>).map(n => n.name));
  return { ...result, parsed };
}

describe("FBX fixtures", () => {
  it("are reproducible from the generator", () => {
    expect(() => execFileSync(process.execPath, [join(ROOT, "tools/fbx-fixtures/generate.mjs"), "--check"], { stdio: "pipe" })).not.toThrow();
  });
});

describe("FBX blend shapes with in-between targets", () => {
  it("maps each progressive shape to a morph target and animates DeformPercent piecewise-linearly", async () => {
    const { asset, loader, parsed } = await loadFixture("blendshape-inbetween.fbx");
    try {
      expect(parsed.diagnostics).toEqual([]);
      const mesh = asset.meshes[0]!;
      expect(mesh.morphTargets.map(t => t.name)).toEqual(["StretchHalf", "StretchFull"]);
      expect(mesh.morphWeights).toEqual([0, 0]);
      const weights = track(asset, "Morpher", "weights");
      // DeformPercent 0 -> 100 over 1 s, back to 0 at 2 s; full weights 50 and 100.
      const expected = (percent: number) => percent <= 50 ? [percent / 50, 0] : [(100 - percent) / 50, (percent - 50) / 50];
      for (const time of [0, 0.25, 0.5, 0.6, 0.75, 1, 1.25, 1.5, 2]) close(weights(time), expected(time <= 1 ? time * 100 : (2 - time) * 100), 3);
      // Top-row centre vertex (index 22): in-between lifts 0.5 m, full lifts 1 m; at 75 % it is 0.75 m.
      const top = mesh.positions.findIndex(p => Math.abs(p[0]) < 1e-6 && Math.abs(p[1] - 2) < 1e-6);
      expect(top).toBeGreaterThanOrEqual(0);
      const lift = (w: number[]) => mesh.morphTargets.reduce((sum, t, i) => sum + w[i]! * t.positions[top]![1], 0);
      expect(lift(weights(0.5))).toBeCloseTo(0.5, 4);
      expect(lift(weights(0.75))).toBeCloseTo(0.75, 3);
      expect(lift(weights(1))).toBeCloseTo(1, 4);
    } finally { loader.dispose(asset); }
  });
});

describe("FBX cameras and lights", () => {
  it("converts perspective and orthographic cameras and punctual lights with glTF axes", async () => {
    const { parsed } = await loadFixture("camera-light.fbx");
    const gltf = parsed.gltf as any;
    expect(parsed.diagnostics).toEqual([]);
    const node = (name: string) => gltf.nodes.find((n: any) => n.name === name);
    const world = (name: string, local: V3): V3 => {
      // Camera/light attribute nodes are children of their model; the models sit under the identity root.
      const attr = node(name), owner = gltf.nodes.find((n: any) => n.children?.includes(gltf.nodes.indexOf(attr)));
      return rotate(owner.rotation, rotate(attr.rotation, local));
    };
    const camera = gltf.cameras[node("ShotCam-camera").camera];
    expect(camera.type).toBe("perspective");
    expect(camera.perspective.yfov).toBeCloseTo(40 * Math.PI / 180, 6);
    expect(camera.perspective.aspectRatio).toBeCloseTo(16 / 9, 6);
    expect(camera.perspective.znear).toBeCloseTo(0.1, 6);
    expect(camera.perspective.zfar).toBeCloseTo(500, 6);
    // glTF cameras look along -Z: the shot camera at (0, 2, 6) looks at the origin with +Y up.
    const len = Math.hypot(2, 6);
    close(world("ShotCam-camera", [0, 0, -1]), [0, -2 / len, -6 / len], 4);
    expect(world("ShotCam-camera", [0, 1, 0])[1]).toBeGreaterThan(0.9);
    expect(world("ShotCam-camera", [1, 0, 0])).toSatisfy((v: V3) => Math.abs(v[0] - 1) < 1e-4);
    const ortho = gltf.cameras[node("TopOrtho-camera").camera];
    expect(ortho).toMatchObject({ type: "orthographic", orthographic: { ymag: 2, xmag: 2 } });

    const lights = gltf.extensions.KHR_lights_punctual.lights;
    const spot = lights[node("KeySpot-light").extensions.KHR_lights_punctual.light];
    expect(spot).toMatchObject({ type: "spot", intensity: 4, color: [1, 0.8, 0.5] });
    expect(spot.spot.innerConeAngle).toBeCloseTo(10 * Math.PI / 180, 6);
    expect(spot.spot.outerConeAngle).toBeCloseTo(25 * Math.PI / 180, 6);
    close(world("KeySpot-light", [0, 0, -1]), [0, -1, 0], 6);
    const sun = lights[node("Sun-light").extensions.KHR_lights_punctual.light];
    expect(sun).toMatchObject({ type: "directional", intensity: 1.5 });
    // FBX lights shine along -Y; the Sun is turned -30 deg about X, which tips -Y toward +Z.
    close(world("Sun-light", [0, 0, -1]), [0, -Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)], 6);
  });

  it("exposes the converted camera and lights through the runtime asset", async () => {
    const { asset, loader } = await loadFixture("camera-light.fbx");
    try {
      expect(asset.cameras).toHaveLength(2);
      expect(asset.lights.map(l => l.type).sort()).toEqual(["directional", "spot"]);
    } finally { loader.dispose(asset); }
  });
});

describe("FBX UV sets", () => {
  it("emits TEXCOORD_1 and binds the texture's named UV set", async () => {
    const { asset, loader, parsed } = await loadFixture("two-uv-sets.fbx");
    try {
      expect(parsed.diagnostics).toEqual([]);
      const material = (parsed.gltf.materials as any[])[0];
      expect(material.pbrMetallicRoughness.baseColorTexture).toEqual({ index: 0 });
      expect(material.emissiveTexture).toEqual({ index: 1, texCoord: 1 });
      const mesh = asset.meshes[0]!;
      expect(mesh.texcoordSets).toHaveLength(2);
      const corner = mesh.positions.findIndex(p => p[0] > 0.9 && p[1] > 1.9);
      close(mesh.texcoordSets[0]![corner]!, [1, 1]);
      close(mesh.texcoordSets[1]![corner]!, [4, 4]);
    } finally { loader.dispose(asset); }
  });

  it("keeps every UV set as TEXCOORD_n and leaves each texture on the layer it names", async () => {
    // Six UV layers; the material samples layers 4 ("set4") and 5 ("set5"), which stay TEXCOORD_4 and TEXCOORD_5.
    const uvSet = (i: number) => `  LayerElementUV: ${i} {\n   Name: "set${i}"\n   MappingInformationType: "ByVertice"\n   ReferenceInformationType: "Direct"\n   UV: *8 { a: ${[0, 0, 1, 0, 0, 1, 1, 1].map(v => v * (i + 1)).join(",")} }\n  }\n`;
    const six = fixture("two-uv-sets.fbx").replace("  LayerElementUV: 1 {", uvSet(2) + uvSet(3) + uvSet(4) + uvSet(5) + "  LayerElementUV: 1 {")
      .replace('"UVSet", "KString", "", "A", "map1"', '"UVSet", "KString", "", "A", "set4"').replace('"UVSet", "KString", "", "A", "detail"', '"UVSet", "KString", "", "A", "set5"');
    const result = await parseFBX(six);
    expect(result.diagnostics).toEqual([]);
    const primitive = (result.gltf.meshes as any[])[0].primitives[0];
    expect(Object.keys(primitive.attributes).filter(k => k.startsWith("TEXCOORD_")).sort()).toEqual(["TEXCOORD_0", "TEXCOORD_1", "TEXCOORD_2", "TEXCOORD_3", "TEXCOORD_4", "TEXCOORD_5"]);
    const material = (result.gltf.materials as any[])[0];
    expect(material.pbrMetallicRoughness.baseColorTexture.texCoord).toBe(4);
    expect(material.emissiveTexture.texCoord).toBe(5);
    const { asset, loader } = await load(six);
    try {
      const mesh = asset.meshes[0]!, corner = mesh.positions.findIndex(p => p[0] > 0.9 && p[1] > 1.9);
      close(mesh.texcoordSets[4]![corner]!, [5, 5]);
      close(mesh.texcoordSets[5]![corner]!, [6, 6]);
    } finally { loader.dispose(asset); }

    const missing = await parseFBX(fixture("two-uv-sets.fbx").replace('"UVSet", "KString", "", "A", "detail"', '"UVSet", "KString", "", "A", "nope"'));
    expect(missing.diagnostics.map(d => d.code)).toEqual(["FBX_UV_SET_MISSING"]);
  });

  it("keeps a material that samples five distinct UV sets on TEXCOORD_0..4 without a limit diagnostic", async () => {
    const result = await parseFBX(fixture("uv-limit.fbx"));
    expect(result.diagnostics.map(d => d.code)).toEqual([]);
    const material = (result.gltf.materials as any[])[0];
    const sets = [material.pbrMetallicRoughness.baseColorTexture, material.normalTexture, material.emissiveTexture, material.occlusionTexture, material.pbrMetallicRoughness.metallicRoughnessTexture]
      .map((info: any) => info.texCoord ?? 0).sort();
    // Five distinct slots, each on its own layer; the renderer binds TEXCOORD_0..7.
    expect(sets).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("FBX animated pivots", () => {
  it("bakes pre/post rotation, rotation and scaling offsets and an animated rotation pivot", async () => {
    const { asset, loader, parsed } = await loadFixture("animated-pivot.fbx");
    try {
      expect(parsed.diagnostics).toEqual([]);
      const translation = track(asset, "Lever", "translation"), rotation = track(asset, "Lever", "rotation");
      // Independent FBX evaluation: T * Roff * Rp * Rpre * R * Rpost^-1 * Rp^-1 * Soff * Sp * S * Sp^-1, X-first Euler.
      const qz = (deg: number): Q => [0, 0, Math.sin(deg * Math.PI / 360), Math.cos(deg * Math.PI / 360)];
      const fbxPoint = (time: number, p: V3): V3 => {
        const T: V3 = [-0.5, 1, 0], Roff: V3 = [0.25, 0, 0], Rp: V3 = [0.5 * time / 2, 0, 0], Soff: V3 = [0, 0.1, 0], S: V3 = [1.5, 1, 1];
        const R = mul(mul(qz(10), qz(90 * time / 2)), qz(5)); // PostRotation -5 deg, inverted.
        const scaled: V3 = [S[0] * p[0] + Soff[0], S[1] * p[1] + Soff[1], S[2] * p[2] + Soff[2]];
        const r = rotate(R, [scaled[0] - Rp[0], scaled[1] - Rp[1], scaled[2] - Rp[2]]);
        return [T[0] + Roff[0] + Rp[0] + r[0], T[1] + Roff[1] + Rp[1] + r[1], T[2] + Roff[2] + Rp[2] + r[2]];
      };
      const nodePoint = (time: number, p: V3): V3 => {
        const t = translation(time), q = rotation(time) as Q, s: V3 = [1.5, 1, 1];
        const r = rotate(q, [p[0] * s[0], p[1] * s[1], p[2] * s[2]]);
        return [t[0]! + r[0], t[1]! + r[1], t[2]! + r[2]];
      };
      for (const time of [0, 0.3, 0.8, 1, 1.45, 2]) for (const p of [[0, 0, 0], [1, 0, 0], [1, 0.1, 0]] as V3[]) close(nodePoint(time, p), fbxPoint(time, p), 3);
    } finally { loader.dispose(asset); }
  });
});

describe("FBX constraints", () => {
  it("bakes aim and parent constraints and reports the Character with no source", async () => {
    const { asset, loader, parsed } = await loadFixture("constraints.fbx");
    try {
      expect(parsed.diagnostics.map(d => d.code)).toEqual(["FBX_CHARACTER_NO_SOURCE"]);
      expect(parsed.diagnostics[0]!.message).toMatch(/Character Rig has no source character or control rig/);
      const target = track(asset, "Target", "translation");
      const aim = track(asset, "Pointer", "rotation"), pointerT = track(asset, "Pointer", "translation");
      const follow = track(asset, "Follower", "translation");
      for (const time of [0, 0.4, 1, 1.7, 2]) {
        const goal = target(time) as V3;
        expect(goal[0]).toBeCloseTo(-2 + 2 * time, 4);
        const from = pointerT(time) as V3;
        const direction: V3 = [goal[0] - from[0], goal[1] - from[1], goal[2] - from[2]], length = Math.hypot(...direction);
        const q = aim(time) as Q;
        close(rotate(q, [1, 0, 0]), direction.map(v => v / length), 3);
        // UpVector +Y follows the world-up vector +Z (perpendicular to the aim in the XY plane).
        close(rotate(q, [0, 1, 0]), [0, 0, 1], 3);
        // Parent constraint with an authored 1 m source-space offset below the target.
        close(follow(time), [goal[0], goal[1] - 1, goal[2]], 3);
      }
    } finally { loader.dispose(asset); }
  });

  const constraintDoc = (type: string, props: string, extraConnections = "") => `FBXHeaderExtension: { FBXVersion: 7400 }
Objects: {
 Model: 1, "Model::Src", "Null" {
  Properties70: {
   P: "Lcl Translation", "Lcl Translation", "", "A", 1, 2, 3
   P: "Lcl Rotation", "Lcl Rotation", "", "A", 0, 0, 90
   P: "Lcl Scaling", "Lcl Scaling", "", "A", 2, 3, 4
  }
 }
 Model: 2, "Model::Dst", "Null" {
  Properties70: {
   P: "Lcl Translation", "Lcl Translation", "", "A", 10, 0, 0
  }
 }
 Model: 3, "Model::Holder", "Null" {
  Properties70: {
   P: "Lcl Translation", "Lcl Translation", "", "A", 0, 5, 0
  }
 }
 Constraint: 9, "Constraint::C", "Constraint" {
  Type: "${type}"
  Properties70: {
   ${props}
  }
 }
}
Connections: {
 C: "OO",1,0
 C: "OO",3,0
 C: "OO",2,3
 C: "OP",2,9,"Constrained Object"
 C: "OP",1,9,"Source"
${extraConnections}
}`;
  const node = (gltf: any, name: string) => gltf.nodes.find((n: any) => n.name === name);

  it("bakes position, rotation and scale constraints into the rest pose in parent space", async () => {
    const position = (await parseFBX(constraintDoc("Position", 'P: "Translation", "Vector3D", "", "A", 0, 1, 0'))).gltf;
    // Source world (1, 2, 3) + offset (0, 1, 0), expressed under the holder at (0, 5, 0).
    close(node(position, "Dst").translation, [1, -2, 3], 6);
    const rotation = (await parseFBX(constraintDoc("Rotation", ""))).gltf;
    close(node(rotation, "Dst").rotation, [0, 0, Math.SQRT1_2, Math.SQRT1_2], 6);
    close(node(rotation, "Dst").translation, [10, 0, 0], 6);
    const scale = (await parseFBX(constraintDoc("Scale", 'P: "AffectZ", "bool", "", "A", 0'))).gltf;
    close(node(scale, "Dst").scale, [2, 3, 1], 6);
    const weighted = (await parseFBX(constraintDoc("Position", 'P: "Weight", "Number", "", "A", 50'))).gltf;
    close(node(weighted, "Dst").translation, [5.5, -1.5, 1.5], 6);
  });

  it("keeps the rest offset for a parent constraint without authored offsets", async () => {
    const gltf = (await parseFBX(constraintDoc("Parent-Child", ""))).gltf;
    close(node(gltf, "Dst").translation, [10, 0, 0], 6);
    close(node(gltf, "Dst").rotation, [0, 0, 0, 1], 6);
  });

  it("diagnoses inactive, unbound, stacked and cyclic constraints instead of dropping them", async () => {
    expect((await parseFBX(constraintDoc("Aim", 'P: "Active", "bool", "", "A", 0'))).diagnostics.map(d => d.code)).toEqual(["FBX_CONSTRAINT_INACTIVE"]);
    const unbound = constraintDoc("Aim", "").replace(' C: "OP",1,9,"Source"\n', "");
    expect((await parseFBX(unbound)).diagnostics.map(d => d.code)).toEqual(["FBX_CONSTRAINT_UNBOUND"]);
    const stacked = constraintDoc("Aim", "").replace("}\nConnections", ' Constraint: 10, "Constraint::D", "Constraint" {\n  Type: "Position"\n }\n}\nConnections')
      .replace('C: "OP",1,9,"Source"', 'C: "OP",1,9,"Source"\n C: "OP",2,10,"Constrained Object"\n C: "OP",1,10,"Source"');
    expect((await parseFBX(stacked)).diagnostics.map(d => d.code)).toEqual(["FBX_CONSTRAINT_STACKED"]);
    const cyclic = constraintDoc("Position", "").replace("}\nConnections", ' Constraint: 10, "Constraint::D", "Constraint" {\n  Type: "Position"\n }\n}\nConnections')
      .replace('C: "OP",1,9,"Source"', 'C: "OP",1,9,"Source"\n C: "OP",1,10,"Constrained Object"\n C: "OP",2,10,"Source"');
    await expect(parseFBX(cyclic)).rejects.toThrow("FBX_CONSTRAINT_CYCLE");
  });
});

describe("FBX axis systems", () => {
  it("treats the Maya/Blender Y-up declaration as identity and 3ds Max Z-up as a -90 degree X turn", async () => {
    const doc = (front: number, sign: number, upAxis: number) => `FBXHeaderExtension: { FBXVersion: 7400 }
GlobalSettings: { Properties70: {
 P: "UpAxis", "int", "", "A", ${upAxis}
 P: "UpAxisSign", "int", "", "A", 1
 P: "FrontAxis", "int", "", "A", ${front}
 P: "FrontAxisSign", "int", "", "A", ${sign}
 P: "CoordAxis", "int", "", "A", 0
 P: "CoordAxisSign", "int", "", "A", 1
 P: "UnitScaleFactor", "double", "", "A", 100 } }
Objects: { Model: 1, "Model::A", "Null" { } }
Connections: { C: "OO",1,0 }`;
    const maya = await parseFBX(doc(2, 1, 1));
    expect((maya.gltf.nodes as any[])[0].matrix).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    expect(maya.diagnostics).toEqual([]);
    const max = await parseFBX(doc(1, -1, 2));
    // Source +Z (up) -> glTF +Y, source +Y -> glTF -Z.
    expect((max.gltf.nodes as any[])[0].matrix).toEqual([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]);
    const mirrored = await parseFBX(doc(2, -1, 1));
    expect(mirrored.diagnostics.map(d => d.code)).toEqual(["FBX_LEFT_HANDED_AXES"]);
  });
});

describe("FBX fixtures through the built-in model format registry (the model(assets.x) path)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("loads the blend-shape fixture with its morph targets and weight clip", async () => {
    const nativeFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => String(input).startsWith("data:")
      ? nativeFetch(input, init)
      : Promise.resolve(new Response(fixture("blendshape-inbetween.fbx")))));
    const lease = await createBuiltinFormatRegistry().load<GLTFAsset>({ url: "https://assets.test/fixtures/fbx/blendshape-inbetween.fbx" }, new LoadContext());
    try {
      expect(lease.asset.meshes[0]!.morphTargets.map(t => t.name)).toEqual(["StretchHalf", "StretchFull"]);
      expect(lease.asset.animations.map(a => a.name)).toEqual(["Stretch"]);
      const weights = lease.asset.animations[0]!.tracks.find(t => t.target.endsWith(".weights"))!;
      close(weights.sample(0.75) as number[], [0.5, 0.5], 3);
    } finally { await lease.dispose(); }
  });
});

// ---------------------------------------------------------------- textures, colours, curves and IK

const imageOf = async (gltf: any, info: { index: number } | undefined) => {
  if (!info) throw new Error("missing texture info");
  const { decodeImage } = await import("../../../packages/assets/src/loaders/FBXTextures");
  const uri: string = gltf.images[gltf.textures[info.index].source].uri;
  return decodeImage(Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64"), { maxDimension: 4096, maxPixels: 1 << 24 });
};
const px = (image: { width: number; data: Uint8Array }, x: number, y: number) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];

describe("FBX texture slots and image formats", () => {
  it("decodes TGA, TIFF and BMP and maps opacity, specular, roughness, metalness, AO, bump and displacement", async () => {
    const result = await parseFBX(fixture("texture-slots.fbx"));
    expect(result.diagnostics.map(d => d.code)).toEqual(["FBX_DISPLACEMENT_BAKED"]);
    const gltf = result.gltf as any, m = gltf.materials[0];
    expect(m.alphaMode).toBe("BLEND");
    // Base colour from the TGA checker, alpha from the TIFF opacity map (black hole in the middle).
    const base = await imageOf(gltf, m.pbrMetallicRoughness.baseColorTexture);
    expect([base.width, base.height]).toEqual([16, 16]);
    expect(px(base, 0, 0)).toEqual([235, 235, 235, 255]);
    expect(px(base, 4, 0)).toEqual([40, 110, 220, 255]);
    expect(px(base, 7, 7)[3]).toBe(0);
    // Specular colour from the BMP, unchanged.
    const spec = await imageOf(gltf, m.extensions.KHR_materials_specular.specularColorTexture);
    expect(px(spec, 3, 9)).toEqual([255, 200, 120, 255]);
    // ORM: R = AO (64 at the border), G = roughness ramp across X, B = metalness (top half metal).
    expect(m.pbrMetallicRoughness.metallicRoughnessTexture.index).toBe(m.occlusionTexture.index);
    expect(m.pbrMetallicRoughness.metallicFactor).toBe(1);
    expect(m.pbrMetallicRoughness.roughnessFactor).toBe(1);
    const orm = await imageOf(gltf, m.occlusionTexture);
    expect(px(orm, 0, 0)).toEqual([64, 0, 255, 255]);
    expect(px(orm, 15, 15)).toEqual([64, 255, 0, 255]);
    expect(px(orm, 8, 4)).toEqual([255, 136, 255, 255]);
    // Bump stripes (2 px white, 2 px black along X) become a normal map tilted in X only.
    const normal = await imageOf(gltf, m.normalTexture);
    const [nx0, ny0, nz0] = px(normal, 1, 5).map(v => v / 255 * 2 - 1);
    expect(nx0).toBeGreaterThan(0.5); expect(ny0).toBeCloseTo(0, 1); expect(nz0).toBeGreaterThan(0.3);
    expect(px(normal, 3, 5)[0]! / 255 * 2 - 1).toBeLessThan(-0.5);
    // Displacement: the centre vertex rises 0.3 m (map value ~1 at the centre), the edges stay at 0.
    const { asset, loader } = await load(fixture("texture-slots.fbx"));
    try {
      const positions = asset.meshes[0]!.positions;
      const centre = positions.filter(p => Math.abs(p[0]) < 1e-6 && Math.abs(p[1] - 1) < 1e-6);
      expect(centre.length).toBeGreaterThan(0);
      for (const p of centre) expect(p[2]).toBeGreaterThan(0.25);
      for (const p of positions.filter(q => Math.abs(q[0]) > 0.99)) expect(Math.abs(p[2])).toBeLessThan(1e-6);
    } finally { loader.dispose(asset); }
  });

  it("composites a layered texture with Modulate and 50 % Normal blending", async () => {
    const result = await parseFBX(fixture("layered-texture.fbx"));
    expect(result.diagnostics).toEqual([]);
    const gltf = result.gltf as any;
    const image = await imageOf(gltf, gltf.materials[0].pbrMetallicRoughness.baseColorTexture);
    // Pixel (0, 0): white checker, then 50 % blue stripe -> (127.5, 127.5, 255), then multiply by tint row 0 (255, 255, 0).
    expect(px(image, 0, 0)).toEqual([128, 128, 0, 255]);
    // Pixel (4, 7): stripe transparent; red checker (220, 30, 30) times tint row 7 (255, 255, 255).
    expect(px(image, 4, 7)).toEqual([220, 30, 30, 255]);
    // Pixel (0, 7): red checker under the 50 % blue stripe, tint white.
    expect(px(image, 0, 7)).toEqual([110, 15, 143, 255]);
  });

  it("implements the FBX blend modes against the W3C compositing formulas", async () => {
    const { blendColor, compositeLayers, FBX_BLEND_MODES } = await import("../../../packages/assets/src/loaders/FBXTextures");
    const b = [0.2, 0.5, 0.8], s = [0.6, 0.3, 0.9];
    const mode = (name: string) => FBX_BLEND_MODES.indexOf(name as never);
    close(blendColor(mode("Additive"), b, s), [0.8, 0.8, 1]);
    close(blendColor(mode("Modulate"), b, s), [0.12, 0.15, 0.72]);
    close(blendColor(mode("Modulate2"), b, s), [0.24, 0.3, 1]);
    close(blendColor(mode("Screen"), b, s), [0.68, 0.65, 0.98]);
    close(blendColor(mode("Overlay"), b, s), [0.24, 0.3, 1 - 2 * 0.1 * 0.2]);
    close(blendColor(mode("Difference"), b, s), [0.4, 0.2, 0.1]);
    close(blendColor(mode("Subtract"), b, s), [0, 0.2, 0]);
    close(blendColor(mode("Darken"), b, s), [0.2, 0.3, 0.8]);
    close(blendColor(mode("Lighten"), b, s), [0.6, 0.5, 0.9]);
    const solid = (rgba: number[]) => ({ width: 1, height: 1, data: Uint8Array.from(rgba) });
    const over = compositeLayers([{ image: solid([255, 0, 0, 255]), blendMode: mode("Normal"), alpha: 0.25 }, { image: solid([0, 0, 255, 255]), blendMode: mode("Normal"), alpha: 1 }]);
    expect([...over.data]).toEqual([64, 0, 191, 255]);
  });
});

describe("FBX vertex colour sets", () => {
  it("keeps COLOR_0 for rendering and the second set as COLOR_1 and the a_color1 custom attribute", async () => {
    const result = await parseFBX(fixture("vertex-colors.fbx"));
    expect(result.diagnostics).toEqual([]);
    const attributes = (result.gltf.meshes as any[])[0].primitives[0].attributes;
    expect(Object.keys(attributes)).toEqual(expect.arrayContaining(["COLOR_0", "COLOR_1"]));
    expect(result.extraVertexColors).toHaveLength(1);
    expect(result.extraVertexColors?.[0]).toMatchObject({ mesh: 0, primitive: 0, set: 1, name: "mask" });
    const { asset, loader } = await load(fixture("vertex-colors.fbx"));
    try {
      const mesh = asset.meshes[0]!, custom = mesh.customAttributes!.a_color1!;
      expect(custom.components).toBe(4);
      mesh.positions.forEach((p, i) => {
        close([...custom.values.subarray(i * 4, i * 4 + 4)], p[1] > 1 ? [0, 0, 1, 1] : [0, 0, 0, 1]);
        close(mesh.colors[i]!.slice(0, 3), p[0] < 0 ? [1, 0, 0] : [0, 1, 0]);
      });
    } finally { loader.dispose(asset); }
  });
});

describe("FBX NURBS, patches and lines", () => {
  it("tessellates a rational NURBS curve, a rational NURBS surface, a Bezier patch and a polyline", async () => {
    const result = await parseFBX(fixture("nurbs.fbx"));
    expect(result.diagnostics).toEqual([]);
    // Surfaces have no authored front side, so their triangles are double sided; curves keep the file's material.
    const gltf = result.gltf as { meshes: { primitives: { mode: number; material: number }[] }[]; materials: { name: string; doubleSided?: boolean }[] };
    const drawn = gltf.meshes.flatMap(m => m.primitives);
    expect(drawn.filter(q => q.mode === 4)).toHaveLength(2);
    for (const q of drawn) expect(gltf.materials[q.material]).toMatchObject({ name: "Copper", ...(q.mode === 4 ? { doubleSided: true } : {}) });
    expect(gltf.materials.map(m => m.doubleSided ?? false)).toEqual([false, true]);
    const { asset, loader } = await load(fixture("nurbs.fbx"));
    try {
      const byName = (name: string) => asset.meshes.find(m => m.name.startsWith(name))!;
      // The rational quadratic arc is an exact half circle of radius 1: every sample is 1 m from its centre.
      const arc = byName("Arc");
      expect(arc.topology).toBe("lines");
      for (const p of arc.positions) expect(Math.hypot(p[0], p[1])).toBeCloseTo(1, 6);
      expect(arc.positions.some(p => Math.abs(p[1] - 1) < 1e-6)).toBe(true);
      // Quarter cylinder: every vertex on x^2 + z^2 = 1, heights 0..2 m along Y.
      const cylinder = byName("QuarterCylinder");
      expect(cylinder.topology).toBe("triangles");
      for (const p of cylinder.positions) expect(Math.hypot(p[0], p[2])).toBeCloseTo(1, 5);
      const ys = cylinder.positions.map(p => p[1]);
      expect(Math.min(...ys)).toBeCloseTo(0, 6); expect(Math.max(...ys)).toBeCloseTo(2, 6);
      // Normals are radial, unit length and all on the same side.
      const dots = cylinder.positions.map((p, i) => p[0] * cylinder.normals[i]![0] + p[2] * cylinder.normals[i]![2]);
      expect(dots.every(d => Math.abs(Math.abs(d) - 1) < 1e-3)).toBe(true);
      expect(new Set(dots.map(Math.sign)).size).toBe(1);
      // Cubic Bezier dome: the centre is (0, 9/16 * 1.2 * 2 ..) -> the Bernstein value of the inner points at (0.5, 0.5).
      const dome = byName("Dome");
      const top = Math.max(...dome.positions.map(p => p[1]));
      // Inner 2x2 points at 1.2 weight (3/8 + 3/8)^2 = 0.5625 at the centre.
      expect(top).toBeCloseTo(1.2 * 0.5625, 6);
      for (const p of dome.positions.filter(q => Math.abs(Math.abs(q[0]) - 0.5) < 1e-9)) expect(p[1]).toBeCloseTo(0, 9);
      const zig = byName("Zigzag");
      expect(zig.topology).toBe("lines");
      expect(zig.positions).toHaveLength(8);
    } finally { loader.dispose(asset); }
  });

  it("rejects malformed knot vectors and patch sizes", async () => {
    const source = fixture("nurbs.fbx");
    await expect(parseFBX(source.replace("KnotVector: *8 { a: 0,0,0,1,1,2,2,2 }", "KnotVector: *7 { a: 0,0,0,1,1,2,2 }"))).rejects.toThrow("FBX_INVALID_NURBS");
    await expect(parseFBX(source.replace("KnotVector: *8 { a: 0,0,0,1,1,2,2,2 }", "KnotVector: *8 { a: 0,0,0,2,1,2,2,2 }"))).rejects.toThrow("FBX_INVALID_NURBS");
    await expect(parseFBX(source.replace("Dimensions: 4,4", "Dimensions: 3,4"))).rejects.toThrow("FBX_INVALID_PATCH");
  });
});

describe("FBX single-chain IK", () => {
  it("bakes the two-bone solve into Shoulder and Elbow rotations so the wrist reaches the animated effector", async () => {
    const { asset, loader, parsed } = await loadFixture("ik.fbx");
    try {
      expect(parsed.diagnostics).toEqual([]);
      const shoulder = track(asset, "Shoulder", "rotation"), elbow = track(asset, "Elbow", "rotation"), goal = track(asset, "Goal", "translation");
      for (const time of [0, 0.3, 0.9, 1.4, 2]) {
        const qs = shoulder(time) as Q, qe = elbow(time) as Q;
        // Forward kinematics: Shoulder at (0, 1, 0), each bone 1 m along its local +X.
        const elbowPos: V3 = [0, 1, 0].map((v, i) => v + rotate(qs, [1, 0, 0])[i]!) as V3;
        const wrist: V3 = elbowPos.map((v, i) => v + rotate(mul(qs, qe), [1, 0, 0])[i]!) as V3;
        const target = goal(time) as V3;
        close(wrist, target, 4);
        // Pole vector +Y: the elbow bends upward, above the shoulder-to-wrist line.
        const line: V3 = [target[0], target[1] - 1, 0], rel: V3 = [elbowPos[0], elbowPos[1] - 1, 0];
        expect(line[0] * rel[1] - line[1] * rel[0]).toBeGreaterThan(0);
        // Rotations stay in the XY plane (no twist out of the pole plane).
        expect(Math.abs(qs[0])).toBeLessThan(1e-6); expect(Math.abs(qs[1])).toBeLessThan(1e-6);
      }
    } finally { loader.dispose(asset); }
  });

  it("straightens toward an unreachable effector and blends by weight", async () => {
    const far = (await parseFBX(fixture("ik.fbx").replace('"Lcl Translation", "Lcl Translation", "", "A", 1.6, 1, 0', '"Lcl Translation", "Lcl Translation", "", "A", 5, 1, 0').replace(/AnimationStack[\s\S]*?(?=\n}\nConnections)/, ""))).gltf as any;
    const node = (name: string) => far.nodes.find((n: any) => n.name === name);
    close(rotate(node("Shoulder").rotation, [1, 0, 0]), [1, 0, 0], 6);
    close(node("Elbow").rotation, [0, 0, 0, 1], 6);
  });
});

describe("FBX external textures through FBXLoader", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("fetches an external TGA next to the document and converts it to PNG; rejects a mismatched extension", async () => {
    const tga = Buffer.alloc(18 + 4 * 4); tga[2] = 2; tga.writeUInt16LE(2, 12); tga.writeUInt16LE(2, 14); tga[16] = 32; tga[17] = 0x28;
    [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]].forEach(([r, g, b], i) => tga.set([b!, g!, r!, 255], 18 + i * 4));
    const source = fixture("two-uv-sets.fbx")
      .replace(/Video: 21,[\s\S]*?\n }\n/, "").replace('C: "OO",21,20\n', "")
      .replace('RelativeFilename: "base.png"', 'RelativeFilename: "tex/base.tga"');
    const files: Record<string, Uint8Array> = { "/m/panel.fbx": Buffer.from(source), "/m/tex/base.tga": tga };
    const nativeFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); if (url.startsWith("data:")) return nativeFetch(input, init);
      const body = files[new URL(url).pathname];
      return Promise.resolve(body ? new Response(Uint8Array.from(body).buffer as ArrayBuffer) : new Response("missing", { status: 404 }));
    }));
    const loader = new FBXLoader();
    const asset = await loader.load({ url: "https://assets.test/m/panel.fbx", type: "fbx" }, new LoadContext());
    try {
      expect(asset.fbx.dependencies).toContain("tex/base.tga");
      const base = asset.materials[0]!.baseColorTexture;
      expect(base).toBeDefined();
      expect(asset.images.some(image => image.uri?.startsWith("data:image/png;base64,"))).toBe(true);
    } finally { loader.dispose(asset); }
    files["/m/tex/base.tga"] = Buffer.from("not an image at all, just text");
    files["/m/panel.fbx"] = Buffer.from(source.replace('"tex/base.tga"', '"tex/base.png"'));
    files["/m/tex/base.png"] = tga;
    await expect(new FBXLoader().load({ url: "https://assets.test/m/panel.fbx", type: "fbx" }, new LoadContext())).rejects.toThrow("FBX_INVALID_TEXTURE");
  });
});

describe("FBX vector displacement", () => {
  it("bakes object-space and tangent-space vector maps into the vertices and rebuilds normals", async () => {
    const result = await parseFBX(fixture("vector-displacement.fbx"));
    expect(result.diagnostics.map(d => d.code)).toEqual(["FBX_DISPLACEMENT_BAKED", "FBX_DISPLACEMENT_BAKED"]);
    const { asset, loader } = await load(fixture("vector-displacement.fbx"));
    try {
      const mesh = (name: string) => asset.meshes.find(m => m.name === name)!;
      // Object space: (0, -0.5, u) x 0.5. The grid spans x -1..1 (u = (x + 1) / 2) and y 0..2 before displacement.
      const object = mesh("ObjectSpace");
      for (const p of object.positions) {
        // 8-bit encoding puts "zero" at 128/255, a 0.002 m bias on the X offset.
        const u = (p[0] - 0.002 + 1) / 2;
        expect(p[2]).toBeCloseTo(0.5 * Math.min(Math.max(u, 0.5 / 16), 15.5 / 16), 2);
      }
      const ys = object.positions.map(p => p[1]);
      expect(Math.min(...ys)).toBeCloseTo(-0.25, 2); expect(Math.max(...ys)).toBeCloseTo(1.75, 2);
      // The ramp tilts the surface: rebuilt normals lean toward -X with Z still dominant.
      const centre = object.normals[object.positions.findIndex(p => Math.abs(p[0]) < 0.01 && Math.abs(p[1] - 0.75) < 0.01)]!;
      close(centre, [-0.24253563, 0, 0.9701425], 2);
      // Tangent space: (0.5, 0, 0.5) x 0.5 with tangent +X (u grows with x) and normal +Z.
      const tangent = mesh("TangentSpace");
      for (const p of tangent.positions) {
        expect(p[2]).toBeCloseTo(0.25, 2);
        expect([-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1, 1.25].some(x => Math.abs(p[0] - x) < 4e-3)).toBe(true);
      }
      close(tangent.normals[0]!, [0, 0, 1], 4);
    } finally { loader.dispose(asset); }
  });
});

describe("FBX Character (HumanIK) retargeting", () => {
  const worldOf = (gltf: any, asset: FBXAsset, name: string, time: number): number[] => {
    const index = gltf.nodes.findIndex((n: any) => n.name === name);
    const parent = gltf.nodes.findIndex((n: any) => n.children?.includes(index));
    const node = gltf.nodes[index];
    const sampled = (path: string, fallback: number[]) => {
      const t = asset.animations[0]!.tracks.find(tr => tr.target.endsWith("." + path) && asset.nodeIndexForTrack!(tr) === index);
      return t ? (t.sample(time) as number[]) : fallback;
    };
    const t = sampled("translation", node.translation ?? [0, 0, 0]), r = sampled("rotation", node.rotation ?? [0, 0, 0, 1]) as Q, s = sampled("scale", node.scale ?? [1, 1, 1]);
    const [x, y, z, w] = r;
    const local = [
      (1 - 2 * (y * y + z * z)) * s[0]!, 2 * (x * y + z * w) * s[0]!, 2 * (x * z - y * w) * s[0]!, 0,
      2 * (x * y - z * w) * s[1]!, (1 - 2 * (x * x + z * z)) * s[1]!, 2 * (y * z + x * w) * s[1]!, 0,
      2 * (x * z + y * w) * s[2]!, 2 * (y * z - x * w) * s[2]!, (1 - 2 * (x * x + y * y)) * s[2]!, 0, t[0]!, t[1]!, t[2]!, 1];
    if (parent <= 0) return local;
    const p = worldOf(gltf, asset, gltf.nodes[parent].name, time), out = Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) for (let k = 0; k < 4; k++) out[c * 4 + rr] += p[k * 4 + rr] * local[c * 4 + k];
    return out;
  };
  const pos = (m: number[]): V3 => [m[12]!, m[13]!, m[14]!];
  const unit = (v: V3): V3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
  const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

  it("retargets limb directions into the target's bind frame and scales hips travel by the leg-length ratio", async () => {
    const { asset, loader, parsed } = await loadFixture("character.fbx");
    const gltf = parsed.gltf as any;
    try {
      expect(parsed.diagnostics).toEqual([]);
      for (const time of [0, 0.25, 0.5, 0.75, 1]) {
        const w = (name: string) => pos(worldOf(gltf, asset, name, time));
        // Thigh and shin directions match the source exactly despite the target's -90 deg bind turn.
        close(unit(sub(w("TgtLeftLeg"), w("TgtLeftUpLeg"))), unit(sub(w("SrcLeftLeg"), w("SrcLeftUpLeg"))), 4);
        close(unit(sub(w("TgtLeftFoot"), w("TgtLeftLeg"))), unit(sub(w("SrcLeftFoot"), w("SrcLeftLeg"))), 4);
        close(unit(sub(w("TgtSpine"), w("TgtHips"))), unit(sub(w("SrcSpine"), w("SrcHips"))), 4);
        // Target legs are 1.35 m vs 0.9 m: hips travel is scaled by 1.5 from the target's own bind position.
        const src = w("SrcHips"), tgt = w("TgtHips");
        close(tgt, [3 + 1.5 * src[0], 1.5 + 1.5 * (src[1] - 1), 1.5 * src[2]], 4);
        // Bone lengths are the target's own.
        expect(Math.hypot(...sub(w("TgtLeftLeg"), w("TgtLeftUpLeg")))).toBeCloseTo(0.675, 5);
      }
      // At t = 1 the source thigh has swung 45 degrees forward (toward -Z) and the hips moved 0.5 m along X.
      close(unit(sub(pos(worldOf(gltf, asset, "TgtLeftLeg", 1)), pos(worldOf(gltf, asset, "TgtLeftUpLeg", 1)))), [0, -Math.SQRT1_2, -Math.SQRT1_2], 4);
      close(pos(worldOf(gltf, asset, "TgtHips", 1)), [3.75, 1.5, 0], 4);
    } finally { loader.dispose(asset); }
  });

  it("only diagnoses a Character without a source character or control rig", async () => {
    const lonely = await parseFBX(fixture("character.fbx").replace('C: "OP",100,200,"InputCharacter"\n', ""));
    expect(lonely.diagnostics.map(d => d.code).sort()).toEqual(["FBX_CHARACTER_NO_SOURCE", "FBX_CHARACTER_NO_SOURCE"]);
    const rig = fixture("character.fbx").replace('Constraint: 100, "Character::Source", "Character" {\n  Type: "Character"', 'ControlSetPlug: 100, "ControlSetPlug::Rig", "" {\n  Type: "ControlSetPlug"');
    expect((await parseFBX(rig)).diagnostics).toEqual([]);
  });
});
