import type { AuraLookId, AuraLookOverrides } from "../../contracts/looks.js";
import type { AuraPostPresetId } from "../../contracts/post.js";
import type { AuraSceneNode } from "../nodes/types.js";

export const LOOK_POST_PRESET_IDS = {
  "product-studio": true,
  "daylight-outdoor": true,
  "neon-night": true,
  space: true,
  underwater: true,
  "arena-fight": true,
  "cinematic-film": true
} as const satisfies Record<AuraPostPresetId, true>;

/**
 * Default output post preset for each declared look ID (mirrors `lookPresets.ts`).
 * Kept as a standalone pure table so `postBridge.ts` and `compiler/postprocess.ts`
 * do not retain the full v0 look rig catalogue (`lookPresets.ts`).
 */
const LOOK_DEFAULT_OUTPUT_PRESETS: Readonly<Record<AuraLookId, AuraPostPresetId | undefined>> = {
  "outdoor-day": "daylight-outdoor",
  "golden-hour": "cinematic-film",
  overcast: "daylight-outdoor",
  "night-city": "neon-night",
  "polar-night": "cinematic-film",
  "alpine-snow": "daylight-outdoor",
  "interior-warm": "cinematic-film",
  "interior-neutral": "product-studio",
  "interior-industrial": "arena-fight",
  space: "space",
  underwater: "underwater",
  "product-studio": "product-studio",
  "character-showcase": "arena-fight",
  "arena-fight": "arena-fight",
  "neon-arcade": "neon-night",
  portrait: undefined,
  cinematic: "cinematic-film",
  illustrated: undefined
};

export function resolveLookPostPreset(
  preset: { readonly post: AuraPostPresetId; readonly applyPostPreset?: false },
  post: AuraLookOverrides["post"]
): AuraPostPresetId | undefined {
  if (typeof post === "string" && Object.prototype.hasOwnProperty.call(LOOK_POST_PRESET_IDS, post)) return post;
  return preset.applyPostPreset === false ? undefined : preset.post;
}

/**
 * GU47 E-A: the post preset the last look in `nodes` declares through its `output.preset` child (v0 `aura-look:<id>`
 * groups at any depth and v1 `look` nodes), or undefined. GU47(E-C): the post pipeline applies it when the app authors
 * no `output.preset`.
 */
export function lookOutputPreset(nodes: readonly AuraSceneNode[]): AuraPostPresetId | undefined {
  let found: AuraPostPresetId | undefined;
  const visit = (list: readonly AuraSceneNode[]): void => {
    for (const node of list) {
      const raw = node as unknown as {
        readonly kind?: string;
        readonly look?: AuraLookId;
        readonly overrides?: AuraLookOverrides;
        readonly children?: readonly AuraSceneNode[];
        readonly output?: { readonly preset?: AuraPostPresetId };
        readonly lookOutput?: boolean;
      };
      if (raw.kind === "look" && typeof raw.look === "string" && Object.prototype.hasOwnProperty.call(LOOK_DEFAULT_OUTPUT_PRESETS, raw.look)) {
        const overridePost = raw.overrides?.post;
        const resolved = typeof overridePost === "string" && Object.prototype.hasOwnProperty.call(LOOK_POST_PRESET_IDS, overridePost)
          ? overridePost
          : LOOK_DEFAULT_OUTPUT_PRESETS[raw.look];
        if (resolved !== undefined) found = resolved;
      } else if (raw.kind === "group") {
        if (raw.lookOutput === true && raw.output?.preset !== undefined) found = raw.output.preset;
        visit(raw.children ?? []);
      }
    }
  };
  visit(nodes);
  return found;
}
