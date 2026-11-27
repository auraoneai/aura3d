import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "neonAmbientHumSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonBarricadeProp": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonBurstSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonComboBreakSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonDashSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonDeathStingSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonDroneDieSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonDroneHitSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonGrazeSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonPickupSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonPlayerHurtSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonPulseFireSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonWaveClearSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "neonWaveStartSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "swarmArenaPylon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "swarmBurstPickup": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "swarmEnemyBulwark": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "swarmEnemyNeedle": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "swarmEnemySplitter": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "swarmHeroDroneA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "swarmHeroDroneB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "swarmHeroDroneC": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "neonAmbientHumSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonAmbientHumSfx.47e7df8e.wav",
    hash: "sha256-47e7df8ed1cd192946de34df99aa0c2b5fc9ba27847824c449aea2c12fbf3bcf",
    integrity: {
      "version": 1,
      "digest": "sha256-47e7df8ed1cd192946de34df99aa0c2b5fc9ba27847824c449aea2c12fbf3bcf"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 317564,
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
        "sourcePath": "assets/sfx/neonAmbientHumSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonAmbientHumSfx.wav",
      "outputPath": "public/aura-assets/neonAmbientHumSfx.47e7df8e.wav",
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
      "thumbnailUrl": "/aura-assets/neonAmbientHumSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Looped abstract city ambience."
    },
  },
  "neonBarricadeProp": {
    type: "model",
    format: "glb",
    url: "/aura-assets/neonBarricadeProp.81e5f972.glb",
    hash: "sha256-81e5f972fb3d6b6a0c33f30e1eb57f22bd3bcdd4f77f696ccd7b96b24cfa846b",
    integrity: {
      "version": 1,
      "digest": "sha256-81e5f972fb3d6b6a0c33f30e1eb57f22bd3bcdd4f77f696ccd7b96b24cfa846b"
    },
    bounds: [
      1.26,
      2,
      1.616
    ],
    sizeBytes: 2644936,
    metadata: {
      "materials": [
        "lambert1"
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
        "meshCount": 1,
        "materialCount": 1,
        "textureCount": 4,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "Sketchfab_model"
        ],
        "maxDepth": 4,
        "messages": [
          "Detected 4 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/models/neonBarricadeProp.glb",
        "sourcePage": "https://sketchfab.com/3d-models/barricade-03ebcc6f5320400394f781a47388751b",
        "downloadUrl": "https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-127/03ebcc6f5320400394f781a47388751b.glb",
        "license": "CC-BY-4.0",
        "licenseName": "Creative Commons Attribution 4.0 International",
        "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
        "author": "Kyle Burton",
        "retrievedAt": "2026-08-21T23:01:50.009Z",
        "checkedAt": "2026-08-21T23:01:50.009Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/models/neonBarricadeProp.glb",
      "outputPath": "public/aura-assets/neonBarricadeProp.81e5f972.glb",
      "license": "CC-BY-4.0",
      "author": "Kyle Burton",
      "boundsMetadata": {
        "min": [
          -0.63,
          -1,
          -0.808
        ],
        "max": [
          0.63,
          1,
          0.808
        ],
        "size": [
          1.26,
          2,
          1.616
        ],
        "center": [
          0,
          0,
          0
        ],
        "maxDimension": 2,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "lambert1",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "manifest-override",
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-81e5f972fb3d6b6a0c33f30e1eb57f22bd3bcdd4f77f696ccd7b96b24cfa846b",
        "generatedBy": "tests/browser/showcase-release-asset-probes.spec.ts root createAuraApp release probe",
        "checkedAt": "2026-08-23T18:56:15.562Z",
        "route": "tests/browser/showcase-release-asset-probe-harness?asset=neonBarricadeProp",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/neonBarricadeProp.png",
          "sha256": "sha256-56a57360cca9208d8c46f3054f670b02d531e8153b1e519e1a641b14c89ecedd",
          "assetHash": "sha256-81e5f972fb3d6b6a0c33f30e1eb57f22bd3bcdd4f77f696ccd7b96b24cfa846b",
          "checkedAt": "2026-08-23T18:56:15.562Z",
          "route": "tests/browser/showcase-release-asset-probe-harness?asset=neonBarricadeProp"
        },
        "messages": [
          "The current hash-bound root production-runtime probe proves a readable prop view. No character, vehicle, or weapon forward-axis claim is made, and final route review remains independent."
        ]
      },
      "nodeNames": [
        "Sketchfab_model",
        "Collada visual scene group",
        "polySurface6",
        "defaultMaterial"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2",
        "image-3"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/neonBarricadeProp.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "neonBarricadeProp is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/neonBarricadeProp.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine showcase release asset probe",
        "route": "tests/browser/showcase-release-asset-probe-harness?asset=neonBarricadeProp",
        "width": 752,
        "height": 600,
        "checkedAt": "2026-08-23T18:56:15.562Z",
        "sha256": "sha256-56a57360cca9208d8c46f3054f670b02d531e8153b1e519e1a641b14c89ecedd",
        "assetHash": "sha256-81e5f972fb3d6b6a0c33f30e1eb57f22bd3bcdd4f77f696ccd7b96b24cfa846b",
        "nonBlankPixels": 451200,
        "colorBuckets": 98,
        "foregroundBounds": {
          "x": 240,
          "y": 157,
          "width": 253,
          "height": 406
        }
      }
    },
  },
  "neonBurstSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonBurstSfx.73688264.wav",
    hash: "sha256-73688264b83094638127d0a21fd827044afea541b0e91e9c14ce6fe4ea22cda2",
    integrity: {
      "version": 1,
      "digest": "sha256-73688264b83094638127d0a21fd827044afea541b0e91e9c14ce6fe4ea22cda2"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 59138,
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
        "sourcePath": "assets/sfx/neonBurstSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonBurstSfx.wav",
      "outputPath": "public/aura-assets/neonBurstSfx.73688264.wav",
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
      "thumbnailUrl": "/aura-assets/neonBurstSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Charged radial-burst cue."
    },
  },
  "neonComboBreakSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonComboBreakSfx.a3f9dec2.wav",
    hash: "sha256-a3f9dec24e06d6cab975f984714155268bc66f7d079f8f3b5069af18e693bc26",
    integrity: {
      "version": 1,
      "digest": "sha256-a3f9dec24e06d6cab975f984714155268bc66f7d079f8f3b5069af18e693bc26"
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
        "sourcePath": "assets/sfx/neonComboBreakSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonComboBreakSfx.wav",
      "outputPath": "public/aura-assets/neonComboBreakSfx.a3f9dec2.wav",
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
      "thumbnailUrl": "/aura-assets/neonComboBreakSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Combo-break cue."
    },
  },
  "neonDashSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonDashSfx.6ecbe0b7.wav",
    hash: "sha256-6ecbe0b7b763a99b83c5d608fcee868fc3bd340e72a30a38cbd6af08a4ea29a3",
    integrity: {
      "version": 1,
      "digest": "sha256-6ecbe0b7b763a99b83c5d608fcee868fc3bd340e72a30a38cbd6af08a4ea29a3"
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
        "sourcePath": "assets/sfx/neonDashSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonDashSfx.wav",
      "outputPath": "public/aura-assets/neonDashSfx.6ecbe0b7.wav",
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
      "thumbnailUrl": "/aura-assets/neonDashSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Dash cue."
    },
  },
  "neonDeathStingSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonDeathStingSfx.aafc5e30.wav",
    hash: "sha256-aafc5e30ab6428d0972e276d31ec9011c720770b72724783f2bc5b3dfbc9efd1",
    integrity: {
      "version": 1,
      "digest": "sha256-aafc5e30ab6428d0972e276d31ec9011c720770b72724783f2bc5b3dfbc9efd1"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 83834,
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
        "sourcePath": "assets/sfx/neonDeathStingSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonDeathStingSfx.wav",
      "outputPath": "public/aura-assets/neonDeathStingSfx.aafc5e30.wav",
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
      "thumbnailUrl": "/aura-assets/neonDeathStingSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Failure cue."
    },
  },
  "neonDroneDieSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonDroneDieSfx.36f67fa9.wav",
    hash: "sha256-36f67fa962e4e8626c2a281dc621401f125ab55a0ab834ae3401c7a5354b323e",
    integrity: {
      "version": 1,
      "digest": "sha256-36f67fa962e4e8626c2a281dc621401f125ab55a0ab834ae3401c7a5354b323e"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 32678,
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
        "sourcePath": "assets/sfx/neonDroneDieSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonDroneDieSfx.wav",
      "outputPath": "public/aura-assets/neonDroneDieSfx.36f67fa9.wav",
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
      "thumbnailUrl": "/aura-assets/neonDroneDieSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Drone-destruction cue."
    },
  },
  "neonDroneHitSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonDroneHitSfx.c8c7062b.wav",
    hash: "sha256-c8c7062b9e478b6c83e3623bec3e6247f347d0521991e07a0ae70dede5dc9d10",
    integrity: {
      "version": 1,
      "digest": "sha256-c8c7062b9e478b6c83e3623bec3e6247f347d0521991e07a0ae70dede5dc9d10"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 13274,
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
        "sourcePath": "assets/sfx/neonDroneHitSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonDroneHitSfx.wav",
      "outputPath": "public/aura-assets/neonDroneHitSfx.c8c7062b.wav",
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
      "thumbnailUrl": "/aura-assets/neonDroneHitSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Drone-hit tick."
    },
  },
  "neonGrazeSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonGrazeSfx.61165978.wav",
    hash: "sha256-61165978deae695e41eced6d4b25fb6df188c000cfed6ab9e24704b1715e0421",
    integrity: {
      "version": 1,
      "digest": "sha256-61165978deae695e41eced6d4b25fb6df188c000cfed6ab9e24704b1715e0421"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 16802,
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
        "sourcePath": "assets/sfx/neonGrazeSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonGrazeSfx.wav",
      "outputPath": "public/aura-assets/neonGrazeSfx.61165978.wav",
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
      "thumbnailUrl": "/aura-assets/neonGrazeSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Near-miss cue."
    },
  },
  "neonPickupSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonPickupSfx.29768e13.wav",
    hash: "sha256-29768e13ff6b885fe5c5369f4c75e4de18b3faab435275facaa0c8c3e58b26b8",
    integrity: {
      "version": 1,
      "digest": "sha256-29768e13ff6b885fe5c5369f4c75e4de18b3faab435275facaa0c8c3e58b26b8"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 32678,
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
        "sourcePath": "assets/sfx/neonPickupSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonPickupSfx.wav",
      "outputPath": "public/aura-assets/neonPickupSfx.29768e13.wav",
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
      "thumbnailUrl": "/aura-assets/neonPickupSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Upgrade collection cue."
    },
  },
  "neonPlayerHurtSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonPlayerHurtSfx.82be1a45.wav",
    hash: "sha256-82be1a45f712d5fa55b1ffe977afd6cb1b16411d80a0bf27da42d2b33c0b52ea",
    integrity: {
      "version": 1,
      "digest": "sha256-82be1a45f712d5fa55b1ffe977afd6cb1b16411d80a0bf27da42d2b33c0b52ea"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 29150,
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
        "sourcePath": "assets/sfx/neonPlayerHurtSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonPlayerHurtSfx.wav",
      "outputPath": "public/aura-assets/neonPlayerHurtSfx.82be1a45.wav",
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
      "thumbnailUrl": "/aura-assets/neonPlayerHurtSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Courier damage cue."
    },
  },
  "neonPulseFireSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonPulseFireSfx.a6d6a27d.wav",
    hash: "sha256-a6d6a27d10c2e277301aa46c04d747cee24efa0ab32715d0fc0fddcf4e5e694b",
    integrity: {
      "version": 1,
      "digest": "sha256-a6d6a27d10c2e277301aa46c04d747cee24efa0ab32715d0fc0fddcf4e5e694b"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 18566,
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
        "sourcePath": "assets/sfx/neonPulseFireSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonPulseFireSfx.wav",
      "outputPath": "public/aura-assets/neonPulseFireSfx.a6d6a27d.wav",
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
      "thumbnailUrl": "/aura-assets/neonPulseFireSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Directional pulse cue."
    },
  },
  "neonWaveClearSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonWaveClearSfx.e5b9140a.wav",
    hash: "sha256-e5b9140a9815ae564fd3eb9ceb3224565ba3734313225ee776f87113fc454fbf",
    integrity: {
      "version": 1,
      "digest": "sha256-e5b9140a9815ae564fd3eb9ceb3224565ba3734313225ee776f87113fc454fbf"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 59138,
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
        "sourcePath": "assets/sfx/neonWaveClearSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonWaveClearSfx.wav",
      "outputPath": "public/aura-assets/neonWaveClearSfx.e5b9140a.wav",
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
      "thumbnailUrl": "/aura-assets/neonWaveClearSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Wave-clear cue."
    },
  },
  "neonWaveStartSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/neonWaveStartSfx.5cb715d6.wav",
    hash: "sha256-5cb715d680b1f627d3594bee45570c7ab1844f7c56711a0b6b83febae029b04c",
    integrity: {
      "version": 1,
      "digest": "sha256-5cb715d680b1f627d3594bee45570c7ab1844f7c56711a0b6b83febae029b04c"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 36206,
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
        "sourcePath": "assets/sfx/neonWaveStartSfx.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D synthesis",
        "sourceFamily": "aura3d-original",
        "attribution": "Aura3D synthesis — original CC0 Neon Swarm audio",
        "retrievedAt": "2026-08-23T18:40:00Z",
        "evidence": [
          "Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.",
          "local-only synthesized audio: deterministically authored in this repository; the checked-in synthesis script and audio metadata are the durable acquisition record."
        ],
        "checkedAt": "2026-08-23T18:40:00Z"
      },
      "sourcePath": "assets/sfx/neonWaveStartSfx.wav",
      "outputPath": "public/aura-assets/neonWaveStartSfx.5cb715d6.wav",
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
      "thumbnailUrl": "/aura-assets/neonWaveStartSfx.thumb.svg",
      "quality": "candidate",
      "role": "unknown",
      "suitabilityReason": "Wave-start warning."
    },
  },
  "swarmArenaPylon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/swarmArenaPylon.9b1d9b09.glb",
    hash: "sha256-9b1d9b09ca16a46831f57895fd4fab31e7c5510a6d3d64654f32b51590f2fe23",
    integrity: {
      "version": 1,
      "digest": "sha256-9b1d9b09ca16a46831f57895fd4fab31e7c5510a6d3d64654f32b51590f2fe23"
    },
    bounds: [
      0.998,
      1.6,
      1.052
    ],
    sizeBytes: 3801152,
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
        "sourcePath": "assets/idol/swarmArenaPylon.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/swarmArenaPylon.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/swarmArenaPylon.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/swarmArenaPylon.glb",
      "outputPath": "public/aura-assets/swarmArenaPylon.9b1d9b09.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.499,
          0,
          -0.526
        ],
        "max": [
          0.499,
          1.6,
          0.526
        ],
        "size": [
          0.998,
          1.6,
          1.052
        ],
        "center": [
          0,
          0.8,
          0
        ],
        "maxDimension": 1.6,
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
        "assetHash": "sha256-9b1d9b09ca16a46831f57895fd4fab31e7c5510a6d3d64654f32b51590f2fe23",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:17:15.429Z",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmArenaPylon",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/swarmArenaPylon.png",
          "sha256": "sha256-3ea69d01c3d7460c5a7a9e2a3de6d52ee03e90b38c62d6e132ec8b01949d855e",
          "assetHash": "sha256-9b1d9b09ca16a46831f57895fd4fab31e7c5510a6d3d64654f32b51590f2fe23",
          "checkedAt": "2026-11-26T06:17:15.429Z",
          "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmArenaPylon"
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
      "thumbnailUrl": "/aura-assets/swarmArenaPylon.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "swarmArenaPylon is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/swarmArenaPylon.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmArenaPylon",
        "checkedAt": "2026-11-26T06:17:15.429Z",
        "sha256": "sha256-3ea69d01c3d7460c5a7a9e2a3de6d52ee03e90b38c62d6e132ec8b01949d855e",
        "assetHash": "sha256-9b1d9b09ca16a46831f57895fd4fab31e7c5510a6d3d64654f32b51590f2fe23",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 405024,
        "colorBuckets": 34,
        "foregroundBounds": {
          "x": 259,
          "y": 0,
          "width": 305,
          "height": 500
        }
      }
    },
  },
  "swarmBurstPickup": {
    type: "model",
    format: "glb",
    url: "/aura-assets/swarmBurstPickup.2edc2ecd.glb",
    hash: "sha256-2edc2ecdf7a21f8b378e3e32554485a3561654e76f7bd88872e8dc7f01a6b094",
    integrity: {
      "version": 1,
      "digest": "sha256-2edc2ecdf7a21f8b378e3e32554485a3561654e76f7bd88872e8dc7f01a6b094"
    },
    bounds: [
      0.377,
      0.45,
      0.436
    ],
    sizeBytes: 3663956,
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
        "sourcePath": "assets/idol/swarmBurstPickup.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/swarmBurstPickup.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/swarmBurstPickup.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/swarmBurstPickup.glb",
      "outputPath": "public/aura-assets/swarmBurstPickup.2edc2ecd.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.188,
          0,
          -0.218
        ],
        "max": [
          0.188,
          0.45,
          0.218
        ],
        "size": [
          0.377,
          0.45,
          0.436
        ],
        "center": [
          0,
          0.225,
          0
        ],
        "maxDimension": 0.45,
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
        "assetHash": "sha256-2edc2ecdf7a21f8b378e3e32554485a3561654e76f7bd88872e8dc7f01a6b094",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:17:18.304Z",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmBurstPickup",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/swarmBurstPickup.png",
          "sha256": "sha256-61c3cf58fffb731701c5156b68f4474be58654869a7431fcfbba66c13090a696",
          "assetHash": "sha256-2edc2ecdf7a21f8b378e3e32554485a3561654e76f7bd88872e8dc7f01a6b094",
          "checkedAt": "2026-11-26T06:17:18.304Z",
          "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmBurstPickup"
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
      "thumbnailUrl": "/aura-assets/swarmBurstPickup.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "swarmBurstPickup is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/swarmBurstPickup.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmBurstPickup",
        "checkedAt": "2026-11-26T06:17:18.304Z",
        "sha256": "sha256-61c3cf58fffb731701c5156b68f4474be58654869a7431fcfbba66c13090a696",
        "assetHash": "sha256-2edc2ecdf7a21f8b378e3e32554485a3561654e76f7bd88872e8dc7f01a6b094",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 461105,
        "colorBuckets": 39,
        "foregroundBounds": {
          "x": 218,
          "y": 5,
          "width": 362,
          "height": 420
        }
      }
    },
  },
  "swarmEnemyBulwark": {
    type: "model",
    format: "glb",
    url: "/aura-assets/swarmEnemyBulwark.e7d30427.glb",
    hash: "sha256-e7d3042768e6ac0d29ec5e1ef48e63264133350e217dba877500202e3d1c8d76",
    integrity: {
      "version": 1,
      "digest": "sha256-e7d3042768e6ac0d29ec5e1ef48e63264133350e217dba877500202e3d1c8d76"
    },
    bounds: [
      1,
      0.822,
      0.995
    ],
    sizeBytes: 4916448,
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
        "sourcePath": "assets/idol/swarmEnemyBulwark.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/swarmEnemyBulwark.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/swarmEnemyBulwark.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/swarmEnemyBulwark.glb",
      "outputPath": "public/aura-assets/swarmEnemyBulwark.e7d30427.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.5,
          0,
          -0.498
        ],
        "max": [
          0.5,
          0.822,
          0.498
        ],
        "size": [
          1,
          0.822,
          0.995
        ],
        "center": [
          0,
          0.411,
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
        "assetHash": "sha256-e7d3042768e6ac0d29ec5e1ef48e63264133350e217dba877500202e3d1c8d76",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:17:22.548Z",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmEnemyBulwark",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/swarmEnemyBulwark.png",
          "sha256": "sha256-7a2ee0de92bf1e2d16f4297951764b7762633a72695bb51d6fe63a8650fc4282",
          "assetHash": "sha256-e7d3042768e6ac0d29ec5e1ef48e63264133350e217dba877500202e3d1c8d76",
          "checkedAt": "2026-11-26T06:17:22.548Z",
          "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmEnemyBulwark"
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
      "thumbnailUrl": "/aura-assets/swarmEnemyBulwark.thumb.png",
      "quality": "candidate",
      "role": "enemy",
      "suitabilityReason": "swarmEnemyBulwark is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/swarmEnemyBulwark.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmEnemyBulwark",
        "checkedAt": "2026-11-26T06:17:22.548Z",
        "sha256": "sha256-7a2ee0de92bf1e2d16f4297951764b7762633a72695bb51d6fe63a8650fc4282",
        "assetHash": "sha256-e7d3042768e6ac0d29ec5e1ef48e63264133350e217dba877500202e3d1c8d76",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 457679,
        "colorBuckets": 62,
        "foregroundBounds": {
          "x": 136,
          "y": 63,
          "width": 508,
          "height": 430
        }
      }
    },
  },
  "swarmEnemyNeedle": {
    type: "model",
    format: "glb",
    url: "/aura-assets/swarmEnemyNeedle.dab54ab1.glb",
    hash: "sha256-dab54ab1178131cd8d0c631dc3eb2622c5adee60678d93328dd1840341ec330c",
    integrity: {
      "version": 1,
      "digest": "sha256-dab54ab1178131cd8d0c631dc3eb2622c5adee60678d93328dd1840341ec330c"
    },
    bounds: [
      0.72,
      0.225,
      0.568
    ],
    sizeBytes: 3641208,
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
        "sourcePath": "assets/idol/swarmEnemyNeedle.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/swarmEnemyNeedle.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/swarmEnemyNeedle.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/swarmEnemyNeedle.glb",
      "outputPath": "public/aura-assets/swarmEnemyNeedle.dab54ab1.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.36,
          0,
          -0.284
        ],
        "max": [
          0.36,
          0.225,
          0.284
        ],
        "size": [
          0.72,
          0.225,
          0.568
        ],
        "center": [
          0,
          0.112,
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
        "assetHash": "sha256-dab54ab1178131cd8d0c631dc3eb2622c5adee60678d93328dd1840341ec330c",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:17:25.738Z",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmEnemyNeedle",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/swarmEnemyNeedle.png",
          "sha256": "sha256-36e18d2b8ac81ea71a9dcb460d31ef1b6f9cbf3264003b0290a3f77c667173b2",
          "assetHash": "sha256-dab54ab1178131cd8d0c631dc3eb2622c5adee60678d93328dd1840341ec330c",
          "checkedAt": "2026-11-26T06:17:25.738Z",
          "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmEnemyNeedle"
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
      "thumbnailUrl": "/aura-assets/swarmEnemyNeedle.thumb.png",
      "quality": "candidate",
      "role": "enemy",
      "suitabilityReason": "swarmEnemyNeedle is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/swarmEnemyNeedle.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmEnemyNeedle",
        "checkedAt": "2026-11-26T06:17:25.738Z",
        "sha256": "sha256-36e18d2b8ac81ea71a9dcb460d31ef1b6f9cbf3264003b0290a3f77c667173b2",
        "assetHash": "sha256-dab54ab1178131cd8d0c631dc3eb2622c5adee60678d93328dd1840341ec330c",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 474583,
        "colorBuckets": 40,
        "foregroundBounds": {
          "x": 89,
          "y": 187,
          "width": 577,
          "height": 181
        }
      }
    },
  },
  "swarmEnemySplitter": {
    type: "model",
    format: "glb",
    url: "/aura-assets/swarmEnemySplitter.af1bca06.glb",
    hash: "sha256-af1bca0698297cc988febe00e1f61f6388f9a6b16354a6b1c857d547c794c182",
    integrity: {
      "version": 1,
      "digest": "sha256-af1bca0698297cc988febe00e1f61f6388f9a6b16354a6b1c857d547c794c182"
    },
    bounds: [
      0.754,
      0.35,
      0.82
    ],
    sizeBytes: 5199772,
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
        "sourcePath": "assets/idol/swarmEnemySplitter.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/swarmEnemySplitter.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/swarmEnemySplitter.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/swarmEnemySplitter.glb",
      "outputPath": "public/aura-assets/swarmEnemySplitter.af1bca06.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.377,
          0,
          -0.41
        ],
        "max": [
          0.377,
          0.35,
          0.41
        ],
        "size": [
          0.754,
          0.35,
          0.82
        ],
        "center": [
          0,
          0.175,
          0
        ],
        "maxDimension": 0.82,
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
        "assetHash": "sha256-af1bca0698297cc988febe00e1f61f6388f9a6b16354a6b1c857d547c794c182",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:17:31.166Z",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmEnemySplitter",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/swarmEnemySplitter.png",
          "sha256": "sha256-2a25d043163d15b98b1cf7ba05ce16a5480ffff455084048d2458636541c18ce",
          "assetHash": "sha256-af1bca0698297cc988febe00e1f61f6388f9a6b16354a6b1c857d547c794c182",
          "checkedAt": "2026-11-26T06:17:31.166Z",
          "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmEnemySplitter"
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
      "thumbnailUrl": "/aura-assets/swarmEnemySplitter.thumb.png",
      "quality": "candidate",
      "role": "enemy",
      "suitabilityReason": "swarmEnemySplitter is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/swarmEnemySplitter.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmEnemySplitter",
        "checkedAt": "2026-11-26T06:17:31.166Z",
        "sha256": "sha256-2a25d043163d15b98b1cf7ba05ce16a5480ffff455084048d2458636541c18ce",
        "assetHash": "sha256-af1bca0698297cc988febe00e1f61f6388f9a6b16354a6b1c857d547c794c182",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 458200,
        "colorBuckets": 46,
        "foregroundBounds": {
          "x": 225,
          "y": 152,
          "width": 433,
          "height": 297
        }
      }
    },
  },
  "swarmHeroDroneA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/swarmHeroDroneA.e1e577e5.glb",
    hash: "sha256-e1e577e59738d4e33c1b74d1e86f3f6845c9261e89f0dcdd68b8d57c7d06fc1e",
    integrity: {
      "version": 1,
      "digest": "sha256-e1e577e59738d4e33c1b74d1e86f3f6845c9261e89f0dcdd68b8d57c7d06fc1e"
    },
    bounds: [
      1.05,
      0.826,
      0.962
    ],
    sizeBytes: 4414300,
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
        "sourcePath": "assets/idol/swarmHeroDroneA.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/swarmHeroDroneA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/swarmHeroDroneA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/swarmHeroDroneA.glb",
      "outputPath": "public/aura-assets/swarmHeroDroneA.e1e577e5.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.525,
          0,
          -0.481
        ],
        "max": [
          0.525,
          0.826,
          0.481
        ],
        "size": [
          1.05,
          0.826,
          0.962
        ],
        "center": [
          0,
          0.413,
          0
        ],
        "maxDimension": 1.05,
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
        "assetHash": "sha256-e1e577e59738d4e33c1b74d1e86f3f6845c9261e89f0dcdd68b8d57c7d06fc1e",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:17:35.704Z",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmHeroDroneA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/swarmHeroDroneA.png",
          "sha256": "sha256-d384ddbc16332850ba086a3755c207524fd8811ec1735c5ec7c1c53e193d4dd9",
          "assetHash": "sha256-e1e577e59738d4e33c1b74d1e86f3f6845c9261e89f0dcdd68b8d57c7d06fc1e",
          "checkedAt": "2026-11-26T06:17:35.704Z",
          "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmHeroDroneA"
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
      "thumbnailUrl": "/aura-assets/swarmHeroDroneA.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "swarmHeroDroneA is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/swarmHeroDroneA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmHeroDroneA",
        "checkedAt": "2026-11-26T06:17:35.704Z",
        "sha256": "sha256-d384ddbc16332850ba086a3755c207524fd8811ec1735c5ec7c1c53e193d4dd9",
        "assetHash": "sha256-e1e577e59738d4e33c1b74d1e86f3f6845c9261e89f0dcdd68b8d57c7d06fc1e",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 454621,
        "colorBuckets": 51,
        "foregroundBounds": {
          "x": 120,
          "y": 63,
          "width": 520,
          "height": 363
        }
      }
    },
  },
  "swarmHeroDroneB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/swarmHeroDroneB.df6ea2f6.glb",
    hash: "sha256-df6ea2f64d12313ffffbae554af8f50f5fc63ee9d79d0decbf7af780df6fb0ff",
    integrity: {
      "version": 1,
      "digest": "sha256-df6ea2f64d12313ffffbae554af8f50f5fc63ee9d79d0decbf7af780df6fb0ff"
    },
    bounds: [
      1.05,
      0.722,
      1.012
    ],
    sizeBytes: 4069512,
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
        "sourcePath": "assets/idol/swarmHeroDroneB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/swarmHeroDroneB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/swarmHeroDroneB.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/swarmHeroDroneB.glb",
      "outputPath": "public/aura-assets/swarmHeroDroneB.df6ea2f6.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.525,
          0,
          -0.506
        ],
        "max": [
          0.525,
          0.722,
          0.506
        ],
        "size": [
          1.05,
          0.722,
          1.012
        ],
        "center": [
          0,
          0.361,
          0
        ],
        "maxDimension": 1.05,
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
        "assetHash": "sha256-df6ea2f64d12313ffffbae554af8f50f5fc63ee9d79d0decbf7af780df6fb0ff",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:17:39.714Z",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmHeroDroneB",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/swarmHeroDroneB.png",
          "sha256": "sha256-7c94014f9263a456ca76a7bafc85d0cfc7d4f7500a7638949c752fd8590c1524",
          "assetHash": "sha256-df6ea2f64d12313ffffbae554af8f50f5fc63ee9d79d0decbf7af780df6fb0ff",
          "checkedAt": "2026-11-26T06:17:39.714Z",
          "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmHeroDroneB"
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
      "thumbnailUrl": "/aura-assets/swarmHeroDroneB.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "swarmHeroDroneB is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/swarmHeroDroneB.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmHeroDroneB",
        "checkedAt": "2026-11-26T06:17:39.714Z",
        "sha256": "sha256-7c94014f9263a456ca76a7bafc85d0cfc7d4f7500a7638949c752fd8590c1524",
        "assetHash": "sha256-df6ea2f64d12313ffffbae554af8f50f5fc63ee9d79d0decbf7af780df6fb0ff",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 458126,
        "colorBuckets": 44,
        "foregroundBounds": {
          "x": 181,
          "y": 79,
          "width": 450,
          "height": 341
        }
      }
    },
  },
  "swarmHeroDroneC": {
    type: "model",
    format: "glb",
    url: "/aura-assets/swarmHeroDroneC.bf78fd65.glb",
    hash: "sha256-bf78fd65dc52f3b618db910a7e2c1e0a0fde627136d44f8c841a2af5a883acd0",
    integrity: {
      "version": 1,
      "digest": "sha256-bf78fd65dc52f3b618db910a7e2c1e0a0fde627136d44f8c841a2af5a883acd0"
    },
    bounds: [
      1.05,
      0.783,
      1.011
    ],
    sizeBytes: 4636720,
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
        "sourcePath": "assets/idol/swarmHeroDroneC.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/swarmHeroDroneC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/swarmHeroDroneC.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/swarmHeroDroneC.glb",
      "outputPath": "public/aura-assets/swarmHeroDroneC.bf78fd65.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.525,
          0,
          -0.505
        ],
        "max": [
          0.525,
          0.783,
          0.505
        ],
        "size": [
          1.05,
          0.783,
          1.011
        ],
        "center": [
          0,
          0.391,
          0
        ],
        "maxDimension": 1.05,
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
        "assetHash": "sha256-bf78fd65dc52f3b618db910a7e2c1e0a0fde627136d44f8c841a2af5a883acd0",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:17:44.045Z",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmHeroDroneC",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/swarmHeroDroneC.png",
          "sha256": "sha256-70578bed05bd698c43c2cfec23eeb864cc81de533fa4bd9ff1002fd303a6a6a1",
          "assetHash": "sha256-bf78fd65dc52f3b618db910a7e2c1e0a0fde627136d44f8c841a2af5a883acd0",
          "checkedAt": "2026-11-26T06:17:44.045Z",
          "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmHeroDroneC"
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
      "thumbnailUrl": "/aura-assets/swarmHeroDroneC.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "swarmHeroDroneC is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/swarmHeroDroneC.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-neon-swarm-harness?asset=swarmHeroDroneC",
        "checkedAt": "2026-11-26T06:17:44.045Z",
        "sha256": "sha256-70578bed05bd698c43c2cfec23eeb864cc81de533fa4bd9ff1002fd303a6a6a1",
        "assetHash": "sha256-bf78fd65dc52f3b618db910a7e2c1e0a0fde627136d44f8c841a2af5a883acd0",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 452859,
        "colorBuckets": 58,
        "foregroundBounds": {
          "x": 147,
          "y": 75,
          "width": 433,
          "height": 356
        }
      }
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
