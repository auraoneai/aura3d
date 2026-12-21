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

  it("keeps four UV sets and reports the rest", async () => {
    const uvSet = (i: number) => `  LayerElementUV: ${i} {\n   Name: "set${i}"\n   MappingInformationType: "ByVertice"\n   ReferenceInformationType: "Direct"\n   UV: *8 { a: 0,0,1,0,0,1,1,1 }\n  }\n`;
    const source = fixture("two-uv-sets.fbx").replace("  LayerElementUV: 1 {", uvSet(2) + uvSet(3) + uvSet(4) + "  LayerElementUV: 1 {");
    const result = await parseFBX(source);
    expect(result.diagnostics.map(d => d.code)).toEqual(["FBX_EXTRA_UV_SETS"]);
    const attributes = (result.gltf.meshes as any[])[0].primitives[0].attributes;
    expect(Object.keys(attributes).filter(k => k.startsWith("TEXCOORD_")).sort()).toEqual(["TEXCOORD_0", "TEXCOORD_1", "TEXCOORD_2", "TEXCOORD_3"]);
    const missing = await parseFBX(fixture("two-uv-sets.fbx").replace('"UVSet", "KString", "", "A", "detail"', '"UVSet", "KString", "", "A", "nope"'));
    expect(missing.diagnostics.map(d => d.code)).toEqual(["FBX_UV_SET_MISSING"]);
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
  it("bakes aim and parent constraints and reports the IK constraint", async () => {
    const { asset, loader, parsed } = await loadFixture("constraints.fbx");
    try {
      expect(parsed.diagnostics.map(d => d.code)).toEqual(["FBX_UNSUPPORTED_CONSTRAINT"]);
      expect(parsed.diagnostics[0]!.message).toMatch(/LegIK.*Single Chain IK/);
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
