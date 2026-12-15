import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildScene, measureOpenings, sampleFrame } from "./fixture.mjs";

// Raycast the unsplit room solids, including the rotating door, with no
// dependency on the renderer, target reader or projection implementation.
function trace(nodes, frame, ray) {
  let distance = Infinity, hit;
  for (const node of nodes) {
    const transform = frame.transforms[node.name] ?? node;
    const angle = transform.rotation?.[1] ?? 0;
    const c = Math.cos(angle), s = Math.sin(angle);
    const local = ([x,y,z]) => [c*x-s*z,y,s*x+c*z];
    const origin = local(frame.camera.position.map((x,k) => x-transform.position[k]));
    const direction = local(ray);
    let enter = 0, exit = Infinity;
    for (let k = 0; k < 3; k++) {
      const a = (-node.size[k]/2-origin[k])/direction[k];
      const b = (node.size[k]/2-origin[k])/direction[k];
      enter = Math.max(enter, Math.min(a,b));
      exit = Math.min(exit, Math.max(a,b));
    }
    if (enter < exit && enter < distance) {
      hit = node;
      distance = enter;
    }
  }
  return hit;
}

function shotCoverage(scene, index) {
  const frame = sampleFrame(index, { width: 64, height: 36 });
  const { position, target, fov } = frame.camera;
  const unit = a => a.map(n => n/Math.hypot(...a));
  const forward = unit(target.map((x,i) => x-position[i]));
  const right = unit([-forward[2],0,forward[0]]);
  const up = [-forward[1]*right[2], right[2]*forward[0]-right[0]*forward[2], right[0]*forward[1]];
  const scale = 2*Math.tan(fov*Math.PI/360)/frame.height;
  const pixels = { sky: 0, portal: 0, chair: 0 };
  for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
    const ray = forward.map((n,k) => n + scale*((x+0.5-frame.width/2)*right[k] + (frame.height/2-y-0.5)*up[k]));
    const hit = trace(scene.nodes, frame, ray);
    if (!hit) {
      pixels.sky++;
      assert.ok(ray[0] > 0);
      for (const plane of [4,4.1]) {
        const t = (plane-position[0])/ray[0];
        assert.ok(Math.abs(position[2]+ray[2]*t) <= 1 && Math.abs(position[1]+ray[1]*t-1.5) <= 1);
      }
    } else if (hit.mask === "portal") pixels.portal++;
    else if (hit.mask === "off-screen-chair") pixels.chair++;
  }
  return pixels;
}

test("Only window rays escape, the opaque door blocks the passage until it swings, and the reflected chair remains visible", () => {
  const room = buildScene();
  assert.ok(shotCoverage(room, 0).sky > 0);
  assert.equal(shotCoverage(room, 90).portal, 0);
  const open = shotCoverage(room, 120);
  assert.ok(open.portal > 0);
  assert.ok(open.chair > 0);
  assert.equal(open.sky, 0);
  assert.equal(shotCoverage(room, 239).sky, 0);
});

test("Registered ID measurements separate missing portal and leaking sky pixels without treating row wraps as edges", () => {
  const state = { width: 5, height: 2 };
  const expected = Uint32Array.of(5,5,0,6,6, 5,5,0,6,6);
  const observed = Uint32Array.of(5,5,5,6,6, 5,5,3,0,6);
  assert.deepEqual(measureOpenings(state, observed, expected), {
    window: { expected: 4, visible: 5, missing: 0, outside: 1 },
    portal: { expected: 4, visible: 3, missing: 1, outside: 0 },
    edgePixels: 6, leakedPixels: 2, chairPixels: 1
  });
  assert.throws(() => measureOpenings(state, expected, expected), /separate/);
  assert.throws(() => measureOpenings(state, observed.slice(1), expected), /separate/);
  observed[0] = 7;
  assert.throws(() => measureOpenings(state, observed, expected), /Unknown/);
});
