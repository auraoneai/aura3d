/**
 * AUDIT row 39 cases: FBX fixtures from fixtures/formats/fbx (tools/fbx-fixtures/generate.mjs) loaded through
 * `model(assets.x)` and the built-in FBX format, with no registration.
 *   fbx-blendshape    teal 2 x 2 m grid; clip "Stretch" drives DeformPercent 0 -> 100 -> 0 over 2 s through an
 *                     in-between target at 50 %. The top edge rises 0.5 m at 0.5 s, 1 m and pinched at 1 s.
 *   fbx-constraints   red target box slides x -2 -> 2 m at y 2 m; a white pointer aims its +X at it (Aim) and a
 *                     green box follows 1 m below it (Parent-Child with authored offset).
 *   fbx-pivot         brass lever swinging about its left end with pre/post rotation and an animated pivot.
 *   fbx-two-uv        orange/yellow base checker (TEXCOORD_0) plus a blue emissive checker tiled 4x (TEXCOORD_1).
 *   fbx-texture-slots TGA base checker (white/blue), TIFF opacity hole in the middle, BMP specular, PNG ORM, bump
 *                     stripes and a displacement dome 0.3 m high.
 *   fbx-layered       layered texture: red/white checker, 50 % blue stripe over the left half, yellow-to-white
 *                     multiply gradient top to bottom.
 *   fbx-vertex-colors COLOR_0 red (left) to green (right); COLOR_1 (blue top-edge mask) is a custom attribute.
 *   fbx-nurbs         copper NURBS half-circle line (left), quarter-cylinder surface (centre), Bezier dome (right),
 *                     zigzag polyline (top).
 *   fbx-ik            two 1 m bones; a single-chain IK solve keeps the wrist on the goal moving (1.6, 1) -> (0.8, 2.2).
 *   fbx-character     blue source skeleton (left) walks 0.5 m along +X and swings its thigh 45 deg forward over 1 s;
 *                     the orange target skeleton (3 m right, 1.5x larger, different bone axes) copies the pose.
 *   fbx-vector-displacement left grid ramps toward the camera left-to-right and drops 0.25 m (object space); right
 *                     grid shifted 0.25 m along +X and toward the camera (tangent space).
 *   fbx-uv-limit      2 x 2 m grid, five textures (diffuse, normal, emissive, ambient occlusion, roughness) each on its
 *                     own UV layer 0..4 (layer n tiles n + 1 times); all five stay on TEXCOORD_n, no UV-limit warning.
 *   fbx-uv8           2 x 2 m grid with eight UV layers; seven textures on layers 1..7, the diffuse checker on layer 7
 *                     (tiled 8 x 8, 16 cells per side), emissive on layer 2, normal on layer 1.
 *   fbx-reflection    two dark chrome spheres (equirect map left, horizontal-cross map right) reflecting blue sky above,
 *                     orange ground below and a red marker toward +X (right side of each sphere); a dark bar below.
 * `&t=<seconds>` pins the clip time for a deterministic capture; without it the clip loops.
 */
import { camera, createAuraApp, defineAuraAssets, lights, model, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/fbx/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

const CASES: Record<string, { file: keyof typeof manifest; clip?: string; eye: [number, number, number]; target: [number, number, number] }> = {
  "fbx-blendshape": { file: "blendshape-inbetween.fbx", clip: "Stretch", eye: [0, 1.5, 5], target: [0, 1.25, 0] },
  "fbx-constraints": { file: "constraints.fbx", clip: "Track", eye: [0, 1, 8], target: [0, 1, 0] },
  "fbx-pivot": { file: "animated-pivot.fbx", clip: "Swing", eye: [0, 1.2, 4], target: [0, 1.2, 0] },
  "fbx-two-uv": { file: "two-uv-sets.fbx", eye: [0, 1, 3.2], target: [0, 1, 0] },
  "fbx-texture-slots": { file: "texture-slots.fbx", eye: [1.2, 1.6, 2.6], target: [0, 1, 0.1] },
  "fbx-layered": { file: "layered-texture.fbx", eye: [0, 1, 3.2], target: [0, 1, 0] },
  "fbx-vertex-colors": { file: "vertex-colors.fbx", eye: [0, 1, 3.2], target: [0, 1, 0] },
  "fbx-nurbs": { file: "nurbs.fbx", eye: [0, 1.4, 7], target: [0, 1, 0] },
  "fbx-ik": { file: "ik.fbx", clip: "Reach", eye: [1, 1.5, 4.5], target: [1, 1.4, 0] },
  "fbx-character": { file: "character.fbx", clip: "Walk", eye: [1.6, 1.2, 4.5], target: [1.6, 0.9, 0] },
  "fbx-vector-displacement": { file: "vector-displacement.fbx", eye: [2.4, 2.6, 5.2], target: [0.2, 0.8, 0.1] },
  "fbx-reflection": { file: "reflection.fbx", eye: [0, 1, 4.2], target: [0, 0.8, 0] },
  "fbx-uv-limit": { file: "uv-limit.fbx", eye: [0, 1, 3.2], target: [0, 1, 0] },
  "fbx-uv8": { file: "uv-eight-sets.fbx", eye: [0, 1, 3.2], target: [0, 1, 0] }
};

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "fbx-blendshape";
  const spec = CASES[id] ?? CASES["fbx-blendshape"]!;
  const pinned = q.get("t");
  const time = pinned === null ? undefined : Number(pinned);
  const assets = defineAuraAssets({
    subject: { type: "model", format: "fbx", url: fixtureUrl(`fbx/${spec.file}`), sha256: manifest[spec.file].sha256, ...(spec.clip ? { metadata: { animations: [spec.clip] } } : {}) }
  });
  let subject = model(assets.subject, { name: "subject", scaleMode: "world" }).runtime({ id: "subject" });
  if (spec.clip) subject = subject.animate({ clip: spec.clip, ...(time !== undefined && Number.isFinite(time) ? { loop: false, captureTime: time } : { loop: true }) }) as typeof subject;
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
