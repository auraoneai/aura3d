import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "courierAmbientCitySfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierDepotShelf": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierDispatchBlipSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierEarlyBonusSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierEngineSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierHornNearSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierParcel": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierParcelDropSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierParcelPickupSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierRunnerA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierShiftClearSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierShiftFailSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierStrikeHitSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "courierVanC": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "courierAmbientCitySfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierAmbientCitySfx.995b1230.wav",
    hash: "sha256-995b1230697415d1aa56abf95135d10f27d9b778709bed34caa78f36205bb024",
    integrity: {
      "version": 1,
      "digest": "sha256-995b1230697415d1aa56abf95135d10f27d9b778709bed34caa78f36205bb024"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 176444,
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
        "sourcePath": "assets/sfx/ambientCity.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/ambientCity.wav",
      "outputPath": "public/aura-assets/courierAmbientCitySfx.995b1230.wav",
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
      "thumbnailUrl": "/aura-assets/courierAmbientCitySfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierDepotShelf": {
    type: "model",
    format: "glb",
    url: "/aura-assets/courierDepotShelf.4a94b8f8.glb",
    hash: "sha256-4a94b8f8caed4e6aad93a4765eac8fe1e1f93a78274f64718c3fccb9656ca196",
    integrity: {
      "version": 1,
      "digest": "sha256-4a94b8f8caed4e6aad93a4765eac8fe1e1f93a78274f64718c3fccb9656ca196"
    },
    bounds: [
      1.689,
      2.2,
      1.729
    ],
    sizeBytes: 3376652,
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
        "sourcePath": "assets/idol/courierDepotShelf.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/courierDepotShelf.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:28:56.528Z",
        "evidence": [
          "assets/idol/courierDepotShelf.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:28:56.528Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/courierDepotShelf.glb",
      "outputPath": "public/aura-assets/courierDepotShelf.4a94b8f8.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.845,
          0,
          -0.864
        ],
        "max": [
          0.845,
          2.2,
          0.864
        ],
        "size": [
          1.689,
          2.2,
          1.729
        ],
        "center": [
          0,
          1.1,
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
        "source": "manifest-override",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y.",
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-4a94b8f8caed4e6aad93a4765eac8fe1e1f93a78274f64718c3fccb9656ca196",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:19:01.919Z",
        "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierDepotShelf",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/courierDepotShelf.png",
          "sha256": "sha256-6180a43ba1d24b8387fa32eff5d4e3515eccb52c266fdb6eebaa9df3350bb7e5",
          "assetHash": "sha256-4a94b8f8caed4e6aad93a4765eac8fe1e1f93a78274f64718c3fccb9656ca196",
          "checkedAt": "2026-11-26T06:19:01.919Z",
          "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierDepotShelf"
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
      "thumbnailUrl": "/aura-assets/courierDepotShelf.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "courierDepotShelf is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/courierDepotShelf.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierDepotShelf",
        "checkedAt": "2026-11-26T06:19:01.919Z",
        "sha256": "sha256-6180a43ba1d24b8387fa32eff5d4e3515eccb52c266fdb6eebaa9df3350bb7e5",
        "assetHash": "sha256-4a94b8f8caed4e6aad93a4765eac8fe1e1f93a78274f64718c3fccb9656ca196",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 439874,
        "colorBuckets": 35,
        "foregroundBounds": {
          "x": 185,
          "y": 0,
          "width": 394,
          "height": 461
        }
      }
    },
  },
  "courierDispatchBlipSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierDispatchBlipSfx.8f47ba51.wav",
    hash: "sha256-8f47ba514fcbac57761264a77c2a617d4a0fafaf51afde40fe3d40ebef97c09e",
    integrity: {
      "version": 1,
      "digest": "sha256-8f47ba514fcbac57761264a77c2a617d4a0fafaf51afde40fe3d40ebef97c09e"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 24740,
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
        "sourcePath": "assets/sfx/dispatchBlip.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/dispatchBlip.wav",
      "outputPath": "public/aura-assets/courierDispatchBlipSfx.8f47ba51.wav",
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
      "thumbnailUrl": "/aura-assets/courierDispatchBlipSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierEarlyBonusSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierEarlyBonusSfx.bd2aa402.wav",
    hash: "sha256-bd2aa40241b19813225b02aa787ce5ed717ac0217ed0a83f6cdee3349e7706e6",
    integrity: {
      "version": 1,
      "digest": "sha256-bd2aa40241b19813225b02aa787ce5ed717ac0217ed0a83f6cdee3349e7706e6"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 27386,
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
        "sourcePath": "assets/sfx/earlyBonus.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/earlyBonus.wav",
      "outputPath": "public/aura-assets/courierEarlyBonusSfx.bd2aa402.wav",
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
      "thumbnailUrl": "/aura-assets/courierEarlyBonusSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierEngineSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierEngineSfx.0cc87f79.wav",
    hash: "sha256-0cc87f79f6f680bcae5f289ddc94d639a84a62626880cfcdc0c4125b18bf8fa7",
    integrity: {
      "version": 1,
      "digest": "sha256-0cc87f79f6f680bcae5f289ddc94d639a84a62626880cfcdc0c4125b18bf8fa7"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 123522,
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
        "sourcePath": "assets/sfx/engineLoop.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/engineLoop.wav",
      "outputPath": "public/aura-assets/courierEngineSfx.0cc87f79.wav",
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
      "thumbnailUrl": "/aura-assets/courierEngineSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierHornNearSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierHornNearSfx.8271dced.wav",
    hash: "sha256-8271dceda2c48f819789d53a1c83da4ff59382d67baf018397672b9c9b11f4bc",
    integrity: {
      "version": 1,
      "digest": "sha256-8271dceda2c48f819789d53a1c83da4ff59382d67baf018397672b9c9b11f4bc"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 35324,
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
        "sourcePath": "assets/sfx/hornNear.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/hornNear.wav",
      "outputPath": "public/aura-assets/courierHornNearSfx.8271dced.wav",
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
      "thumbnailUrl": "/aura-assets/courierHornNearSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierParcel": {
    type: "model",
    format: "glb",
    url: "/aura-assets/courierParcel.3675f73f.glb",
    hash: "sha256-3675f73fccdea267dc5e7103b1b4e1eefd0b3c600c4ffed2ac790ceaf3b78f86",
    integrity: {
      "version": 1,
      "digest": "sha256-3675f73fccdea267dc5e7103b1b4e1eefd0b3c600c4ffed2ac790ceaf3b78f86"
    },
    bounds: [
      0.547,
      0.55,
      0.464
    ],
    sizeBytes: 1639664,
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
        "sourcePath": "assets/idol/courierParcel.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/courierParcel.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:28:04.588Z",
        "evidence": [
          "assets/idol/courierParcel.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:28:04.588Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/courierParcel.glb",
      "outputPath": "public/aura-assets/courierParcel.3675f73f.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.273,
          0,
          -0.232
        ],
        "max": [
          0.273,
          0.55,
          0.232
        ],
        "size": [
          0.547,
          0.55,
          0.464
        ],
        "center": [
          0,
          0.275,
          0
        ],
        "maxDimension": 0.55,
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
        "assetHash": "sha256-3675f73fccdea267dc5e7103b1b4e1eefd0b3c600c4ffed2ac790ceaf3b78f86",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:19:05.301Z",
        "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierParcel",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/courierParcel.png",
          "sha256": "sha256-d6d91fd246f48abc383c7c2160ba0b7f09446eecbbf25c3736bc948935c23034",
          "assetHash": "sha256-3675f73fccdea267dc5e7103b1b4e1eefd0b3c600c4ffed2ac790ceaf3b78f86",
          "checkedAt": "2026-11-26T06:19:05.301Z",
          "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierParcel"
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
      "thumbnailUrl": "/aura-assets/courierParcel.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "courierParcel is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/courierParcel.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierParcel",
        "checkedAt": "2026-11-26T06:19:05.301Z",
        "sha256": "sha256-d6d91fd246f48abc383c7c2160ba0b7f09446eecbbf25c3736bc948935c23034",
        "assetHash": "sha256-3675f73fccdea267dc5e7103b1b4e1eefd0b3c600c4ffed2ac790ceaf3b78f86",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 439736,
        "colorBuckets": 28,
        "foregroundBounds": {
          "x": 167,
          "y": 11,
          "width": 440,
          "height": 469
        }
      }
    },
  },
  "courierParcelDropSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierParcelDropSfx.69469dfa.wav",
    hash: "sha256-69469dfaf7854a98c382abd52f7f199a4e781cb5a44ca8fe7ff7f4da768af02f",
    integrity: {
      "version": 1,
      "digest": "sha256-69469dfaf7854a98c382abd52f7f199a4e781cb5a44ca8fe7ff7f4da768af02f"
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
        "sourcePath": "assets/sfx/parcelDrop.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/parcelDrop.wav",
      "outputPath": "public/aura-assets/courierParcelDropSfx.69469dfa.wav",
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
      "thumbnailUrl": "/aura-assets/courierParcelDropSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierParcelPickupSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierParcelPickupSfx.86c6b345.wav",
    hash: "sha256-86c6b345a32b73c02f9b9304434baab1e465b75d6e2d217dd29eb8795feef740",
    integrity: {
      "version": 1,
      "digest": "sha256-86c6b345a32b73c02f9b9304434baab1e465b75d6e2d217dd29eb8795feef740"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 28268,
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
        "sourcePath": "assets/sfx/parcelPickup.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/parcelPickup.wav",
      "outputPath": "public/aura-assets/courierParcelPickupSfx.86c6b345.wav",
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
      "thumbnailUrl": "/aura-assets/courierParcelPickupSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierRunnerA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/courierRunnerA.e9b93281.glb",
    hash: "sha256-e9b93281947c1228f19049ab1972a4e9b8891d20be41c56191230a623fdd3683",
    integrity: {
      "version": 1,
      "digest": "sha256-e9b93281947c1228f19049ab1972a4e9b8891d20be41c56191230a623fdd3683"
    },
    bounds: [
      0.926,
      1,
      0.232
    ],
    sizeBytes: 5344072,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "run",
        "carry",
        "pickup",
        "dropoff"
      ],
      "animationClips": [
        "idle",
        "run",
        "carry",
        "pickup",
        "dropoff"
      ],
      "animationClipDetails": [
        {
          "name": "idle",
          "duration": 2.066666603088379,
          "channelCount": 29
        },
        {
          "name": "run",
          "duration": 1.1666666269302368,
          "channelCount": 29
        },
        {
          "name": "carry",
          "duration": 1.3666666746139526,
          "channelCount": 29
        },
        {
          "name": "pickup",
          "duration": 1.4666666984558105,
          "channelCount": 29
        },
        {
          "name": "dropoff",
          "duration": 1.7666666507720947,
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
            "duration": 2.066666603088379,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 1,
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
            "index": 2,
            "name": "carry",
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
            "index": 3,
            "name": "pickup",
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
            "index": 4,
            "name": "dropoff",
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
        "sourcePath": "assets/motion/courierRunnerA.animated.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. HY-Motion clips generated with fal-ai/hunyuan-motion. Provenance: assets/idol/courierRunnerA.idol.json and .aura3d/fal/motion/courier-rush/.",
        "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:22:14.486Z",
        "evidence": [
          "assets/idol/courierRunnerA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:22:14.486Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/motion/courierRunnerA.animated.glb",
      "outputPath": "public/aura-assets/courierRunnerA.e9b93281.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.463,
          0,
          -0.116
        ],
        "max": [
          0.463,
          1,
          0.116
        ],
        "size": [
          0.926,
          1,
          0.232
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
        "source": "manifest-override",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y.",
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-e9b93281947c1228f19049ab1972a4e9b8891d20be41c56191230a623fdd3683",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:19:09.118Z",
        "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierRunnerA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/courierRunnerA.png",
          "sha256": "sha256-d57212bf7911fb09e99c3dda8aa5e659f98cb923b3a9a564de73c3fef80f7e29",
          "assetHash": "sha256-e9b93281947c1228f19049ab1972a4e9b8891d20be41c56191230a623fdd3683",
          "checkedAt": "2026-11-26T06:19:09.118Z",
          "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierRunnerA"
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
      "thumbnailUrl": "/aura-assets/courierRunnerA.thumb.png",
      "quality": "candidate",
      "role": "character",
      "suitabilityReason": "courierRunnerA is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/courierRunnerA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierRunnerA",
        "checkedAt": "2026-11-26T06:19:09.118Z",
        "sha256": "sha256-d57212bf7911fb09e99c3dda8aa5e659f98cb923b3a9a564de73c3fef80f7e29",
        "assetHash": "sha256-e9b93281947c1228f19049ab1972a4e9b8891d20be41c56191230a623fdd3683",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 468080,
        "colorBuckets": 32,
        "foregroundBounds": {
          "x": 204,
          "y": 0,
          "width": 424,
          "height": 437
        }
      }
    },
  },
  "courierShiftClearSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierShiftClearSfx.d6d76276.wav",
    hash: "sha256-d6d76276eefcda93c2fe15852f5722f1b5e82223061c19cce0f1c306d46128dc",
    integrity: {
      "version": 1,
      "digest": "sha256-d6d76276eefcda93c2fe15852f5722f1b5e82223061c19cce0f1c306d46128dc"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 77660,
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
        "sourcePath": "assets/sfx/shiftClear.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/shiftClear.wav",
      "outputPath": "public/aura-assets/courierShiftClearSfx.d6d76276.wav",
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
      "thumbnailUrl": "/aura-assets/courierShiftClearSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierShiftFailSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierShiftFailSfx.b9378836.wav",
    hash: "sha256-b93788363910dd46585c68280e825e0e78fb0a0ed8723c3f861878ca9827ce1b",
    integrity: {
      "version": 1,
      "digest": "sha256-b93788363910dd46585c68280e825e0e78fb0a0ed8723c3f861878ca9827ce1b"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 86480,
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
        "sourcePath": "assets/sfx/shiftFail.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/shiftFail.wav",
      "outputPath": "public/aura-assets/courierShiftFailSfx.b9378836.wav",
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
      "thumbnailUrl": "/aura-assets/courierShiftFailSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierStrikeHitSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/courierStrikeHitSfx.c75e32f0.wav",
    hash: "sha256-c75e32f00e819d03e3c251128a6e8e88e3e3492db6f12e7f453c8a4be182fd4a",
    integrity: {
      "version": 1,
      "digest": "sha256-c75e32f00e819d03e3c251128a6e8e88e3e3492db6f12e7f453c8a4be182fd4a"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 33560,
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
        "sourcePath": "assets/sfx/strikeHit.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-courier-rush/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "retrievedAt": "2026-08-24T00:00:00.000Z",
        "checkedAt": "2026-08-24T00:00:00.000Z",
        "evidence": [
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ]
      },
      "sourcePath": "assets/sfx/strikeHit.wav",
      "outputPath": "public/aura-assets/courierStrikeHitSfx.c75e32f0.wav",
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
      "thumbnailUrl": "/aura-assets/courierStrikeHitSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Original synthesized Courier Rush audio cue generated deterministically in-repo."
    },
  },
  "courierVanC": {
    type: "model",
    format: "glb",
    url: "/aura-assets/courierVanC.87a38ebd.glb",
    hash: "sha256-87a38ebdff14fcbd3a86b93e7dfb803b6e8f761303c87c3f12e4b9779c652a27",
    integrity: {
      "version": 1,
      "digest": "sha256-87a38ebdff14fcbd3a86b93e7dfb803b6e8f761303c87c3f12e4b9779c652a27"
    },
    bounds: [
      3.222,
      3.731,
      4.1
    ],
    sizeBytes: 5479268,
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
        "sourcePath": "assets/idol/courierVanC.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/courierVanC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:10:32.079Z",
        "evidence": [
          "assets/idol/courierVanC.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:10:32.079Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/courierVanC.glb",
      "outputPath": "public/aura-assets/courierVanC.87a38ebd.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.611,
          0,
          -2.05
        ],
        "max": [
          1.611,
          3.731,
          2.05
        ],
        "size": [
          3.222,
          3.731,
          4.1
        ],
        "center": [
          0,
          1.866,
          0
        ],
        "maxDimension": 4.1,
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
        "assetHash": "sha256-87a38ebdff14fcbd3a86b93e7dfb803b6e8f761303c87c3f12e4b9779c652a27",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:19:25.828Z",
        "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierVanC",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/courierVanC.png",
          "sha256": "sha256-fc8991e2b7e4a236023acd0005db9907539e1f05f882870ea9ab44c33f63431a",
          "assetHash": "sha256-87a38ebdff14fcbd3a86b93e7dfb803b6e8f761303c87c3f12e4b9779c652a27",
          "checkedAt": "2026-11-26T06:19:25.828Z",
          "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierVanC"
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
      "thumbnailUrl": "/aura-assets/courierVanC.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "courierVanC is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/courierVanC.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-courier-rush-harness?asset=courierVanC",
        "checkedAt": "2026-11-26T06:19:25.828Z",
        "sha256": "sha256-fc8991e2b7e4a236023acd0005db9907539e1f05f882870ea9ab44c33f63431a",
        "assetHash": "sha256-87a38ebdff14fcbd3a86b93e7dfb803b6e8f761303c87c3f12e4b9779c652a27",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 416262,
        "colorBuckets": 39,
        "foregroundBounds": {
          "x": 176,
          "y": 31,
          "width": 434,
          "height": 444
        }
      }
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
