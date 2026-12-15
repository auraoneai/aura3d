import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as room from "./fixture.mjs";
import * as forest from "../B04/fixture.mjs";
import * as ocean from "../B05/fixture.mjs";

const manifest = JSON.parse(readFileSync(new URL("../../manifest.json", import.meta.url), "utf8"));
const root = new URL("../../../../../", import.meta.url);
for (const world of [room, forest, ocean]) {
  test(world.fixture.id + " pins assets, shot order, mask ids and independent reference access", async () => {
    const { id, masks, assets } = world.fixture;
    const spec = manifest.scenes.find(s => s.id === id);
    assert.deepEqual(masks, spec.masks);
    for (const { path, sha256, license, transform } of assets) {
      assert.ok(license && transform);
      assert.equal(createHash("sha256").update(readFileSync(new URL(path, root))).digest("hex"), sha256);
    }
    for (const loop of manifest.loops) {
      const frames = Array.from({length: manifest.frames}, (_, i) => world.sampleFrame(i, { loop }));
      assert.deepEqual(frames.filter(f => f.historyReset).map(f => f.index), loop === "continuous" ? [0] : [0,120,180]);
      assert.equal(frames[239].width, loop === "continuous" ? 1920 : 1080);
      assert.deepEqual(frames[120], world.sampleFrame(120, { loop }));
      assert.equal(frames[60].time, 1);
      assert.ok(frames.every(f => f.camera.position.every(Number.isFinite)));
    }
    assert.throws(() => world.sampleFrame(-1));
    assert.throws(() => world.sampleFrame(240));
    assert.throws(() => world.measureGates([]));
    const handle = await world.loadReference({ loop: "continuous" });
    assert.ok(handle.frame(0).controls);
    await assert.rejects(handle.capture());
    handle.dispose();
    assert.throws(() => handle.frame(0));
  });
}

test("B03 controls exercise portal opening, planar mirroring and convergent wall irradiance", () => {
  assert.deepEqual(room.sampleFrame(0).camera.position, [0,1.6,2]);
  assert.deepEqual(room.sampleFrame(239).camera.position, [2,1.6,-2]);
  assert.ok(Math.abs(room.sampleFrame(90).transforms.door.rotation[1]) < 1e-9);
  assert.equal(room.sampleFrame(120).transforms.door.rotation[1], -Math.PI / 2);
  for (let i = 0; i < 240; i++) {
    const state = room.sampleFrame(i);
    const seat = state.transforms["chair-seat"].position;
    const image = state.transforms["virtual-seat"].position;
    assert.equal((image[2] + seat[2]) / 2, -3);
    assert.ok(seat[2] > state.camera.position[2]);
    assert.equal(image[0], seat[0]);
  }
  const shots = room.fixture.variants.map(variant => room.buildScene({ variant }));
  assert.deepEqual(shots.map(s => s.indirect.length), [1,0,8,8]);
  const lux = room.redBounce(96);
  assert.ok(Math.abs(lux / room.redBounce() - 1) < 0.005);
  const observation = {redBounceLux: lux, edgePixels: 2000, leakedPixels: 1, chairPixels: 100};
  const gates = room.measureGates([observation]);
  assert.ok(gates.bounceError < 0.05);
  assert.equal(gates.depthLeakFraction, 0.0005);
  assert.equal(room.measureGates([{...observation, chairPixels: 0}]).missingChair, 1);
  assert.throws(() => room.measureGates([{...observation, edgePixels: 0}]));
});

test("B04 PCG placements stay grounded and the same seed reproduces both populations", () => {
  const a = forest.buildScene(), b = forest.buildScene({seed: 1414});
  assert.equal(a.nodes[1].transforms.length, 2048);
  assert.equal(a.nodes[2].transforms.length, 100000);
  for (const j of [1,2]) {
    const transforms = a.nodes[j].transforms;
    for (const i of [0,1,transforms.length - 1]) {
      const { position: [,y,z] } = transforms[i];
      assert.equal(y, -z * forest.fixture.slope);
      assert.deepEqual(transforms[i], b.nodes[j].transforms[i]);
    }
  }
  assert.equal(forest.sampleFrame(0).elevation, 35);
  assert.equal(forest.sampleFrame(239).elevation, 8);
  assert.equal(forest.sampleFrame(60).windOffset, 3);
  assert.equal(forest.transmission(80), 0.02);
  const gates = forest.measureGates([{
    roots: [{rest:[0,0,0],observed:[0.002,0,0]}], fog: [{depth:80,observed:0.021}],
    cascadeEdges: [{before:10,after:12}], visibleIds:[1,2], expectedIds:[1,2,3]
  }]);
  assert.equal(gates.rootDriftMm, 2);
  assert.ok(gates.transmittanceError > 0.03);
  assert.equal(gates.shadowDiscontinuityPx, 2);
  assert.equal(gates.lodHoles, 1);
});

test("B05 current reversal is continuous and isolation disables just the raised pool", () => {
  assert.equal(ocean.sampleFrame(119).offset, ocean.sampleFrame(121).offset);
  assert.equal(ocean.sampleFrame(120).current, -0.6);
  assert.deepEqual(ocean.buildScene({recipe:"isolation"}).water.map(b => b.id), ["ocean","river"]);
  assert.equal(ocean.buildScene().water[2].height, 0.6);
  assert.equal(ocean.heightAt(0,0,0), 0);
  for (const loop of manifest.loops) {
    const observations = Array.from({length:240}, (_,index) => {
      const state = ocean.sampleFrame(index, {loop});
      return { index, loop, submerged: state.submerged, buoyHeight: state.transforms.buoy.position[1],
        disabledPool: [12,20], poolControl: [12,20], distance: 1, transmission: ocean.attenuation(1) };
    });
    assert.deepEqual(ocean.measureGates(observations), {
      heightErrorCm:0, crossingErrorFrames:0, nonfinite:0, changedDisabledPool:0, attenuationError:0
    });
    observations[123].transmission[0] = NaN;
    observations[92].disabledPool[0]++;
    observations[150].buoyHeight += 0.03;
    const bad = ocean.measureGates(observations);
    assert.equal(bad.nonfinite, 1);
    assert.equal(bad.changedDisabledPool, 1);
    assert.ok(bad.heightErrorCm > 1);
    assert.throws(() => ocean.measureGates(observations.reverse()));
  }
});

test("Only authored, draw-addressable surfaces receive projected mask IDs", async () => {
  const { projectedIds } = await import("./mount.mjs");
  for (const scene of [room.buildScene(), room.buildScene({ variant: "direct" }),
    forest.buildScene(), ocean.buildScene()]) {
    const ids = projectedIds(scene);
    assert.equal(ids.size, scene.nodes.length + Number(!!scene.backgroundMask));
    const labels = new Set(ids.values());
    assert.ok(labels.has(0));
    assert.deepEqual(Object.keys(scene.maskGaps).sort(),
      scene.masks.filter((_, i) => !labels.has(i + 1)).sort());
    if (scene.id === "B03") {
      assert.equal(ids.get("door"), 0);
      assert.equal(ids.get("portal-end"), 6);
      assert.equal(ids.get("virtual-floor"), scene.variant === "reflection" ? 0 : undefined);
      assert.equal(ids.get("virtual-seat"), scene.variant === "reflection" ? 3 : undefined);
      assert.equal(ids.get("chair-seat"), 0);
    } else if (scene.id === "B04") {
      assert.equal(ids.get("$background"), 5);
      assert.deepEqual([...labels], [0, 5]);
    } else {
      assert.equal(ids.get("buoy"), 2);
      assert.equal(ids.get("skiff"), 0);
      assert.equal([...ids.values()].filter(id => id === 5).length, 156);
    }
  }
  assert.throws(() => projectedIds({ nodes: [{ name: "x", mask: "typo" }], masks: [] }), /Unknown/);
  assert.throws(() => projectedIds({ nodes: [{ name: "x" }, { name: "x" }] }), /Duplicate/);
});

test("Aura requests targets after updating transforms and before every step", async () => {
  const events = [];
  const mounted = new Set();
  const scene = { background() { return this; }, camera() { return this; }, add() {} };
  const app = {
    camera: { setPose() {} }, readyStrict() {}, dispose() {},
    nodes: { require: name => ({ setTransform() { events.push(name); } }) },
    step() { events.push("step"); }
  };
  const session = await room.loadAura({
    canvas: {}, loop: "reset", captureMasks: true,
    aura: {
      scene: () => scene, camera: { perspective() {} }, lights: { point() {} },
      geometry: {
        define: g => g,
        custom: () => ({ runtime({ id }) { mounted.add(id); return this; } })
      },
      primitives: { box: () => ({ runtime({ id }) { mounted.add(id); return this; } }) },
      material: { pbr() {} }, createAuraApp: () => app
    },
    requestTargets(owner, frame, ids) {
      assert.equal(owner, app);
      assert.deepEqual(new Set(ids.keys()), new Set([...mounted, "$background"]));
      assert.equal(ids.get("$background"), 5);
      assert.equal(ids.get("virtual-back"), 3);
      assert.equal(ids.get("floor-corners"), 1);
      assert.equal(ids.get("floor-contact"), 2);
      assert.equal(ids.get("step-3-red-bounce"), 4);
      assert.equal(ids.get("door"), 0);
      events.push(frame.index);
    }
  });
  try {
    assert.deepEqual(session.context().unsupportedMasks, []);
    assert.equal(session.context().backgroundMaskId, 5);
    for (const index of [0, 90, 120, 180, 239]) {
      events.length = 0;
      session.frame(index);
      assert.equal(events[0], "door");
      assert.deepEqual(events.slice(-2), [index, "step"]);
    }
  } finally {
    session.dispose();
  }
});

test("Comparator tags the reflected chair independently of the back wall and physical chair", async () => {
  class Scene {
    children = [];
    add(node) { this.children.push(node); }
    traverse(visit) { this.children.forEach(visit); }
  }
  class Object3D {
    position = { fromArray() {} };
    rotation = { set() {} };
  }
  class Mesh extends Object3D {
    isMesh = true;
    userData = {};
    traverse(visit) { visit(this); }
  }
  class Renderer {
    shadowMap = {};
    setSize() {}
    dispose() {}
  }
  const session = await room.loadComparator({
    captureMasks: true,
    three: {
      BufferGeometry: class { setAttribute() {} setIndex() {} }, Float32BufferAttribute: Object3D,
      REVISION: "187", Scene, Mesh, WebGLRenderer: Renderer, PerspectiveCamera: Object3D,
      Color: Object3D, PointLight: Object3D, MeshStandardMaterial: Object3D, BoxGeometry: Object3D
    }
  });
  try {
    const meshes = session.context().scene.children.filter(node => node.isMesh);
    const expected = room.buildScene({ captureMasks: true });
    assert.equal(meshes.length, expected.nodes.length);
    for (const [index, mesh] of meshes.entries()) {
      const { name, mask } = expected.nodes[index];
      assert.equal(mesh.name, name);
      assert.equal(mesh.userData.maskId, expected.masks.indexOf(mask) + 1);
    }
  } finally {
    session.dispose();
  }
});

test("B03 visual regions partition existing outward faces without changing timed geometry", () => {
  for (const variant of room.fixture.variants) {
    const timed = room.buildScene({ variant, captureMasks: false });
    const visual = room.buildScene({ variant, captureMasks: true });
    assert.deepEqual(timed, room.buildScene({ variant }));
    assert.equal(timed.nodes.filter(n => n.kind !== "box").length, 0);
    assert.equal(visual.nodes.length, timed.nodes.length + 6);
    const areas = new Map();
    for (const original of timed.nodes) {
      if (original.name !== "floor" && !original.name.startsWith("step-")) {
        assert.deepEqual(visual.nodes.find(n => n.name === original.name), original);
        continue;
      }
      let total = 0;
      for (const piece of visual.nodes.filter(n => n.name === original.name || n.name.startsWith(original.name + "-"))) {
        assert.deepEqual(piece.position, original.position);
        assert.equal(piece.color, original.color);
        const { indices, positions, normals } = piece.geometry;
        for (let i = 0; i < indices.length; i += 3) {
          const [a,b,c] = indices.slice(i,i+3).map(index => positions.slice(3*index,3*index+3));
          const normal = normals.slice(3*indices[i],3*indices[i]+3);
          const axis = normal.findIndex(x => x !== 0), u = (axis+1)%3, v = (axis+2)%3;
          for (const point of [a,b,c]) {
            assert.equal(point[axis], normal[axis]*original.size[axis]/2);
            assert.ok(point.every((n,k) => Math.abs(n) <= original.size[k]/2));
          }
          const area = normal[axis] * ((b[u]-a[u])*(c[v]-a[v]) - (b[v]-a[v])*(c[u]-a[u])) / 2;
          assert.ok(area > 0);
          total += area;
          if (!piece.mask) continue;
          areas.set(piece.mask, (areas.get(piece.mask) ?? 0) + area);
          if (piece.mask === "red-bounce") assert.deepEqual(normal, [-1,0,0]);
          else {
            assert.deepEqual(normal, [0,1,0]);
            const [x,,z] = a.map((n,j) => (n+b[j]+c[j])/3);
            if (piece.mask === "contact") {
              assert.ok(x > 2.08 && x < 3.72 && z > -0.59 && z < 1.33);
              assert.ok(x < 2.2 || x > 3.6 || z < -0.47 || z > 1.21);
            } else {
              assert.equal(piece.mask, "corners");
              assert.ok(Math.abs(x) > 3.88 || Math.abs(z) > 2.88);
              if (z < -2.88) {
                assert.ok(x <= -3.8 || x >= -2.5);
                if (variant === "reflection") assert.ok(x <= -2 || x >= 3.6);
              }
            }
          }
        }
      }
      const [w,h,d] = original.size;
      assert.ok(Math.abs(total - 2*(w*h+w*d+h*d)) < 1e-8);
    }
    assert.ok(Math.abs(areas.get("contact") - ((1.4+0.24)*(1.68+0.24)-1.4*1.68)) < 1e-8);
    assert.ok(Math.abs(areas.get("red-bounce") - 10*0.18*0.42) < 1e-8);
    assert.ok(areas.get("corners") > 0);
  }
});
