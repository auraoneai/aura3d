import assert from "node:assert/strict";
import { test } from "node:test";
import { Ray, Vector3 } from "@aura3d/math";
import { Skeleton } from "../../animation/src/Skeleton.js";
import { Geometry } from "../../rendering/src/Geometry.js";
import { VertexBuffer } from "../../rendering/src/VertexBuffer.js";
import { VertexFormat } from "../../rendering/src/VertexFormat.js";
import { Raycaster } from "../../rendering/src/Raycaster.js";
import { Group, SkinnedMesh } from "../src/Object3D.js";
import { identityMat4 } from "../src/MathTypes.js";

const mesh = () => new SkinnedMesh({ renderable: { geometry: "body", material: "skin" } });
function rig() {
  return new Skeleton([
    { name: "root", parentIndex: -1, translation: [4, 0, 0] },
    { name: "child", parentIndex: 0, translation: [0, 1, 0] }
  ]);
}

function geometry() {
  const buffer = new VertexBuffer(VertexFormat.P3J4W4, 3);
  for (let i = 0; i < 3; i++) {
    buffer.setAttribute(i, "position", [i === 1 ? 1 : 0, i === 2 ? 1 : 0, 0]);
    buffer.setAttribute(i, "joints", [0, 1, 0, 0]);
    buffer.setAttribute(i, "weights", [1, 3, 0, 0]);
  }
  return new Geometry(buffer);
}

test("transformed root, weighted joints and scene bounds agree through animation, picking and pose reset", () => {
  const parent = new Group();
  parent.transform.setPosition(10, 0, 0);
  parent.transform.setScale(-2, 3, 1);
  const body = mesh(), skeleton = rig();
  parent.addChild(body);
  body.bind(skeleton, undefined, geometry());
  const hits = (x: number) => new Raycaster().intersectBounds(
    new Ray(new Vector3(x, 1, 2), new Vector3(0, 0, -1)),
    [{ id: body.id, bounds: body.worldBounds.toMathBox() }]
  ).length;
  assert.equal(hits(9), 1);
  skeleton.bones[0]!.translation = [6, 0, 0];
  skeleton.bones[1]!.translation = [4, 1, 0];
  parent.updateWorldTransform();
  parent.updateWorldBounds();
  assert.deepEqual(body.deformVertex(1), [-1.5, 0, 0]);
  assert.equal(body.skinning!.matrices[28], -3);
  assert.equal(hits(9), 0);
  assert.equal(hits(14), 1);
  body.restoreBindPose();
  assert.deepEqual(body.deformVertex(1), [1, 0, 0]);
  assert.equal(hits(9), 1);
  assert.equal(hits(14), 0);
});

test("shared rig preserves explicit inverse binds and independent mesh transforms", () => {
  const skeleton = rig(), a = mesh(), b = mesh(), surface = geometry();
  a.transform.setPosition(4, 0, 0);
  a.bind(skeleton, undefined, surface);
  skeleton.bones[0]!.translation = [6, 0, 0];
  b.bindMode = "detached";
  b.bind(skeleton, a.bindMatrix, surface);
  a.transform.setPosition(12, 0, 0);
  b.transform.setPosition(20, 0, 0);
  assert.deepEqual(a.localToWorld(a.deformVertex(1)), [7, 0, 0]);
  assert.deepEqual(b.localToWorld(b.deformVertex(1)), [23, 0, 0]);
  assert.equal(a.bindMatrixInverse[12], -12);
  assert.equal(b.bindMatrixInverse[12], -4);
  b.bindMode = "attached";
  assert.deepEqual(b.localToWorld(b.deformVertex(1)), [7, 0, 0]);
  const clone = a.clone();
  clone.restoreBindPose();
  assert.deepEqual(clone.localToWorld(clone.deformVertex(1)), [5, 0, 0]);
  assert.deepEqual(a.localToWorld(a.deformVertex(1)), [7, 0, 0]);
  a.dispose();
  assert.equal(a.skeleton, undefined);
  assert.equal(b.skeleton, skeleton);
});

test("eight influences share one normalization and all-zero vertices follow their first joint", () => {
  const format = new VertexFormat([
    ...VertexFormat.P3J4W4.attributes,
    { semantic: "joints1", components: 4, offset: 44 },
    { semantic: "weights1", components: 4, offset: 60 }
  ], 76);
  const buffer = new VertexBuffer(format, 3);
  buffer.setAttribute(0, "weights", [1, 1, 1, 1]);
  buffer.setAttribute(0, "joints1", [1, 1, 1, 1]);
  buffer.setAttribute(0, "weights1", [2, 2, 2, 2]);
  buffer.setAttribute(1, "joints", [1, 0, 0, 0]);
  const skeleton = rig();
  const body = mesh().normalizeSkinWeights(new Geometry(buffer)).bind(skeleton);
  skeleton.bones[1]!.translation = [3, 1, 0];
  assert.equal(body.skinning!.extraInfluences, true);
  const all = [...buffer.getAttribute(0, "weights"), ...buffer.getAttribute(0, "weights1")];
  assert.ok(Math.abs(all.reduce((a, b) => a + b) - 1) < 1e-6);
  assert.ok(Math.abs(body.deformVertex(0)[0] - 2) < 1e-4);
  assert.deepEqual(buffer.getAttribute(1, "weights"), [1, 0, 0, 0]);
  assert.deepEqual(body.deformVertex(1), [3, 0, 0]);
  assert.throws(() => body.bind(skeleton, new Float32Array(16)), /singular/);
  body.setSkinning({ jointCount: 1, matrices: Float32Array.from(identityMat4()) });
  body.updateWorldTransform();
  assert.equal(body.skinning!.jointCount, 1);
  assert.equal(body.skeleton, undefined);
});

test("nonidentity bind and joint rotation pivot around the joint in world space", () => {
  const skeleton = rig(), body = mesh();
  body.transform.setPosition(4, 1, 0);
  body.transform.setScale(2, 4, 1);
  body.bind(skeleton, undefined, geometry());
  skeleton.bones[1]!.rotation = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
  const [x, y] = body.localToWorld(body.deformVertex(1));
  assert.ok(Math.abs(x - 4.5) < 1e-4);
  assert.ok(Math.abs(y - 2.5) < 1e-4);
  body.restoreBindPose();
  assert.deepEqual(body.deformVertex(1), [1, 0, 0]);
});

test("packed unsigned weights preserve their exact integer budget after normalization", () => {
  const format = new VertexFormat([
    { semantic: "position", components: 3, offset: 0 },
    { semantic: "joints", components: 4, offset: 12, type: "uint8" },
    { semantic: "weights", components: 4, offset: 16, type: "uint8", normalized: true }
  ], 20);
  const buffer = new VertexBuffer(format, 3);
  buffer.setAttribute(0, "weights", [4, 4, 4, 4]);
  mesh().normalizeSkinWeights(new Geometry(buffer));
  assert.equal(buffer.getAttribute(0, "weights").reduce((a, b) => a + b), 255);
  assert.deepEqual(buffer.getAttribute(1, "weights"), [255, 0, 0, 0]);
});
