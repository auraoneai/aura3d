import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "corridorAlarmBeacon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "corridorBlastDoor": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "corridorCrate": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "corridorPulseRifle": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "corridorWardenAA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "corridorAlarmBeacon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/corridorAlarmBeacon.d059e0e8.glb",
    hash: "sha256-d059e0e8a846618e1ced9d12feb03bfca0d90db7aaadb4b36cbf5d4c570b784f",
    integrity: {
      "version": 1,
      "digest": "sha256-d059e0e8a846618e1ced9d12feb03bfca0d90db7aaadb4b36cbf5d4c570b784f"
    },
    bounds: [
      0.434,
      0.42,
      0.246
    ],
    sizeBytes: 348308,
    metadata: {
      "materials": [
        "powder-coated dark metal",
        "black rubber gasket",
        "red alarm lens"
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
        "nodeCount": 12,
        "meshCount": 12,
        "materialCount": 3,
        "textureCount": 10,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "beacon base collar",
          "cage lower hoop",
          "cage upper hoop",
          "cage vertical rib",
          "cage vertical rib.001",
          "cage vertical rib.002",
          "plate bottom lip",
          "plate top lip",
          "red faceted warning lens",
          "rubber base seal",
          "top cap",
          "wall mounting plate"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 12 nodes across 12 roots."
        ]
      },
      "provenance": {
        "sourcePath": "assets/optimized/corridorAlarmBeacon.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/tools/retired17/generate-neon-alarm-beacon.py",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "licenseRaw": "Procedurally authored in-repository (Blender Python); no third-party content.",
        "author": "AuraOne procedural asset pipeline",
        "sourceFamily": "local-procedural",
        "retrievedAt": "2026-11-26T04:22:00Z",
        "evidence": [
          "tools/retired17/generate-neon-alarm-beacon.py",
          "assets/optimized/corridorAlarmBeacon.glb",
          "local-only generated asset: authored procedurally in this repository by tools/retired17/generate-neon-alarm-beacon.py; the generator script and output GLB are the durable acquisition record.",
          "local-only generated asset: authored procedurally in this repository by tools/retired17/generate-neon-alarm-beacon.py with Blender-generated PBR textures; the generator script and output GLB are the durable acquisition record."
        ],
        "checkedAt": "2026-11-26T04:22:00Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/optimized/corridorAlarmBeacon.glb",
      "outputPath": "public/aura-assets/corridorAlarmBeacon.d059e0e8.glb",
      "license": "CC0-1.0",
      "author": "AuraOne procedural asset pipeline",
      "boundsMetadata": {
        "min": [
          -0.217,
          0.01,
          -0.06
        ],
        "max": [
          0.217,
          0.43,
          0.186
        ],
        "size": [
          0.434,
          0.42,
          0.246
        ],
        "center": [
          0,
          0.22,
          0.063
        ],
        "maxDimension": 0.434,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "powder-coated dark metal",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "black rubber gasket",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "red alarm lens",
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
        "beacon base collar",
        "cage lower hoop",
        "cage upper hoop",
        "cage vertical rib",
        "cage vertical rib.001",
        "cage vertical rib.002",
        "plate bottom lip",
        "plate top lip",
        "red faceted warning lens",
        "rubber base seal",
        "top cap",
        "wall mounting plate"
      ],
      "textures": [
        "brushed metal normal 256",
        "powder-coated brushed metal 256",
        "brushed metal mr 256",
        "rubber normal 256",
        "rubber grain 256",
        "rubber mr 256",
        "fluted red warning lens 256",
        "fluted lens normal 256",
        "lens mr 256",
        "corridorAlarmBeacon-baked-occlusion"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/corridorAlarmBeacon.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "corridorAlarmBeacon is a small interactive corridor warning prop; its compact red lens, cage, and wall mount must remain readable at close gameplay distance."
    },
  },
  "corridorBlastDoor": {
    type: "model",
    format: "glb",
    url: "/aura-assets/corridorBlastDoor.6f5e0382.glb",
    hash: "sha256-6f5e0382ef42d1f44a7d4dd52a67cdea5d76aea5c40b92dcd714409055eba5f1",
    integrity: {
      "version": 1,
      "digest": "sha256-6f5e0382ef42d1f44a7d4dd52a67cdea5d76aea5c40b92dcd714409055eba5f1"
    },
    bounds: [
      2.614,
      2.697,
      2.567
    ],
    sizeBytes: 3144904,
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
        "textureCount": 4,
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
        "sourcePath": "assets/optimized/corridorBlastDoor.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/corridorBlastDoor.idol.json. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:19:04.411Z",
        "evidence": [
          "assets/idol/corridorBlastDoor.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/optimized/corridorBlastDoor.glb"
        ],
        "checkedAt": "2026-11-25T16:19:04.411Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/optimized/corridorBlastDoor.glb",
      "outputPath": "public/aura-assets/corridorBlastDoor.6f5e0382.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.309,
          0.003,
          -1.282
        ],
        "max": [
          1.305,
          2.7,
          1.285
        ],
        "size": [
          2.614,
          2.697,
          2.567
        ],
        "center": [
          -0.002,
          1.351,
          0.001
        ],
        "maxDimension": 2.697,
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
        "image-2",
        "baked-occlusion"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/corridorBlastDoor.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "corridorBlastDoor is a large interactive corridor barrier/prop that gates player progress; its dimensions, materials, and silhouette must read clearly at gameplay distance."
    },
  },
  "corridorCrate": {
    type: "model",
    format: "glb",
    url: "/aura-assets/corridorCrate.d5172d1f.glb",
    hash: "sha256-d5172d1ff6cb622978feb2af77600af81e53d885040f59d804a41f265d46e0d8",
    integrity: {
      "version": 1,
      "digest": "sha256-d5172d1ff6cb622978feb2af77600af81e53d885040f59d804a41f265d46e0d8"
    },
    bounds: [
      1.093,
      0.794,
      0.856
    ],
    sizeBytes: 1229408,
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
        "sourcePath": "assets/optimized/corridorCrate.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/corridorCrate.idol.json. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:27:35.230Z",
        "evidence": [
          "assets/idol/corridorCrate.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/optimized/corridorCrate.glb"
        ],
        "checkedAt": "2026-11-25T16:27:35.230Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/optimized/corridorCrate.glb",
      "outputPath": "public/aura-assets/corridorCrate.d5172d1f.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.548,
          0.001,
          -0.428
        ],
        "max": [
          0.546,
          0.794,
          0.428
        ],
        "size": [
          1.093,
          0.794,
          0.856
        ],
        "center": [
          -0.001,
          0.397,
          0
        ],
        "maxDimension": 1.093,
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
        "source": "manifest-override",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y.",
          "The current hash-bound isolated root probe proves a readable static prop/environment presentation; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-d5172d1ff6cb622978feb2af77600af81e53d885040f59d804a41f265d46e0d8",
        "generatedBy": "tests/browser/neon-corridor-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T03:12:25.767Z",
        "route": "tests/browser/neon-corridor-release-asset-probe-harness?asset=corridorCrate",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/corridorCrate.png",
          "sha256": "sha256-c17945f4eab037052530a20e4f243c1ae493773e7073419c1821bd53825c9030",
          "assetHash": "sha256-d5172d1ff6cb622978feb2af77600af81e53d885040f59d804a41f265d46e0d8",
          "checkedAt": "2026-11-26T03:12:25.767Z",
          "route": "tests/browser/neon-corridor-release-asset-probe-harness?asset=corridorCrate"
        }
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
      "thumbnailUrl": "/aura-assets/corridorCrate.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "corridorCrate is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/corridorCrate.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/neon-corridor-release-asset-probe-harness?asset=corridorCrate",
        "checkedAt": "2026-11-26T03:12:25.767Z",
        "sha256": "sha256-c17945f4eab037052530a20e4f243c1ae493773e7073419c1821bd53825c9030",
        "assetHash": "sha256-d5172d1ff6cb622978feb2af77600af81e53d885040f59d804a41f265d46e0d8",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 408619,
        "colorBuckets": 23,
        "foregroundBounds": {
          "x": 140,
          "y": 45,
          "width": 544,
          "height": 452
        }
      }
    },
  },
  "corridorPulseRifle": {
    type: "model",
    format: "glb",
    url: "/aura-assets/corridorPulseRifle.3dcc74c1.glb",
    hash: "sha256-3dcc74c143db3953205e14072c526c822fe63a4d1608619b545399d9329d57eb",
    integrity: {
      "version": 1,
      "digest": "sha256-3dcc74c143db3953205e14072c526c822fe63a4d1608619b545399d9329d57eb"
    },
    bounds: [
      0.9,
      0.493,
      0.133
    ],
    sizeBytes: 2335516,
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
        "textureCount": 4,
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
        "sourcePath": "assets/optimized/corridorPulseRifle.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/corridorPulseRifle.idol.json. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:21:20.556Z",
        "evidence": [
          "assets/idol/corridorPulseRifle.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/optimized/corridorPulseRifle.glb"
        ],
        "checkedAt": "2026-11-25T16:21:20.556Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/optimized/corridorPulseRifle.glb",
      "outputPath": "public/aura-assets/corridorPulseRifle.3dcc74c1.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.451,
          0.001,
          -0.067
        ],
        "max": [
          0.45,
          0.494,
          0.067
        ],
        "size": [
          0.9,
          0.493,
          0.133
        ],
        "center": [
          -0.001,
          0.247,
          0
        ],
        "maxDimension": 0.9,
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
        "image-2",
        "corridorPulseRifle-baked-occlusion"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/corridorPulseRifle.thumb.png",
      "quality": "candidate",
      "role": "weapon",
      "suitabilityReason": "corridorPulseRifle is used as a held weapon prop in this route, with readable scale, orientation requirements, material evidence requirements, and dimensions suitable for first-person or character use."
    },
  },
  "corridorWardenAA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/corridorWardenAA.54f0ec54.glb",
    hash: "sha256-54f0ec540de1fe608e94d9716f41fdb43ecc387d8857bd70166e5a25cf5e9947",
    integrity: {
      "version": 1,
      "digest": "sha256-54f0ec540de1fe608e94d9716f41fdb43ecc387d8857bd70166e5a25cf5e9947"
    },
    bounds: [
      0.98,
      1.001,
      0.202
    ],
    sizeBytes: 2484108,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "patrol",
        "attack",
        "alert",
        "hit",
        "death",
        "reload",
        "interact"
      ],
      "animationClips": [
        "patrol",
        "attack",
        "alert",
        "hit",
        "death",
        "reload",
        "interact"
      ],
      "animationClipDetails": [
        {
          "name": "patrol",
          "duration": 2.1666667461395264,
          "channelCount": 23
        },
        {
          "name": "attack",
          "duration": 0.9666666388511658,
          "channelCount": 23
        },
        {
          "name": "alert",
          "duration": 1.1666666269302368,
          "channelCount": 23
        },
        {
          "name": "hit",
          "duration": 1.0666667222976685,
          "channelCount": 23
        },
        {
          "name": "death",
          "duration": 2.1666667461395264,
          "channelCount": 23
        },
        {
          "name": "reload",
          "duration": 1.7666666507720947,
          "channelCount": 23
        },
        {
          "name": "interact",
          "duration": 1.5666667222976685,
          "channelCount": 23
        }
      ],
      "animationMetadata": {
        "clipCount": 7,
        "clips": [
          {
            "index": 0,
            "name": "patrol",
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
            "index": 1,
            "name": "attack",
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
            "duration": 0.9666666388511658,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 2,
            "name": "alert",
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
            "name": "hit",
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
            "duration": 1.0666667222976685,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 4,
            "name": "death",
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
            "name": "reload",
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
            "index": 6,
            "name": "interact",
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
            "duration": 1.5666667222976685,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          }
        ],
        "messages": [
          "Detected 7 embedded animation clips."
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
        "animationClipCount": 7,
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
        "sourcePath": "assets/optimized/corridorWardenAA.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. HY-Motion clips generated with fal-ai/hunyuan-motion. Repaired locally with aura3d assets repair-skin; provenance: assets/idol/corridorWardenAA.idol.json. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required. Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required.",
        "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:58:40.232Z",
        "evidence": [
          "assets/idol/corridorWardenAA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/optimized/corridorWardenAA.glb"
        ],
        "checkedAt": "2026-11-25T15:58:40.232Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/optimized/corridorWardenAA.glb",
      "outputPath": "public/aura-assets/corridorWardenAA.54f0ec54.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.49,
          0,
          -0.101
        ],
        "max": [
          0.49,
          1.001,
          0.101
        ],
        "size": [
          0.98,
          1.001,
          0.202
        ],
        "center": [
          0,
          0.501,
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
        "source": "manifest-override",
        "forwardAxis": "+Z",
        "upAxis": "+Y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y.",
          "The current hash-bound isolated root probe was reviewed +Y-up with the authored route-facing direction along +Z. It proves only static presentation; movement, aiming, hits, and damage remain route-local."
        ],
        "view": "hash-bound-route-facing-view",
        "assetHash": "sha256-54f0ec540de1fe608e94d9716f41fdb43ecc387d8857bd70166e5a25cf5e9947",
        "generatedBy": "tests/browser/neon-corridor-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T03:12:30.309Z",
        "route": "tests/browser/neon-corridor-release-asset-probe-harness?asset=corridorWardenAA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/corridorWardenAA.png",
          "sha256": "sha256-40878bec17b9856c597405c4724e477d7b364fc5ebfdd8f3a01493b6dba408fd",
          "assetHash": "sha256-54f0ec540de1fe608e94d9716f41fdb43ecc387d8857bd70166e5a25cf5e9947",
          "checkedAt": "2026-11-26T03:12:30.309Z",
          "route": "tests/browser/neon-corridor-release-asset-probe-harness?asset=corridorWardenAA"
        }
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
      "thumbnailUrl": "/aura-assets/corridorWardenAA.thumb.png",
      "quality": "candidate",
      "role": "enemy",
      "suitabilityReason": "corridorWardenAA is the route's readable animated enemy sentry: human-scale, rigged, textured, oriented, and supplied with patrol/attack/alert/hit/death clips suitable for player-facing combat encounters.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/corridorWardenAA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/neon-corridor-release-asset-probe-harness?asset=corridorWardenAA",
        "checkedAt": "2026-11-26T03:12:30.309Z",
        "sha256": "sha256-40878bec17b9856c597405c4724e477d7b364fc5ebfdd8f3a01493b6dba408fd",
        "assetHash": "sha256-54f0ec540de1fe608e94d9716f41fdb43ecc387d8857bd70166e5a25cf5e9947",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 469667,
        "colorBuckets": 34,
        "foregroundBounds": {
          "x": 185,
          "y": 0,
          "width": 447,
          "height": 434
        }
      }
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
