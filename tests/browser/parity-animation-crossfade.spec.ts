import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Rendered check of an action cross-fade on a rigged glTF character (the soldier fixture, 49
 * joints, clips Idle / Walk / Run). An AnimationMixer bound to the skeleton's bones plays Walk and
 * Run at fixed poses and cross-fades between them; each step is skinned and drawn on WebGL2.
 * Only the skin's joints are posed (the armature node's own transform is not applied), so the
 * character is drawn lying on its side. The check is about the blend, not the framing.
 */
test.describe("parity: rendered animation cross-fade", () => {
  test.setTimeout(120_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("a cross-fade moves the skinned picture from the outgoing clip's pose to the incoming clip's pose", async ({ page }) => {
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async (origin) => {
      const { AnimationMixer, Bone, Skeleton, buildSkinningPalette } = await import(`${origin}/packages/animation/src/browser-index.ts`);
      const { GLTFLoader, LoadContext } = await import(`${origin}/packages/assets/src/browser-index.ts`);
      const { computePerspectiveCameraFrame, Geometry, IndexBuffer, Renderer, SkinnedUnlitMaterial, VertexBuffer, VertexFormat } =
        await import(`${origin}/packages/rendering/src/index.ts`);

      const asset = await new GLTFLoader().load(
        { url: `${origin}/fixtures/threejs-parity/assets/character/soldier.glb` }, new LoadContext());
      const skin = asset.skins[0];
      const mesh = asset.meshes.find((entry: any) => entry.skinIndex === 0 && entry.joints.length > 0);
      const walk = asset.animations.find((clip: any) => clip.name === "Walk");
      const run = asset.animations.find((clip: any) => clip.name === "Run");
      if (!skin || !mesh || !walk || !run) throw new Error("soldier fixture did not import a skin, a skinned mesh and the Walk and Run clips");

      // The mixer animates plain bone objects: one per skeleton bone, addressed by name. The rig's
      // bones are called "mixamorig:Hips" and so on; in a track name the part before ":" is a
      // hierarchy prefix, so the track "mixamorig:Hips.rotation" addresses the node "Hips".
      const bones = skin.skeleton.bones.map((bone: any) => ({
        name: bone.name.slice(bone.name.lastIndexOf(":") + 1),
        translation: [...bone.translation], rotation: [...bone.rotation], scale: [...bone.scale]
      }));
      const rig = { name: "soldier-rig", children: bones };
      const mixer = new AnimationMixer(undefined, { root: rig });
      const walkAction = mixer.clipAction(walk);
      const runAction = mixer.clipAction(run);
      // Rate 0: each action holds one frame, so the picture changes only because of the weights.
      walkAction.play().setEffectiveTimeScale(0);
      runAction.play().setEffectiveTimeScale(0);
      walkAction.time = walk.duration * 0.25;
      runAction.time = run.duration * 0.25;
      runAction.setEffectiveWeight(0);

      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 320;
      canvas.id = "crossfade-canvas";
      document.body.append(canvas);
      const renderer = await Renderer.create({
        backend: "webgl2", canvas, width: 320, height: 320, clearColor: [0, 0, 0, 1], preserveDrawingBuffer: true
      });
      const vertices = new VertexBuffer(VertexFormat.P3J4W4, mesh.positions.length);
      for (let index = 0; index < mesh.positions.length; index++) {
        vertices.setAttribute(index, "position", mesh.positions[index]);
        vertices.setAttribute(index, "joints", mesh.joints[index] ?? [0, 0, 0, 0]);
        vertices.setAttribute(index, "weights", mesh.weights[index] ?? [0, 0, 0, 0]);
      }
      const geometry = new Geometry(vertices, mesh.indices ? new IndexBuffer(mesh.indices, mesh.positions.length) : null, mesh.topology);
      const material = new SkinnedUnlitMaterial({ name: "crossfade-soldier", color: [0.16, 0.92, 0.54, 1] });

      let viewProjection: readonly number[] | undefined;
      const draw = () => {
        const skeleton = new Skeleton(skin.skeleton.bones.map((bone: any, index: number) => new Bone({
          name: bone.name, parentIndex: bone.parentIndex, inverseBindMatrix: bone.inverseBindMatrix,
          translation: bones[index].translation, rotation: bones[index].rotation, scale: bones[index].scale
        })));
        const palette = buildSkinningPalette(skeleton, 64);
        if (!viewProjection) {
          // Frame the posed character once: bounds of the joint positions, padded.
          const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
          for (const position of skeleton.boneWorldPositions()) {
            for (let axis = 0; axis < 3; axis++) {
              min[axis] = Math.min(min[axis]!, position[axis]);
              max[axis] = Math.max(max[axis]!, position[axis]);
            }
          }
          viewProjection = computePerspectiveCameraFrame({ min, max }, { width: 320, height: 320 }, {
            paddingRatio: 0.35, yawRadians: Math.PI / 2, pitchRadians: -0.05, nearPadding: 0.1, farPadding: 4
          }).viewProjectionMatrix;
        }
        const diagnostics = renderer.render([{ geometry, material, modelViewProjectionMatrix: viewProjection, skinning: palette, label: "soldier" }]);
        const pixels: Uint8Array = renderer.device.readPixels(0, 0, 320, 320);
        const mask = new Uint8Array(320 * 320);
        let covered = 0;
        for (let i = 0; i < mask.length; i++) {
          if (pixels[i * 4 + 1]! > 120) { mask[i] = 1; covered++; }
        }
        return { mask, covered, drawCalls: diagnostics.drawCalls, jointCount: palette.jointCount };
      };
      const differing = (a: Uint8Array, b: Uint8Array): number => {
        let count = 0;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) count++;
        return count;
      };

      mixer.update(0);
      // Tracks the mixer could not apply, and the tracks whose node is not one of the skin's joints
      // (the clip also animates three finger-tip bones that the skin does not use).
      const unbound = mixer.snapshot().applyErrors.map((error: any) => error.target).sort();
      const jointNames = new Set(skin.skeleton.bones.map((bone: any) => bone.name));
      const offRig = walk.tracks.map((track: any) => track.target)
        .filter((target: string) => !jointNames.has(target.slice(0, target.lastIndexOf(".")))).sort();
      const walkFrame = draw();
      // The pure Run pose, for reference: Run alone at full weight.
      walkAction.setEffectiveWeight(0);
      runAction.setEffectiveWeight(1);
      mixer.update(0);
      const runFrame = draw();
      walkAction.setEffectiveWeight(1);
      runAction.setEffectiveWeight(0);
      mixer.update(0);
      const walkAgain = draw();

      // Cross-fade Walk -> Run over 1 second, sampled every 0.25 s.
      walkAction.crossFadeTo(runAction.setEffectiveWeight(1), 1);
      const steps: { time: number; walkWeight: number; runWeight: number; covered: number; fromWalk: number; fromRun: number; drawCalls: number }[] = [];
      let middle: Uint8Array | undefined;
      for (let step = 1; step <= 4; step++) {
        mixer.update(0.25);
        const frame = draw();
        if (step === 2) middle = frame.mask;
        steps.push({
          time: step * 0.25,
          walkWeight: walkAction.getEffectiveWeight(),
          runWeight: runAction.getEffectiveWeight(),
          covered: frame.covered,
          fromWalk: differing(frame.mask, walkFrame.mask),
          fromRun: differing(frame.mask, runFrame.mask),
          drawCalls: frame.drawCalls
        });
      }
      const hipTrack = `${bones[0].name}.rotation`;
      const png = canvas.toDataURL("image/png");
      renderer.dispose();
      geometry.dispose();
      return {
        clips: asset.animations.map((clip: any) => clip.name),
        jointCount: walkFrame.jointCount,
        vertexCount: mesh.positions.length,
        walkCovered: walkFrame.covered,
        runCovered: runFrame.covered,
        walkVsRun: differing(walkFrame.mask, runFrame.mask),
        walkRepeat: differing(walkFrame.mask, walkAgain.mask),
        middleVsWalk: middle ? differing(middle, walkFrame.mask) : -1,
        steps,
        walkEnabledAfter: walkAction.enabled,
        unbound,
        offRig,
        trackCount: walk.tracks.length,
        hipTrack,
        png
      };
    }, server.origin);

    mkdirSync("/tmp/parity-s06-animation", { recursive: true });
    writeFileSync("/tmp/parity-s06-animation/crossfade-end.png", Buffer.from(result.png.split(",")[1]!, "base64"));
    writeFileSync("/tmp/parity-s06-animation/crossfade.json", JSON.stringify({ ...result, png: undefined }, null, 1));

    expect(result.clips).toEqual(expect.arrayContaining(["Idle", "Walk", "Run"]));
    expect(result.jointCount).toBe(49);
    // Every track that addresses a joint of the rig was applied: the only tracks left over are the
    // ones for nodes outside the skin.
    expect(result.trackCount).toBe(156);
    expect(result.unbound).toEqual(result.offRig);
    expect(result.trackCount - result.unbound.length).toBe(49 * 3);
    // The character is on screen in both poses and the two poses draw visibly different pictures.
    expect(result.walkCovered).toBeGreaterThan(3000);
    expect(result.runCovered).toBeGreaterThan(3000);
    expect(result.walkVsRun).toBeGreaterThan(800);
    // Rendering the same pose twice gives the same picture, so differences below are real.
    expect(result.walkRepeat).toBe(0);

    const [quarter, half, threeQuarter, end] = result.steps;
    for (const step of result.steps) {
      expect(step.walkWeight + step.runWeight).toBeCloseTo(1, 10);
      expect(step.drawCalls).toBe(1);
      expect(step.covered).toBeGreaterThan(3000);
    }
    expect(quarter!.runWeight).toBeCloseTo(0.25, 10);
    expect(half!.runWeight).toBeCloseTo(0.5, 10);
    expect(threeQuarter!.runWeight).toBeCloseTo(0.75, 10);
    expect(end!.runWeight).toBe(1);
    expect(end!.walkWeight).toBe(0);
    expect(result.walkEnabledAfter).toBe(false);

    // The picture leaves the Walk pose, passes through in-between poses and arrives at the Run pose.
    expect(quarter!.fromWalk).toBeGreaterThan(0);
    expect(half!.fromWalk).toBeGreaterThan(quarter!.fromWalk);
    expect(half!.fromWalk).toBeGreaterThan(100);
    expect(half!.fromRun).toBeGreaterThan(100);
    expect(threeQuarter!.fromRun).toBeLessThan(quarter!.fromRun);
    expect(end!.fromRun).toBe(0);
    expect(end!.fromWalk).toBe(result.walkVsRun);
  });
});
