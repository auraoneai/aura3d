import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "turboCornerMarker": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboHeroCarA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboHeroCarB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboHeroCarC": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboPitGantry": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboRivalCarA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboRivalCarB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboWheel": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboHeroCarCBody": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboRivalCarABody": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboHeroCarCWheel": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "turboRivalCarAWheel": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "turboCornerMarker": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboCornerMarker.4f67a8d0.glb",
    hash: "sha256-4f67a8d08b5fef9120146a74fbf4be34e33a4528fc71437c433a80641cdb1703",
    integrity: {
      "version": 1,
      "digest": "sha256-4f67a8d08b5fef9120146a74fbf4be34e33a4528fc71437c433a80641cdb1703"
    },
    bounds: [
      0.973,
      0.55,
      0.803
    ],
    sizeBytes: 2393888,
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
        "sourcePath": "assets/idol/turboCornerMarker.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboCornerMarker.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:26:11.045Z",
        "evidence": [
          "assets/idol/turboCornerMarker.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:26:11.045Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboCornerMarker.glb",
      "outputPath": "public/aura-assets/turboCornerMarker.4f67a8d0.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.486,
          0,
          -0.402
        ],
        "max": [
          0.486,
          0.55,
          0.402
        ],
        "size": [
          0.973,
          0.55,
          0.803
        ],
        "center": [
          0,
          0.275,
          0
        ],
        "maxDimension": 0.973,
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
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-4f67a8d08b5fef9120146a74fbf4be34e33a4528fc71437c433a80641cdb1703",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:02:04.285Z",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboCornerMarker",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/turboCornerMarker.png",
          "sha256": "sha256-343b55944fd85be1505d2dd0c09f50dcd9f790f49542c6b9b1e41becaba3abc2",
          "assetHash": "sha256-4f67a8d08b5fef9120146a74fbf4be34e33a4528fc71437c433a80641cdb1703",
          "checkedAt": "2026-11-26T06:02:04.285Z",
          "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboCornerMarker"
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
      "thumbnailUrl": "/aura-assets/turboCornerMarker.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "turboCornerMarker is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/turboCornerMarker.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboCornerMarker",
        "checkedAt": "2026-11-26T06:02:04.285Z",
        "sha256": "sha256-343b55944fd85be1505d2dd0c09f50dcd9f790f49542c6b9b1e41becaba3abc2",
        "assetHash": "sha256-4f67a8d08b5fef9120146a74fbf4be34e33a4528fc71437c433a80641cdb1703",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 472814,
        "colorBuckets": 35,
        "foregroundBounds": {
          "x": 186,
          "y": 129,
          "width": 488,
          "height": 301
        }
      }
    },
  },
  "turboHeroCarA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboHeroCarA.d061d09b.glb",
    hash: "sha256-d061d09bf3b177eac1a1921d3dc9ef5f439f6eaa637f5f84764bdc7ddd81bbe2",
    integrity: {
      "version": 1,
      "digest": "sha256-d061d09bf3b177eac1a1921d3dc9ef5f439f6eaa637f5f84764bdc7ddd81bbe2"
    },
    bounds: [
      3.974,
      1.784,
      4.2
    ],
    sizeBytes: 5510000,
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
        "sourcePath": "assets/idol/turboHeroCarA.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboHeroCarA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:59:39.673Z",
        "evidence": [
          "assets/idol/turboHeroCarA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:59:39.673Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboHeroCarA.glb",
      "outputPath": "public/aura-assets/turboHeroCarA.d061d09b.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.987,
          0,
          -2.1
        ],
        "max": [
          1.987,
          1.784,
          2.1
        ],
        "size": [
          3.974,
          1.784,
          4.2
        ],
        "center": [
          0,
          0.892,
          0
        ],
        "maxDimension": 4.2,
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
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-d061d09bf3b177eac1a1921d3dc9ef5f439f6eaa637f5f84764bdc7ddd81bbe2",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:02:08.097Z",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboHeroCarA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/turboHeroCarA.png",
          "sha256": "sha256-82ca6c28e3f8ea20968c970c2b5488e8262d4eac0732b67d7241fbb80a212e63",
          "assetHash": "sha256-d061d09bf3b177eac1a1921d3dc9ef5f439f6eaa637f5f84764bdc7ddd81bbe2",
          "checkedAt": "2026-11-26T06:02:08.097Z",
          "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboHeroCarA"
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
      "thumbnailUrl": "/aura-assets/turboHeroCarA.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "turboHeroCarA is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/turboHeroCarA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboHeroCarA",
        "checkedAt": "2026-11-26T06:02:08.097Z",
        "sha256": "sha256-82ca6c28e3f8ea20968c970c2b5488e8262d4eac0732b67d7241fbb80a212e63",
        "assetHash": "sha256-d061d09bf3b177eac1a1921d3dc9ef5f439f6eaa637f5f84764bdc7ddd81bbe2",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 449864,
        "colorBuckets": 36,
        "foregroundBounds": {
          "x": 194,
          "y": 144,
          "width": 370,
          "height": 297
        }
      }
    },
  },
  "turboHeroCarB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboHeroCarB.275f5077.glb",
    hash: "sha256-275f507778953ac1a1944734f302fb8b9df312d7e1506d08d00cee5ec509313b",
    integrity: {
      "version": 1,
      "digest": "sha256-275f507778953ac1a1944734f302fb8b9df312d7e1506d08d00cee5ec509313b"
    },
    bounds: [
      4.198,
      1.758,
      4.2
    ],
    sizeBytes: 4888668,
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
        "sourcePath": "assets/idol/turboHeroCarB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboHeroCarB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:01:53.252Z",
        "evidence": [
          "assets/idol/turboHeroCarB.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:01:53.252Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboHeroCarB.glb",
      "outputPath": "public/aura-assets/turboHeroCarB.275f5077.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -2.099,
          0,
          -2.1
        ],
        "max": [
          2.099,
          1.758,
          2.1
        ],
        "size": [
          4.198,
          1.758,
          4.2
        ],
        "center": [
          0,
          0.879,
          0
        ],
        "maxDimension": 4.2,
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
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-275f507778953ac1a1944734f302fb8b9df312d7e1506d08d00cee5ec509313b",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:02:11.651Z",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboHeroCarB",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/turboHeroCarB.png",
          "sha256": "sha256-713dcaa5648ed9183ad7502c40bf9151c5d2dd3d3a7e65d064c6aaf059fa6f3a",
          "assetHash": "sha256-275f507778953ac1a1944734f302fb8b9df312d7e1506d08d00cee5ec509313b",
          "checkedAt": "2026-11-26T06:02:11.651Z",
          "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboHeroCarB"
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
      "thumbnailUrl": "/aura-assets/turboHeroCarB.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "turboHeroCarB is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/turboHeroCarB.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboHeroCarB",
        "checkedAt": "2026-11-26T06:02:11.651Z",
        "sha256": "sha256-713dcaa5648ed9183ad7502c40bf9151c5d2dd3d3a7e65d064c6aaf059fa6f3a",
        "assetHash": "sha256-275f507778953ac1a1944734f302fb8b9df312d7e1506d08d00cee5ec509313b",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 458886,
        "colorBuckets": 28,
        "foregroundBounds": {
          "x": 170,
          "y": 167,
          "width": 492,
          "height": 238
        }
      }
    },
  },
  "turboHeroCarC": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboHeroCarC.63653c4d.glb",
    hash: "sha256-63653c4d81b9716d7ca289fb4ee5e8a429c1d5aff017bc99457036c8c55851f2",
    integrity: {
      "version": 1,
      "digest": "sha256-63653c4d81b9716d7ca289fb4ee5e8a429c1d5aff017bc99457036c8c55851f2"
    },
    bounds: [
      3.875,
      2.073,
      4.2
    ],
    sizeBytes: 7541980,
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
        "sourcePath": "assets/idol/turboHeroCarC.materials.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboHeroCarC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:07:01.703Z",
        "evidence": [
          "assets/idol/turboHeroCarC.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/idol/turboHeroCarC.materials.json",
          "material partition of parent assets/idol/turboHeroCarC.glb (sha256 63653c4d81b9716d7ca289fb4ee5e8a429c1d5aff017bc99457036c8c55851f2) → ddea808cade47344882a8aebc132dbb6500ac1a4d77549b46da69dfdc94571b0; geometry unchanged (geometryProof in .materials.json), no new generation spend"
        ],
        "checkedAt": "2026-11-25T16:07:01.703Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboHeroCarC.materials.glb",
      "outputPath": "public/aura-assets/turboHeroCarC.63653c4d.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.938,
          0,
          -2.1
        ],
        "max": [
          1.938,
          2.073,
          2.1
        ],
        "size": [
          3.875,
          2.073,
          4.2
        ],
        "center": [
          0,
          1.037,
          0
        ],
        "maxDimension": 4.2,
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
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-63653c4d81b9716d7ca289fb4ee5e8a429c1d5aff017bc99457036c8c55851f2",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:02:15.522Z",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboHeroCarC",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/turboHeroCarC.png",
          "sha256": "sha256-c804934a6f7494ab614f1779ce1d716b736435a012fb1e4c54d53bc41bcc8e3d",
          "assetHash": "sha256-63653c4d81b9716d7ca289fb4ee5e8a429c1d5aff017bc99457036c8c55851f2",
          "checkedAt": "2026-11-26T06:02:15.522Z",
          "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboHeroCarC"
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
      "thumbnailUrl": "/aura-assets/turboHeroCarC.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "turboHeroCarC is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/turboHeroCarC.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboHeroCarC",
        "checkedAt": "2026-11-26T06:02:15.522Z",
        "sha256": "sha256-c804934a6f7494ab614f1779ce1d716b736435a012fb1e4c54d53bc41bcc8e3d",
        "assetHash": "sha256-63653c4d81b9716d7ca289fb4ee5e8a429c1d5aff017bc99457036c8c55851f2",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 444817,
        "colorBuckets": 36,
        "foregroundBounds": {
          "x": 147,
          "y": 135,
          "width": 523,
          "height": 326
        }
      }
    },
  },
  "turboPitGantry": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboPitGantry.c6fb5e66.glb",
    hash: "sha256-c6fb5e66f0dfda53bfed4120abd5e4cdcc08b7aaaa46b5f76b3114c72f8dcab0",
    integrity: {
      "version": 1,
      "digest": "sha256-c6fb5e66f0dfda53bfed4120abd5e4cdcc08b7aaaa46b5f76b3114c72f8dcab0"
    },
    bounds: [
      21.223,
      17.241,
      7
    ],
    sizeBytes: 3129004,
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
        "sourcePath": "assets/idol/turboPitGantry.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboPitGantry.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:23:20.034Z",
        "evidence": [
          "assets/idol/turboPitGantry.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:23:20.034Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboPitGantry.glb",
      "outputPath": "public/aura-assets/turboPitGantry.c6fb5e66.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -10.612,
          0,
          -3.5
        ],
        "max": [
          10.612,
          17.241,
          3.5
        ],
        "size": [
          21.223,
          17.241,
          7
        ],
        "center": [
          0,
          8.62,
          0
        ],
        "maxDimension": 21.223,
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
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-c6fb5e66f0dfda53bfed4120abd5e4cdcc08b7aaaa46b5f76b3114c72f8dcab0",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:02:18.509Z",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboPitGantry",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/turboPitGantry.png",
          "sha256": "sha256-b8434de63a560551c45e1ecd0377ad5482b98948e91ea97edd027ee8ad05cb0f",
          "assetHash": "sha256-c6fb5e66f0dfda53bfed4120abd5e4cdcc08b7aaaa46b5f76b3114c72f8dcab0",
          "checkedAt": "2026-11-26T06:02:18.509Z",
          "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboPitGantry"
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
      "thumbnailUrl": "/aura-assets/turboPitGantry.thumb.png",
      "quality": "candidate",
      "role": "set-dressing",
      "suitabilityReason": "turboPitGantry is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/turboPitGantry.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboPitGantry",
        "checkedAt": "2026-11-26T06:02:18.509Z",
        "sha256": "sha256-b8434de63a560551c45e1ecd0377ad5482b98948e91ea97edd027ee8ad05cb0f",
        "assetHash": "sha256-c6fb5e66f0dfda53bfed4120abd5e4cdcc08b7aaaa46b5f76b3114c72f8dcab0",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 443017,
        "colorBuckets": 36,
        "foregroundBounds": {
          "x": 181,
          "y": 6,
          "width": 457,
          "height": 476
        }
      }
    },
  },
  "turboRivalCarA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboRivalCarA.462dbf57.glb",
    hash: "sha256-462dbf57045ab0b4ab4b48fcdbad7f4da07744f464a766a21e48957e7841f079",
    integrity: {
      "version": 1,
      "digest": "sha256-462dbf57045ab0b4ab4b48fcdbad7f4da07744f464a766a21e48957e7841f079"
    },
    bounds: [
      3.567,
      2.268,
      4.2
    ],
    sizeBytes: 7679016,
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
        "sourcePath": "assets/idol/turboRivalCarA.materials.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboRivalCarA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:10:33.249Z",
        "evidence": [
          "assets/idol/turboRivalCarA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/idol/turboRivalCarA.materials.json",
          "material partition of parent assets/idol/turboRivalCarA.glb (sha256 462dbf57045ab0b4ab4b48fcdbad7f4da07744f464a766a21e48957e7841f079) → 32ed5b4311d423a5a8407525dfff3b5c05f37444d473f2e6964262559cc491f2; geometry unchanged (geometryProof in .materials.json), no new generation spend"
        ],
        "checkedAt": "2026-11-25T16:10:33.249Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboRivalCarA.materials.glb",
      "outputPath": "public/aura-assets/turboRivalCarA.462dbf57.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.783,
          0,
          -2.1
        ],
        "max": [
          1.783,
          2.268,
          2.1
        ],
        "size": [
          3.567,
          2.268,
          4.2
        ],
        "center": [
          0,
          1.134,
          0
        ],
        "maxDimension": 4.2,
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
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-462dbf57045ab0b4ab4b48fcdbad7f4da07744f464a766a21e48957e7841f079",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:02:22.289Z",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboRivalCarA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/turboRivalCarA.png",
          "sha256": "sha256-842bd715b4ff6644231d119670d1c473b7c2a5558f8e535a728e42fbe2e98a4d",
          "assetHash": "sha256-462dbf57045ab0b4ab4b48fcdbad7f4da07744f464a766a21e48957e7841f079",
          "checkedAt": "2026-11-26T06:02:22.289Z",
          "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboRivalCarA"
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
      "thumbnailUrl": "/aura-assets/turboRivalCarA.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "turboRivalCarA is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/turboRivalCarA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboRivalCarA",
        "checkedAt": "2026-11-26T06:02:22.289Z",
        "sha256": "sha256-842bd715b4ff6644231d119670d1c473b7c2a5558f8e535a728e42fbe2e98a4d",
        "assetHash": "sha256-462dbf57045ab0b4ab4b48fcdbad7f4da07744f464a766a21e48957e7841f079",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 441885,
        "colorBuckets": 39,
        "foregroundBounds": {
          "x": 167,
          "y": 113,
          "width": 404,
          "height": 352
        }
      }
    },
  },
  "turboRivalCarB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboRivalCarB.dc411371.glb",
    hash: "sha256-dc411371309e3d19808a93441c8f0996e0ee52a58b28dda09ed29ec1e0996228",
    integrity: {
      "version": 1,
      "digest": "sha256-dc411371309e3d19808a93441c8f0996e0ee52a58b28dda09ed29ec1e0996228"
    },
    bounds: [
      3.705,
      1.931,
      4.2
    ],
    sizeBytes: 4940720,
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
        "sourcePath": "assets/idol/turboRivalCarB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboRivalCarB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:13:14.693Z",
        "evidence": [
          "assets/idol/turboRivalCarB.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:13:14.693Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboRivalCarB.glb",
      "outputPath": "public/aura-assets/turboRivalCarB.dc411371.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.852,
          0,
          -2.1
        ],
        "max": [
          1.852,
          1.931,
          2.1
        ],
        "size": [
          3.705,
          1.931,
          4.2
        ],
        "center": [
          0,
          0.966,
          0
        ],
        "maxDimension": 4.2,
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
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-dc411371309e3d19808a93441c8f0996e0ee52a58b28dda09ed29ec1e0996228",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:02:26.146Z",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboRivalCarB",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/turboRivalCarB.png",
          "sha256": "sha256-8c078de5b681d58656c50f879fd1b02c94940bf425d9fe3f0115cda87b029a55",
          "assetHash": "sha256-dc411371309e3d19808a93441c8f0996e0ee52a58b28dda09ed29ec1e0996228",
          "checkedAt": "2026-11-26T06:02:26.146Z",
          "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboRivalCarB"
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
      "thumbnailUrl": "/aura-assets/turboRivalCarB.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "turboRivalCarB is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/turboRivalCarB.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboRivalCarB",
        "checkedAt": "2026-11-26T06:02:26.146Z",
        "sha256": "sha256-8c078de5b681d58656c50f879fd1b02c94940bf425d9fe3f0115cda87b029a55",
        "assetHash": "sha256-dc411371309e3d19808a93441c8f0996e0ee52a58b28dda09ed29ec1e0996228",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 454044,
        "colorBuckets": 27,
        "foregroundBounds": {
          "x": 178,
          "y": 137,
          "width": 373,
          "height": 319
        }
      }
    },
  },
  "turboWheel": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboWheel.d0a8c1d4.glb",
    hash: "sha256-d0a8c1d44784aa73257c7230eb61fcf1849ebc436d2f0c13400f215174073c65",
    integrity: {
      "version": 1,
      "digest": "sha256-d0a8c1d44784aa73257c7230eb61fcf1849ebc436d2f0c13400f215174073c65"
    },
    bounds: [
      0.496,
      0.72,
      0.609
    ],
    sizeBytes: 3472284,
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
        "sourcePath": "assets/idol/turboWheel.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboWheel.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:17:43.155Z",
        "evidence": [
          "assets/idol/turboWheel.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:17:43.155Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboWheel.glb",
      "outputPath": "public/aura-assets/turboWheel.d0a8c1d4.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.248,
          0,
          -0.305
        ],
        "max": [
          0.248,
          0.72,
          0.305
        ],
        "size": [
          0.496,
          0.72,
          0.609
        ],
        "center": [
          0,
          0.36,
          0
        ],
        "maxDimension": 0.72,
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
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-d0a8c1d44784aa73257c7230eb61fcf1849ebc436d2f0c13400f215174073c65",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:02:29.930Z",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboWheel",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/turboWheel.png",
          "sha256": "sha256-6c90378741218e08c6c750e3bcd0ef8a31bfd4807a03a19d6299f283216489c1",
          "assetHash": "sha256-d0a8c1d44784aa73257c7230eb61fcf1849ebc436d2f0c13400f215174073c65",
          "checkedAt": "2026-11-26T06:02:29.930Z",
          "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboWheel"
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
      "thumbnailUrl": "/aura-assets/turboWheel.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "turboWheel is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/turboWheel.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-turbo-drift-circuit-harness?asset=turboWheel",
        "checkedAt": "2026-11-26T06:02:29.930Z",
        "sha256": "sha256-6c90378741218e08c6c750e3bcd0ef8a31bfd4807a03a19d6299f283216489c1",
        "assetHash": "sha256-d0a8c1d44784aa73257c7230eb61fcf1849ebc436d2f0c13400f215174073c65",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 400856,
        "colorBuckets": 21,
        "foregroundBounds": {
          "x": 195,
          "y": 0,
          "width": 396,
          "height": 488
        }
      }
    },
  },
  "turboHeroCarCBody": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboHeroCarCBody.f647bec3.glb",
    hash: "sha256-f647bec35746a216c7cdaf0bdfa3545f921a383d75fa894bc386101d901434e3",
    integrity: {
      "version": 1,
      "digest": "sha256-f647bec35746a216c7cdaf0bdfa3545f921a383d75fa894bc386101d901434e3"
    },
    bounds: [
      3.8753,
      2.0447,
      4.2
    ],
    sizeBytes: 7355900,
    metadata: {
      "materials": [
        "Vermilion | clearcoated gloss paint",
        "Wheel | machined alloy",
        "Tyre | slick racing rubber",
        "Trim | carbon composite and suspension"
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
        "materialCount": 4,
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
        "sourcePath": "assets/idol/turboHeroCarCBody.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboHeroCarC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:07:01.703Z",
        "evidence": [
          "assets/idol/turboHeroCarC.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/idol/turboHeroCarC.materials.json",
          "material partition of parent assets/idol/turboHeroCarC.glb (sha256 63653c4d81b9716d7ca289fb4ee5e8a429c1d5aff017bc99457036c8c55851f2) → ddea808cade47344882a8aebc132dbb6500ac1a4d77549b46da69dfdc94571b0; geometry unchanged (geometryProof in .materials.json), no new generation spend",
          "assets/idol/turboHeroCarCBody.cut.json",
          "wheel-cut of turboHeroCarC.materials.glb (sha256 ddea808cade47344882a8aebc132dbb6500ac1a4d77549b46da69dfdc94571b0): rubber+alloy faces inside the 4 labelled wheel cylinders removed (tools/retired17/cut-wheels-labelled.mts); paint/trim geometry unchanged; no new generation spend"
        ],
        "checkedAt": "2026-11-25T16:07:01.703Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboHeroCarCBody.glb",
      "outputPath": "public/aura-assets/turboHeroCarCBody.f647bec3.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.9377,
          0.0288,
          -2.1
        ],
        "max": [
          1.9377,
          2.0735,
          2.1
        ],
        "size": [
          3.8753,
          2.0447,
          4.2
        ],
        "center": [
          0,
          1.0511,
          0
        ],
        "maxDimension": 4.2,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "Vermilion | clearcoated gloss paint",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Wheel | machined alloy",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Tyre | slick racing rubber",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Trim | carbon composite and suspension",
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
        "turboHeroCarC albedo atlas (source bytes)",
        "turboHeroCarC normal map (source PNG bytes)",
        "turboHeroCarC machined alloy reflectance"
      ],
      "dependencies": [],
      "quality": "ungraded",
      "role": "vehicle",
      "suitabilityReason": "Wheel-less body cut from the parent car (4 materials: paint, alloy, rubber, trim); wheels are separate per-car assets."
    },
  },
  "turboRivalCarABody": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboRivalCarABody.cdd7bebe.glb",
    hash: "sha256-cdd7bebe470978a24af7e3677c74cb93becc1bf68e1f960b8f319a546d500d60",
    integrity: {
      "version": 1,
      "digest": "sha256-cdd7bebe470978a24af7e3677c74cb93becc1bf68e1f960b8f319a546d500d60"
    },
    bounds: [
      3.3608,
      2.2553,
      4.2
    ],
    sizeBytes: 7653436,
    metadata: {
      "materials": [
        "Cobalt | clearcoated gloss paint",
        "Wheel | machined alloy",
        "Tyre | slick racing rubber",
        "Trim | carbon composite and suspension"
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
        "materialCount": 4,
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
        "sourcePath": "assets/idol/turboRivalCarABody.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboRivalCarA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:10:33.249Z",
        "evidence": [
          "assets/idol/turboRivalCarA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/idol/turboRivalCarA.materials.json",
          "material partition of parent assets/idol/turboRivalCarA.glb (sha256 462dbf57045ab0b4ab4b48fcdbad7f4da07744f464a766a21e48957e7841f079) → 32ed5b4311d423a5a8407525dfff3b5c05f37444d473f2e6964262559cc491f2; geometry unchanged (geometryProof in .materials.json), no new generation spend",
          "assets/idol/turboRivalCarABody.cut.json",
          "wheel-cut of turboRivalCarA.materials.glb (sha256 32ed5b4311d423a5a8407525dfff3b5c05f37444d473f2e6964262559cc491f2): rubber+alloy faces inside the 4 labelled wheel cylinders removed (tools/retired17/cut-wheels-labelled.mts); paint/trim geometry unchanged; no new generation spend"
        ],
        "checkedAt": "2026-11-25T16:10:33.249Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboRivalCarABody.glb",
      "outputPath": "public/aura-assets/turboRivalCarABody.cdd7bebe.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.5818,
          0.0126,
          -2.1
        ],
        "max": [
          1.779,
          2.2679,
          2.1
        ],
        "size": [
          3.3608,
          2.2553,
          4.2
        ],
        "center": [
          0.0986,
          1.1402,
          0
        ],
        "maxDimension": 4.2,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "Cobalt | clearcoated gloss paint",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Wheel | machined alloy",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Tyre | slick racing rubber",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Trim | carbon composite and suspension",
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
        "turboRivalCarA albedo atlas (source bytes)",
        "turboRivalCarA normal map (source PNG bytes)",
        "turboRivalCarA machined alloy reflectance"
      ],
      "dependencies": [],
      "quality": "ungraded",
      "role": "vehicle",
      "suitabilityReason": "Wheel-less body cut from the parent car (4 materials: paint, alloy, rubber, trim); wheels are separate per-car assets."
    },
  },
  "turboHeroCarCWheel": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboHeroCarCWheel.908f2889.glb",
    hash: "sha256-908f2889a48e38ad8e4d0d035f601bc5c2c4b21f03a2db678e3f1cdb7e3aec41",
    integrity: {
      "version": 1,
      "digest": "sha256-908f2889a48e38ad8e4d0d035f601bc5c2c4b21f03a2db678e3f1cdb7e3aec41"
    },
    bounds: [
      0.5843,
      1.2272,
      1.0584
    ],
    sizeBytes: 6674304,
    metadata: {
      "materials": [
        "Wheel | machined alloy",
        "Tyre | slick racing rubber"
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
        "sourcePath": "assets/idol/turboHeroCarCWheel.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboHeroCarC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:07:01.703Z",
        "evidence": [
          "assets/idol/turboHeroCarC.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/idol/turboHeroCarC.materials.json",
          "material partition of parent assets/idol/turboHeroCarC.glb (sha256 63653c4d81b9716d7ca289fb4ee5e8a429c1d5aff017bc99457036c8c55851f2) → ddea808cade47344882a8aebc132dbb6500ac1a4d77549b46da69dfdc94571b0; geometry unchanged (geometryProof in .materials.json), no new generation spend",
          "assets/idol/turboHeroCarCWheel.cut.json",
          "one wheel (frontLeft) cut from turboHeroCarC.materials.glb (sha256 ddea808cade47344882a8aebc132dbb6500ac1a4d77549b46da69dfdc94571b0) by tools/retired17/cut-wheels-labelled.mts: rubber+alloy faces inside its labelled cylinder, recentred at the hub, spin axis rotated to +X; no new generation spend"
        ],
        "checkedAt": "2026-11-25T16:07:01.703Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboHeroCarCWheel.glb",
      "outputPath": "public/aura-assets/turboHeroCarCWheel.908f2889.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.3132,
          -0.6151,
          -0.523
        ],
        "max": [
          0.2711,
          0.6121,
          0.5354
        ],
        "size": [
          0.5843,
          1.2272,
          1.0584
        ],
        "center": [
          -0.0211,
          -0.0015,
          0.0062
        ],
        "maxDimension": 1.2272,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "Wheel | machined alloy",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Tyre | slick racing rubber",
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
        "turboHeroCarC albedo atlas (source bytes)",
        "turboHeroCarC normal map (source PNG bytes)",
        "turboHeroCarC machined alloy reflectance"
      ],
      "dependencies": [],
      "quality": "ungraded",
      "role": "prop",
      "suitabilityReason": "Single wheel (tyre + alloy) cut from the parent car; hub at origin, spin axis +X; spun per-wheel by the route (SEPARATE_WHEELS)."
    },
  },
  "turboRivalCarAWheel": {
    type: "model",
    format: "glb",
    url: "/aura-assets/turboRivalCarAWheel.8a77f813.glb",
    hash: "sha256-8a77f813595bbaed80ce4451084bcee64e30bbbae7e67ca18cffe39be0d775b8",
    integrity: {
      "version": 1,
      "digest": "sha256-8a77f813595bbaed80ce4451084bcee64e30bbbae7e67ca18cffe39be0d775b8"
    },
    bounds: [
      0.6658,
      1.0755,
      0.9519
    ],
    sizeBytes: 6905900,
    metadata: {
      "materials": [
        "Wheel | machined alloy",
        "Tyre | slick racing rubber"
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
        "sourcePath": "assets/idol/turboRivalCarAWheel.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/turboRivalCarA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:10:33.249Z",
        "evidence": [
          "assets/idol/turboRivalCarA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.",
          "assets/idol/turboRivalCarA.materials.json",
          "material partition of parent assets/idol/turboRivalCarA.glb (sha256 462dbf57045ab0b4ab4b48fcdbad7f4da07744f464a766a21e48957e7841f079) → 32ed5b4311d423a5a8407525dfff3b5c05f37444d473f2e6964262559cc491f2; geometry unchanged (geometryProof in .materials.json), no new generation spend",
          "assets/idol/turboRivalCarAWheel.cut.json",
          "one wheel (frontLeft) cut from turboRivalCarA.materials.glb (sha256 32ed5b4311d423a5a8407525dfff3b5c05f37444d473f2e6964262559cc491f2) by tools/retired17/cut-wheels-labelled.mts: rubber+alloy faces inside its labelled cylinder, recentred at the hub, spin axis rotated to +X; no new generation spend"
        ],
        "checkedAt": "2026-11-25T16:10:33.249Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/turboRivalCarAWheel.glb",
      "outputPath": "public/aura-assets/turboRivalCarAWheel.8a77f813.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.3664,
          -0.5283,
          -0.4826
        ],
        "max": [
          0.2995,
          0.5472,
          0.4693
        ],
        "size": [
          0.6658,
          1.0755,
          0.9519
        ],
        "center": [
          -0.0334,
          0.0094,
          -0.0066
        ],
        "maxDimension": 1.0755,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "Wheel | machined alloy",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Tyre | slick racing rubber",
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
        "turboRivalCarA albedo atlas (source bytes)",
        "turboRivalCarA normal map (source PNG bytes)",
        "turboRivalCarA machined alloy reflectance"
      ],
      "dependencies": [],
      "quality": "ungraded",
      "role": "prop",
      "suitabilityReason": "Single wheel (tyre + alloy) cut from the parent car; hub at origin, spin axis +X; spun per-wheel by the route (SEPARATE_WHEELS)."
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
