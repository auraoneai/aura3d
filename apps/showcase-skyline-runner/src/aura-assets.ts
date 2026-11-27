import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "kenneyPlatformerKitKey": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "kenneyPlatformerKitStar": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "quaterniusCubeCrate": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "showcaseKenneyOobiPlatformerHero": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "skylineDrone": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "skylineHvac": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "skylineLandmark": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "skylineRelayGate": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "skylineRunnerA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "kenneyPlatformerKitKey": {
    type: "model",
    format: "glb",
    url: "/aura-assets/glb-bundles/4c2b7b864ecbcdf17a860ebbfe9a8f02cfcfa1ee6e3cfd2f14360bbadfbe86af/document.glb",
    hash: "sha256-2e9309616c56536495d96fee85e75def26b63354139d19533773f23900984986",
    integrity: {
      "version": 1,
      "digest": "sha256-2e9309616c56536495d96fee85e75def26b63354139d19533773f23900984986",
      "dependencies": {
        "Textures/colormap.png": "sha256-f3622a03a20c6696065cae9cbe391351be873508af190c2ebd1d420c055787a5"
      },
      "requireDependencies": true
    },
    bounds: [
      0.382,
      0.217,
      0.068
    ],
    sizeBytes: 13240,
    metadata: {
      "materials": [
        "colormap"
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
        "textureCount": 1,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "key"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/kenneyPlatformerKitKey.2e930961.glb",
        "sourcePage": "https://kenney.nl/assets/platformer-kit",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Kenney",
        "checkedAt": "2026-11-25T17:48:46.588Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/kenneyPlatformerKitKey.2e930961.glb",
      "outputPath": "public/aura-assets/glb-bundles/4c2b7b864ecbcdf17a860ebbfe9a8f02cfcfa1ee6e3cfd2f14360bbadfbe86af/document.glb",
      "license": "CC0-1.0",
      "author": "Kenney",
      "boundsMetadata": {
        "min": [
          -0.189,
          0.002,
          -0.034
        ],
        "max": [
          0.193,
          0.219,
          0.034
        ],
        "size": [
          0.382,
          0.217,
          0.068
        ],
        "center": [
          0.002,
          0.11,
          0
        ],
        "maxDimension": 0.382,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "colormap",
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
        "key"
      ],
      "textures": [
        "Textures/colormap.png"
      ],
      "dependencies": [
        "Textures/colormap.png"
      ],
      "thumbnailUrl": "/aura-assets/kenneyPlatformerKitKey.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "kenneyPlatformerKitStar": {
    type: "model",
    format: "glb",
    url: "/aura-assets/glb-bundles/c38ec8a31b61ff6573427b501fd31476d32a6091700ab5ab36e5850c43c10321/document.glb",
    hash: "sha256-a102a1b961fe0932c98ca29200ee6becae711b42437f14d58703388114eeff3c",
    integrity: {
      "version": 1,
      "digest": "sha256-a102a1b961fe0932c98ca29200ee6becae711b42437f14d58703388114eeff3c",
      "dependencies": {
        "Textures/colormap.png": "sha256-f3622a03a20c6696065cae9cbe391351be873508af190c2ebd1d420c055787a5"
      },
      "requireDependencies": true
    },
    bounds: [
      0.365,
      0.363,
      0.239
    ],
    sizeBytes: 6268,
    metadata: {
      "materials": [
        "colormap"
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
        "textureCount": 1,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "star"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/kenneyPlatformerKitStar.a102a1b9.glb",
        "sourcePage": "https://kenney.nl/assets/platformer-kit",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Kenney",
        "checkedAt": "2026-11-25T17:48:47.286Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/kenneyPlatformerKitStar.a102a1b9.glb",
      "outputPath": "public/aura-assets/glb-bundles/c38ec8a31b61ff6573427b501fd31476d32a6091700ab5ab36e5850c43c10321/document.glb",
      "license": "CC0-1.0",
      "author": "Kenney",
      "boundsMetadata": {
        "min": [
          -0.182,
          0,
          -0.119
        ],
        "max": [
          0.182,
          0.363,
          0.119
        ],
        "size": [
          0.365,
          0.363,
          0.239
        ],
        "center": [
          0,
          0.182,
          0
        ],
        "maxDimension": 0.365,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "colormap",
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
        "star"
      ],
      "textures": [
        "Textures/colormap.png"
      ],
      "dependencies": [
        "Textures/colormap.png"
      ],
      "thumbnailUrl": "/aura-assets/kenneyPlatformerKitStar.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "quaterniusCubeCrate": {
    type: "model",
    format: "glb",
    url: "/aura-assets/quaterniusCubeCrate.e0c4c594.glb",
    hash: "sha256-e0c4c5946b53ba314ec6e22bdb5d3329e4a2f0950b3c477a88e0d456d85baea8",
    integrity: {
      "version": 1,
      "digest": "sha256-e0c4c5946b53ba314ec6e22bdb5d3329e4a2f0950b3c477a88e0d456d85baea8"
    },
    bounds: [
      2.021,
      2.021,
      2.021
    ],
    sizeBytes: 12960,
    metadata: {
      "materials": [
        "Wood",
        "Wood_Light"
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
        "nodeCount": 2,
        "meshCount": 1,
        "materialCount": 2,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "RootNode"
        ],
        "maxDepth": 2,
        "messages": [
          "Detected 2 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/quaternius-cube-crate.glb",
        "sourcePage": "https://poly.pizza/m/YAghI6GBls",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Quaternius",
        "checkedAt": "2026-11-25T17:48:48.551Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/quaternius-cube-crate.glb",
      "outputPath": "public/aura-assets/quaterniusCubeCrate.e0c4c594.glb",
      "license": "CC0-1.0",
      "author": "Quaternius",
      "boundsMetadata": {
        "min": [
          -1.01,
          -1.01,
          -1.01
        ],
        "max": [
          1.01,
          1.01,
          1.01
        ],
        "size": [
          2.021,
          2.021,
          2.021
        ],
        "center": [
          0,
          0,
          0
        ],
        "maxDimension": 2.021,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "Wood",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Wood_Light",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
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
        "RootNode",
        "Cube_Crate"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/quaterniusCubeCrate.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "showcaseKenneyOobiPlatformerHero": {
    type: "model",
    format: "glb",
    url: "/aura-assets/showcaseKenneyOobiPlatformerHero.3f821141.glb",
    hash: "sha256-3f82114135cdf4b627d463901308eb0dcf4bbbb10f1958f044eaa42160ad5df5",
    integrity: {
      "version": 1,
      "digest": "sha256-3f82114135cdf4b627d463901308eb0dcf4bbbb10f1958f044eaa42160ad5df5"
    },
    bounds: [
      0.868,
      0.907,
      0.603
    ],
    sizeBytes: 208028,
    metadata: {
      "materials": [
        "colormap"
      ],
      "animations": [
        "attack-kick-left",
        "attack-kick-right",
        "attack-melee-left",
        "attack-melee-right",
        "crouch",
        "die",
        "drive",
        "emote-no",
        "emote-yes",
        "fall",
        "holding-both",
        "holding-both-shoot",
        "holding-left",
        "holding-left-shoot",
        "holding-right",
        "holding-right-shoot",
        "idle",
        "interact-left",
        "interact-right",
        "jump",
        "pick-up",
        "sit",
        "sprint",
        "static",
        "walk"
      ],
      "animationClips": [
        "attack-kick-left",
        "attack-kick-right",
        "attack-melee-left",
        "attack-melee-right",
        "crouch",
        "die",
        "drive",
        "emote-no",
        "emote-yes",
        "fall",
        "holding-both",
        "holding-both-shoot",
        "holding-left",
        "holding-left-shoot",
        "holding-right",
        "holding-right-shoot",
        "idle",
        "interact-left",
        "interact-right",
        "jump",
        "pick-up",
        "sit",
        "sprint",
        "static",
        "walk"
      ],
      "animationClipDetails": [
        {
          "name": "attack-kick-left",
          "duration": 0.5,
          "channelCount": 18
        },
        {
          "name": "attack-kick-right",
          "duration": 0.5,
          "channelCount": 18
        },
        {
          "name": "attack-melee-left",
          "duration": 0.4166666666666667,
          "channelCount": 18
        },
        {
          "name": "attack-melee-right",
          "duration": 0.4166666666666667,
          "channelCount": 18
        },
        {
          "name": "crouch",
          "duration": 0.16666666666666666,
          "channelCount": 18
        },
        {
          "name": "die",
          "duration": 0.3333333333333333,
          "channelCount": 18
        },
        {
          "name": "drive",
          "duration": 0.16666666666666666,
          "channelCount": 18
        },
        {
          "name": "emote-no",
          "duration": 0.6666666666666666,
          "channelCount": 18
        },
        {
          "name": "emote-yes",
          "duration": 0.6666666666666666,
          "channelCount": 18
        },
        {
          "name": "fall",
          "duration": 0.3333333333333333,
          "channelCount": 18
        },
        {
          "name": "holding-both",
          "duration": 0.16666666666666666,
          "channelCount": 18
        },
        {
          "name": "holding-both-shoot",
          "duration": 0.16666666666666666,
          "channelCount": 18
        },
        {
          "name": "holding-left",
          "duration": 0.16666666666666666,
          "channelCount": 18
        },
        {
          "name": "holding-left-shoot",
          "duration": 0.16666666666666666,
          "channelCount": 18
        },
        {
          "name": "holding-right",
          "duration": 0.16666666666666666,
          "channelCount": 18
        },
        {
          "name": "holding-right-shoot",
          "duration": 0.16666666666666666,
          "channelCount": 18
        },
        {
          "name": "idle",
          "duration": 1.3333333333333333,
          "channelCount": 18
        },
        {
          "name": "interact-left",
          "duration": 0.6666666666666666,
          "channelCount": 18
        },
        {
          "name": "interact-right",
          "duration": 0.6666666666666666,
          "channelCount": 18
        },
        {
          "name": "jump",
          "duration": 0.5,
          "channelCount": 18
        },
        {
          "name": "pick-up",
          "duration": 0.5,
          "channelCount": 18
        },
        {
          "name": "sit",
          "duration": 0.16666666666666666,
          "channelCount": 18
        },
        {
          "name": "sprint",
          "duration": 0.5,
          "channelCount": 18
        },
        {
          "name": "static",
          "duration": 0.08333333333333333,
          "channelCount": 18
        },
        {
          "name": "walk",
          "duration": 0.6666666666666666,
          "channelCount": 18
        }
      ],
      "animationMetadata": {
        "clipCount": 25,
        "clips": [
          {
            "index": 0,
            "name": "attack-kick-left",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 1,
            "name": "attack-kick-right",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 2,
            "name": "attack-melee-left",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.4166666666666667,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 3,
            "name": "attack-melee-right",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.4166666666666667,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 4,
            "name": "crouch",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.16666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 5.999999821186071
          },
          {
            "index": 5,
            "name": "die",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.3333333333333333,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 6,
            "name": "drive",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.16666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 5.999999821186071
          },
          {
            "index": 7,
            "name": "emote-no",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.6666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 1.4999999552965178
          },
          {
            "index": 8,
            "name": "emote-yes",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.6666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999997138977392
          },
          {
            "index": 9,
            "name": "fall",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.3333333333333333,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999997138977392
          },
          {
            "index": 10,
            "name": "holding-both",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.16666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 5.999999821186071
          },
          {
            "index": 11,
            "name": "holding-both-shoot",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.16666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 5.999999821186071
          },
          {
            "index": 12,
            "name": "holding-left",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.16666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 5.999999821186071
          },
          {
            "index": 13,
            "name": "holding-left-shoot",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.16666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 5.999999821186071
          },
          {
            "index": 14,
            "name": "holding-right",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.16666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 5.999999821186071
          },
          {
            "index": 15,
            "name": "holding-right-shoot",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.16666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 5.999999821186071
          },
          {
            "index": 16,
            "name": "idle",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 1.3333333333333333,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999997138977392
          },
          {
            "index": 17,
            "name": "interact-left",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.6666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999997138977392
          },
          {
            "index": 18,
            "name": "interact-right",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.6666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999997138977392
          },
          {
            "index": 19,
            "name": "jump",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 20,
            "name": "pick-up",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999997138977392
          },
          {
            "index": 21,
            "name": "sit",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.16666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 5.999999821186071
          },
          {
            "index": 22,
            "name": "sprint",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 23,
            "name": "static",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.08333333333333333,
            "hasRootMotionCandidate": false,
            "frameRate": 11.999999642372142
          },
          {
            "index": 24,
            "name": "walk",
            "channelCount": 18,
            "samplerCount": 18,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ],
            "duration": 0.6666666666666666,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999997138977392
          }
        ],
        "messages": [
          "Detected 25 embedded animation clips."
        ]
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "medium",
      "skeleton": {
        "skinCount": 1,
        "jointCount": 6,
        "skins": [
          {
            "index": 0,
            "name": "kenney-oobi-hero-character-oobi",
            "jointCount": 6,
            "joints": [
              "root",
              "leg-left",
              "leg-right",
              "torso",
              "arm-left",
              "arm-right"
            ]
          }
        ],
        "messages": [
          "Detected 1 skin with 6 unique joints."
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
        "nodeCount": 8,
        "meshCount": 1,
        "materialCount": 1,
        "textureCount": 1,
        "animationClipCount": 25,
        "skinCount": 1,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "kenney-oobi-hero-character-oobi"
        ],
        "maxDepth": 4,
        "messages": [
          "Detected 8 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/showcaseKenneyOobiPlatformerHero.3f821141.glb",
        "sourcePage": "https://kenney.nl/assets/platformer-kit",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Kenney",
        "checkedAt": "2026-11-25T17:48:47.917Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/showcaseKenneyOobiPlatformerHero.3f821141.glb",
      "outputPath": "public/aura-assets/showcaseKenneyOobiPlatformerHero.3f821141.glb",
      "license": "CC0-1.0",
      "author": "Kenney",
      "boundsMetadata": {
        "min": [
          -0.427,
          0,
          -0.287
        ],
        "max": [
          0.441,
          0.907,
          0.316
        ],
        "size": [
          0.868,
          0.907,
          0.603
        ],
        "center": [
          0.007,
          0.454,
          0.015
        ],
        "maxDimension": 0.907,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "colormap",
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
        "leg-left",
        "leg-right",
        "arm-left",
        "arm-right",
        "torso",
        "root",
        "kenney-oobi-hero-body-mesh",
        "kenney-oobi-hero-character-oobi"
      ],
      "textures": [
        "colormap"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/showcaseKenneyOobiPlatformerHero.thumb.png",
      "quality": "candidate",
      "role": "character"
    },
  },
  "skylineDrone": {
    type: "model",
    format: "glb",
    url: "/aura-assets/skylineDrone.69a38f53.glb",
    hash: "sha256-69a38f532120232d7358e4eb1022c1011163bdefb9cabee68793cf2fe1cfa29f",
    integrity: {
      "version": 1,
      "digest": "sha256-69a38f532120232d7358e4eb1022c1011163bdefb9cabee68793cf2fe1cfa29f"
    },
    bounds: [
      0.75,
      0.217,
      0.749
    ],
    sizeBytes: 5917668,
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
        "sourcePath": "assets/idol/skylineDrone.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/skylineDrone.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:14:51.403Z",
        "evidence": [
          "assets/idol/skylineDrone.idol.json"
        ],
        "checkedAt": "2026-11-25T16:14:51.403Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/skylineDrone.glb",
      "outputPath": "public/aura-assets/skylineDrone.69a38f53.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.375,
          0,
          -0.374
        ],
        "max": [
          0.375,
          0.217,
          0.374
        ],
        "size": [
          0.75,
          0.217,
          0.749
        ],
        "center": [
          0,
          0.108,
          0
        ],
        "maxDimension": 0.75,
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
      "thumbnailUrl": "/aura-assets/skylineDrone.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "skylineHvac": {
    type: "model",
    format: "glb",
    url: "/aura-assets/skylineHvac.858cdc1b.glb",
    hash: "sha256-858cdc1b444866403cc5e56efb7142de94398c36ed89191986d0c1efb71c8ffa",
    integrity: {
      "version": 1,
      "digest": "sha256-858cdc1b444866403cc5e56efb7142de94398c36ed89191986d0c1efb71c8ffa"
    },
    bounds: [
      2.192,
      1.649,
      2.2
    ],
    sizeBytes: 1355096,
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
        "sourcePath": "assets/idol/skylineHvac.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/skylineHvac.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:08:35.002Z",
        "evidence": [
          "assets/idol/skylineHvac.idol.json"
        ],
        "checkedAt": "2026-11-25T16:08:35.002Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/skylineHvac.glb",
      "outputPath": "public/aura-assets/skylineHvac.858cdc1b.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.096,
          0,
          -1.1
        ],
        "max": [
          1.096,
          1.649,
          1.1
        ],
        "size": [
          2.192,
          1.649,
          2.2
        ],
        "center": [
          0,
          0.825,
          0
        ],
        "maxDimension": 2.2,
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
      "thumbnailUrl": "/aura-assets/skylineHvac.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "skylineLandmark": {
    type: "model",
    format: "glb",
    url: "/aura-assets/skylineLandmark.dad1c843.glb",
    hash: "sha256-dad1c84396b303271098b89a1d98060a48774ed20fb94c53f8c84ac4690d93f3",
    integrity: {
      "version": 1,
      "digest": "sha256-dad1c84396b303271098b89a1d98060a48774ed20fb94c53f8c84ac4690d93f3"
    },
    bounds: [
      20.004,
      18,
      20.179
    ],
    sizeBytes: 1953420,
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
        "sourcePath": "assets/idol/skylineLandmark.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/skylineLandmark.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:21:20.866Z",
        "evidence": [
          "assets/idol/skylineLandmark.idol.json"
        ],
        "checkedAt": "2026-11-25T16:21:20.866Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/skylineLandmark.glb",
      "outputPath": "public/aura-assets/skylineLandmark.dad1c843.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -10.002,
          0,
          -10.09
        ],
        "max": [
          10.002,
          18,
          10.09
        ],
        "size": [
          20.004,
          18,
          20.179
        ],
        "center": [
          0,
          9,
          0
        ],
        "maxDimension": 20.179,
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
      "thumbnailUrl": "/aura-assets/skylineLandmark.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
  "skylineRelayGate": {
    type: "model",
    format: "glb",
    url: "/aura-assets/skylineRelayGate.e7b0d0d4.glb",
    hash: "sha256-e7b0d0d4a79797bcf998ff30925008c0f3b295839a851a22a15ec0003553817a",
    integrity: {
      "version": 1,
      "digest": "sha256-e7b0d0d4a79797bcf998ff30925008c0f3b295839a851a22a15ec0003553817a"
    },
    bounds: [
      2.531,
      2.6,
      1.394
    ],
    sizeBytes: 2241784,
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
        "sourcePath": "assets/idol/skylineRelayGate.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/skylineRelayGate.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:14:50.471Z",
        "evidence": [
          "assets/idol/skylineRelayGate.idol.json"
        ],
        "checkedAt": "2026-11-25T16:14:50.471Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/skylineRelayGate.glb",
      "outputPath": "public/aura-assets/skylineRelayGate.e7b0d0d4.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.266,
          0,
          -0.697
        ],
        "max": [
          1.266,
          2.6,
          0.697
        ],
        "size": [
          2.531,
          2.6,
          1.394
        ],
        "center": [
          0,
          1.3,
          0
        ],
        "maxDimension": 2.6,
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
      "thumbnailUrl": "/aura-assets/skylineRelayGate.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "skylineRunnerA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/skylineRunnerA.04dfa60c.glb",
    hash: "sha256-04dfa60cdbe05edb39628a76318c83cc9ed06c79d88cc8e9479e37f49af82640",
    integrity: {
      "version": 1,
      "digest": "sha256-04dfa60cdbe05edb39628a76318c83cc9ed06c79d88cc8e9479e37f49af82640"
    },
    bounds: [
      0.975,
      0.997,
      0.236
    ],
    sizeBytes: 5756472,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "walk",
        "sprint",
        "fall",
        "crouch",
        "jump",
        "die",
        "roll",
        "land",
        "stumble",
        "celebrate"
      ],
      "animationClips": [
        "idle",
        "walk",
        "sprint",
        "fall",
        "crouch",
        "jump",
        "die",
        "roll",
        "land",
        "stumble",
        "celebrate"
      ],
      "animationClipDetails": [
        {
          "name": "idle",
          "duration": 2.2666666507720947,
          "channelCount": 29
        },
        {
          "name": "walk",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "sprint",
          "duration": 1.1666666269302368,
          "channelCount": 29
        },
        {
          "name": "fall",
          "duration": 1.3666666746139526,
          "channelCount": 29
        },
        {
          "name": "crouch",
          "duration": 1.4666666984558105,
          "channelCount": 29
        },
        {
          "name": "jump",
          "duration": 1.0666667222976685,
          "channelCount": 29
        },
        {
          "name": "die",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "roll",
          "duration": 1.2666666507720947,
          "channelCount": 29
        },
        {
          "name": "land",
          "duration": 0.8666666746139526,
          "channelCount": 29
        },
        {
          "name": "stumble",
          "duration": 1.3666666746139526,
          "channelCount": 29
        },
        {
          "name": "celebrate",
          "duration": 2.366666555404663,
          "channelCount": 29
        }
      ],
      "animationMetadata": {
        "clipCount": 11,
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
            "duration": 2.2666666507720947,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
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
            "duration": 1.7666666507720947,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 2,
            "name": "sprint",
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
            "name": "fall",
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
            "duration": 1.3666666746139526,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 4,
            "name": "crouch",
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
            "duration": 1.4666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 5,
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
            "duration": 1.0666667222976685,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 6,
            "name": "die",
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
            "index": 7,
            "name": "roll",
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
            "duration": 1.2666666507720947,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 8,
            "name": "land",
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
            "duration": 0.8666666746139526,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 9,
            "name": "stumble",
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
            "duration": 1.3666666746139526,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 10,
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
            "duration": 2.366666555404663,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          }
        ],
        "messages": [
          "Detected 11 embedded animation clips."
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
        "animationClipCount": 11,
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
        "sourcePath": "assets/motion/skylineRunnerA.animated.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. HY-Motion clips generated with fal-ai/hunyuan-motion. Provenance: assets/idol/skylineRunnerA.idol.json and .aura3d/fal/motion/skyline-runner/. ",
        "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/skylineRunnerA.idol.json"
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/motion/skylineRunnerA.animated.glb",
      "outputPath": "public/aura-assets/skylineRunnerA.04dfa60c.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.488,
          0,
          -0.118
        ],
        "max": [
          0.488,
          0.997,
          0.118
        ],
        "size": [
          0.975,
          0.997,
          0.236
        ],
        "center": [
          0,
          0.498,
          0
        ],
        "maxDimension": 0.997,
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
      "thumbnailUrl": "/aura-assets/skylineRunnerA.thumb.png",
      "quality": "candidate",
      "role": "character"
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
