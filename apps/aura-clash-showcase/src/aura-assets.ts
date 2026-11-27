import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "auraClashDashSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashDeniedSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashDrawSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashGuardSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashHitSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashJumpSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashKoSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashPlayerRig": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashRivalRig": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashSpecialSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashSpectatorCard": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashUiConfirmSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashUiToggleSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "auraClashWinSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "ogg"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "clashBrazierPylon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "clashCeremonySign": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "clashJadeFighterA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "clashMagentaFighterA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "clashSpeakerTower": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "auraClashDashSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashDashSfx.72b589ea.ogg",
    hash: "sha256-72b589eadd41781257ac859e4f4d030222e623390e4a1a83f6d05329a6e026f1",
    integrity: {
      "version": 1,
      "digest": "sha256-72b589eadd41781257ac859e4f4d030222e623390e4a1a83f6d05329a6e026f1"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 7286,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-scifi/laserSmall_000.ogg",
        "sourceUrl": "https://kenney.nl/assets/sci-fi-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:12.196Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/sci-fi-sounds",
        "downloadUrl": "https://opengameart.org/sites/default/files/sci-fi_sounds.zip",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/laserSmall_000.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file."
        ]
      },
      "sourcePath": "assets/source/audio/kenney-scifi/laserSmall_000.ogg",
      "outputPath": "public/aura-assets/auraClashDashSfx.72b589ea.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashDashSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashDeniedSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashDeniedSfx.46e67425.ogg",
    hash: "sha256-46e67425d16339772e8d328fb36a49426c9467418686e11beeb71ff84b0f6433",
    integrity: {
      "version": 1,
      "digest": "sha256-46e67425d16339772e8d328fb36a49426c9467418686e11beeb71ff84b0f6433"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 7373,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-interface/error_001.ogg",
        "sourceUrl": "https://kenney.nl/assets/interface-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:16.053Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/interface-sounds",
        "downloadUrl": "https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/error_001.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file."
        ]
      },
      "sourcePath": "assets/source/audio/kenney-interface/error_001.ogg",
      "outputPath": "public/aura-assets/auraClashDeniedSfx.46e67425.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashDeniedSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashDrawSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashDrawSfx.d21d0f0b.ogg",
    hash: "sha256-d21d0f0b782445db579d11e2506b24cd1ac9d664ee33aeaf807761aa7b6fd710",
    integrity: {
      "version": 1,
      "digest": "sha256-d21d0f0b782445db579d11e2506b24cd1ac9d664ee33aeaf807761aa7b6fd710"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 4848,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-interface/bong_001.ogg",
        "sourceUrl": "https://kenney.nl/assets/interface-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:16.570Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/interface-sounds",
        "downloadUrl": "https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/bong_001.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file."
        ]
      },
      "sourcePath": "assets/source/audio/kenney-interface/bong_001.ogg",
      "outputPath": "public/aura-assets/auraClashDrawSfx.d21d0f0b.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashDrawSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashGuardSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashGuardSfx.a96f879f.ogg",
    hash: "sha256-a96f879fec0864a8938e0c745b6996a6c5679c16a234ce31a01cc995e8401003",
    integrity: {
      "version": 1,
      "digest": "sha256-a96f879fec0864a8938e0c745b6996a6c5679c16a234ce31a01cc995e8401003"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 7117,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-impact/impactMetal_medium_000.ogg",
        "sourceUrl": "https://kenney.nl/assets/impact-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:11.065Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/impact-sounds",
        "downloadUrl": "https://kenney.nl/download-link/6173736574732f696d706163742d736f756e6473",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/impactMetal_medium_000.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file.",
          "kenney.nl/download-link/<id> is the stable endpoint the pack page uses to issue a short-lived signed archive URL (needs the page session cookie);"
        ]
      },
      "sourcePath": "assets/source/audio/kenney-impact/impactMetal_medium_000.ogg",
      "outputPath": "public/aura-assets/auraClashGuardSfx.a96f879f.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashGuardSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashHitSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashHitSfx.b33a8f14.ogg",
    hash: "sha256-b33a8f14068aec24ec69ba85e5e87fdc41228975f6a1a3e44a6e7d6fc3d9f8d8",
    integrity: {
      "version": 1,
      "digest": "sha256-b33a8f14068aec24ec69ba85e5e87fdc41228975f6a1a3e44a6e7d6fc3d9f8d8"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 11617,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-impact/impactPunch_heavy_000.ogg",
        "sourceUrl": "https://kenney.nl/assets/impact-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:10.598Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/impact-sounds",
        "downloadUrl": "https://kenney.nl/download-link/6173736574732f696d706163742d736f756e6473",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/impactPunch_heavy_000.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file.",
          "kenney.nl/download-link/<id> is the stable endpoint the pack page uses to issue a short-lived signed archive URL (needs the page session cookie);"
        ]
      },
      "sourcePath": "assets/source/audio/kenney-impact/impactPunch_heavy_000.ogg",
      "outputPath": "public/aura-assets/auraClashHitSfx.b33a8f14.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashHitSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashJumpSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashJumpSfx.0fdc474d.ogg",
    hash: "sha256-0fdc474d93f209debf1fc4ea77765a669dcb7676db31b4d8a0a509685bccf374",
    integrity: {
      "version": 1,
      "digest": "sha256-0fdc474d93f209debf1fc4ea77765a669dcb7676db31b4d8a0a509685bccf374"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 201216,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-scifi/thrusterFire_000.ogg",
        "sourceUrl": "https://kenney.nl/assets/sci-fi-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:11.644Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/sci-fi-sounds",
        "downloadUrl": "https://opengameart.org/sites/default/files/sci-fi_sounds.zip",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/thrusterFire_000.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file."
        ]
      },
      "sourcePath": "assets/source/audio/kenney-scifi/thrusterFire_000.ogg",
      "outputPath": "public/aura-assets/auraClashJumpSfx.0fdc474d.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashJumpSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashKoSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashKoSfx.3cb48d86.ogg",
    hash: "sha256-3cb48d86dab63140cfb9aaeea4d4a6846abaca5831d157d8adbec0490da26343",
    integrity: {
      "version": 1,
      "digest": "sha256-3cb48d86dab63140cfb9aaeea4d4a6846abaca5831d157d8adbec0490da26343"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 14317,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-scifi/lowFrequency_explosion_000.ogg",
        "sourceUrl": "https://kenney.nl/assets/sci-fi-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:13.346Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/sci-fi-sounds",
        "downloadUrl": "https://opengameart.org/sites/default/files/sci-fi_sounds.zip",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/lowFrequency_explosion_000.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file."
        ]
      },
      "sourcePath": "assets/source/audio/kenney-scifi/lowFrequency_explosion_000.ogg",
      "outputPath": "public/aura-assets/auraClashKoSfx.3cb48d86.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashKoSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashPlayerRig": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auraClashPlayerRig.3318d671.glb",
    hash: "sha256-3318d671632878ed27b8af6de88c6e5ca647e0d4a04cf03780d555fa07cec087",
    integrity: {
      "version": 1,
      "digest": "sha256-3318d671632878ed27b8af6de88c6e5ca647e0d4a04cf03780d555fa07cec087"
    },
    bounds: [
      1.669,
      1.788,
      0.349
    ],
    sizeBytes: 7822664,
    metadata: {
      "materials": [
        "MI_Ranger",
        "MI_Regular_Female",
        "MI_Hair_2",
        "MI_Eyes",
        "MI_Superhero_Female"
      ],
      "animations": [
        "Crouch_Idle_Loop",
        "Death01",
        "Hit_Chest",
        "Hit_Head",
        "Idle_Loop",
        "Jump_Loop",
        "Punch_Cross",
        "Punch_Jab",
        "Sprint_Loop",
        "Sword_Attack",
        "Walk_Loop",
        "Sword_Block"
      ],
      "animationClips": [
        "Crouch_Idle_Loop",
        "Death01",
        "Hit_Chest",
        "Hit_Head",
        "Idle_Loop",
        "Jump_Loop",
        "Punch_Cross",
        "Punch_Jab",
        "Sprint_Loop",
        "Sword_Attack",
        "Walk_Loop",
        "Sword_Block"
      ],
      "animationMetadata": {
        "clipCount": 12,
        "clips": [
          {
            "index": 0,
            "name": "Crouch_Idle_Loop",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 1,
            "name": "Death01",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 2,
            "name": "Hit_Chest",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 3,
            "name": "Hit_Head",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 4,
            "name": "Idle_Loop",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 5,
            "name": "Jump_Loop",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 6,
            "name": "Punch_Cross",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 7,
            "name": "Punch_Jab",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 8,
            "name": "Sprint_Loop",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 9,
            "name": "Sword_Attack",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 10,
            "name": "Walk_Loop",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 11,
            "name": "Sword_Block",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          }
        ],
        "messages": [
          "Detected 12 embedded animation clips."
        ]
      },
      "humanoid": true,
      "humanoidStatus": "humanoid",
      "humanoidConfidence": "high",
      "skeleton": {
        "skinCount": 1,
        "jointCount": 65,
        "skins": [
          {
            "index": 0,
            "name": "Armature",
            "jointCount": 65,
            "joints": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          }
        ],
        "messages": [
          "Detected 1 skin with 65 unique joints."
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
        "nodeCount": 79,
        "meshCount": 13,
        "materialCount": 5,
        "textureCount": 8,
        "animationClipCount": 12,
        "skinCount": 1,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "Armature"
        ],
        "maxDepth": 14,
        "messages": [
          "Detected 79 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/source/fighters/aura-clash-player-rig.glb",
        "sourcePage": "https://quaternius.itch.io/modular-character-outfits-fantasy",
        "sourceUrl": "https://quaternius.itch.io/modular-character-outfits-fantasy",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Quaternius",
        "sourceFamily": "Quaternius Modular Character Outfits - Fantasy + Universal Animation Library",
        "checkedAt": "2026-09-08T14:06:14.680Z",
        "retrievedAt": "2026-10-07T10:22:23.065Z",
        "downloadVerified": false,
        "evidence": [
          "provenance unresolved: Composite rig: Quaternius \"Modular Character Outfits - Fantasy\" (https://quaternius.itch.io/modular-character-outfits-fantasy, CC0) + \"Universal Animation Library\" (https://quaternius.itch.io/universal-animation-library, CC0). Both pages are live, but itch.io serves name-your-own-price downloads through session-bound, expiring links, and the combined GLB cannot be reproduced from an upstream file, so there is no verifiable downloadUrl. retrievedAt from aura.library.json (bytes match)."
        ],
        "unresolvedReason": "Composite rig: Quaternius \"Modular Character Outfits - Fantasy\" (https://quaternius.itch.io/modular-character-outfits-fantasy, CC0) + \"Universal Animation Library\" (https://quaternius.itch.io/universal-animation-library, CC0). Both pages are live, but itch.io serves name-your-own-price downloads through session-bound, expiring links, and the combined GLB cannot be reproduced from an upstream file, so there is no verifiable downloadUrl. retrievedAt from aura.library.json (bytes match)."
      },
      "modelInspection": {
        "version": 1,
        "status": "legacy-unverified"
      },
      "sourcePath": "assets/source/fighters/aura-clash-player-rig.glb",
      "outputPath": "public/aura-assets/auraClashPlayerRig.3318d671.glb",
      "license": "CC0-1.0",
      "author": "Quaternius",
      "boundsMetadata": {
        "min": [
          -0.834,
          -0.008,
          -0.182
        ],
        "max": [
          0.834,
          1.779,
          0.168
        ],
        "size": [
          1.669,
          1.788,
          0.349
        ],
        "center": [
          0,
          0.885,
          -0.007
        ],
        "maxDimension": 1.788,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "MI_Ranger",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "MI_Regular_Female",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "MI_Hair_2",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "MI_Eyes",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "MI_Superhero_Female",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "manifest-override",
        "messages": [
          "No orientation metadata detected; facing direction cannot be proven.",
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-3318d671632878ed27b8af6de88c6e5ca647e0d4a04cf03780d555fa07cec087",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:09.422Z",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=auraClashPlayerRig",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/auraClashPlayerRig.png",
          "sha256": "sha256-807cc868cc53ebef9dc6efc37d7a39d1a9c97cdff47f2f65beef3de51818a1e4",
          "assetHash": "sha256-3318d671632878ed27b8af6de88c6e5ca647e0d4a04cf03780d555fa07cec087",
          "checkedAt": "2026-11-26T06:03:09.422Z",
          "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=auraClashPlayerRig"
        }
      },
      "nodeNames": [
        "Head",
        "neck_01",
        "index_04_leaf_l",
        "index_03_l",
        "index_02_l",
        "index_01_l",
        "middle_04_leaf_l",
        "middle_03_l",
        "middle_02_l",
        "middle_01_l",
        "pinky_04_leaf_l",
        "pinky_03_l",
        "pinky_02_l",
        "pinky_01_l",
        "ring_04_leaf_l",
        "ring_03_l",
        "ring_02_l",
        "ring_01_l",
        "thumb_04_leaf_l",
        "thumb_03_l",
        "thumb_02_l",
        "thumb_01_l",
        "hand_l",
        "lowerarm_l",
        "upperarm_l",
        "clavicle_l",
        "index_04_leaf_r",
        "index_03_r",
        "index_02_r",
        "index_01_r",
        "middle_04_leaf_r",
        "middle_03_r",
        "middle_02_r",
        "middle_01_r",
        "pinky_04_leaf_r",
        "pinky_03_r",
        "pinky_02_r",
        "pinky_01_r",
        "ring_04_leaf_r",
        "ring_03_r",
        "ring_02_r",
        "ring_01_r",
        "thumb_04_leaf_r",
        "thumb_03_r",
        "thumb_02_r",
        "thumb_01_r",
        "hand_r",
        "lowerarm_r",
        "upperarm_r",
        "clavicle_r",
        "spine_03",
        "spine_02",
        "spine_01",
        "ball_leaf_l",
        "ball_l",
        "foot_l",
        "calf_l",
        "thigh_l",
        "ball_leaf_r",
        "ball_r",
        "foot_r",
        "calf_r",
        "thigh_r",
        "pelvis",
        "root",
        "Female_Ranger_Acc_Pauldrons",
        "Female_Ranger_Arms",
        "Female_Ranger_Arms_Bracer",
        "Female_Ranger_Body",
        "Female_Ranger_Body_Belt_1",
        "Female_Ranger_Body_Belt_2",
        "Female_Ranger_Feet",
        "Female_Ranger_Head_Hood",
        "Female_Ranger_Legs",
        "Armature",
        "auraClashPlayerRig_open-head_Eyebrows",
        "auraClashPlayerRig_open-head_Eyes",
        "auraClashPlayerRig_open-head_Superhero_Female",
        "auraClashPlayerRig_hair_Hair_Buns"
      ],
      "textures": [
        "T_Ranger_Normal",
        "T_Ranger_BaseColor",
        "T_Ranger_ORM",
        "T_Regular_Female_Normal",
        "T_Regular_Female_Dark_BaseColor",
        "T_Regular_Female_Roughness",
        "T_Eye_Brown",
        "T_Superhero_Female_Dark_BaseColor"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auraClashPlayerRig.thumb.svg",
      "quality": "release",
      "role": "character",
      "suitabilityReason": "Aura Clash 2.0 animated primary fighter; twelve-state browser visual suite machine-reviewed, human approval pending",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/auraClashPlayerRig.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=auraClashPlayerRig",
        "checkedAt": "2026-11-26T06:03:09.422Z",
        "sha256": "sha256-807cc868cc53ebef9dc6efc37d7a39d1a9c97cdff47f2f65beef3de51818a1e4",
        "assetHash": "sha256-3318d671632878ed27b8af6de88c6e5ca647e0d4a04cf03780d555fa07cec087",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 470546,
        "colorBuckets": 24,
        "foregroundBounds": {
          "x": 203,
          "y": 0,
          "width": 426,
          "height": 436
        }
      }
    },
  },
  "auraClashRivalRig": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auraClashRivalRig.c8d844dc.glb",
    hash: "sha256-c8d844dc4a70bc5d548c1bdd5c20c7a2f336529088fd350098431adf87cdf13b",
    integrity: {
      "version": 1,
      "digest": "sha256-c8d844dc4a70bc5d548c1bdd5c20c7a2f336529088fd350098431adf87cdf13b"
    },
    bounds: [
      1.799,
      1.869,
      0.373
    ],
    sizeBytes: 4732472,
    metadata: {
      "materials": [
        "MI_Ranger",
        "MI_Regular_Male"
      ],
      "animations": [
        "Hit_Knockback",
        "Idle_FoldArms_Loop",
        "LayToIdle",
        "Melee_Hook",
        "NinjaJump_Idle_Loop",
        "Shield_Dash_RM",
        "Sword_Block",
        "Sword_Regular_A",
        "Sword_Regular_Combo",
        "Zombie_Walk_Fwd_Loop"
      ],
      "animationClips": [
        "Hit_Knockback",
        "Idle_FoldArms_Loop",
        "LayToIdle",
        "Melee_Hook",
        "NinjaJump_Idle_Loop",
        "Shield_Dash_RM",
        "Sword_Block",
        "Sword_Regular_A",
        "Sword_Regular_Combo",
        "Zombie_Walk_Fwd_Loop"
      ],
      "animationMetadata": {
        "clipCount": 10,
        "clips": [
          {
            "index": 0,
            "name": "Hit_Knockback",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 1,
            "name": "Idle_FoldArms_Loop",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 2,
            "name": "LayToIdle",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 3,
            "name": "Melee_Hook",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 4,
            "name": "NinjaJump_Idle_Loop",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 5,
            "name": "Shield_Dash_RM",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 6,
            "name": "Sword_Block",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 7,
            "name": "Sword_Regular_A",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 8,
            "name": "Sword_Regular_Combo",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          },
          {
            "index": 9,
            "name": "Zombie_Walk_Fwd_Loop",
            "channelCount": 195,
            "samplerCount": 195,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          }
        ],
        "messages": [
          "Detected 10 embedded animation clips."
        ]
      },
      "humanoid": true,
      "humanoidStatus": "humanoid",
      "humanoidConfidence": "high",
      "skeleton": {
        "skinCount": 1,
        "jointCount": 65,
        "skins": [
          {
            "index": 0,
            "name": "Armature",
            "jointCount": 65,
            "joints": [
              "root",
              "pelvis",
              "spine_01",
              "spine_02",
              "spine_03",
              "neck_01",
              "Head",
              "clavicle_l",
              "upperarm_l",
              "lowerarm_l",
              "hand_l",
              "index_01_l",
              "index_02_l",
              "index_03_l",
              "index_04_leaf_l",
              "middle_01_l",
              "middle_02_l",
              "middle_03_l",
              "middle_04_leaf_l",
              "pinky_01_l",
              "pinky_02_l",
              "pinky_03_l",
              "pinky_04_leaf_l",
              "ring_01_l",
              "ring_02_l",
              "ring_03_l",
              "ring_04_leaf_l",
              "thumb_01_l",
              "thumb_02_l",
              "thumb_03_l",
              "thumb_04_leaf_l",
              "clavicle_r",
              "upperarm_r",
              "lowerarm_r",
              "hand_r",
              "index_01_r",
              "index_02_r",
              "index_03_r",
              "index_04_leaf_r",
              "middle_01_r",
              "middle_02_r",
              "middle_03_r",
              "middle_04_leaf_r",
              "pinky_01_r",
              "pinky_02_r",
              "pinky_03_r",
              "pinky_04_leaf_r",
              "ring_01_r",
              "ring_02_r",
              "ring_03_r",
              "ring_04_leaf_r",
              "thumb_01_r",
              "thumb_02_r",
              "thumb_03_r",
              "thumb_04_leaf_r",
              "thigh_l",
              "calf_l",
              "foot_l",
              "ball_l",
              "ball_leaf_l",
              "thigh_r",
              "calf_r",
              "foot_r",
              "ball_r",
              "ball_leaf_r"
            ]
          }
        ],
        "messages": [
          "Detected 1 skin with 65 unique joints."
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
        "nodeCount": 75,
        "meshCount": 9,
        "materialCount": 2,
        "textureCount": 6,
        "animationClipCount": 10,
        "skinCount": 1,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "Armature"
        ],
        "maxDepth": 14,
        "messages": [
          "Detected 75 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/source/fighters/aura-clash-rival-rig.glb",
        "sourcePage": "https://quaternius.itch.io/modular-character-outfits-fantasy",
        "sourceUrl": "https://quaternius.itch.io/modular-character-outfits-fantasy",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Quaternius",
        "sourceFamily": "Quaternius Modular Character Outfits - Fantasy + Universal Animation Library",
        "checkedAt": "2026-09-08T14:06:14.896Z",
        "retrievedAt": "2026-10-07T10:22:24.337Z",
        "downloadVerified": false,
        "evidence": [
          "provenance unresolved: Composite rig: Quaternius \"Modular Character Outfits - Fantasy\" (https://quaternius.itch.io/modular-character-outfits-fantasy, CC0) + \"Universal Animation Library\" (https://quaternius.itch.io/universal-animation-library, CC0). Both pages are live, but itch.io serves name-your-own-price downloads through session-bound, expiring links, and the combined GLB cannot be reproduced from an upstream file, so there is no verifiable downloadUrl. retrievedAt from aura.library.json (bytes match)."
        ],
        "unresolvedReason": "Composite rig: Quaternius \"Modular Character Outfits - Fantasy\" (https://quaternius.itch.io/modular-character-outfits-fantasy, CC0) + \"Universal Animation Library\" (https://quaternius.itch.io/universal-animation-library, CC0). Both pages are live, but itch.io serves name-your-own-price downloads through session-bound, expiring links, and the combined GLB cannot be reproduced from an upstream file, so there is no verifiable downloadUrl. retrievedAt from aura.library.json (bytes match)."
      },
      "modelInspection": {
        "version": 1,
        "status": "legacy-unverified"
      },
      "sourcePath": "assets/source/fighters/aura-clash-rival-rig.glb",
      "outputPath": "public/aura-assets/auraClashRivalRig.c8d844dc.glb",
      "license": "CC0-1.0",
      "author": "Quaternius",
      "boundsMetadata": {
        "min": [
          -0.899,
          -0.004,
          -0.206
        ],
        "max": [
          0.899,
          1.865,
          0.168
        ],
        "size": [
          1.799,
          1.869,
          0.373
        ],
        "center": [
          0,
          0.931,
          -0.019
        ],
        "maxDimension": 1.869,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "MI_Ranger",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "MI_Regular_Male",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "manifest-override",
        "messages": [
          "No orientation metadata detected; facing direction cannot be proven.",
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-c8d844dc4a70bc5d548c1bdd5c20c7a2f336529088fd350098431adf87cdf13b",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:14.056Z",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=auraClashRivalRig",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/auraClashRivalRig.png",
          "sha256": "sha256-ac0b9f2a8604f140118ddd978cfe01db14a92f23ce3136c3c1ed8d5b3a69fa69",
          "assetHash": "sha256-c8d844dc4a70bc5d548c1bdd5c20c7a2f336529088fd350098431adf87cdf13b",
          "checkedAt": "2026-11-26T06:03:14.056Z",
          "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=auraClashRivalRig"
        }
      },
      "nodeNames": [
        "Head",
        "neck_01",
        "index_04_leaf_l",
        "index_03_l",
        "index_02_l",
        "index_01_l",
        "middle_04_leaf_l",
        "middle_03_l",
        "middle_02_l",
        "middle_01_l",
        "pinky_04_leaf_l",
        "pinky_03_l",
        "pinky_02_l",
        "pinky_01_l",
        "ring_04_leaf_l",
        "ring_03_l",
        "ring_02_l",
        "ring_01_l",
        "thumb_04_leaf_l",
        "thumb_03_l",
        "thumb_02_l",
        "thumb_01_l",
        "hand_l",
        "lowerarm_l",
        "upperarm_l",
        "clavicle_l",
        "index_04_leaf_r",
        "index_03_r",
        "index_02_r",
        "index_01_r",
        "middle_04_leaf_r",
        "middle_03_r",
        "middle_02_r",
        "middle_01_r",
        "pinky_04_leaf_r",
        "pinky_03_r",
        "pinky_02_r",
        "pinky_01_r",
        "ring_04_leaf_r",
        "ring_03_r",
        "ring_02_r",
        "ring_01_r",
        "thumb_04_leaf_r",
        "thumb_03_r",
        "thumb_02_r",
        "thumb_01_r",
        "hand_r",
        "lowerarm_r",
        "upperarm_r",
        "clavicle_r",
        "spine_03",
        "spine_02",
        "spine_01",
        "ball_leaf_l",
        "ball_l",
        "foot_l",
        "calf_l",
        "thigh_l",
        "ball_leaf_r",
        "ball_r",
        "foot_r",
        "calf_r",
        "thigh_r",
        "pelvis",
        "root",
        "Male_Ranger_Acc_Pauldron",
        "Male_Ranger_Arms",
        "Male_Ranger_Arms_Bracer",
        "Male_Ranger_Body",
        "Male_Ranger_Body_Belt_1",
        "Male_Ranger_Body_Belt_2",
        "Male_Ranger_Feet_Boots",
        "Male_Ranger_Head_Hood",
        "Male_Ranger_Legs",
        "Armature"
      ],
      "textures": [
        "T_Ranger_Normal",
        "T_Ranger_BaseColor",
        "T_Ranger_ORM",
        "T_Regular_Male_Normal",
        "T_Regular_Male_Dark_BaseColor",
        "T_Regular_Male_Roughness"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auraClashRivalRig.thumb.svg",
      "quality": "release",
      "role": "character",
      "suitabilityReason": "Aura Clash 2.0 animated primary fighter; twelve-state browser visual suite machine-reviewed, human approval pending",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/auraClashRivalRig.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=auraClashRivalRig",
        "checkedAt": "2026-11-26T06:03:14.056Z",
        "sha256": "sha256-ac0b9f2a8604f140118ddd978cfe01db14a92f23ce3136c3c1ed8d5b3a69fa69",
        "assetHash": "sha256-c8d844dc4a70bc5d548c1bdd5c20c7a2f336529088fd350098431adf87cdf13b",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 468718,
        "colorBuckets": 17,
        "foregroundBounds": {
          "x": 199,
          "y": 0,
          "width": 434,
          "height": 435
        }
      }
    },
  },
  "auraClashSpecialSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashSpecialSfx.a56d9579.ogg",
    hash: "sha256-a56d95794cd732d6c2d66ce488c14cf557fe526c282897c9a77675c2bd9b77e6",
    integrity: {
      "version": 1,
      "digest": "sha256-a56d95794cd732d6c2d66ce488c14cf557fe526c282897c9a77675c2bd9b77e6"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 25566,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-scifi/laserLarge_000.ogg",
        "sourceUrl": "https://kenney.nl/assets/sci-fi-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:12.756Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/sci-fi-sounds",
        "downloadUrl": "https://opengameart.org/sites/default/files/sci-fi_sounds.zip",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/laserLarge_000.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file."
        ]
      },
      "sourcePath": "assets/source/audio/kenney-scifi/laserLarge_000.ogg",
      "outputPath": "public/aura-assets/auraClashSpecialSfx.a56d9579.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashSpecialSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashSpectatorCard": {
    type: "model",
    format: "glb",
    url: "/aura-assets/auraClashSpectatorCard.a5b562b8.glb",
    hash: "sha256-a5b562b8a8880185033397fd751c5919801abe8dc4146ad166d02206eeac9a68",
    integrity: {
      "version": 1,
      "digest": "sha256-a5b562b8a8880185033397fd751c5919801abe8dc4146ad166d02206eeac9a68"
    },
    bounds: [
      0.667,
      1,
      0.04
    ],
    sizeBytes: 121356,
    metadata: {
      "materials": [
        "Blockfall Reactor Mechanic-unlit-alpha"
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
          "Blockfall Reactor Mechanic-card"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "assets/source/crowd/aura-clash-spectator-card.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-blockfall-reactor/assets/blockfall-reactor-mechanic.prompt.md",
        "sourceUrl": "https://github.com/auraoneai/aura3d/blob/main/apps/showcase-blockfall-reactor/assets/blockfall-reactor-mechanic.png",
        "license": "CC0-1.0",
        "licenseName": "CC0-1.0",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Aura3D art pipeline (OpenAI image generation)",
        "sourceFamily": "aura3d-original",
        "checkedAt": "2026-09-08T14:06:15.360Z",
        "retrievedAt": "2026-09-08T07:06:46-07:00",
        "evidence": [
          "local-only generated asset: spectator card produced in this repository from an OpenAI-generated image (prompt: apps/showcase-blockfall-reactor/assets/blockfall-reactor-mechanic.prompt.md) and registered by apps/aura-clash-showcase/scripts/register-assets.mjs; the card build script and source PNG are not in the repository. retrievedAt = git first-commit of the GLB."
        ]
      },
      "modelInspection": {
        "version": 1,
        "status": "legacy-unverified"
      },
      "sourcePath": "assets/source/crowd/aura-clash-spectator-card.glb",
      "outputPath": "public/aura-assets/auraClashSpectatorCard.a5b562b8.glb",
      "license": "CC0-1.0",
      "author": "Aura3D art pipeline (OpenAI image generation)",
      "boundsMetadata": {
        "min": [
          -0.333,
          -0.5,
          -0.02
        ],
        "max": [
          0.333,
          0.5,
          0.02
        ],
        "size": [
          0.667,
          1,
          0.04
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
          "name": "Blockfall Reactor Mechanic-unlit-alpha",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "MASK",
          "reasons": []
        }
      ],
      "orientation": {
        "source": "manifest-override",
        "messages": [
          "No orientation metadata detected; facing direction cannot be proven.",
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-a5b562b8a8880185033397fd751c5919801abe8dc4146ad166d02206eeac9a68",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:15.221Z",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=auraClashSpectatorCard",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/auraClashSpectatorCard.png",
          "sha256": "sha256-cfa2208b7bcf0cbe53f2e9ad4f40dd4bd2e38c5143ac5a48dd7a5ae0aba1b178",
          "assetHash": "sha256-a5b562b8a8880185033397fd751c5919801abe8dc4146ad166d02206eeac9a68",
          "checkedAt": "2026-11-26T06:03:15.221Z",
          "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=auraClashSpectatorCard"
        }
      },
      "nodeNames": [
        "Blockfall Reactor Mechanic-card"
      ],
      "textures": [
        "Blockfall Reactor Mechanic-image"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/auraClashSpectatorCard.thumb.svg",
      "quality": "release",
      "role": "set-dressing",
      "suitabilityReason": "Static typed spectator card for Aura Clash native crowd instancing",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/auraClashSpectatorCard.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=auraClashSpectatorCard",
        "checkedAt": "2026-11-26T06:03:15.221Z",
        "sha256": "sha256-cfa2208b7bcf0cbe53f2e9ad4f40dd4bd2e38c5143ac5a48dd7a5ae0aba1b178",
        "assetHash": "sha256-a5b562b8a8880185033397fd751c5919801abe8dc4146ad166d02206eeac9a68",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 477467,
        "colorBuckets": 184,
        "foregroundBounds": {
          "x": 264,
          "y": 0,
          "width": 306,
          "height": 440
        }
      }
    },
  },
  "auraClashUiConfirmSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashUiConfirmSfx.06356470.ogg",
    hash: "sha256-063564703b6094d70718a3e787a55cc9141611e4ecd6b6637f8828f79b4a8c3a",
    integrity: {
      "version": 1,
      "digest": "sha256-063564703b6094d70718a3e787a55cc9141611e4ecd6b6637f8828f79b4a8c3a"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 8968,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-interface/confirmation_001.ogg",
        "sourceUrl": "https://kenney.nl/assets/interface-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:13.980Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/interface-sounds",
        "downloadUrl": "https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/confirmation_001.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file."
        ]
      },
      "sourcePath": "assets/source/audio/kenney-interface/confirmation_001.ogg",
      "outputPath": "public/aura-assets/auraClashUiConfirmSfx.06356470.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashUiConfirmSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashUiToggleSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashUiToggleSfx.ca1d2dde.ogg",
    hash: "sha256-ca1d2dde5f0b286abac4f070e23edab8f30927c8a533665cdf2ac6492a415e49",
    integrity: {
      "version": 1,
      "digest": "sha256-ca1d2dde5f0b286abac4f070e23edab8f30927c8a533665cdf2ac6492a415e49"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 7369,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-interface/toggle_001.ogg",
        "sourceUrl": "https://kenney.nl/assets/interface-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:15.410Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/interface-sounds",
        "downloadUrl": "https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/toggle_001.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file."
        ]
      },
      "sourcePath": "assets/source/audio/kenney-interface/toggle_001.ogg",
      "outputPath": "public/aura-assets/auraClashUiToggleSfx.ca1d2dde.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashUiToggleSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "auraClashWinSfx": {
    type: "audio",
    format: "ogg",
    url: "/aura-assets/auraClashWinSfx.568967a3.ogg",
    hash: "sha256-568967a3d9f8a8f6af54ea01729c4882284308f2a27d78c07ffd7ee0d6951661",
    integrity: {
      "version": 1,
      "digest": "sha256-568967a3d9f8a8f6af54ea01729c4882284308f2a27d78c07ffd7ee0d6951661"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 12391,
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
      "provenance": {
        "sourcePath": "assets/source/audio/kenney-interface/confirmation_004.ogg",
        "sourceUrl": "https://kenney.nl/assets/interface-sounds",
        "license": "CC0-1.0",
        "author": "Kenney",
        "checkedAt": "2026-06-06T13:41:14.689Z",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "sourcePage": "https://kenney.nl/assets/interface-sounds",
        "downloadUrl": "https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip",
        "attribution": "Kenney (www.kenney.nl)",
        "sourceFamily": "kenney",
        "retrievedAt": "2026-06-06T17:21:03-07:00",
        "downloadVerified": true,
        "evidence": [
          "downloadUrl archive fetched 2026-11-26; member Audio/confirmation_004.ogg sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file."
        ]
      },
      "sourcePath": "assets/source/audio/kenney-interface/confirmation_004.ogg",
      "outputPath": "public/aura-assets/auraClashWinSfx.568967a3.ogg",
      "license": "CC0-1.0",
      "author": "Kenney",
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
      "thumbnailUrl": "/aura-assets/auraClashWinSfx.thumb.svg",
      "quality": "ungraded",
      "role": "unknown"
    },
  },
  "clashBrazierPylon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/clashBrazierPylon.e401de6d.glb",
    hash: "sha256-e401de6df67362704f2fab3adc2022a714786a31da40010f6e01ed9485ce2e63",
    integrity: {
      "version": 1,
      "digest": "sha256-e401de6df67362704f2fab3adc2022a714786a31da40010f6e01ed9485ce2e63"
    },
    bounds: [
      1.747,
      2.4,
      1.68
    ],
    sizeBytes: 3797144,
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
        "sourcePath": "assets/idol/clashBrazierPylon.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/clashBrazierPylon.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:22:16.905Z",
        "evidence": [
          "assets/idol/clashBrazierPylon.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:22:16.905Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/clashBrazierPylon.glb",
      "outputPath": "public/aura-assets/clashBrazierPylon.e401de6d.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.874,
          0,
          -0.84
        ],
        "max": [
          0.874,
          2.4,
          0.84
        ],
        "size": [
          1.747,
          2.4,
          1.68
        ],
        "center": [
          0,
          1.2,
          0
        ],
        "maxDimension": 2.4,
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
        "assetHash": "sha256-e401de6df67362704f2fab3adc2022a714786a31da40010f6e01ed9485ce2e63",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:17.813Z",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashBrazierPylon",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/clashBrazierPylon.png",
          "sha256": "sha256-c3d13da206a47630a5fdb7529a703d09c7a457807c3db22faaee3127fa0b6178",
          "assetHash": "sha256-e401de6df67362704f2fab3adc2022a714786a31da40010f6e01ed9485ce2e63",
          "checkedAt": "2026-11-26T06:03:17.813Z",
          "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashBrazierPylon"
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
      "thumbnailUrl": "/aura-assets/clashBrazierPylon.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "clashBrazierPylon is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/clashBrazierPylon.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashBrazierPylon",
        "checkedAt": "2026-11-26T06:03:17.813Z",
        "sha256": "sha256-c3d13da206a47630a5fdb7529a703d09c7a457807c3db22faaee3127fa0b6178",
        "assetHash": "sha256-e401de6df67362704f2fab3adc2022a714786a31da40010f6e01ed9485ce2e63",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 409323,
        "colorBuckets": 35,
        "foregroundBounds": {
          "x": 249,
          "y": 0,
          "width": 305,
          "height": 485
        }
      }
    },
  },
  "clashCeremonySign": {
    type: "model",
    format: "glb",
    url: "/aura-assets/clashCeremonySign.b180e7a4.glb",
    hash: "sha256-b180e7a42b71791ee7c9d18de9ba3df7c83fd99f5f8af2301d7a2091e939c27f",
    integrity: {
      "version": 1,
      "digest": "sha256-b180e7a42b71791ee7c9d18de9ba3df7c83fd99f5f8af2301d7a2091e939c27f"
    },
    bounds: [
      2.559,
      2.5,
      2.541
    ],
    sizeBytes: 3151064,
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
        "sourcePath": "assets/idol/clashCeremonySign.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/clashCeremonySign.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:27:32.860Z",
        "evidence": [
          "assets/idol/clashCeremonySign.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:27:32.860Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/clashCeremonySign.glb",
      "outputPath": "public/aura-assets/clashCeremonySign.b180e7a4.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.279,
          0,
          -1.27
        ],
        "max": [
          1.279,
          2.5,
          1.27
        ],
        "size": [
          2.559,
          2.5,
          2.541
        ],
        "center": [
          0,
          1.25,
          0
        ],
        "maxDimension": 2.559,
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
        "assetHash": "sha256-b180e7a42b71791ee7c9d18de9ba3df7c83fd99f5f8af2301d7a2091e939c27f",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:20.678Z",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashCeremonySign",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/clashCeremonySign.png",
          "sha256": "sha256-904a3a057c075b20c3c0897f61f9b891c4d7dda3c756360cfafb2b1c9351b491",
          "assetHash": "sha256-b180e7a42b71791ee7c9d18de9ba3df7c83fd99f5f8af2301d7a2091e939c27f",
          "checkedAt": "2026-11-26T06:03:20.678Z",
          "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashCeremonySign"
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
      "thumbnailUrl": "/aura-assets/clashCeremonySign.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "clashCeremonySign is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/clashCeremonySign.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashCeremonySign",
        "checkedAt": "2026-11-26T06:03:20.678Z",
        "sha256": "sha256-904a3a057c075b20c3c0897f61f9b891c4d7dda3c756360cfafb2b1c9351b491",
        "assetHash": "sha256-b180e7a42b71791ee7c9d18de9ba3df7c83fd99f5f8af2301d7a2091e939c27f",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 449590,
        "colorBuckets": 58,
        "foregroundBounds": {
          "x": 171,
          "y": 27,
          "width": 465,
          "height": 460
        }
      }
    },
  },
  "clashJadeFighterA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/clashJadeFighterA.d453d8f0.glb",
    hash: "sha256-d453d8f0156d2514f2acbb0bb73bfe93f80d10afd079ea5d6f50215a947483f2",
    integrity: {
      "version": 1,
      "digest": "sha256-d453d8f0156d2514f2acbb0bb73bfe93f80d10afd079ea5d6f50215a947483f2"
    },
    bounds: [
      0.899,
      0.998,
      0.182
    ],
    sizeBytes: 5619532,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "walk",
        "run",
        "guard",
        "air",
        "down",
        "attack",
        "hit",
        "death",
        "lightPunch",
        "heavyStrike",
        "win",
        "lose"
      ],
      "animationClips": [
        "idle",
        "walk",
        "run",
        "guard",
        "air",
        "down",
        "attack",
        "hit",
        "death",
        "lightPunch",
        "heavyStrike",
        "win",
        "lose"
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
          "name": "run",
          "duration": 0.9666666388511658,
          "channelCount": 29
        },
        {
          "name": "guard",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "air",
          "duration": 1.0666667222976685,
          "channelCount": 29
        },
        {
          "name": "down",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "attack",
          "duration": 1.0666667222976685,
          "channelCount": 29
        },
        {
          "name": "hit",
          "duration": 1.0666667222976685,
          "channelCount": 29
        },
        {
          "name": "death",
          "duration": 2.4666666984558105,
          "channelCount": 29
        },
        {
          "name": "lightPunch",
          "duration": 0.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "heavyStrike",
          "duration": 1.2666666507720947,
          "channelCount": 29
        },
        {
          "name": "win",
          "duration": 2.4666666984558105,
          "channelCount": 29
        },
        {
          "name": "lose",
          "duration": 2.4666666984558105,
          "channelCount": 29
        }
      ],
      "animationMetadata": {
        "clipCount": 13,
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
            "duration": 0.9666666388511658,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 3,
            "name": "guard",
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
            "index": 4,
            "name": "air",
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
            "index": 5,
            "name": "down",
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
            "index": 6,
            "name": "attack",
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
            "index": 7,
            "name": "hit",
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
            "index": 8,
            "name": "death",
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
            "duration": 2.4666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          },
          {
            "index": 9,
            "name": "lightPunch",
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
            "duration": 0.7666666507720947,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 10,
            "name": "heavyStrike",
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
            "index": 11,
            "name": "win",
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
            "duration": 2.4666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          },
          {
            "index": 12,
            "name": "lose",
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
            "duration": 2.4666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          }
        ],
        "messages": [
          "Detected 13 embedded animation clips."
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
        "animationClipCount": 13,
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
        "sourcePath": "assets/motion/clashJadeFighterA.animated.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. HY-Motion clips generated with fal-ai/hunyuan-motion. Provenance: assets/idol/clashJadeFighterA.idol.json and .aura3d/fal/motion/aura-clash-arena/.",
        "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:59:44.116Z",
        "evidence": [
          "assets/idol/clashJadeFighterA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:59:44.116Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/motion/clashJadeFighterA.animated.glb",
      "outputPath": "public/aura-assets/clashJadeFighterA.d453d8f0.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.449,
          0,
          -0.091
        ],
        "max": [
          0.449,
          0.998,
          0.091
        ],
        "size": [
          0.899,
          0.998,
          0.182
        ],
        "center": [
          0,
          0.499,
          0
        ],
        "maxDimension": 0.998,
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
        "assetHash": "sha256-d453d8f0156d2514f2acbb0bb73bfe93f80d10afd079ea5d6f50215a947483f2",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:23.659Z",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashJadeFighterA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/clashJadeFighterA.png",
          "sha256": "sha256-7ca9a694dee45712b5850fd9c93c1c54ed42d70cfbdcf9525c91ceb577f0a417",
          "assetHash": "sha256-d453d8f0156d2514f2acbb0bb73bfe93f80d10afd079ea5d6f50215a947483f2",
          "checkedAt": "2026-11-26T06:03:23.659Z",
          "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashJadeFighterA"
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
      "thumbnailUrl": "/aura-assets/clashJadeFighterA.thumb.png",
      "quality": "candidate",
      "role": "character",
      "suitabilityReason": "clashJadeFighterA is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/clashJadeFighterA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashJadeFighterA",
        "checkedAt": "2026-11-26T06:03:23.659Z",
        "sha256": "sha256-7ca9a694dee45712b5850fd9c93c1c54ed42d70cfbdcf9525c91ceb577f0a417",
        "assetHash": "sha256-d453d8f0156d2514f2acbb0bb73bfe93f80d10afd079ea5d6f50215a947483f2",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 470825,
        "colorBuckets": 17,
        "foregroundBounds": {
          "x": 208,
          "y": 0,
          "width": 417,
          "height": 441
        }
      }
    },
  },
  "clashMagentaFighterA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/clashMagentaFighterA.30d77473.glb",
    hash: "sha256-30d774731bf746e5b19552f7e65c1ad06555740fb4978e4ae5b9d7e19b36df54",
    integrity: {
      "version": 1,
      "digest": "sha256-30d774731bf746e5b19552f7e65c1ad06555740fb4978e4ae5b9d7e19b36df54"
    },
    bounds: [
      0.941,
      0.997,
      0.191
    ],
    sizeBytes: 5818756,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "walk",
        "run",
        "air",
        "down",
        "guard",
        "attack",
        "hit",
        "death",
        "lightPunch",
        "heavyStrike",
        "win",
        "lose"
      ],
      "animationClips": [
        "idle",
        "walk",
        "run",
        "air",
        "down",
        "guard",
        "attack",
        "hit",
        "death",
        "lightPunch",
        "heavyStrike",
        "win",
        "lose"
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
          "name": "run",
          "duration": 0.9666666388511658,
          "channelCount": 29
        },
        {
          "name": "air",
          "duration": 1.0666667222976685,
          "channelCount": 29
        },
        {
          "name": "down",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "guard",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "attack",
          "duration": 1.0666667222976685,
          "channelCount": 29
        },
        {
          "name": "hit",
          "duration": 1.0666667222976685,
          "channelCount": 29
        },
        {
          "name": "death",
          "duration": 2.4666666984558105,
          "channelCount": 29
        },
        {
          "name": "lightPunch",
          "duration": 0.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "heavyStrike",
          "duration": 1.2666666507720947,
          "channelCount": 29
        },
        {
          "name": "win",
          "duration": 2.4666666984558105,
          "channelCount": 29
        },
        {
          "name": "lose",
          "duration": 2.4666666984558105,
          "channelCount": 29
        }
      ],
      "animationMetadata": {
        "clipCount": 13,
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
            "duration": 0.9666666388511658,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 3,
            "name": "air",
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
            "index": 4,
            "name": "down",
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
            "index": 5,
            "name": "guard",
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
            "index": 6,
            "name": "attack",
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
            "index": 7,
            "name": "hit",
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
            "index": 8,
            "name": "death",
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
            "duration": 2.4666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          },
          {
            "index": 9,
            "name": "lightPunch",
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
            "duration": 0.7666666507720947,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 10,
            "name": "heavyStrike",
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
            "index": 11,
            "name": "win",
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
            "duration": 2.4666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          },
          {
            "index": 12,
            "name": "lose",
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
            "duration": 2.4666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          }
        ],
        "messages": [
          "Detected 13 embedded animation clips."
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
        "animationClipCount": 13,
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
        "sourcePath": "assets/motion/clashMagentaFighterA.animated.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. HY-Motion clips generated with fal-ai/hunyuan-motion. Provenance: assets/idol/clashMagentaFighterA.idol.json and .aura3d/fal/motion/aura-clash-arena/.",
        "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:57:31.033Z",
        "evidence": [
          "assets/idol/clashMagentaFighterA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:57:31.033Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/motion/clashMagentaFighterA.animated.glb",
      "outputPath": "public/aura-assets/clashMagentaFighterA.30d77473.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.47,
          0,
          -0.095
        ],
        "max": [
          0.47,
          0.997,
          0.095
        ],
        "size": [
          0.941,
          0.997,
          0.191
        ],
        "center": [
          0,
          0.499,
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
        "source": "manifest-override",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y.",
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-30d774731bf746e5b19552f7e65c1ad06555740fb4978e4ae5b9d7e19b36df54",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:33.285Z",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashMagentaFighterA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/clashMagentaFighterA.png",
          "sha256": "sha256-c74e46bd0c90f87b59cf3acae1e54df9cd9a02a348041d3b686a32246e7ec22b",
          "assetHash": "sha256-30d774731bf746e5b19552f7e65c1ad06555740fb4978e4ae5b9d7e19b36df54",
          "checkedAt": "2026-11-26T06:03:33.285Z",
          "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashMagentaFighterA"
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
      "thumbnailUrl": "/aura-assets/clashMagentaFighterA.thumb.png",
      "quality": "candidate",
      "role": "character",
      "suitabilityReason": "clashMagentaFighterA is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/clashMagentaFighterA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashMagentaFighterA",
        "checkedAt": "2026-11-26T06:03:33.285Z",
        "sha256": "sha256-c74e46bd0c90f87b59cf3acae1e54df9cd9a02a348041d3b686a32246e7ec22b",
        "assetHash": "sha256-30d774731bf746e5b19552f7e65c1ad06555740fb4978e4ae5b9d7e19b36df54",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 473328,
        "colorBuckets": 16,
        "foregroundBounds": {
          "x": 200,
          "y": 0,
          "width": 431,
          "height": 438
        }
      }
    },
  },
  "clashSpeakerTower": {
    type: "model",
    format: "glb",
    url: "/aura-assets/clashSpeakerTower.4bbfd7b6.glb",
    hash: "sha256-4bbfd7b6b152dd415fbffb83a5bb2165cdf31348ff6c8e35c4b1be29f923ae18",
    integrity: {
      "version": 1,
      "digest": "sha256-4bbfd7b6b152dd415fbffb83a5bb2165cdf31348ff6c8e35c4b1be29f923ae18"
    },
    bounds: [
      1.927,
      3.2,
      2.241
    ],
    sizeBytes: 4528768,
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
        "sourcePath": "assets/idol/clashSpeakerTower.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/clashSpeakerTower.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:27:25.318Z",
        "evidence": [
          "assets/idol/clashSpeakerTower.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:27:25.318Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/clashSpeakerTower.glb",
      "outputPath": "public/aura-assets/clashSpeakerTower.4bbfd7b6.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.964,
          0,
          -1.12
        ],
        "max": [
          0.964,
          3.2,
          1.12
        ],
        "size": [
          1.927,
          3.2,
          2.241
        ],
        "center": [
          0,
          1.6,
          0
        ],
        "maxDimension": 3.2,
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
        "assetHash": "sha256-4bbfd7b6b152dd415fbffb83a5bb2165cdf31348ff6c8e35c4b1be29f923ae18",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:43.132Z",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashSpeakerTower",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/clashSpeakerTower.png",
          "sha256": "sha256-ded36430e87debc9bc01ea79ca18eddc38b4630a0bebd9fb4ca2ec9c63109277",
          "assetHash": "sha256-4bbfd7b6b152dd415fbffb83a5bb2165cdf31348ff6c8e35c4b1be29f923ae18",
          "checkedAt": "2026-11-26T06:03:43.132Z",
          "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashSpeakerTower"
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
      "thumbnailUrl": "/aura-assets/clashSpeakerTower.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "clashSpeakerTower is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/clashSpeakerTower.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-aura-clash-showcase-harness?asset=clashSpeakerTower",
        "checkedAt": "2026-11-26T06:03:43.132Z",
        "sha256": "sha256-ded36430e87debc9bc01ea79ca18eddc38b4630a0bebd9fb4ca2ec9c63109277",
        "assetHash": "sha256-4bbfd7b6b152dd415fbffb83a5bb2165cdf31348ff6c8e35c4b1be29f923ae18",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 382721,
        "colorBuckets": 34,
        "foregroundBounds": {
          "x": 212,
          "y": 0,
          "width": 333,
          "height": 506
        }
      }
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
