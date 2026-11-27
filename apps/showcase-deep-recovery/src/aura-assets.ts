import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "deepDiverA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryAmbientDeepSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryBlackoutSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryBreachAlarmSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryBuoyBeacon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryCrateBankSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryCrateHeavy": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryCrateStandard": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryGrappleLatchSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryHullCreakSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryOxygenWarnSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryPatchSealSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoverySonarPingSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoverySonarReturnSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoverySub": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoverySurfaceBreakSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepRecoveryWreckHull": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepSalvageCrate": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepSeaCreature": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepSonarBuoy": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepSubmersibleA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepSubmersibleB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepSubmersibleC": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "deepWreckSection": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "deepDiverA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepDiverA.afa50d09.glb",
    hash: "sha256-afa50d0977c8f89672919bf148bb905c5eca5df444f477b6867c6d54e54c127a",
    integrity: {
      "version": 1,
      "digest": "sha256-afa50d0977c8f89672919bf148bb905c5eca5df444f477b6867c6d54e54c127a"
    },
    bounds: [
      0.999,
      1.001,
      0.217
    ],
    sizeBytes: 6203092,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "swim",
        "swimFast",
        "tether",
        "salvage",
        "celebrate"
      ],
      "animationClips": [
        "idle",
        "swim",
        "swimFast",
        "tether",
        "salvage",
        "celebrate"
      ],
      "animationClipDetails": [
        {
          "name": "idle",
          "duration": 2.366666555404663,
          "channelCount": 23
        },
        {
          "name": "swim",
          "duration": 1.7666666507720947,
          "channelCount": 23
        },
        {
          "name": "swimFast",
          "duration": 1.1666666269302368,
          "channelCount": 23
        },
        {
          "name": "tether",
          "duration": 1.7666666507720947,
          "channelCount": 23
        },
        {
          "name": "salvage",
          "duration": 2.1666667461395264,
          "channelCount": 23
        },
        {
          "name": "celebrate",
          "duration": 2.1666667461395264,
          "channelCount": 23
        }
      ],
      "animationMetadata": {
        "clipCount": 6,
        "clips": [
          {
            "index": 0,
            "name": "idle",
            "channelCount": 23,
            "samplerCount": 23,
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
              "bone_21"
            ],
            "duration": 2.366666555404663,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          },
          {
            "index": 1,
            "name": "swim",
            "channelCount": 23,
            "samplerCount": 23,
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
              "bone_21"
            ],
            "duration": 1.7666666507720947,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 2,
            "name": "swimFast",
            "channelCount": 23,
            "samplerCount": 23,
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
              "bone_21"
            ],
            "duration": 1.1666666269302368,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 3,
            "name": "tether",
            "channelCount": 23,
            "samplerCount": 23,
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
              "bone_21"
            ],
            "duration": 1.7666666507720947,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 4,
            "name": "salvage",
            "channelCount": 23,
            "samplerCount": 23,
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
              "bone_21"
            ],
            "duration": 2.1666667461395264,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          },
          {
            "index": 5,
            "name": "celebrate",
            "channelCount": 23,
            "samplerCount": 23,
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
              "bone_21"
            ],
            "duration": 2.1666667461395264,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          }
        ],
        "messages": [
          "Detected 6 embedded animation clips."
        ]
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "skeleton": {
        "skinCount": 1,
        "jointCount": 22,
        "skins": [
          {
            "index": 0,
            "name": "skin-0",
            "jointCount": 22,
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
              "bone_21"
            ]
          }
        ],
        "messages": [
          "Detected 1 skin with 22 unique joints."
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
        "nodeCount": 24,
        "meshCount": 1,
        "materialCount": 1,
        "textureCount": 3,
        "animationClipCount": 6,
        "skinCount": 1,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "auraRoot"
        ],
        "maxDepth": 9,
        "messages": [
          "Detected 24 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/motion/deepDiverA.animated.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/deepDiverA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/deepDiverA.idol.json"
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/motion/deepDiverA.animated.glb",
      "outputPath": "public/aura-assets/deepDiverA.afa50d09.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.5,
          0,
          -0.108
        ],
        "max": [
          0.5,
          1.001,
          0.108
        ],
        "size": [
          0.999,
          1.001,
          0.217
        ],
        "center": [
          0,
          0.5,
          0
        ],
        "maxDimension": 1.001,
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
        "auraRoot"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/deepDiverA.thumb.png",
      "quality": "candidate",
      "role": "character"
    },
  },
  "deepRecoveryAmbientDeepSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoveryAmbientDeepSfx.e162eca0.wav",
    hash: "sha256-e162eca04cbd872889bdc92626eb4d75dbe7456af3b1a1d9558542e590f344b6",
    integrity: {
      "version": 1,
      "digest": "sha256-e162eca04cbd872889bdc92626eb4d75dbe7456af3b1a1d9558542e590f344b6"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 220544,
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
        "sourcePath": "assets/sfx/ambientDeep.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/ambientDeep.wav",
      "outputPath": "public/aura-assets/deepRecoveryAmbientDeepSfx.e162eca0.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoveryAmbientDeepSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Looping black-water ambience."
    },
  },
  "deepRecoveryBlackoutSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoveryBlackoutSfx.32fbddce.wav",
    hash: "sha256-32fbddcef183282e991e64aafb7d145ec1d1dddd16ca46e0c792a70f7735f906",
    integrity: {
      "version": 1,
      "digest": "sha256-32fbddcef183282e991e64aafb7d145ec1d1dddd16ca46e0c792a70f7735f906"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 158804,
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
        "sourcePath": "assets/sfx/blackout.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/blackout.wav",
      "outputPath": "public/aura-assets/deepRecoveryBlackoutSfx.32fbddce.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoveryBlackoutSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Life-support failure cue."
    },
  },
  "deepRecoveryBreachAlarmSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoveryBreachAlarmSfx.852ff3c8.wav",
    hash: "sha256-852ff3c83eee4ce100049f98c89db8337edc2351e38469b99e9b555460448f8e",
    integrity: {
      "version": 1,
      "digest": "sha256-852ff3c83eee4ce100049f98c89db8337edc2351e38469b99e9b555460448f8e"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 70604,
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
        "sourcePath": "assets/sfx/breachAlarm.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/breachAlarm.wav",
      "outputPath": "public/aura-assets/deepRecoveryBreachAlarmSfx.852ff3c8.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoveryBreachAlarmSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Breach-state transition alarm."
    },
  },
  "deepRecoveryBuoyBeacon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepRecoveryBuoyBeacon.446c27b5.glb",
    hash: "sha256-446c27b5c46c47f4abdb01c183469b37e7b9042eab3435a0c85e63f79293e337",
    integrity: {
      "version": 1,
      "digest": "sha256-446c27b5c46c47f4abdb01c183469b37e7b9042eab3435a0c85e63f79293e337"
    },
    bounds: [
      5.2,
      4.3,
      5.121
    ],
    sizeBytes: 40728,
    metadata: {
      "materials": [
        "buoyHull-mat",
        "buoyMast-mat",
        "buoyLight-mat"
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
        "nodeCount": 3,
        "meshCount": 3,
        "materialCount": 3,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "buoyHull",
          "buoyMast",
          "buoyLight"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 3 nodes across 3 roots."
        ]
      },
      "provenance": {
        "sourcePath": "assets/models/deepRecoveryBuoyBeacon.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-models.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery model family",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically generated by apps/showcase-deep-recovery/scripts/build-models.mjs."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/models/deepRecoveryBuoyBeacon.glb",
      "outputPath": "public/aura-assets/deepRecoveryBuoyBeacon.446c27b5.glb",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
      "boundsMetadata": {
        "min": [
          -2.6,
          -0.5,
          -2.561
        ],
        "max": [
          2.6,
          3.8,
          2.561
        ],
        "size": [
          5.2,
          4.3,
          5.121
        ],
        "center": [
          0,
          1.65,
          0
        ],
        "maxDimension": 5.2,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "buoyHull-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "buoyMast-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "buoyLight-mat",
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
        "buoyHull",
        "buoyMast",
        "buoyLight"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/deepRecoveryBuoyBeacon.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "Original CC0 surface recovery buoy beacon."
    },
  },
  "deepRecoveryCrateBankSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoveryCrateBankSfx.f685bcbb.wav",
    hash: "sha256-f685bcbb395d8f5099255f8af1f5888f197ff2690beb9e1f46472110eeefef9c",
    integrity: {
      "version": 1,
      "digest": "sha256-f685bcbb395d8f5099255f8af1f5888f197ff2690beb9e1f46472110eeefef9c"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 61782,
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
        "sourcePath": "assets/sfx/crateBank.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/crateBank.wav",
      "outputPath": "public/aura-assets/deepRecoveryCrateBankSfx.f685bcbb.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoveryCrateBankSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Buoy bank completion cue."
    },
  },
  "deepRecoveryCrateHeavy": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepRecoveryCrateHeavy.b4848ad9.glb",
    hash: "sha256-b4848ad9a23be8b8b9064f84a820bf5dc9fc1fe70e8c30a8de7dd055c2aed7c5",
    integrity: {
      "version": 1,
      "digest": "sha256-b4848ad9a23be8b8b9064f84a820bf5dc9fc1fe70e8c30a8de7dd055c2aed7c5"
    },
    bounds: [
      1.28,
      1.32,
      1.28
    ],
    sizeBytes: 22608,
    metadata: {
      "materials": [
        "crateHull-mat",
        "crateTrim-mat",
        "crateGlow-mat"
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
        "nodeCount": 3,
        "meshCount": 3,
        "materialCount": 3,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "crateHull",
          "crateTrim",
          "crateGlow"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 3 nodes across 3 roots."
        ]
      },
      "provenance": {
        "sourcePath": "assets/models/deepRecoveryCrateHeavy.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-models.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery model family",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically generated by apps/showcase-deep-recovery/scripts/build-models.mjs."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/models/deepRecoveryCrateHeavy.glb",
      "outputPath": "public/aura-assets/deepRecoveryCrateHeavy.b4848ad9.glb",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
      "boundsMetadata": {
        "min": [
          -0.64,
          0.01,
          -0.64
        ],
        "max": [
          0.64,
          1.33,
          0.64
        ],
        "size": [
          1.28,
          1.32,
          1.28
        ],
        "center": [
          0,
          0.67,
          0
        ],
        "maxDimension": 1.32,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "crateHull-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "crateTrim-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "crateGlow-mat",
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
        "crateHull",
        "crateTrim",
        "crateGlow"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/deepRecoveryCrateHeavy.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "Original CC0 amber reinforced salvage pod."
    },
  },
  "deepRecoveryCrateStandard": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepRecoveryCrateStandard.778ab9b9.glb",
    hash: "sha256-778ab9b98a48b26ef4ca24761f90dec58a3b11bb2f2d21944db7ad6465c72bac",
    integrity: {
      "version": 1,
      "digest": "sha256-778ab9b98a48b26ef4ca24761f90dec58a3b11bb2f2d21944db7ad6465c72bac"
    },
    bounds: [
      0.9,
      1.05,
      0.9
    ],
    sizeBytes: 21920,
    metadata: {
      "materials": [
        "crateHull-mat",
        "crateTrim-mat",
        "crateGlow-mat"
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
        "nodeCount": 3,
        "meshCount": 3,
        "materialCount": 3,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "crateHull",
          "crateTrim",
          "crateGlow"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 3 nodes across 3 roots."
        ]
      },
      "provenance": {
        "sourcePath": "assets/models/deepRecoveryCrateStandard.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-models.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery model family",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically generated by apps/showcase-deep-recovery/scripts/build-models.mjs."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/models/deepRecoveryCrateStandard.glb",
      "outputPath": "public/aura-assets/deepRecoveryCrateStandard.778ab9b9.glb",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
      "boundsMetadata": {
        "min": [
          -0.45,
          0.01,
          -0.45
        ],
        "max": [
          0.45,
          1.06,
          0.45
        ],
        "size": [
          0.9,
          1.05,
          0.9
        ],
        "center": [
          0,
          0.535,
          0
        ],
        "maxDimension": 1.05,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "crateHull-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "crateTrim-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "crateGlow-mat",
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
        "crateHull",
        "crateTrim",
        "crateGlow"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/deepRecoveryCrateStandard.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "Original CC0 blue standard salvage pod."
    },
  },
  "deepRecoveryGrappleLatchSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoveryGrappleLatchSfx.8713fa47.wav",
    hash: "sha256-8713fa47d876805c5f77f1f45b762d4874f060c8cdfe60a54282208542690647",
    integrity: {
      "version": 1,
      "digest": "sha256-8713fa47d876805c5f77f1f45b762d4874f060c8cdfe60a54282208542690647"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 30912,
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
        "sourcePath": "assets/sfx/grappleLatch.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/grappleLatch.wav",
      "outputPath": "public/aura-assets/deepRecoveryGrappleLatchSfx.8713fa47.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoveryGrappleLatchSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Grapple attachment cue."
    },
  },
  "deepRecoveryHullCreakSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoveryHullCreakSfx.0db0a532.wav",
    hash: "sha256-0db0a532d829b9ffdce46e17bf927db28ba614d07c152317ba1ccead8d8f3e5e",
    integrity: {
      "version": 1,
      "digest": "sha256-0db0a532d829b9ffdce46e17bf927db28ba614d07c152317ba1ccead8d8f3e5e"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 105884,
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
        "sourcePath": "assets/sfx/hullCreak.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/hullCreak.wav",
      "outputPath": "public/aura-assets/deepRecoveryHullCreakSfx.0db0a532.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoveryHullCreakSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "High-pressure hull stress cue."
    },
  },
  "deepRecoveryOxygenWarnSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoveryOxygenWarnSfx.364767e8.wav",
    hash: "sha256-364767e80e6d417d02af8e0ad0c7a83c9fa4aaf7c192ca65d00dafc0a737c272",
    integrity: {
      "version": 1,
      "digest": "sha256-364767e80e6d417d02af8e0ad0c7a83c9fa4aaf7c192ca65d00dafc0a737c272"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 44144,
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
        "sourcePath": "assets/sfx/oxygenWarn.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/oxygenWarn.wav",
      "outputPath": "public/aura-assets/deepRecoveryOxygenWarnSfx.364767e8.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoveryOxygenWarnSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Low-oxygen warning."
    },
  },
  "deepRecoveryPatchSealSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoveryPatchSealSfx.c570e2ac.wav",
    hash: "sha256-c570e2ace080c373afcb72128b96120d488b8ef93d9959d93ccf38fb42ade558",
    integrity: {
      "version": 1,
      "digest": "sha256-c570e2ace080c373afcb72128b96120d488b8ef93d9959d93ccf38fb42ade558"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 52964,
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
        "sourcePath": "assets/sfx/patchSeal.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/patchSeal.wav",
      "outputPath": "public/aura-assets/deepRecoveryPatchSealSfx.c570e2ac.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoveryPatchSealSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Buoy-repair completion cue."
    },
  },
  "deepRecoverySonarPingSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoverySonarPingSfx.e555e792.wav",
    hash: "sha256-e555e792f9a5b5d689f200b8e0316ddd56d9c5125e6c47bf7d3e6eccbf134f42",
    integrity: {
      "version": 1,
      "digest": "sha256-e555e792f9a5b5d689f200b8e0316ddd56d9c5125e6c47bf7d3e6eccbf134f42"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 79424,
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
        "sourcePath": "assets/sfx/sonarPing.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/sonarPing.wav",
      "outputPath": "public/aura-assets/deepRecoverySonarPingSfx.e555e792.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoverySonarPingSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Sonar pulse emission cue."
    },
  },
  "deepRecoverySonarReturnSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoverySonarReturnSfx.07f0b6db.wav",
    hash: "sha256-07f0b6dbae8f8f0c4899c43f8e1b4304d0b92a8f427fec96fcdfaefcda09d7bd",
    integrity: {
      "version": 1,
      "digest": "sha256-07f0b6dbae8f8f0c4899c43f8e1b4304d0b92a8f427fec96fcdfaefcda09d7bd"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 39734,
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
        "sourcePath": "assets/sfx/sonarReturn.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/sonarReturn.wav",
      "outputPath": "public/aura-assets/deepRecoverySonarReturnSfx.07f0b6db.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoverySonarReturnSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Spatial-contact return cue."
    },
  },
  "deepRecoverySub": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepRecoverySub.d579451f.glb",
    hash: "sha256-d579451ffaa346ad54d57aa25e4c8732bf2bc93ca9a2c95ac436080358867bba",
    integrity: {
      "version": 1,
      "digest": "sha256-d579451ffaa346ad54d57aa25e4c8732bf2bc93ca9a2c95ac436080358867bba"
    },
    bounds: [
      2.12,
      1.88,
      3.14
    ],
    sizeBytes: 177608,
    metadata: {
      "materials": [
        "hull-mat",
        "dark-mat",
        "glass-mat",
        "lights-mat",
        "exhaust-mat"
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
        "nodeCount": 5,
        "meshCount": 5,
        "materialCount": 5,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "hull",
          "dark",
          "glass",
          "lights",
          "exhaust"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 5 nodes across 5 roots."
        ]
      },
      "provenance": {
        "sourcePath": "assets/models/deepRecoverySub.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-models.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery model family",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically generated by apps/showcase-deep-recovery/scripts/build-models.mjs."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/models/deepRecoverySub.glb",
      "outputPath": "public/aura-assets/deepRecoverySub.d579451f.glb",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
      "boundsMetadata": {
        "min": [
          -1.06,
          -0.82,
          -1.6
        ],
        "max": [
          1.06,
          1.06,
          1.54
        ],
        "size": [
          2.12,
          1.88,
          3.14
        ],
        "center": [
          0,
          0.12,
          -0.03
        ],
        "maxDimension": 3.14,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "hull-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "dark-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "glass-mat",
          "visible": true,
          "readable": true,
          "opacity": 0.9,
          "reasons": []
        },
        {
          "name": "lights-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "exhaust-mat",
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
        "hull",
        "dark",
        "glass",
        "lights",
        "exhaust"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/deepRecoverySub.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "Original CC0 stylized primary recovery submersible; route-local authored motion owns gameplay."
    },
  },
  "deepRecoverySurfaceBreakSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/deepRecoverySurfaceBreakSfx.eee9833b.wav",
    hash: "sha256-eee9833bab78bc7d87d58e0328cf6c879641f33b7d8dcaa22d106be2a6ad8c5c",
    integrity: {
      "version": 1,
      "digest": "sha256-eee9833bab78bc7d87d58e0328cf6c879641f33b7d8dcaa22d106be2a6ad8c5c"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 88244,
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
        "sourcePath": "assets/sfx/surfaceBreak.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery audio",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-deep-recovery/scripts/build-sfx.mjs; contains no sampled material."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "sourcePath": "assets/sfx/surfaceBreak.wav",
      "outputPath": "public/aura-assets/deepRecoverySurfaceBreakSfx.eee9833b.wav",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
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
      "thumbnailUrl": "/aura-assets/deepRecoverySurfaceBreakSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Surface and mission-win cue."
    },
  },
  "deepRecoveryWreckHull": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepRecoveryWreckHull.3942c3ce.glb",
    hash: "sha256-3942c3ce993f28394d6c79227ee48329e1e566a35fdba602bf1319e1048ceb3b",
    integrity: {
      "version": 1,
      "digest": "sha256-3942c3ce993f28394d6c79227ee48329e1e566a35fdba602bf1319e1048ceb3b"
    },
    bounds: [
      3.5,
      1.54,
      6.36
    ],
    sizeBytes: 103304,
    metadata: {
      "materials": [
        "rustHull-mat",
        "darkMetal-mat",
        "wornDeck-mat",
        "survivingLamps-mat"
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
        "nodeCount": 4,
        "meshCount": 4,
        "materialCount": 4,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "rustHull",
          "darkMetal",
          "wornDeck",
          "survivingLamps"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 4 nodes across 4 roots."
        ]
      },
      "provenance": {
        "sourcePath": "assets/models/deepRecoveryWreckHull.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-deep-recovery/scripts/build-models.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Deep Recovery model family",
        "retrievedAt": "2026-08-24T04:00:00.000Z",
        "evidence": [
          "Deterministically generated by apps/showcase-deep-recovery/scripts/build-models.mjs."
        ],
        "checkedAt": "2026-08-24T04:00:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/models/deepRecoveryWreckHull.glb",
      "outputPath": "public/aura-assets/deepRecoveryWreckHull.3942c3ce.glb",
      "license": "CC0-1.0",
      "author": "Aura3D synthesis",
      "boundsMetadata": {
        "min": [
          -1.75,
          -0.03,
          -3.18
        ],
        "max": [
          1.75,
          1.51,
          3.18
        ],
        "size": [
          3.5,
          1.54,
          6.36
        ],
        "center": [
          0,
          0.74,
          0
        ],
        "maxDimension": 6.36,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "rustHull-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "darkMetal-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "wornDeck-mat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "survivingLamps-mat",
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
        "rustHull",
        "darkMetal",
        "wornDeck",
        "survivingLamps"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/deepRecoveryWreckHull.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "Original CC0 stylized readable wreck prop used as the mission structure."
    },
  },
  "deepSalvageCrate": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepSalvageCrate.739b1c2b.glb",
    hash: "sha256-739b1c2b95c29a2af96170afac8185315e61b3593f6c87c04d7f54bd9a31d0c1",
    integrity: {
      "version": 1,
      "digest": "sha256-739b1c2b95c29a2af96170afac8185315e61b3593f6c87c04d7f54bd9a31d0c1"
    },
    bounds: [
      1.2,
      0.978,
      1.018
    ],
    sizeBytes: 2066664,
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
        "sourcePath": "assets/idol/deepSalvageCrate.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/deepSalvageCrate.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/deepSalvageCrate.idol.json"
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/deepSalvageCrate.glb",
      "outputPath": "public/aura-assets/deepSalvageCrate.739b1c2b.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.6,
          0,
          -0.509
        ],
        "max": [
          0.6,
          0.978,
          0.509
        ],
        "size": [
          1.2,
          0.978,
          1.018
        ],
        "center": [
          0,
          0.489,
          0
        ],
        "maxDimension": 1.2,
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
      "thumbnailUrl": "/aura-assets/deepSalvageCrate.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "Generated Idol replacement candidate deepSalvageCrate for Deep Recovery."
    },
  },
  "deepSeaCreature": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepSeaCreature.b1c9dd86.glb",
    hash: "sha256-b1c9dd86f48354f5e45bd6a8e0d5e8fad27decbe44a2b825b7626980d64ae757",
    integrity: {
      "version": 1,
      "digest": "sha256-b1c9dd86f48354f5e45bd6a8e0d5e8fad27decbe44a2b825b7626980d64ae757"
    },
    bounds: [
      1.828,
      1.261,
      0.8
    ],
    sizeBytes: 3119236,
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
        "sourcePath": "assets/idol/deepSeaCreature.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/deepSeaCreature.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/deepSeaCreature.idol.json"
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/deepSeaCreature.glb",
      "outputPath": "public/aura-assets/deepSeaCreature.b1c9dd86.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.914,
          0,
          -0.4
        ],
        "max": [
          0.914,
          1.261,
          0.4
        ],
        "size": [
          1.828,
          1.261,
          0.8
        ],
        "center": [
          0,
          0.63,
          0
        ],
        "maxDimension": 1.828,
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
      "thumbnailUrl": "/aura-assets/deepSeaCreature.thumb.png",
      "quality": "candidate",
      "role": "character",
      "suitabilityReason": "Generated Idol replacement candidate deepSeaCreature for Deep Recovery."
    },
  },
  "deepSonarBuoy": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepSonarBuoy.d21426fc.glb",
    hash: "sha256-d21426fc8cb668156c97bfa3fd55e076800885fefbceaacf01b89101dfac7b89",
    integrity: {
      "version": 1,
      "digest": "sha256-d21426fc8cb668156c97bfa3fd55e076800885fefbceaacf01b89101dfac7b89"
    },
    bounds: [
      1.087,
      1.5,
      1.107
    ],
    sizeBytes: 4302224,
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
        "sourcePath": "assets/idol/deepSonarBuoy.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/deepSonarBuoy.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/deepSonarBuoy.idol.json"
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/deepSonarBuoy.glb",
      "outputPath": "public/aura-assets/deepSonarBuoy.d21426fc.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.544,
          0,
          -0.554
        ],
        "max": [
          0.544,
          1.5,
          0.554
        ],
        "size": [
          1.087,
          1.5,
          1.107
        ],
        "center": [
          0,
          0.75,
          0
        ],
        "maxDimension": 1.5,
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
      "thumbnailUrl": "/aura-assets/deepSonarBuoy.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "Generated Idol replacement candidate deepSonarBuoy for Deep Recovery."
    },
  },
  "deepSubmersibleA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepSubmersibleA.e0f3bf33.glb",
    hash: "sha256-e0f3bf33d6e21ccc72c9f9e8d58703dba796986c97d0e9abdb06f38fcaa9bfcb",
    integrity: {
      "version": 1,
      "digest": "sha256-e0f3bf33d6e21ccc72c9f9e8d58703dba796986c97d0e9abdb06f38fcaa9bfcb"
    },
    bounds: [
      4.118,
      4.167,
      4.3
    ],
    sizeBytes: 8800260,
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
        "sourcePath": "assets/idol/deepSubmersibleA.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/deepSubmersibleA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/deepSubmersibleA.idol.json"
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/deepSubmersibleA.glb",
      "outputPath": "public/aura-assets/deepSubmersibleA.e0f3bf33.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -2.059,
          0,
          -2.15
        ],
        "max": [
          2.059,
          4.167,
          2.15
        ],
        "size": [
          4.118,
          4.167,
          4.3
        ],
        "center": [
          0,
          2.083,
          0
        ],
        "maxDimension": 4.3,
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
      "thumbnailUrl": "/aura-assets/deepSubmersibleA.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "Generated Idol replacement candidate deepSubmersibleA for Deep Recovery."
    },
  },
  "deepSubmersibleB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepSubmersibleB.b4a5e3c2.glb",
    hash: "sha256-b4a5e3c2da8284651c32e169bf20ddd65193e28381e4406137c76eb9c2a4a254",
    integrity: {
      "version": 1,
      "digest": "sha256-b4a5e3c2da8284651c32e169bf20ddd65193e28381e4406137c76eb9c2a4a254"
    },
    bounds: [
      3.952,
      4.214,
      4.3
    ],
    sizeBytes: 6351000,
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
        "sourcePath": "assets/idol/deepSubmersibleB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/deepSubmersibleB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/deepSubmersibleB.idol.json"
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/deepSubmersibleB.glb",
      "outputPath": "public/aura-assets/deepSubmersibleB.b4a5e3c2.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.976,
          0,
          -2.15
        ],
        "max": [
          1.976,
          4.214,
          2.15
        ],
        "size": [
          3.952,
          4.214,
          4.3
        ],
        "center": [
          0,
          2.107,
          0
        ],
        "maxDimension": 4.3,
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
      "thumbnailUrl": "/aura-assets/deepSubmersibleB.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "Generated Idol replacement candidate deepSubmersibleB for Deep Recovery."
    },
  },
  "deepSubmersibleC": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepSubmersibleC.bcadd774.glb",
    hash: "sha256-bcadd77404f46b0548a359ea423e6fa4c2360338c22399313fbb36cdd31fb6a2",
    integrity: {
      "version": 1,
      "digest": "sha256-bcadd77404f46b0548a359ea423e6fa4c2360338c22399313fbb36cdd31fb6a2"
    },
    bounds: [
      4.22,
      3.783,
      4.3
    ],
    sizeBytes: 6428312,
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
        "sourcePath": "assets/idol/deepSubmersibleC.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/deepSubmersibleC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/deepSubmersibleC.idol.json"
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/deepSubmersibleC.glb",
      "outputPath": "public/aura-assets/deepSubmersibleC.bcadd774.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -2.11,
          0,
          -2.15
        ],
        "max": [
          2.11,
          3.783,
          2.15
        ],
        "size": [
          4.22,
          3.783,
          4.3
        ],
        "center": [
          0,
          1.891,
          0
        ],
        "maxDimension": 4.3,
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
      "thumbnailUrl": "/aura-assets/deepSubmersibleC.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "Generated Idol replacement candidate deepSubmersibleC for Deep Recovery."
    },
  },
  "deepWreckSection": {
    type: "model",
    format: "glb",
    url: "/aura-assets/deepWreckSection.e6c71898.glb",
    hash: "sha256-e6c718981135e1d4b3a4b8791ba973f45313a1dd4315ee7c5b413ae25eeb32f4",
    integrity: {
      "version": 1,
      "digest": "sha256-e6c718981135e1d4b3a4b8791ba973f45313a1dd4315ee7c5b413ae25eeb32f4"
    },
    bounds: [
      9.01,
      7.621,
      9
    ],
    sizeBytes: 2129284,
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
        "sourcePath": "assets/idol/deepWreckSection.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/deepWreckSection.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/deepWreckSection.idol.json"
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/deepWreckSection.glb",
      "outputPath": "public/aura-assets/deepWreckSection.e6c71898.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -4.505,
          0,
          -4.5
        ],
        "max": [
          4.505,
          7.621,
          4.5
        ],
        "size": [
          9.01,
          7.621,
          9
        ],
        "center": [
          0,
          3.811,
          0
        ],
        "maxDimension": 9.01,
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
      "thumbnailUrl": "/aura-assets/deepWreckSection.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "Generated Idol replacement candidate deepWreckSection for Deep Recovery."
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
