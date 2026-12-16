import { defineAuraAssets } from "@aura3d/engine";
export const assets = defineAuraAssets({
  courier: { type: "model", format: "glb", url: "/models/ember-courier/character.glb",
    hash: "sha256-92badddf8be5ad2229228201debd2465cd797467bdcbe15687077ab632ee0f26",
    metadata: { animations: ["idle", "walk", "run", "jump"] } },
  studio: { type: "texture", format: "hdr", url: "/hdri/studio_small_08_1k.hdr",
    hash: "sha256-f2771eb35bf2f6e336610ada126aec58771f7d6f49bd0bb398f3dd3a72cc0ffa" }
} as const);
