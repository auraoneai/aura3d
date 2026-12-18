/**
 * scene-tool-registry.ts — the constrained tool surface the studio agent calls.
 *
 * Every tool mutates the versioned document via the store, which validates + commits (or
 * rejects). The agent has scene-authoring powers, NOT arbitrary-code powers. `toolSchemas`
 * is the declarative surface an LLM is given for tool-calling.
 */

import type { CameraPresetId } from "@aura3d/engine";
import type {
  BlockingWaypoint,
  EditorialCutawayCard,
  EditorialOverlayCard,
  EditorialSpec,
  EpisodeDocument,
  PropPlacement,
  Vec3
} from "../episode-document";
import { EpisodeDocumentStore, type CommitResult } from "./episode-document-store";
import {
  applyAudioBeatSheet,
  clearProps,
  placeProp,
  removeEditorialCutaway,
  removeEditorialOverlay,
  setBlocking,
  setCamera,
  setEditorialConfig,
  setGesture,
  setLookConfig,
  upsertEditorialCutaway,
  upsertEditorialOverlay,
  type AudioBeatSheetInput,
  type SetLookConfigOptions
} from "./scene-tools";

export interface ToolSchema {
  readonly name: string;
  readonly description: string;
  readonly params: Record<string, string>;
}

export class SceneToolRegistry {
  constructor(private readonly store: EpisodeDocumentStore) {}

  document(): EpisodeDocument {
    return this.store.current();
  }

  block(characterId: string, shotId: string, waypoints: readonly BlockingWaypoint[], clip?: string): CommitResult {
    return this.store.commit(setBlocking(this.store.current(), characterId, shotId, waypoints, clip));
  }

  gesture(characterId: string, shotId: string, clip: string): CommitResult {
    return this.store.commit(setGesture(this.store.current(), characterId, shotId, clip));
  }

  camera(shotId: string, opts: { preset?: CameraPresetId; subject?: Vec3 }): CommitResult {
    return this.store.commit(setCamera(this.store.current(), shotId, opts));
  }

  dress(placement: PropPlacement): CommitResult {
    return this.store.commit(placeProp(this.store.current(), placement));
  }

  clearProps(propId?: string): CommitResult {
    return this.store.commit(clearProps(this.store.current(), propId));
  }

  setLook(opts: SetLookConfigOptions): CommitResult {
    return this.store.commit(setLookConfig(this.store.current(), opts));
  }

  setEditorial(patch: Partial<EditorialSpec>): CommitResult {
    return this.store.commit(setEditorialConfig(this.store.current(), patch));
  }

  upsertOverlay(card: EditorialOverlayCard): CommitResult {
    return this.store.commit(upsertEditorialOverlay(this.store.current(), card));
  }

  removeOverlay(id: string): CommitResult {
    return this.store.commit(removeEditorialOverlay(this.store.current(), id));
  }

  upsertCutaway(card: EditorialCutawayCard): CommitResult {
    return this.store.commit(upsertEditorialCutaway(this.store.current(), card));
  }

  removeCutaway(id: string): CommitResult {
    return this.store.commit(removeEditorialCutaway(this.store.current(), id));
  }

  applyBeatSheet(beatSheet: AudioBeatSheetInput): CommitResult {
    return this.store.commit(applyAudioBeatSheet(this.store.current(), beatSheet));
  }

  undo(): boolean {
    return this.store.undo();
  }

  redo(): boolean {
    return this.store.redo();
  }

  /** Declarative tool surface for an LLM tool-calling loop. */
  static toolSchemas(): readonly ToolSchema[] {
    return [
      {
        name: "scene.block",
        description: "Set a character's blocking waypoints (and optional clip) for a shot. Positions must stay on the walkable set.",
        params: { characterId: "string", shotId: "string", waypoints: "[{ time:number, position:[x,y,z], yaw:number }]", clip: "string?" }
      },
      {
        name: "scene.gesture",
        description: "Schedule a clip/gesture for a character in a shot (keeps existing waypoints).",
        params: { characterId: "string", shotId: "string", clip: "string" }
      },
      {
        name: "scene.camera",
        description: "Set a shot's camera framing (preset and/or world subject point).",
        params: { shotId: "string", preset: "establishing|two-shot|close-up?", subject: "[x,y,z]?" }
      },
      {
        name: "scene.dress",
        description: "Place a prop instance on the set (must stay on the walkable set).",
        params: { propId: "string", position: "[x,y,z]", scale: "number", feetOffset: "number" }
      },
      {
        name: "scene.clearProps",
        description: "Remove all set dressing, or just one prop type.",
        params: { propId: "string?" }
      },
      {
        name: "scene.setLook",
        description: "Configure toon/PBR render style, 6.4.1 stage enhancements (foliage, grass, water, aurora, cosmicPreset, dioramaArchetype), and optional film/NPR lookPostPass.",
        params: {
          style: "toon|pbr?",
          templateId: "SetTemplate641Id?",
          renderHost: "auto|aura-app|low-level?",
          lookPostPass: "SetLookPostPassId?",
          cosmicPreset: "earth-saturn-rings|kerr-black-hole|mars-orbit|nebula-deep?",
          dioramaArchetype: "tactical-map|artifact-pedestal|architectural-relief|naval-coast|timeline-zoom?",
          vsmShadows: "boolean?",
          botanicalFoliage: "boolean?",
          lushGrass: "boolean?",
          crystalWater: "boolean?",
          auroraNightSky: "boolean?",
          atmosphericVfx: "boolean?",
          dynamicInputs: "DynamicSceneInputsSpec?",
          seed: "number?"
        }
      },
      {
        name: "scene.setEditorial",
        description: "Configure Remotion 2D hybrid broadcast editorial settings (composition, fps, aspectRatios, captions, Shorts safe area, thumbnail).",
        params: {
          composition: "EpisodeCut|ShortsVertical|DocMaster16x9|Demo30|Trailer15|Hero3D12|Data15|Portrait12|Voice20?",
          fps: "24|30|60?",
          aspectRatios: "('16:9'|'9:16')[]?",
          brandTitle: "string?",
          accentColor: "string?",
          burnCaptions: "boolean?",
          wordHighlightCaptions: "boolean?",
          shortsSafeArea: "boolean?"
        }
      },
      {
        name: "scene.upsertOverlay",
        description: "Add or update a timed Remotion editorial overlay card (title, chapter, lower-third, date-stamp, callout, metric, end-card). Rejects endSec <= startSec.",
        params: {
          id: "string",
          kind: "title|chapter|lower-third|date-stamp|callout|metric|end-card",
          headline: "string",
          startSec: "number",
          endSec: "number",
          subtext: "string?",
          metricValue: "string?",
          position: "top-left|top-right|bottom-left|bottom-center|center?"
        }
      },
      {
        name: "scene.removeOverlay",
        description: "Remove a Remotion editorial overlay card by id.",
        params: { id: "string" }
      },
      {
        name: "scene.upsertCutaway",
        description: "Add or update a timed archival/editorial media cutaway card (pip, split, full-frame). Rejects endSec <= startSec.",
        params: {
          id: "string",
          imagePath: "string",
          layout: "pip|split|full-frame",
          startSec: "number",
          endSec: "number",
          caption: "string?",
          sourceCredit: "string?"
        }
      },
      {
        name: "scene.removeCutaway",
        description: "Remove an archival/editorial cutaway card by id.",
        params: { id: "string" }
      },
      {
        name: "scene.applyBeatSheet",
        description: "Apply an Audio-First Master Clock beat sheet (exact line/word timestamps & duration) from Kiro Prism TTS.",
        params: {
          lines: "[{ lineId:string, startTime:number, endTime:number, audioFile?:string, words?:WordTimestamp[] }]",
          durationSec: "number?",
          scaleShotsToDuration: "boolean?"
        }
      },
      { name: "scene.undo", description: "Undo the last committed edit.", params: {} }
    ];
  }
}

/** Static tool-schema registry for CLI / agent tool-calling loops. */
export const SCENE_TOOL_REGISTRY: readonly ToolSchema[] = SceneToolRegistry.toolSchemas();
