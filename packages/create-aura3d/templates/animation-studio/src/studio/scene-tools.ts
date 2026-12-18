/**
 * scene-tools.ts — pure EpisodeDocument transforms.
 *
 * Each function returns a NEW document; the store validates + commits (or rejects). The
 * agent never edits raw code — only these typed, validated edits.
 */

import type { CameraPresetId } from "@aura3d/engine";
import type {
  BlockingWaypoint,
  BroadcastAudioSpec,
  CharacterBlocking,
  CosmicStagePreset,
  DialogueLine,
  DioramaArchetype,
  DynamicSceneInputsSpec,
  EditorialCutawayCard,
  EditorialOverlayCard,
  EditorialSpec,
  EpisodeDocument,
  PropPlacement,
  Set641EnhancementSpec,
  SetLookPostPassId,
  SetRenderHost,
  SetTemplate641Id,
  ShotBlocking,
  ShotSpec,
  Vec3,
  WordTimestamp
} from "../episode-document";
import { estimateSpeechDuration } from "../episode-document";

/** Small breath between consecutive lines so speech doesn't run together. */
const INTER_LINE_GAP = 0.15;

/** Re-lay shots contiguously from t=0 (preserving each shot's duration); update the
 * document duration + world-state span to match. Shots must cover the timeline with no
 * gaps, so every shot edit re-contiguizes. */
function withShots(doc: EpisodeDocument, shots: readonly ShotSpec[]): EpisodeDocument {
  let t = 0;
  const rec = shots.map((s) => {
    const dur = Math.max(0.1, s.endTime - s.startTime);
    const out = { ...s, startTime: t, endTime: t + dur };
    t += dur;
    return out;
  });
  const duration = rec.length ? rec[rec.length - 1]!.endTime : doc.duration;
  return { ...doc, shots: rec, duration, worldState: { glowSpanSeconds: duration } };
}

/** Append a shot (given a duration); the timeline re-contiguizes. */
export function addShot(doc: EpisodeDocument, shotId: string, presetId: CameraPresetId, duration: number, cameraSubject: Vec3): EpisodeDocument {
  return withShots(doc, [...doc.shots, { shotId, presetId, startTime: 0, endTime: duration, cameraSubject }]);
}

/** Remove a shot; the timeline closes up. */
export function removeShot(doc: EpisodeDocument, shotId: string): EpisodeDocument {
  return withShots(doc, doc.shots.filter((s) => s.shotId !== shotId));
}

/** Change a shot's duration; following shots shift to stay contiguous. */
export function retimeShot(doc: EpisodeDocument, shotId: string, duration: number): EpisodeDocument {
  return withShots(doc, doc.shots.map((s) => (s.shotId === shotId ? { ...s, endTime: s.startTime + Math.max(0.1, duration) } : s)));
}

function upsertCharacterShot(
  blocking: readonly CharacterBlocking[],
  characterId: string,
  shotId: string,
  update: (beat: ShotBlocking) => ShotBlocking
): CharacterBlocking[] {
  const defaultBeat: ShotBlocking = { shotId, clip: "idle", waypoints: [] };
  const existing = blocking.find((b) => b.characterId === characterId);
  if (!existing) {
    return [...blocking, { characterId, shots: [update(defaultBeat)] }];
  }
  return blocking.map((b) =>
    b.characterId !== characterId
      ? b
      : {
          ...b,
          shots: b.shots.some((s) => s.shotId === shotId)
            ? b.shots.map((s) => (s.shotId !== shotId ? s : update(s)))
            : [...b.shots, update(defaultBeat)]
        }
  );
}

/** Set a character's blocking waypoints (and optionally clip) for a shot. */
export function setBlocking(
  doc: EpisodeDocument,
  characterId: string,
  shotId: string,
  waypoints: readonly BlockingWaypoint[],
  clip?: string
): EpisodeDocument {
  const blocking = upsertCharacterShot(doc.blocking, characterId, shotId, (beat) => ({
    ...beat,
    clip: clip ?? beat.clip,
    waypoints: [...waypoints]
  }));
  return { ...doc, blocking };
}

/** Schedule a clip/gesture for a character in a shot (keeps the existing waypoints). */
export function setGesture(doc: EpisodeDocument, characterId: string, shotId: string, clip: string): EpisodeDocument {
  const blocking = upsertCharacterShot(doc.blocking, characterId, shotId, (beat) => ({ ...beat, clip }));
  return { ...doc, blocking };
}

/** Set a shot's camera framing (preset and/or subject). */
export function setCamera(
  doc: EpisodeDocument,
  shotId: string,
  opts: { preset?: CameraPresetId; subject?: Vec3 }
): EpisodeDocument {
  return {
    ...doc,
    shots: doc.shots.map((s) =>
      s.shotId !== shotId ? s : { ...s, presetId: opts.preset ?? s.presetId, cameraSubject: opts.subject ?? s.cameraSubject }
    )
  };
}

/** Add a prop instance to the set dressing. */
export function placeProp(doc: EpisodeDocument, placement: PropPlacement): EpisodeDocument {
  return { ...doc, setDressing: [...doc.setDressing, placement] };
}

/** Clear set dressing (all, or just one prop type). */
export function clearProps(doc: EpisodeDocument, propId?: string): EpisodeDocument {
  return { ...doc, setDressing: propId ? doc.setDressing.filter((d) => d.propId !== propId) : [] };
}

/** Set a character's uniform scale (sizing a resolved GLB to read at the right height). */
export function setCharacterScale(doc: EpisodeDocument, characterId: string, scale: number): EpisodeDocument {
  return { ...doc, assets: { ...doc.assets, characters: doc.assets.characters.map((c) => (c.id === characterId ? { ...c, scale } : c)) } };
}

/**
 * Add or update a dialogue line (the scene's caption + lip-sync source / AuraVoice
 * contract). When `endTime` is not explicitly provided (omitted, or <= startTime — the
 * CLI's "unset" sentinel of 0), it is auto-computed as
 * `startTime + estimateSpeechDuration(text)` so captions show only while the line would
 * be spoken instead of lingering on a fixed window.
 */
export function setDialogueLine(
  doc: EpisodeDocument,
  line: Omit<DialogueLine, "endTime" | "startTime"> & { startTime?: number; endTime?: number }
): EpisodeDocument {
  const existing = doc.dialogue ?? { language: "en", lines: [] };
  const startTime = typeof line.startTime === "number" ? line.startTime : 0;
  const endProvided = typeof line.endTime === "number" && line.endTime > startTime;
  const resolved: DialogueLine = {
    lineId: line.lineId,
    speakerId: line.speakerId,
    text: line.text,
    startTime,
    endTime: endProvided ? (line.endTime as number) : startTime + estimateSpeechDuration(line.text)
  };
  const lines = existing.lines.some((l) => l.lineId === resolved.lineId)
    ? existing.lines.map((l) => (l.lineId === resolved.lineId ? resolved : l))
    : [...existing.lines, resolved];
  return { ...doc, dialogue: { language: existing.language, lines: [...lines].sort((a, b) => a.startTime - b.startTime) } };
}

/**
 * Re-sequence ALL dialogue lines back-to-back from t=0 using estimateSpeechDuration, so
 * captions are paced by speech length with a small inter-line gap and never overlap.
 * Lines keep their existing document order (already startTime-sorted by setDialogueLine);
 * each line's start = previous line's end + gap, end = start + estimated speech duration.
 * Returns a NEW document; the computed start/end are stored in the dialogue track.
 */
export function retimeDialogue(doc: EpisodeDocument): EpisodeDocument {
  if (!doc.dialogue || doc.dialogue.lines.length === 0) return doc;
  let t = 0;
  const lines: DialogueLine[] = doc.dialogue.lines.map((l, i) => {
    const start = i === 0 ? 0 : t + INTER_LINE_GAP;
    const end = start + estimateSpeechDuration(l.text);
    t = end;
    return { ...l, startTime: start, endTime: end };
  });
  return { ...doc, dialogue: { ...doc.dialogue, lines } };
}

/** Remove a dialogue line. */
export function removeDialogueLine(doc: EpisodeDocument, lineId: string): EpisodeDocument {
  if (!doc.dialogue) return doc;
  return { ...doc, dialogue: { ...doc.dialogue, lines: doc.dialogue.lines.filter((l) => l.lineId !== lineId) } };
}

// ---------------------------------------------------------------------------
// Aura3D 6.4.1 Look, Remotion Editorial & Audio-First Beat-Sheet Tools
// ---------------------------------------------------------------------------

export interface SetLookConfigOptions {
  readonly style?: "toon" | "pbr";
  readonly templateId?: SetTemplate641Id;
  readonly renderHost?: SetRenderHost;
  readonly lookPostPass?: SetLookPostPassId;
  readonly cosmicPreset?: CosmicStagePreset;
  readonly dioramaArchetype?: DioramaArchetype;
  readonly vsmShadows?: boolean;
  readonly botanicalFoliage?: boolean;
  readonly lushGrass?: boolean;
  readonly crystalWater?: boolean;
  readonly auroraNightSky?: boolean;
  readonly atmosphericVfx?: boolean;
  readonly dynamicInputs?: DynamicSceneInputsSpec;
  readonly seed?: number;
}

/** Update render style (`toon`|`pbr`), shadows, and 6.4.1 environment / post-pass flags. */
export function setLookConfig(doc: EpisodeDocument, opts: SetLookConfigOptions): EpisodeDocument {
  const prev = doc.set.enhancement641;
  const nextEnhancement: Set641EnhancementSpec = {
    ...(prev ?? { templateId: opts.templateId ?? "studio" }),
    ...(opts.templateId !== undefined ? { templateId: opts.templateId } : {}),
    ...(opts.renderHost !== undefined ? { renderHost: opts.renderHost } : {}),
    ...(opts.lookPostPass !== undefined ? { lookPostPass: opts.lookPostPass } : {}),
    ...(opts.cosmicPreset !== undefined ? { cosmicPreset: opts.cosmicPreset } : {}),
    ...(opts.dioramaArchetype !== undefined ? { dioramaArchetype: opts.dioramaArchetype } : {}),
    ...(opts.vsmShadows !== undefined ? { vsmShadows: opts.vsmShadows } : {}),
    ...(opts.botanicalFoliage !== undefined ? { botanicalFoliage: opts.botanicalFoliage } : {}),
    ...(opts.lushGrass !== undefined ? { lushGrass: opts.lushGrass } : {}),
    ...(opts.crystalWater !== undefined ? { crystalWater: opts.crystalWater } : {}),
    ...(opts.auroraNightSky !== undefined ? { auroraNightSky: opts.auroraNightSky } : {}),
    ...(opts.atmosphericVfx !== undefined ? { atmosphericVfx: opts.atmosphericVfx } : {}),
    ...(opts.dynamicInputs !== undefined ? { dynamicInputs: opts.dynamicInputs } : {}),
    ...(opts.seed !== undefined ? { seed: opts.seed } : {})
  };
  return {
    ...doc,
    set: {
      ...doc.set,
      ...(opts.style !== undefined ? { inShaderCel: opts.style === "toon" } : {}),
      ...(opts.vsmShadows !== undefined ? { realShadows: opts.vsmShadows } : {}),
      enhancement641: nextEnhancement
    }
  };
}

function defaultEditorialSpec(existing?: EditorialSpec): EditorialSpec {
  return (
    existing ?? {
      composition: "EpisodeCut",
      fps: 30,
      aspectRatios: ["16:9"],
      burnCaptions: true,
      overlays: []
    }
  );
}

/** Configure or update the Remotion hybrid editorial specification on the document. */
export function setEditorialConfig(doc: EpisodeDocument, patch: Partial<EditorialSpec>): EpisodeDocument {
  const base = defaultEditorialSpec(doc.editorial);
  return {
    ...doc,
    editorial: {
      ...base,
      ...patch,
      overlays: patch.overlays ? [...patch.overlays] : base.overlays,
      ...(patch.cutaways !== undefined
        ? { cutaways: [...patch.cutaways] }
        : base.cutaways
          ? { cutaways: [...base.cutaways] }
          : {})
    }
  };
}

/** Add or update a timed editorial overlay card (sorted by startSec). */
export function upsertEditorialOverlay(doc: EpisodeDocument, card: EditorialOverlayCard): EpisodeDocument {
  const base = defaultEditorialSpec(doc.editorial);
  const exists = base.overlays.some((ov) => ov.id === card.id);
  const overlays = (exists ? base.overlays.map((ov) => (ov.id === card.id ? card : ov)) : [...base.overlays, card])
    .sort((a, b) => a.startSec - b.startSec);
  return { ...doc, editorial: { ...base, overlays } };
}

/** Remove an editorial overlay card by id. */
export function removeEditorialOverlay(doc: EpisodeDocument, id: string): EpisodeDocument {
  if (!doc.editorial) return doc;
  return {
    ...doc,
    editorial: {
      ...doc.editorial,
      overlays: doc.editorial.overlays.filter((ov) => ov.id !== id)
    }
  };
}

/** Add or update a timed archival/editorial cutaway card (sorted by startSec). */
export function upsertEditorialCutaway(doc: EpisodeDocument, card: EditorialCutawayCard): EpisodeDocument {
  const base = defaultEditorialSpec(doc.editorial);
  const prev = base.cutaways ?? [];
  const exists = prev.some((cw) => cw.id === card.id);
  const cutaways = (exists ? prev.map((cw) => (cw.id === card.id ? card : cw)) : [...prev, card])
    .sort((a, b) => a.startSec - b.startSec);
  return { ...doc, editorial: { ...base, cutaways } };
}

/** Remove an editorial cutaway card by id. */
export function removeEditorialCutaway(doc: EpisodeDocument, id: string): EpisodeDocument {
  if (!doc.editorial?.cutaways) return doc;
  return {
    ...doc,
    editorial: {
      ...doc.editorial,
      cutaways: doc.editorial.cutaways.filter((cw) => cw.id !== id)
    }
  };
}

export interface AudioBeatSheetLineInput {
  readonly lineId: string;
  readonly speakerId?: string;
  readonly text?: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly audioFile?: string;
  readonly words?: readonly WordTimestamp[];
}

export interface AudioBeatSheetInput {
  readonly lines: readonly AudioBeatSheetLineInput[];
  readonly durationSec?: number;
  readonly audioMaster?: Partial<BroadcastAudioSpec>;
  /** When true (default), rescales doc.shots contiguously to match the new audio master duration. */
  readonly scaleShotsToDuration?: boolean;
}

/**
 * Apply an Audio-First Master Clock beat sheet (from Kiro Prism ElevenLabs /with-timestamps
 * or Cartesia Sonic): updates dialogue line timings + word-level timestamps, updates document
 * duration + worldState span, and optionally rescales shots contiguously to keep the timeline locked.
 */
export function applyAudioBeatSheet(doc: EpisodeDocument, beatSheet: AudioBeatSheetInput): EpisodeDocument {
  const existingTrack = doc.dialogue ?? { language: "en", lines: [] };
  const existingById = new Map(existingTrack.lines.map((l) => [l.lineId, l]));
  const updatedIds = new Set<string>();

  const mergedLines: DialogueLine[] = existingTrack.lines.map((line) => {
    const incoming = beatSheet.lines.find((b) => b.lineId === line.lineId);
    if (!incoming) return line;
    updatedIds.add(line.lineId);
    return {
      ...line,
      ...(incoming.speakerId !== undefined ? { speakerId: incoming.speakerId } : {}),
      ...(incoming.text !== undefined ? { text: incoming.text } : {}),
      startTime: incoming.startTime,
      endTime: incoming.endTime,
      ...(incoming.audioFile !== undefined ? { audioFile: incoming.audioFile } : {}),
      ...(incoming.words !== undefined ? { words: [...incoming.words] } : {})
    };
  });

  for (const incoming of beatSheet.lines) {
    if (updatedIds.has(incoming.lineId) || existingById.has(incoming.lineId)) continue;
    mergedLines.push({
      lineId: incoming.lineId,
      speakerId: incoming.speakerId ?? "narrator",
      text: incoming.text ?? "",
      startTime: incoming.startTime,
      endTime: incoming.endTime,
      ...(incoming.audioFile !== undefined ? { audioFile: incoming.audioFile } : {}),
      ...(incoming.words !== undefined ? { words: [...incoming.words] } : {})
    });
  }

  mergedLines.sort((a, b) => a.startTime - b.startTime);

  const maxLineEnd = mergedLines.reduce((acc, l) => Math.max(acc, l.endTime), 0);
  const targetDuration =
    beatSheet.durationSec !== undefined && Number.isFinite(beatSheet.durationSec) && beatSheet.durationSec > 0
      ? beatSheet.durationSec
      : Math.max(doc.duration, maxLineEnd);

  let nextShots: readonly ShotSpec[] = doc.shots;
  if (beatSheet.scaleShotsToDuration !== false && doc.shots.length > 0 && Math.abs(targetDuration - doc.duration) > 1e-4) {
    const oldSpan = Math.max(1e-3, doc.shots[doc.shots.length - 1]!.endTime);
    const ratio = targetDuration / oldSpan;
    let cursor = 0;
    nextShots = doc.shots.map((shot, idx) => {
      const scaledDur = Math.max(0.1, (shot.endTime - shot.startTime) * ratio);
      const isLast = idx === doc.shots.length - 1;
      const end = isLast ? Math.max(cursor + 0.1, targetDuration) : cursor + scaledDur;
      const out: ShotSpec = { ...shot, startTime: cursor, endTime: end };
      cursor = end;
      return out;
    });
  }

  const finalDuration = nextShots.length > 0 ? nextShots[nextShots.length - 1]!.endTime : targetDuration;
  const nextAudioMaster = beatSheet.audioMaster
    ? ({
        voiceProvider: beatSheet.audioMaster.voiceProvider ?? doc.audioMaster?.voiceProvider ?? "elevenlabs",
        voiceId: beatSheet.audioMaster.voiceId ?? doc.audioMaster?.voiceId ?? "default",
        ...(doc.audioMaster ?? {}),
        ...beatSheet.audioMaster
      } satisfies BroadcastAudioSpec)
    : doc.audioMaster;

  return {
    ...doc,
    duration: finalDuration,
    shots: nextShots,
    worldState: { glowSpanSeconds: finalDuration },
    dialogue: { language: existingTrack.language, lines: mergedLines },
    ...(nextAudioMaster ? { audioMaster: nextAudioMaster } : {})
  };
}
