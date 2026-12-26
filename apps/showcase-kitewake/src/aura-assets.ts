import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "autumnFieldPuresky1k": AuraAssetDefinition & { readonly type: "texture"; readonly format: "hdr"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "kitewakeShard": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "autumnFieldPuresky1k": {
    type: "texture",
    format: "hdr",
    url: "/aura-assets/autumnFieldPuresky1k.e60470d3.hdr",
    hash: "sha256-e60470d3a0f219585df1d74c393b472361c5400a7ff8d071ebe6eca29b7fe2b0",
    integrity: {
      "version": 1,
      "digest": "sha256-e60470d3a0f219585df1d74c393b472361c5400a7ff8d071ebe6eca29b7fe2b0"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 1092974,
    metadata: {
      "materials": [],
      "animations": [],
      "animationClips": [],
      "animationMetadata": {
        "clipCount": 0,
        "clips": [],
        "messages": [
          "No embedded animation clips detected."
        ]
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "skeleton": {
        "skinCount": 0,
        "jointCount": 0,
        "skins": [],
        "messages": [
          "Skeleton detection is only available for GLB/glTF model assets."
        ]
      },
      "morphTargets": {
        "targetCount": 0,
        "targetNames": [],
        "meshes": [],
        "messages": [
          "Morph target detection is only available for GLB/glTF model assets."
        ]
      },
      "hierarchy": {
        "nodeCount": 0,
        "meshCount": 0,
        "materialCount": 0,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [],
        "maxDepth": 0,
        "messages": [
          "Scene hierarchy inspection is only available for GLB/glTF model assets."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/autumnFieldPuresky1k.e60470d3.hdr",
        "sourcePage": "https://polyhaven.com/a/autumn_field_puresky",
        "license": "CC0-1.0",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Poly Haven",
        "checkedAt": "2026-12-26T17:29:51.998Z"
      },
      "sourcePath": "public/aura-assets/autumnFieldPuresky1k.e60470d3.hdr",
      "outputPath": "public/aura-assets/autumnFieldPuresky1k.e60470d3.hdr",
      "license": "CC0-1.0",
      "author": "Poly Haven",
      "materialMetadata": [],
      "orientation": {
        "source": "unknown",
        "messages": [
          "No orientation metadata detected; facing direction cannot be proven."
        ]
      },
      "nodeNames": [],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/autumnFieldPuresky1k.thumb.svg",
      "quality": "candidate",
      "role": "hdri"
    },
  },
  "kitewakeShard": {
    type: "model",
    format: "glb",
    url: "/aura-assets/kitewakeShard.44068382.glb",
    hash: "sha256-44068382304cff8aeddfd8d73351f14ad33c20561dbbcddccecb0eda736d55d7",
    integrity: {
      "version": 1,
      "digest": "sha256-44068382304cff8aeddfd8d73351f14ad33c20561dbbcddccecb0eda736d55d7"
    },
    bounds: [
      0.68,
      1,
      0.589
    ],
    sizeBytes: 2304,
    metadata: {
      "materials": [
        "Honey",
        "Amber"
      ],
      "animations": [],
      "animationClips": [],
      "animationMetadata": {
        "clipCount": 0,
        "clips": [],
        "messages": [
          "No embedded animation clips detected."
        ]
      },
      "humanoid": false,
      "humanoidStatus": "non-humanoid",
      "humanoidConfidence": "low",
      "skeleton": {
        "skinCount": 0,
        "jointCount": 0,
        "skins": [],
        "messages": [
          "No skin/skeleton metadata detected."
        ]
      },
      "morphTargets": {
        "targetCount": 0,
        "targetNames": [],
        "meshes": [],
        "messages": [
          "No morph target metadata detected."
        ]
      },
      "hierarchy": {
        "nodeCount": 1,
        "meshCount": 1,
        "materialCount": 2,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "Crystal"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/kitewakeShard.44068382.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-kitewake/art/shard.mjs",
        "license": "MIT",
        "licenseUrl": "https://github.com/auraoneai/aura3d/blob/main/LICENSE",
        "author": "AuraOne",
        "checkedAt": "2026-12-26T17:29:52.525Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/kitewakeShard.44068382.glb",
      "outputPath": "public/aura-assets/kitewakeShard.44068382.glb",
      "license": "MIT",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -0.34,
          -0.5,
          -0.294
        ],
        "max": [
          0.34,
          0.5,
          0.294
        ],
        "size": [
          0.68,
          1,
          0.589
        ],
        "center": [
          0,
          0,
          0
        ],
        "maxDimension": 1,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "Honey",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Amber",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "unknown",
        "messages": [
          "No orientation metadata detected; facing direction cannot be proven."
        ]
      },
      "nodeNames": [
        "Crystal"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/kitewakeShard.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
