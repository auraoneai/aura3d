/**
 * AUDIT row 39 cases: FBX fixtures from fixtures/formats/fbx (tools/fbx-fixtures/generate.mjs) loaded through
 * `model(assets.x)` and the built-in FBX format, with no registration.
 *   fbx-blendshape    teal 2 x 2 m grid; clip "Stretch" drives DeformPercent 0 -> 100 -> 0 over 2 s through an
 *                     in-between target at 50 %. The top edge rises 0.5 m at 0.5 s, 1 m and pinched at 1 s.
 *   fbx-constraints   red target box slides x -2 -> 2 m at y 2 m; a white pointer aims its +X at it (Aim) and a
 *                     green box follows 1 m below it (Parent-Child with authored offset).
 *   fbx-pivot         brass lever swinging about its left end with pre/post rotation and an animated pivot.
 *   fbx-two-uv        orange/yellow base checker (TEXCOORD_0) plus a blue emissive checker tiled 4x (TEXCOORD_1).
 * `&t=<seconds>` pins the clip time for a deterministic capture; without it the clip loops.
 */
import { camera, createAuraApp, defineAuraAssets, lights, model, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/fbx/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

const CASES: Record<string, { file: keyof typeof manifest; clip?: string; eye: [number, number, number]; target: [number, number, number] }> = {
  "fbx-blendshape": { file: "blendshape-inbetween.fbx", clip: "Stretch", eye: [0, 1.5, 5], target: [0, 1.25, 0] },
  "fbx-constraints": { file: "constraints.fbx", clip: "Track", eye: [0, 1, 8], target: [0, 1, 0] },
  "fbx-pivot": { file: "animated-pivot.fbx", clip: "Swing", eye: [0, 1.2, 4], target: [0, 1.2, 0] },
  "fbx-two-uv": { file: "two-uv-sets.fbx", eye: [0, 1, 3.2], target: [0, 1, 0] }
};

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "fbx-blendshape";
  const spec = CASES[id] ?? CASES["fbx-blendshape"]!;
  const pinned = q.get("t");
  const time = pinned === null ? undefined : Number(pinned);
  const assets = defineAuraAssets({
    subject: { type: "model", format: "fbx", url: fixtureUrl(`fbx/${spec.file}`), sha256: manifest[spec.file].sha256, ...(spec.clip ? { metadata: { animations: [spec.clip] } } : {}) }
  });
  let subject = model(assets.subject, { name: "subject" }).runtime({ id: "subject" });
  if (spec.clip) subject = subject.animate({ clip: spec.clip, loop: true, ...(time !== undefined && Number.isFinite(time) ? { captureTime: time } : {}) }) as typeof subject;
  const app = createAuraApp(canvas, {
    scene: scene().background("#101418")
      .add(lights.ambient({ intensity: 0.6 }))
      .add(lights.sun({ elevationDeg: 40, azimuthDeg: 30, intensity: 2.5 }))
      .camera(camera.perspective({ position: spec.eye, target: spec.target, fov: 45 }))
      .add(subject),
    renderer: { backend, allowFallback: false }
  } as never);
  return {
    app,
    diag: () => {
      const a = app as unknown as {
        diagnostics(): Record<string, unknown>;
        nodes: { get(id: string): { morphTargets?(): Record<string, number>; animationPose?(): unknown; importedAssetEvidence?(): unknown } | undefined };
      };
      const d = a.diagnostics();
      const node = a.nodes.get("subject");
      return {
        case: id, file: spec.file, backend: d.backend, errors: d.errors, warnings: d.warnings, drawCalls: d.drawCalls,
        clip: spec.clip, captureTime: time,
        // Code-set weights; the clip's morph channel shows up in importedAssetEvidence.activeMorphTargets.
        morphWeights: node?.morphTargets?.(),
        importedAssetEvidence: node?.importedAssetEvidence?.(),
        assets: d.assets
      };
    }
  };
};
