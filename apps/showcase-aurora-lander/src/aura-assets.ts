import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "auroraAstronautA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraAstronautB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraBeacon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraCargoCrate": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraExtractionBayBackdrop": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraExtractionLanderHero": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraLanderA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraLanderB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraLanderC": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraLanderProbe": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraPadBeacon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auroraResearchModule": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "auroraAstronautA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraAstronautA.3f919abc.glb",
    hash: "sha256-3f919abc6150cc8a0b95dc3341471b417db071a7d5519ca3d5efd6fc4a24620c",
    integrity: {
      "version": 1,
      "digest": "sha256-3f919abc6150cc8a0b95dc3341471b417db071a7d5519ca3d5efd6fc4a24620c"
    },
    bounds: [
      0.983,
      0.999,
      0.216
    ],
    sizeBytes: 5585244,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "walk",
        "float",
        "plantBeacon",
        "celebrate"
      ],
      "animationClips": [
        "idle",
        "walk",
        "float",
        "plantBeacon",
        "celebrate"
      ],
      "animationClipDetails": [
        {
          "name": "idle",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "walk",
          "duration": 1.9666666984558105,
          "channelCount": 29
        },
        {
          "name": "float",
          "duration": 2.366666555404663,
          "channelCount": 29
        },
        {
          "name": "plantBeacon",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "celebrate",
          "duration": 2.2666666507720947,
          "channelCount": 29
        }
      ],
      "animationMetadata": {
        "clipCount": 5,
        "clips": [
          {
            "index": 0,
            "name": "idle",
            "channelCount": 29,
            "samplerCount": 29,
            "targetPaths": [
              "rotation",
              "translation"
            ],
            "targetNodes": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ],
            "duration": 1.7666666507720947,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 1,
            "name": "walk",
            "channelCount": 29,
            "samplerCount": 29,
            "targetPaths": [
              "rotation",
              "translation"
            ],
            "targetNodes": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ],
            "duration": 1.9666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 2,
            "name": "float",
            "channelCount": 29,
            "samplerCount": 29,
            "targetPaths": [
              "rotation",
              "translation"
            ],
            "targetNodes": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ],
            "duration": 2.366666555404663,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          },
          {
            "index": 3,
            "name": "plantBeacon",
            "channelCount": 29,
            "samplerCount": 29,
            "targetPaths": [
              "rotation",
              "translation"
            ],
            "targetNodes": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ],
            "duration": 2.1666667461395264,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          },
          {
            "index": 4,
            "name": "celebrate",
            "channelCount": 29,
            "samplerCount": 29,
            "targetPaths": [
              "rotation",
              "translation"
            ],
            "targetNodes": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ],
            "duration": 2.2666666507720947,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          }
        ],
        "messages": [
          "Detected 5 embedded animation clips."
        ]
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "skeleton": {
        "skinCount": 1,
        "jointCount": 28,
        "skins": [
          {
            "index": 0,
            "name": "skin-0",
            "jointCount": 28,
            "joints": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ]
          }
        ],
        "messages": [
          "Detected 1 skin with 28 unique joints."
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
        "nodeCount": 30,
        "meshCount": 1,
        "materialCount": 1,
        "textureCount": 3,
        "animationClipCount": 5,
        "skinCount": 1,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "auraRoot"
        ],
        "maxDepth": 12,
        "messages": [
          "Detected 30 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/motion/auroraAstronautA.animated.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. HY-Motion clips generated with fal-ai/hunyuan-motion. Provenance: assets/idol/auroraAstronautA.idol.json and .aura3d/fal/motion/aurora-lander/.",
        "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:13:12.729Z",
        "evidence": [
          "assets/idol/auroraAstronautA.idol.json"
        ],
        "checkedAt": "2026-11-25T16:13:12.729Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/motion/auroraAstronautA.animated.glb",
      "outputPath": "public/aura-assets/auroraAstronautA.3f919abc.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.492,
          0,
          -0.108
        ],
        "max": [
          0.492,
          0.999,
          0.108
        ],
        "size": [
          0.983,
          0.999,
          0.216
        ],
        "center": [
          0,
          0.499,
          0
        ],
        "maxDimension": 0.999,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "material-0",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y."
        ]
      },
      "nodeNames": [
        "geometry_0",
        "bone_0",
        "bone_1",
        "bone_2",
        "bone_3",
        "bone_4",
        "bone_5",
        "bone_6",
        "bone_7",
        "bone_8",
        "bone_9",
        "bone_10",
        "bone_11",
        "bone_12",
        "bone_13",
        "bone_14",
        "bone_15",
        "bone_16",
        "bone_17",
        "bone_18",
        "bone_19",
        "bone_20",
        "bone_21",
        "bone_22",
        "bone_23",
        "bone_24",
        "bone_25",
        "bone_26",
        "bone_27",
        "auraRoot"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auroraAstronautA.thumb.png",
      "quality": "candidate",
      "role": "character"
    },
  },
  "auroraAstronautB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraAstronautB.445c7924.glb",
    hash: "sha256-445c79249cd3953dbaeaf515cf2ce903b0449d22652065878a2ae8b670d39f4d",
    integrity: {
      "version": 1,
      "digest": "sha256-445c79249cd3953dbaeaf515cf2ce903b0449d22652065878a2ae8b670d39f4d"
    },
    bounds: [
      0.995,
      1,
      0.316
    ],
    sizeBytes: 4117968,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "walk",
        "run",
        "jump"
      ],
      "animationClips": [
        "idle",
        "walk",
        "run",
        "jump"
      ],
      "animationClipDetails": [
        {
          "name": "idle",
          "duration": 2.5333333015441895,
          "channelCount": 29
        },
        {
          "name": "walk",
          "duration": 1.6666666269302368,
          "channelCount": 29
        },
        {
          "name": "run",
          "duration": 1.1666666269302368,
          "channelCount": 29
        },
        {
          "name": "jump",
          "duration": 1.6666666269302368,
          "channelCount": 29
        }
      ],
      "animationMetadata": {
        "clipCount": 4,
        "clips": [
          {
            "index": 0,
            "name": "idle",
            "channelCount": 29,
            "samplerCount": 29,
            "targetPaths": [
              "rotation",
              "translation"
            ],
            "targetNodes": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ],
            "duration": 2.5333333015441895,
            "hasRootMotionCandidate": false,
            "frameRate": 15.000000894069725
          },
          {
            "index": 1,
            "name": "walk",
            "channelCount": 29,
            "samplerCount": 29,
            "targetPaths": [
              "rotation",
              "translation"
            ],
            "targetNodes": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ],
            "duration": 1.6666666269302368,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 2,
            "name": "run",
            "channelCount": 29,
            "samplerCount": 29,
            "targetPaths": [
              "rotation",
              "translation"
            ],
            "targetNodes": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ],
            "duration": 1.1666666269302368,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 3,
            "name": "jump",
            "channelCount": 29,
            "samplerCount": 29,
            "targetPaths": [
              "rotation",
              "translation"
            ],
            "targetNodes": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ],
            "duration": 1.6666666269302368,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          }
        ],
        "messages": [
          "Detected 4 embedded animation clips."
        ]
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "skeleton": {
        "skinCount": 1,
        "jointCount": 28,
        "skins": [
          {
            "index": 0,
            "name": "skin-0",
            "jointCount": 28,
            "joints": [
              "bone_0",
              "bone_1",
              "bone_2",
              "bone_3",
              "bone_4",
              "bone_5",
              "bone_6",
              "bone_7",
              "bone_8",
              "bone_9",
              "bone_10",
              "bone_11",
              "bone_12",
              "bone_13",
              "bone_14",
              "bone_15",
              "bone_16",
              "bone_17",
              "bone_18",
              "bone_19",
              "bone_20",
              "bone_21",
              "bone_22",
              "bone_23",
              "bone_24",
              "bone_25",
              "bone_26",
              "bone_27"
            ]
          }
        ],
        "messages": [
          "Detected 1 skin with 28 unique joints."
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
        "nodeCount": 30,
        "meshCount": 1,
        "materialCount": 1,
        "textureCount": 3,
        "animationClipCount": 4,
        "skinCount": 1,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "auraRoot"
        ],
        "maxDepth": 12,
        "messages": [
          "Detected 30 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/idol/auroraAstronautB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/auroraAstronautB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:13:42.533Z",
        "evidence": [
          "assets/idol/auroraAstronautB.idol.json"
        ],
        "checkedAt": "2026-11-25T16:13:42.533Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/auroraAstronautB.glb",
      "outputPath": "public/aura-assets/auroraAstronautB.445c7924.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.498,
          0,
          -0.158
        ],
        "max": [
          0.498,
          1,
          0.158
        ],
        "size": [
          0.995,
          1,
          0.316
        ],
        "center": [
          0,
          0.5,
          0
        ],
        "maxDimension": 1,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "material-0",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y."
        ]
      },
      "nodeNames": [
        "geometry_0",
        "bone_0",
        "bone_1",
        "bone_2",
        "bone_3",
        "bone_4",
        "bone_5",
        "bone_6",
        "bone_7",
        "bone_8",
        "bone_9",
        "bone_10",
        "bone_11",
        "bone_12",
        "bone_13",
        "bone_14",
        "bone_15",
        "bone_16",
        "bone_17",
        "bone_18",
        "bone_19",
        "bone_20",
        "bone_21",
        "bone_22",
        "bone_23",
        "bone_24",
        "bone_25",
        "bone_26",
        "bone_27",
        "auraRoot"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auroraAstronautB.thumb.png",
      "quality": "candidate",
      "role": "character"
    },
  },
  "auroraBeacon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraBeacon.37201870.glb",
    hash: "sha256-37201870ea1ad75ecfc4e7b755dd96b624de1275eb21ef4e6cb3dcbcf18b64eb",
    integrity: {
      "version": 1,
      "digest": "sha256-37201870ea1ad75ecfc4e7b755dd96b624de1275eb21ef4e6cb3dcbcf18b64eb"
    },
    bounds: [
      0.995,
      1.4,
      1.071
    ],
    sizeBytes: 2410540,
    metadata: {
      "materials": [
        "material-0"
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
        "materialCount": 1,
        "textureCount": 3,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "geometry_0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/idol/auroraBeacon.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/auroraBeacon.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:20:18.518Z",
        "evidence": [
          "assets/idol/auroraBeacon.idol.json"
        ],
        "checkedAt": "2026-11-25T16:20:18.518Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/auroraBeacon.glb",
      "outputPath": "public/aura-assets/auroraBeacon.37201870.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.497,
          0,
          -0.535
        ],
        "max": [
          0.497,
          1.4,
          0.535
        ],
        "size": [
          0.995,
          1.4,
          1.071
        ],
        "center": [
          0,
          0.7,
          0
        ],
        "maxDimension": 1.4,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "material-0",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y."
        ]
      },
      "nodeNames": [
        "geometry_0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auroraBeacon.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "auroraCargoCrate": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraCargoCrate.61e8228f.glb",
    hash: "sha256-61e8228f2cc97ac8b48323369a5fa428b8da8f7f24f70455b010fcad342faf71",
    integrity: {
      "version": 1,
      "digest": "sha256-61e8228f2cc97ac8b48323369a5fa428b8da8f7f24f70455b010fcad342faf71"
    },
    bounds: [
      1,
      0.793,
      0.89
    ],
    sizeBytes: 2148424,
    metadata: {
      "materials": [
        "material-0"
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
        "materialCount": 1,
        "textureCount": 3,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "geometry_0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/idol/auroraCargoCrate.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/auroraCargoCrate.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:27:13.271Z",
        "evidence": [
          "assets/idol/auroraCargoCrate.idol.json"
        ],
        "checkedAt": "2026-11-25T16:27:13.271Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/auroraCargoCrate.glb",
      "outputPath": "public/aura-assets/auroraCargoCrate.61e8228f.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.5,
          0,
          -0.445
        ],
        "max": [
          0.5,
          0.793,
          0.445
        ],
        "size": [
          1,
          0.793,
          0.89
        ],
        "center": [
          0,
          0.397,
          0
        ],
        "maxDimension": 1,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "material-0",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y."
        ]
      },
      "nodeNames": [
        "geometry_0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auroraCargoCrate.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "auroraExtractionBayBackdrop": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraExtractionBayBackdrop.23ba5959.glb",
    hash: "sha256-23ba59592c969605e2647a5120da3c7582fd433af2c00e308c0f4a75bd772ff7",
    integrity: {
      "version": 1,
      "digest": "sha256-23ba59592c969605e2647a5120da3c7582fd433af2c00e308c0f4a75bd772ff7"
    },
    bounds: [
      16,
      10.008,
      0.2
    ],
    sizeBytes: 2351972,
    metadata: {
      "materials": [
        "aurora-extraction-bay-unlit"
      ],
      "animations": [],
      "animationClips": [],
      "animationMetadata": {
        "clipCount": 0,
        "clips": []
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "provenance": {
        "sourcePath": "apps/showcase-aurora-lander/generated/auroraExtractionBay.glb",
        "license": "CC0-1.0",
        "author": "Aura3D art pipeline (OpenAI image generation)"
      },
      "modelInspection": {
        "version": 1,
        "status": "legacy-unverified"
      },
      "sourcePath": "../../apps/showcase-aurora-lander/generated/auroraExtractionBay.glb",
      "outputPath": "public/aura-assets/auroraExtractionBayBackdrop.23ba5959.glb",
      "license": "CC0-1.0",
      "author": "Aura3D art pipeline (OpenAI image generation)",
      "nodeNames": [],
      "dependencies": [],
      "quality": "prototype",
      "role": "proxy"
    },
  },
  "auroraExtractionLanderHero": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraExtractionLanderHero.4b12940e.glb",
    hash: "sha256-4b12940e15ea6e51d0bc71b3382b0364526bb16bb29f60dd72e8f8fb1735a2e1",
    integrity: {
      "version": 1,
      "digest": "sha256-4b12940e15ea6e51d0bc71b3382b0364526bb16bb29f60dd72e8f8fb1735a2e1"
    },
    bounds: [
      1.072,
      1,
      0.05
    ],
    sizeBytes: 1034600,
    metadata: {
      "materials": [
        "aurora-extraction-lander-unlit-alpha"
      ],
      "animations": [],
      "animationClips": [],
      "animationMetadata": {
        "clipCount": 0,
        "clips": []
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "provenance": {
        "sourcePath": "apps/showcase-aurora-lander/generated/auroraExtractionLander.glb",
        "license": "CC0-1.0",
        "author": "Aura3D art pipeline (OpenAI image generation)"
      },
      "modelInspection": {
        "version": 1,
        "status": "legacy-unverified"
      },
      "sourcePath": "../../apps/showcase-aurora-lander/generated/auroraExtractionLander.glb",
      "outputPath": "public/aura-assets/auroraExtractionLanderHero.4b12940e.glb",
      "license": "CC0-1.0",
      "author": "Aura3D art pipeline (OpenAI image generation)",
      "nodeNames": [],
      "dependencies": [],
      "quality": "prototype",
      "role": "proxy"
    },
  },
  "auroraLanderA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraLanderA.e445d43b.glb",
    hash: "sha256-e445d43b72ddcec750d528d38aeff8c89c22c9c752ff2f4e4eb2a584b5a3d998",
    integrity: {
      "version": 1,
      "digest": "sha256-e445d43b72ddcec750d528d38aeff8c89c22c9c752ff2f4e4eb2a584b5a3d998"
    },
    bounds: [
      1.904,
      1.8,
      1.867
    ],
    sizeBytes: 7559840,
    metadata: {
      "materials": [
        "material-0"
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
        "materialCount": 1,
        "textureCount": 3,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "geometry_0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/idol/auroraLanderA.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/auroraLanderA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:00:02.371Z",
        "evidence": [
          "assets/idol/auroraLanderA.idol.json"
        ],
        "checkedAt": "2026-11-25T16:00:02.371Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/auroraLanderA.glb",
      "outputPath": "public/aura-assets/auroraLanderA.e445d43b.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.952,
          0,
          -0.933
        ],
        "max": [
          0.952,
          1.8,
          0.933
        ],
        "size": [
          1.904,
          1.8,
          1.867
        ],
        "center": [
          0,
          0.9,
          0
        ],
        "maxDimension": 1.904,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "material-0",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y."
        ]
      },
      "nodeNames": [
        "geometry_0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auroraLanderA.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "auroraLanderB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraLanderB.17df59a2.glb",
    hash: "sha256-17df59a209d4dd150bf442dbaee4d7850c27e5b9ec8b454596cd0ed6fc88eacf",
    integrity: {
      "version": 1,
      "digest": "sha256-17df59a209d4dd150bf442dbaee4d7850c27e5b9ec8b454596cd0ed6fc88eacf"
    },
    bounds: [
      1.862,
      1.8,
      1.626
    ],
    sizeBytes: 4718432,
    metadata: {
      "materials": [
        "material-0"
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
        "materialCount": 1,
        "textureCount": 3,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "geometry_0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/idol/auroraLanderB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/auroraLanderB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:06:41.498Z",
        "evidence": [
          "assets/idol/auroraLanderB.idol.json"
        ],
        "checkedAt": "2026-11-25T16:06:41.498Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/auroraLanderB.glb",
      "outputPath": "public/aura-assets/auroraLanderB.17df59a2.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.931,
          0,
          -0.813
        ],
        "max": [
          0.931,
          1.8,
          0.813
        ],
        "size": [
          1.862,
          1.8,
          1.626
        ],
        "center": [
          0,
          0.9,
          0
        ],
        "maxDimension": 1.862,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "material-0",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y."
        ]
      },
      "nodeNames": [
        "geometry_0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auroraLanderB.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "auroraLanderC": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraLanderC.3e91a09d.glb",
    hash: "sha256-3e91a09d0d9d9b23465b47f38d91a0b1232094890f08f57c29c2769a87937c81",
    integrity: {
      "version": 1,
      "digest": "sha256-3e91a09d0d9d9b23465b47f38d91a0b1232094890f08f57c29c2769a87937c81"
    },
    bounds: [
      2.015,
      1.8,
      1.878
    ],
    sizeBytes: 7547304,
    metadata: {
      "materials": [
        "material-0"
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
        "materialCount": 1,
        "textureCount": 3,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "geometry_0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/idol/auroraLanderC.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/auroraLanderC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:07:07.156Z",
        "evidence": [
          "assets/idol/auroraLanderC.idol.json"
        ],
        "checkedAt": "2026-11-25T16:07:07.156Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/auroraLanderC.glb",
      "outputPath": "public/aura-assets/auroraLanderC.3e91a09d.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.008,
          0,
          -0.939
        ],
        "max": [
          1.008,
          1.8,
          0.939
        ],
        "size": [
          2.015,
          1.8,
          1.878
        ],
        "center": [
          0,
          0.9,
          0
        ],
        "maxDimension": 2.015,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "material-0",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y."
        ]
      },
      "nodeNames": [
        "geometry_0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auroraLanderC.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "auroraLanderProbe": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraLanderProbe.bff8e15b.glb",
    hash: "sha256-bff8e15b8a4004d6631f42d55d2b5d664b3fe77c1564c9fa7def85dcd61b40cd",
    integrity: {
      "version": 1,
      "digest": "sha256-bff8e15b8a4004d6631f42d55d2b5d664b3fe77c1564c9fa7def85dcd61b40cd"
    },
    bounds: [
      1.314,
      1.04,
      1.2
    ],
    sizeBytes: 41728,
    metadata: {
      "materials": [
        "hull-material",
        "nozzle-material",
        "legs-material",
        "gear-material"
      ],
      "animations": [],
      "animationClips": [],
      "animationMetadata": {
        "clipCount": 0,
        "clips": []
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "provenance": {
        "sourcePath": "apps/showcase-aurora-lander/assets/models/auroraLanderProbe.glb",
        "license": "CC0-1.0",
        "author": "Aura3D synthesis"
      },
      "modelInspection": {
        "version": 1,
        "status": "legacy-unverified"
      },
      "sourcePath": "../../apps/showcase-aurora-lander/assets/models/auroraLanderProbe.glb",
      "outputPath": "public/aura-assets/auroraLanderProbe.bff8e15b.glb",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
      "nodeNames": [],
      "dependencies": [],
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "auroraPadBeacon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraPadBeacon.c94a5b6b.glb",
    hash: "sha256-c94a5b6b45fa0c3d52fa5c9b3e863aaa37c540e1d9fb57ec09c46956f4af14ef",
    integrity: {
      "version": 1,
      "digest": "sha256-c94a5b6b45fa0c3d52fa5c9b3e863aaa37c540e1d9fb57ec09c46956f4af14ef"
    },
    bounds: [
      0.6,
      0.98,
      0.52
    ],
    sizeBytes: 7948,
    metadata: {
      "materials": [
        "base-material",
        "pylon-material",
        "lamp-material"
      ],
      "animations": [],
      "animationClips": [],
      "animationMetadata": {
        "clipCount": 0,
        "clips": []
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "provenance": {
        "sourcePath": "apps/showcase-aurora-lander/assets/models/auroraPadBeacon.glb",
        "license": "CC0-1.0",
        "author": "Aura3D synthesis"
      },
      "modelInspection": {
        "version": 1,
        "status": "legacy-unverified"
      },
      "sourcePath": "../../apps/showcase-aurora-lander/assets/models/auroraPadBeacon.glb",
      "outputPath": "public/aura-assets/auroraPadBeacon.c94a5b6b.glb",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
      "nodeNames": [],
      "dependencies": [],
      "quality": "candidate",
      "role": "prop"
    },
  },
  "auroraResearchModule": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auroraResearchModule.6df6fa02.glb",
    hash: "sha256-6df6fa025067d87c790ac9d2e4a6757aed8ba62543ad356ff13a73cb297e255a",
    integrity: {
      "version": 1,
      "digest": "sha256-6df6fa025067d87c790ac9d2e4a6757aed8ba62543ad356ff13a73cb297e255a"
    },
    bounds: [
      3.755,
      4.292,
      4.5
    ],
    sizeBytes: 2776212,
    metadata: {
      "materials": [
        "material-0"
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
        "materialCount": 1,
        "textureCount": 3,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "geometry_0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/idol/auroraResearchModule.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/auroraResearchModule.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:21:49.999Z",
        "evidence": [
          "assets/idol/auroraResearchModule.idol.json"
        ],
        "checkedAt": "2026-11-25T16:21:49.999Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/auroraResearchModule.glb",
      "outputPath": "public/aura-assets/auroraResearchModule.6df6fa02.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.877,
          0,
          -2.25
        ],
        "max": [
          1.877,
          4.292,
          2.25
        ],
        "size": [
          3.755,
          4.292,
          4.5
        ],
        "center": [
          0,
          2.146,
          0
        ],
        "maxDimension": 4.5,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "material-0",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y."
        ]
      },
      "nodeNames": [
        "geometry_0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auroraResearchModule.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
