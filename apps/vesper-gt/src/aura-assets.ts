import { defineAuraAssets } from "@aura3d/engine";

export const assets = defineAuraAssets({
  coupe: { type: "model", format: "glb", url: "/models/vesper-gt/coupe.glb?v=47f99bc784c4",
    hash: "sha256-47f99bc784c45500a7e8996d6f3e3c2cc2c65045deffd2770b86730472bff223" },
  studio: { type: "texture", format: "hdr", url: "/hdri/studio_small_08_1k.hdr",
    hash: "sha256-f2771eb35bf2f6e336610ada126aec58771f7d6f49bd0bb398f3dd3a72cc0ffa" }
} as const);
