/**
 * rig/build-samples.ts — assemble `rig-samples.json` from the player hook's per-frame output.
 *
 * `scripts/render-live.ts` calls `window.__auraRigSampleLayout__()` once and
 * `window.__auraCollectRigSamples__(t)` after each seek, then feeds the results here together with
 * the rendered document. This module adds the contact target surfaces the document's `ContactSpec`s
 * reference: the ground plane, each prop placement's world box (`prop:<id>@<n>`; a named `surface`
 * reuses the prop box under `prop:<id>#<surface>@<n>`), and capsules around another character's bone
 * (`character:<id>:<bone>`, joint → first child, radius from bind-pose skin).
 */
import type { EpisodeDocument } from "../episode-document.js";
import { findBoneIndex, firstChildOf } from "./contact-math.js";
import {
  contactTargetId,
  decodeFloat32Base64,
  RIG_SAMPLES_SCHEMA,
  type AabbTargetSample,
  type CapsuleTargetSample,
  type ContactTargetSamples,
  type DeclaredContact,
  type RigCharacterSamples,
  type RigFrameCollect,
  type RigSampleLayout,
  type RigSamplesFile,
  type RigVec3
} from "./samples.js";

/** Every `blocking[].shots[].contacts` entry with its owning character. */
export function declaredContacts(doc: EpisodeDocument): DeclaredContact[] {
  const out: DeclaredContact[] = [];
  for (const b of doc.blocking) {
    for (const s of b.shots) {
      for (const spec of s.contacts ?? []) out.push({ characterId: b.characterId, shotId: s.shotId, spec });
    }
  }
  return out;
}

export interface BuildRigSamplesInput {
  readonly doc: EpisodeDocument;
  readonly fps: number;
  readonly layout: RigSampleLayout | null;
  readonly frames: readonly RigFrameCollect[];
  /** Character ids the live route reported as loaded. */
  readonly expectedCharacters: readonly string[];
  readonly range?: readonly [number, number];
}

const DEFAULT_CAPSULE_RADIUS_M = 0.02;

export function buildRigSamplesFile(input: BuildRigSamplesInput): RigSamplesFile {
  const { doc, layout, frames } = input;
  const contacts = declaredContacts(doc);
  const characters: RigCharacterSamples[] = (layout?.characters ?? []).map((c) => ({
    characterId: c.characterId,
    bones: c.bones,
    parents: c.parents,
    ...(c.stretchBones.length > 0 ? { stretchBones: c.stretchBones } : {}),
    ...(c.skinOffsetsM.length === c.bones.length && c.bones.length > 0 ? { skinOffsetsM: c.skinOffsetsM.map((v) => Number(v.toFixed(6))) } : {}),
    frames: frames.flatMap((f) => {
      const hit = f.characters.find((x) => x.characterId === c.characterId);
      return hit ? [{ t: Number(f.t.toFixed(4)), positions: hit.positions }] : [];
    })
  }));

  const targets: ContactTargetSamples[] = [];
  const wanted = new Set(contacts.map((c) => contactTargetId(c.spec.target)));
  const first = frames[0];

  if (layout && first && wanted.has("ground")) {
    targets.push({ id: "ground", kind: "ground", source: "scene-player staging plane", samples: [{ t: first.t, height: layout.groundHeight }] });
  }

  // Prop boxes, per placement (sample-and-hold; boxes are re-emitted only when they move).
  for (const declared of contacts) {
    const target = declared.spec.target;
    if (target.kind !== "prop") continue;
    const id = contactTargetId(target);
    if (targets.some((t) => t.id === id || t.id.startsWith(`${id}@`))) continue;
    const byPlacement = new Map<number, AabbTargetSample[]>();
    for (const f of frames) {
      for (const p of f.props) {
        if (p.propId !== target.propId) continue;
        const list = byPlacement.get(p.placement) ?? [];
        const last = list[list.length - 1];
        const same =
          last && last.min.every((v, k) => Math.abs(v - p.min[k]!) < 1e-6) && last.max.every((v, k) => Math.abs(v - p.max[k]!) < 1e-6);
        if (!same) list.push({ t: Number(f.t.toFixed(4)), min: p.min, max: p.max });
        byPlacement.set(p.placement, list);
      }
    }
    for (const [placement, samples] of [...byPlacement.entries()].sort((a, b) => a[0] - b[0])) {
      targets.push({ id: `${id}@${placement}`, kind: "aabb", source: "prop GLB mesh bounds under its placement transform", samples });
    }
  }

  // Character bone capsules.
  for (const declared of contacts) {
    const target = declared.spec.target;
    if (target.kind !== "character") continue;
    const id = contactTargetId(target);
    if (targets.some((t) => t.id === id)) continue;
    const lc = layout?.characters.find((c) => c.characterId === target.characterId);
    if (!lc) continue;
    const bone = findBoneIndex(lc.bones, target.bone);
    if (bone < 0) continue;
    const child = firstChildOf(lc.parents)[bone] ?? -1;
    const radius = lc.capsuleRadiiM[bone] && lc.capsuleRadiiM[bone]! > 0 ? lc.capsuleRadiiM[bone]! : DEFAULT_CAPSULE_RADIUS_M;
    const samples: CapsuleTargetSample[] = [];
    for (const f of frames) {
      const hit = f.characters.find((x) => x.characterId === target.characterId);
      if (!hit) continue;
      const pos = decodeFloat32Base64(hit.positions);
      const at = (i: number): RigVec3 => [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
      const a = at(bone);
      samples.push({ t: Number(f.t.toFixed(4)), a, b: child >= 0 ? at(child) : a, radius: Number(radius.toFixed(6)) });
    }
    targets.push({ id, kind: "capsule", source: "rig-samples bone capsule (joint → first child, bind-pose skin radius)", samples });
  }

  return {
    schema: RIG_SAMPLES_SCHEMA,
    fps: input.fps,
    frameCount: frames.length,
    units: "m",
    ...(input.range ? { range: [input.range[0], input.range[1]] as const } : {}),
    characters,
    contactTargets: targets,
    contacts,
    expectedCharacters: [...input.expectedCharacters],
    collector: layout ? "player-hook" : "unavailable"
  };
}
