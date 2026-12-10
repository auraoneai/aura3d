import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "tbMeshyAngler": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "tbMeshyMangrove": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "tbMeshyMerchant": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "tbMeshyPalm": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "tbMeshyPelican": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "tbMeshyShack": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "tbMeshySkiff": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "tbMeshyAngler": {
    type: "model",
    format: "glb",
    url: "/aura-assets/tbMeshyAngler.42b66e25.glb",
    hash: "sha256-42b66e259ad1c28f314c10f5a1ececb6e6bdab2461c77f2d0b7c0ead834d5db5",
    integrity: {
      "version": 1,
      "digest": "sha256-42b66e259ad1c28f314c10f5a1ececb6e6bdab2461c77f2d0b7c0ead834d5db5"
    },
    bounds: [
      0.725,
      1.902,
      0.548
    ],
    sizeBytes: 689724,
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
          "node-0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/meshy/tbMeshyAngler.glb",
        "sourcePage": "https://prism.auraone.ai/v1/meshy/openapi/v2/text-to-3d",
        "license": "CC0-1.0",
        "licenseUrl": "https://www.meshy.ai/terms",
        "author": "Meshy via Kiro Prism",
        "retrievedAt": "2026-12-09T18:30:00.000Z",
        "checkedAt": "2026-12-09T18:30:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/meshy/tbMeshyAngler.glb",
      "outputPath": "public/aura-assets/tbMeshyAngler.42b66e25.glb",
      "license": "CC0-1.0",
      "author": "Meshy via Kiro Prism",
      "boundsMetadata": {
        "min": [
          -0.366,
          -0.951,
          -0.274
        ],
        "max": [
          0.359,
          0.951,
          0.274
        ],
        "size": [
          0.725,
          1.902,
          0.548
        ],
        "center": [
          -0.004,
          0,
          0
        ],
        "maxDimension": 1.902,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "material-0",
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
        "node-0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/tbMeshyAngler.thumb.png",
      "quality": "candidate",
      "role": "character"
    },
  },
  "tbMeshyMangrove": {
    type: "model",
    format: "glb",
    url: "/aura-assets/tbMeshyMangrove.6bf7e76b.glb",
    hash: "sha256-6bf7e76b807d9b85983e3238112d1c3dcdab5e3d0f258d0d9ed253292dfbfb45",
    integrity: {
      "version": 1,
      "digest": "sha256-6bf7e76b807d9b85983e3238112d1c3dcdab5e3d0f258d0d9ed253292dfbfb45"
    },
    bounds: [
      1.807,
      1.764,
      1.16
    ],
    sizeBytes: 1475844,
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
          "node-0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/meshy/tbMeshyMangrove.glb",
        "sourcePage": "https://prism.auraone.ai/v1/meshy/openapi/v2/text-to-3d",
        "license": "CC0-1.0",
        "licenseUrl": "https://www.meshy.ai/terms",
        "author": "Meshy via Kiro Prism",
        "retrievedAt": "2026-12-09T18:30:00.000Z",
        "checkedAt": "2026-12-09T18:30:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/meshy/tbMeshyMangrove.glb",
      "outputPath": "public/aura-assets/tbMeshyMangrove.6bf7e76b.glb",
      "license": "CC0-1.0",
      "author": "Meshy via Kiro Prism",
      "boundsMetadata": {
        "min": [
          -0.904,
          -0.892,
          -0.563
        ],
        "max": [
          0.903,
          0.872,
          0.597
        ],
        "size": [
          1.807,
          1.764,
          1.16
        ],
        "center": [
          0,
          -0.01,
          0.017
        ],
        "maxDimension": 1.807,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "material-0",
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
        "node-0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/tbMeshyMangrove.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
  "tbMeshyMerchant": {
    type: "model",
    format: "glb",
    url: "/aura-assets/tbMeshyMerchant.8705d31b.glb",
    hash: "sha256-8705d31b03c34225a063fd4ea3790acb27c827453c69e881eefc3a9253e47476",
    integrity: {
      "version": 1,
      "digest": "sha256-8705d31b03c34225a063fd4ea3790acb27c827453c69e881eefc3a9253e47476"
    },
    bounds: [
      0.707,
      1.903,
      0.46
    ],
    sizeBytes: 680896,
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
          "node-0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/meshy/tbMeshyMerchant.glb",
        "sourcePage": "https://prism.auraone.ai/v1/meshy/openapi/v2/text-to-3d",
        "license": "CC0-1.0",
        "licenseUrl": "https://www.meshy.ai/terms",
        "author": "Meshy via Kiro Prism",
        "retrievedAt": "2026-12-09T18:30:00.000Z",
        "checkedAt": "2026-12-09T18:30:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/meshy/tbMeshyMerchant.glb",
      "outputPath": "public/aura-assets/tbMeshyMerchant.8705d31b.glb",
      "license": "CC0-1.0",
      "author": "Meshy via Kiro Prism",
      "boundsMetadata": {
        "min": [
          -0.353,
          -0.952,
          -0.228
        ],
        "max": [
          0.355,
          0.951,
          0.232
        ],
        "size": [
          0.707,
          1.903,
          0.46
        ],
        "center": [
          0.001,
          0,
          0.002
        ],
        "maxDimension": 1.903,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "material-0",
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
        "node-0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/tbMeshyMerchant.thumb.png",
      "quality": "candidate",
      "role": "character"
    },
  },
  "tbMeshyPalm": {
    type: "model",
    format: "glb",
    url: "/aura-assets/tbMeshyPalm.2e10b399.glb",
    hash: "sha256-2e10b3990d0decbedabfcd993e53d1cf5d2cd39470f602bc9089035e7b42d384",
    integrity: {
      "version": 1,
      "digest": "sha256-2e10b3990d0decbedabfcd993e53d1cf5d2cd39470f602bc9089035e7b42d384"
    },
    bounds: [
      1.285,
      1.903,
      1.082
    ],
    sizeBytes: 1157832,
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
          "node-0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/meshy/tbMeshyPalm.glb",
        "sourcePage": "https://prism.auraone.ai/v1/meshy/openapi/v2/text-to-3d",
        "license": "CC0-1.0",
        "licenseUrl": "https://www.meshy.ai/terms",
        "author": "Meshy via Kiro Prism",
        "retrievedAt": "2026-12-09T18:30:00.000Z",
        "checkedAt": "2026-12-09T18:30:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/meshy/tbMeshyPalm.glb",
      "outputPath": "public/aura-assets/tbMeshyPalm.2e10b399.glb",
      "license": "CC0-1.0",
      "author": "Meshy via Kiro Prism",
      "boundsMetadata": {
        "min": [
          -0.642,
          -0.949,
          -0.538
        ],
        "max": [
          0.642,
          0.954,
          0.544
        ],
        "size": [
          1.285,
          1.903,
          1.082
        ],
        "center": [
          0,
          0.002,
          0.003
        ],
        "maxDimension": 1.903,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "material-0",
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
        "node-0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/tbMeshyPalm.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
  "tbMeshyPelican": {
    type: "model",
    format: "glb",
    url: "/aura-assets/tbMeshyPelican.e1ed4eab.glb",
    hash: "sha256-e1ed4eab9bf57fa31dbf23bb3df2fe6f48e62acc6885453a5bbc23340bbcfe00",
    integrity: {
      "version": 1,
      "digest": "sha256-e1ed4eab9bf57fa31dbf23bb3df2fe6f48e62acc6885453a5bbc23340bbcfe00"
    },
    bounds: [
      0.885,
      1.901,
      1.45
    ],
    sizeBytes: 650528,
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
          "node-0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/meshy/tbMeshyPelican.glb",
        "sourcePage": "https://prism.auraone.ai/v1/meshy/openapi/v2/text-to-3d",
        "license": "CC0-1.0",
        "licenseUrl": "https://www.meshy.ai/terms",
        "author": "Meshy via Kiro Prism",
        "retrievedAt": "2026-12-09T18:30:00.000Z",
        "checkedAt": "2026-12-09T18:30:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/meshy/tbMeshyPelican.glb",
      "outputPath": "public/aura-assets/tbMeshyPelican.e1ed4eab.glb",
      "license": "CC0-1.0",
      "author": "Meshy via Kiro Prism",
      "boundsMetadata": {
        "min": [
          -0.442,
          -0.952,
          -0.715
        ],
        "max": [
          0.442,
          0.949,
          0.736
        ],
        "size": [
          0.885,
          1.901,
          1.45
        ],
        "center": [
          0,
          -0.002,
          0.01
        ],
        "maxDimension": 1.901,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "material-0",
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
        "node-0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/tbMeshyPelican.thumb.png",
      "quality": "candidate",
      "role": "character"
    },
  },
  "tbMeshyShack": {
    type: "model",
    format: "glb",
    url: "/aura-assets/tbMeshyShack.4fc0cc44.glb",
    hash: "sha256-4fc0cc4488b4bd47a670cff1bd41da6f407956b214f0f823d5edf83144cc1d51",
    integrity: {
      "version": 1,
      "digest": "sha256-4fc0cc4488b4bd47a670cff1bd41da6f407956b214f0f823d5edf83144cc1d51"
    },
    bounds: [
      1.9,
      1.76,
      1.735
    ],
    sizeBytes: 1160404,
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
          "node-0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/meshy/tbMeshyShack.glb",
        "sourcePage": "https://prism.auraone.ai/v1/meshy/openapi/v2/text-to-3d",
        "license": "CC0-1.0",
        "licenseUrl": "https://www.meshy.ai/terms",
        "author": "Meshy via Kiro Prism",
        "retrievedAt": "2026-12-09T18:30:00.000Z",
        "checkedAt": "2026-12-09T18:30:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/meshy/tbMeshyShack.glb",
      "outputPath": "public/aura-assets/tbMeshyShack.4fc0cc44.glb",
      "license": "CC0-1.0",
      "author": "Meshy via Kiro Prism",
      "boundsMetadata": {
        "min": [
          -0.949,
          -0.887,
          -0.865
        ],
        "max": [
          0.951,
          0.873,
          0.869
        ],
        "size": [
          1.9,
          1.76,
          1.735
        ],
        "center": [
          0.001,
          -0.007,
          0.002
        ],
        "maxDimension": 1.9,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "material-0",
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
        "node-0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/tbMeshyShack.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "tbMeshySkiff": {
    type: "model",
    format: "glb",
    url: "/aura-assets/tbMeshySkiff.2ab3efcc.glb",
    hash: "sha256-2ab3efcc26cc7585db422ef675aee724b25034b8c1c68dafa3ea91724d98122e",
    integrity: {
      "version": 1,
      "digest": "sha256-2ab3efcc26cc7585db422ef675aee724b25034b8c1c68dafa3ea91724d98122e"
    },
    bounds: [
      1.903,
      0.567,
      0.722
    ],
    sizeBytes: 712644,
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
          "node-0"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/meshy/tbMeshySkiff.glb",
        "sourcePage": "https://prism.auraone.ai/v1/meshy/openapi/v2/text-to-3d",
        "license": "CC0-1.0",
        "licenseUrl": "https://www.meshy.ai/terms",
        "author": "Meshy via Kiro Prism",
        "retrievedAt": "2026-12-09T18:30:00.000Z",
        "checkedAt": "2026-12-09T18:30:00.000Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/meshy/tbMeshySkiff.glb",
      "outputPath": "public/aura-assets/tbMeshySkiff.2ab3efcc.glb",
      "license": "CC0-1.0",
      "author": "Meshy via Kiro Prism",
      "boundsMetadata": {
        "min": [
          -0.952,
          -0.284,
          -0.361
        ],
        "max": [
          0.951,
          0.283,
          0.361
        ],
        "size": [
          1.903,
          0.567,
          0.722
        ],
        "center": [
          -0.001,
          0,
          0
        ],
        "maxDimension": 1.903,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "material-0",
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
        "node-0"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/tbMeshySkiff.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
