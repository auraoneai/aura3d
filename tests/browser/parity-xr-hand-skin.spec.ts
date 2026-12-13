import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { XR_HAND_JOINT_NAMES } from "../../packages/engine/src/agent-api/xr/XRInputRig";

function markerSkin(color: number[]) {
  const names = XR_HAND_JOINT_NAMES;
  const positions = new Float32Array(names.length * 18);
  const joints = new Uint8Array(names.length * 24);
  const weights = new Uint8Array(joints.length);
  for (let i = 0; i < names.length; i++) {
    positions.set([-0.006, -0.006, 0, 0.006, -0.006, 0, 0.006, 0.006, 0,
      -0.006, -0.006, 0, 0.006, 0.006, 0, -0.006, 0.006, 0], i * 18);
    for (let j = 0; j < 6; j++) {
      joints[i * 24 + j * 4] = i;
      weights[i * 24 + j * 4] = 255;
    }
  }
  const bin = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(joints), Buffer.from(weights)]);
  const ids = names.map((_, i) => i);
  const json = Buffer.from(JSON.stringify({
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_materials_unlit"],
    scene: 0,
    scenes: [{ nodes: [0, names.length] }],
    nodes: [
      ...names.map((name, i) => ({ name, ...(i === 0 ? { children: ids.slice(1) } : {}) })),
      { mesh: 0, skin: 0 }
    ],
    skins: [{ joints: ids, skeleton: 0 }],
    materials: [{ doubleSided: true, extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorFactor: [...color, 1] } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 }, material: 0 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [positions.byteLength, joints.byteLength, weights.byteLength].map((byteLength, i) => ({
      buffer: 0, byteOffset: i === 0 ? 0 : positions.byteLength + (i - 1) * joints.byteLength, byteLength, target: 34962
    })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: names.length * 6, type: "VEC3", min: [-0.006, -0.006, 0], max: [0.006, 0.006, 0] },
      { bufferView: 1, componentType: 5121, count: names.length * 6, type: "VEC4" },
      { bufferView: 2, componentType: 5121, count: names.length * 6, type: "VEC4", normalized: true }
    ]
  }));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
  json.copy(padded);
  const header = Buffer.alloc(20);
  header.write("glTF");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + padded.length + bin.length, 8);
  header.writeUInt32LE(padded.length, 12);
  header.write("JSON", 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length);
  binHeader.write("BIN\0", 4);
  return Buffer.concat([header, padded, binHeader, bin]);
}

test.describe("Stream E handed XR skin replay on software WebGL2", () => {
  test.setTimeout(180_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("R187-759 projects 25 skinned joints per hand and clears missing tracking in one frame", async ({ page }, testInfo) => {
    const definitions = Object.fromEntries(await Promise.all(([["left", [1, 0, 0]], ["right", [0, 1, 0]]] as const).map(async ([side, color]) => {
      const body = markerSkin([...color]);
      const url = `/__parity_xr_${side}.glb`;
      await page.route(`**${url}`, (route) => route.fulfill({ body, contentType: "model/gltf-binary" }));
      return [side, { type: "model", format: "glb", url, hash: `sha256-${createHash("sha256").update(body).digest("hex")}` }];
    })));
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`, { waitUntil: "domcontentloaded" });
    const evidence = await page.evaluate(async ({ engineUrl, definitions }) => {
      const { camera, createAuraApp, defineAuraAssets, material, primitives, scene, xr } = await import(engineUrl);
      const size = 240;
      const extent = 0.3;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      document.body.append(canvas);
      const app = createAuraApp(canvas, {
        autoStart: false, resize: false, pixelRatio: 1, strict: true,
        renderer: { qualityProfile: "production", backend: "webgl2", allowFallback: false, shaderFailures: "throw" },
        output: { toneMapping: "none", dither: false },
        scene: scene().background("#000000").camera(camera.orthographic({ position: [0, 0, 1], target: [0, 0, 0], orthographicSize: extent }))
          .add(primitives.box({ position: [0, 0, 2], material: material.basic({ color: "#000000" }) }))
      });
      const assets = defineAuraAssets(definitions);
      const names: readonly string[] = xr.handJointNames;
      const jointBindings = Object.fromEntries(names.map((name) => [name, {
        bone: name, ...(name === "wrist" ? {} : { parent: "wrist" }),
        ...(name === "index-finger-tip" ? { bindPosition: [0.005, 0, 0] } : {})
      }]));
      const rig = xr.inputRig({ nodes: app.nodes, handModels: { skinned: {
        left: { asset: assets.left, joints: jointBindings },
        right: { asset: assets.right, joints: jointBindings }
      } } });
      const sides = ["left", "right"] as const;
      const positions = sides.map((side) => names.map((_, i) =>
        [(side === "left" ? -0.14 : 0.14) + (i % 5 - 2) * 0.025, (2 - Math.floor(i / 5)) * 0.025, 0]));
      const publish = (missingLeftTip = false, present = true) => {
        const hands = sides.map((handedness, i) => ({
          id: i + 1, handedness, jointCount: names.length, tracked: true,
          joints: Object.fromEntries(names.flatMap((name, j) => missingLeftTip && i === 0 && name === "index-finger-tip" ? [] : [
            [name, { position: positions[i]![j], orientation: [0, 0, 0, 1], radius: 0.006 }]
          ]))
        }));
        const controllers = sides.map((handedness, i) => ({
          id: i + 1, handedness, targetRayMode: "tracked-pointer", profiles: [], triggerPressed: false, squeezePressed: false,
          primaryValue: 0, axes: [], gripMatrix: null, targetRayMatrix: null, hapticActuatorCount: 0
        }));
        rig.update({ mode: "immersive-vr", referenceSpace: "local-floor", active: true, controllerCount: controllers.length,
          controllers, hitTestCount: 0, hitTests: [], hands: present ? hands : [], planes: [], depth: [], light: null,
          camera: { tracked: false }, capabilities: {} });
      };
      const read = async () => {
        await app.stepAsync(1 / 60);
        const bitmap = await createImageBitmap(await app.capture({ type: "png-blob" }));
        const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const { data } = ctx.getImageData(0, 0, size, size);
        return positions.map((hand, channel) => {
          let total = 0;
          const markers = hand.map(([x, y], i) => {
            const px = (0.5 + (x! + (names[i] === "index-finger-tip" ? 0.005 : 0)) / (2 * extent)) * size;
            const py = (0.5 - y! / (2 * extent)) * size;
            let count = 0, sx = 0, sy = 0;
            for (let j = Math.floor(py) - 4; j <= Math.floor(py) + 4; j++) for (let k = Math.floor(px) - 4; k <= Math.floor(px) + 4; k++) {
              const offset = (j * size + k) * 4;
              if (data[offset + channel]! <= 127 || data[offset + (1 - channel)]! > 32) continue;
              count++; sx += k + 0.5; sy += j + 0.5;
            }
            return { count, error: count ? Math.hypot(sx / count - px, sy / count - py) : null };
          });
          for (let i = 0; i < data.length; i += 4) if (data[i + channel]! > 127 && data[i + (1 - channel)]! < 32) total++;
          return { markers, total };
        });
      };
      try {
        await app.ready();
        publish();
        let tracked = await read();
        const deadline = performance.now() + 15_000;
        while (!tracked.every(({ markers }) => markers.every(({ count }) => count > 0)) && performance.now() < deadline) tracked = await read();
        publish(true);
        const incomplete = await read();
        publish(false, false);
        const lost = await read();
        return { backend: app.backend, tracked, incomplete, lost };
      } finally { rig.dispose(); app.dispose(); canvas.remove(); }
    }, { engineUrl: `${server.origin}/packages/engine/src/public/index.ts`, definitions });
    await testInfo.attach("R187-759-hand-skin-projection.json", { body: JSON.stringify(evidence), contentType: "application/json" });
    expect(evidence.backend).toBe("webgl2");
    for (const hand of evidence.tracked) for (const marker of hand.markers) {
      expect(marker.count).toBeGreaterThan(0);
      expect(marker.error!).toBeLessThanOrEqual(2);
    }
    expect(evidence.incomplete[0]!.total).toBe(0);
    expect(evidence.incomplete[1]).toEqual(evidence.tracked[1]);
    expect(evidence.lost.map(({ total }) => total)).toEqual([0, 0]);
  });

  test("R187-757 does not draw a profile that finishes loading after replacement", async ({ page }, testInfo) => {
    let release!: () => void;
    let requestStarted!: () => void;
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const requested = new Promise<void>((resolve) => { requestStarted = resolve; });
    const definitions = Object.fromEntries(await Promise.all(([["first", [1, 0, 0]], ["second", [0, 1, 0]]] as const).map(async ([profile, color]) => {
      const body = markerSkin([...color]);
      const url = `/__parity_xr_${profile}.glb`;
      await page.route(`**${url}`, async (route) => {
        if (profile === "first") { requestStarted(); await paused; }
        await route.fulfill({ body, contentType: "model/gltf-binary" });
      });
      return [profile, { type: "model", format: "glb", url, hash: `sha256-${createHash("sha256").update(body).digest("hex")}` }];
    })));
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`, { waitUntil: "domcontentloaded" });
    await page.exposeFunction("releaseFirstProfile", release);
    await page.exposeFunction("firstProfileRequested", () => requested);
    const firstProfileReceived = page.waitForEvent("requestfinished", (request) => request.url().endsWith("/__parity_xr_first.glb"));
    await page.exposeFunction("firstProfileReceived", async () => { await firstProfileReceived; });
    const run = page.evaluate(async ({ engineUrl, definitions }) => {
      const { camera, createAuraApp, defineAuraAssets, material, primitives, scene, xr } = await import(engineUrl);
      const size = 160;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      document.body.append(canvas);
      const app = createAuraApp(canvas, {
        autoStart: false, resize: false, pixelRatio: 1, strict: true,
        renderer: { qualityProfile: "production", backend: "webgl2", allowFallback: false, shaderFailures: "throw" },
        output: { toneMapping: "none", dither: false },
        scene: scene().background("#000000").camera(camera.orthographic({ position: [0, 0, 1], target: [0, 0, 0], orthographicSize: 0.2 }))
          .add(primitives.box({ position: [0, 0, 2], material: material.basic({ color: "#000000" }) }))
      });
      const assets = defineAuraAssets(definitions);
      const rig = xr.inputRig({ nodes: app.nodes, controllerModels: { profiles: {
        first: { left: { asset: assets.first } },
        second: { left: { asset: assets.second } }
      } } });
      const publish = (profile: string, x: number) => rig.update({
        mode: "immersive-vr", referenceSpace: "local-floor", active: true, controllerCount: 1, controllers: [{
          id: 1, handedness: "left", targetRayMode: "tracked-pointer", profiles: [profile], triggerPressed: false, squeezePressed: false,
          primaryValue: 0, axes: [], gripMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1],
          targetRayMatrix: null, hapticActuatorCount: 0
        }], hitTestCount: 0, hitTests: [], hands: [], planes: [], depth: [], light: null,
        camera: { tracked: false }, capabilities: {}
      });
      const read = async () => {
        await app.stepAsync(1 / 60);
        const bitmap = await createImageBitmap(await app.capture({ type: "png-blob" }));
        const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const { data } = ctx.getImageData(0, 0, size, size);
        let red = 0, green = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i]! > 127 && data[i + 1]! < 32) red++;
          if (data[i + 1]! > 127 && data[i]! < 32) green++;
        }
        return { red, green };
      };
      const until = async (channel: "red" | "green") => {
        const deadline = performance.now() + 15_000;
        let frame = await read();
        while (!frame[channel] && performance.now() < deadline) frame = await read();
        return frame;
      };
      try {
        await app.ready();
        publish("first", -0.08);
        await (window as typeof window & { firstProfileRequested(): Promise<void> }).firstProfileRequested();
        publish("second", 0.08);
        const replacement = await until("green");
        await (window as typeof window & { releaseFirstProfile(): Promise<void> }).releaseFirstProfile();
        await (window as typeof window & { firstProfileReceived(): Promise<void> }).firstProfileReceived();
        let staleRed = 0;
        let final = replacement;
        for (let i = 0; i < 12; i++) {
          final = await read();
          staleRed = Math.max(staleRed, final.red);
        }
        publish("unrecognized", 0.08);
        const fallback = await read();
        return { backend: app.backend, replacement, final, staleRed, fallback };
      } finally { rig.dispose(); app.dispose(); canvas.remove(); }
    }, { engineUrl: `${server.origin}/packages/engine/src/public/index.ts`, definitions });
    try {
      const evidence = await run;
      await testInfo.attach("R187-757-controller-replacement.json", { body: JSON.stringify(evidence), contentType: "application/json" });
      expect(evidence.backend).toBe("webgl2");
      expect(evidence.replacement.green).toBeGreaterThan(0);
      expect(evidence.replacement.red).toBe(0);
      expect(evidence.staleRed).toBe(0);
      expect(evidence.final).toEqual(evidence.replacement);
      expect(evidence.fallback).toEqual({ red: 0, green: 0 });
    } finally {
      release();
    }
  });
});
