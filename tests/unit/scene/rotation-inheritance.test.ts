import { expect, it } from "vitest";
import { Bounds3, SceneNode } from "@aura3d/scene";

it("orbits with the parent while keeping local orientation, axis scale and bounds", () => {
  const parent = new SceneNode();
  const child = new SceneNode().setLocalBounds(new Bounds3([-1,-1,-1], [1,1,1]));
  parent.addChild(child);
  child.transform.setPosition(1,0,0).setInheritParentRotation(false);
  parent.transform.setRotation(0,0,Math.SQRT1_2,Math.SQRT1_2).setScale(2,3,4);
  parent.updateWorldTransform();
  parent.updateWorldBounds();
  expect(child.getWorldPosition()[0]).toBeCloseTo(0);
  expect(child.getWorldPosition()[1]).toBeCloseTo(2);
  expect(child.getWorldQuaternion()).toEqual([0,0,0,1]);
  expect(child.worldBounds.min[0]).toBeCloseTo(-2);
  expect(child.worldBounds.max[1]).toBeCloseTo(5);
  expect(child.clone().transform.inheritParentRotation).toBe(false);
  expect(new SceneNode().copy(child).transform.inheritParentRotation).toBe(false);
  child.transform.setInheritParentRotation(true);
  expect(child.getWorldQuaternion()[2]).toBeCloseTo(Math.SQRT1_2);
});

it("preserves a rotated pivot through attach and keeps a collapsed parent axis finite", () => {
  const parent = new SceneNode(), child = new SceneNode();
  parent.transform.setRotation(0,Math.SQRT1_2,0,Math.SQRT1_2).setScale(-2,3,4);
  child.transform.setPivot(1,2,3).setRotation(Math.SQRT1_2,0,0,Math.SQRT1_2).setInheritParentRotation(false);
  child.updateWorldTransform();
  const before = [...child.transform.worldMatrix];
  parent.attach(child);
  parent.updateWorldTransform();
  before.forEach((n,i) => expect(child.transform.worldMatrix[i]).toBeCloseTo(n));
  parent.transform.setScale(0,2,1);
  parent.updateWorldTransform();
  expect(child.transform.worldMatrix.every(Number.isFinite)).toBe(true);
  expect(child.transform.worldMatrix[0]).toBe(0);
});
