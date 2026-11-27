import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "pulseAirStem": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseBassStem": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseBeatPickup": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseDrumsStem": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseGate": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseGrazeSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseJumpSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseLaneSwitchSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseLeadStem": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseObstacle": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseReactorEncounterWorld": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseRiderCraftA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseRiderCraftB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseRiderCraftC": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseRunnerCraft": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseRunOverSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseSectionRiseSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseShieldBreakSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseShieldHitSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseSlideSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseSpeakerPylon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseTerminalSentry": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseTunnelRib": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "pulseUiConfirmSfx": AuraAssetDefinition & { readonly type: "audio"; readonly format: "wav"; readonly url: string; readonly hash: string; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "pulseAirStem": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseAirStem.612320fc.wav",
    hash: "sha256-612320fcc89d78494e7fdf1a0c12e7648ea90db3e9993713133029106a6865fc",
    integrity: {
      "version": 1,
      "digest": "sha256-612320fcc89d78494e7fdf1a0c12e7648ea90db3e9993713133029106a6865fc"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 3969044,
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
        "sourcePath": "assets/music/air.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:48.886Z"
      },
      "sourcePath": "assets/music/air.wav",
      "outputPath": "public/aura-assets/pulseAirStem.612320fc.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseAirStem.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseBassStem": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseBassStem.830c8785.wav",
    hash: "sha256-830c8785b1ec8036df68d84ba83a6a26ec72aaccb7d5c8c1728ad45c1619b2cf",
    integrity: {
      "version": 1,
      "digest": "sha256-830c8785b1ec8036df68d84ba83a6a26ec72aaccb7d5c8c1728ad45c1619b2cf"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 3969044,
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
        "sourcePath": "assets/music/bass.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:52.194Z"
      },
      "sourcePath": "assets/music/bass.wav",
      "outputPath": "public/aura-assets/pulseBassStem.830c8785.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseBassStem.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseBeatPickup": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseBeatPickup.4580425a.glb",
    hash: "sha256-4580425a2d0a5382963d1a5ef2dc454f2fb839c7d024f9c9123df942ae3adaa7",
    integrity: {
      "version": 1,
      "digest": "sha256-4580425a2d0a5382963d1a5ef2dc454f2fb839c7d024f9c9123df942ae3adaa7"
    },
    bounds: [
      0.297,
      0.356,
      0.45
    ],
    sizeBytes: 3006868,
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
        "sourcePath": "assets/idol/pulseBeatPickup.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/pulseBeatPickup.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:23:20.866Z",
        "evidence": [
          "assets/idol/pulseBeatPickup.idol.json"
        ],
        "checkedAt": "2026-11-25T16:23:20.866Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/pulseBeatPickup.glb",
      "outputPath": "public/aura-assets/pulseBeatPickup.4580425a.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.148,
          0,
          -0.225
        ],
        "max": [
          0.148,
          0.356,
          0.225
        ],
        "size": [
          0.297,
          0.356,
          0.45
        ],
        "center": [
          0,
          0.178,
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
      "thumbnailUrl": "/aura-assets/pulseBeatPickup.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "pulseDrumsStem": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseDrumsStem.03a34f7d.wav",
    hash: "sha256-03a34f7d2b05a1351fa319a59c6ce9daefc38f0c58734307d6ad55315a2d4d8f",
    integrity: {
      "version": 1,
      "digest": "sha256-03a34f7d2b05a1351fa319a59c6ce9daefc38f0c58734307d6ad55315a2d4d8f"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 3969044,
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
        "sourcePath": "assets/music/drums.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:55.509Z"
      },
      "sourcePath": "assets/music/drums.wav",
      "outputPath": "public/aura-assets/pulseDrumsStem.03a34f7d.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseDrumsStem.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseGate": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseGate.41eb045a.glb",
    hash: "sha256-41eb045a7357b0e1877686bc8347bec488c9e5d80318d1db15ffe285eee76405",
    integrity: {
      "version": 1,
      "digest": "sha256-41eb045a7357b0e1877686bc8347bec488c9e5d80318d1db15ffe285eee76405"
    },
    bounds: [
      2.4,
      2.164,
      1
    ],
    sizeBytes: 3673872,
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
        "sourcePath": "assets/idol/pulseGate.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/pulseGate.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:11:02.106Z",
        "evidence": [
          "assets/idol/pulseGate.idol.json"
        ],
        "checkedAt": "2026-11-25T16:11:02.106Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/pulseGate.glb",
      "outputPath": "public/aura-assets/pulseGate.41eb045a.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.2,
          0,
          -0.5
        ],
        "max": [
          1.2,
          2.164,
          0.5
        ],
        "size": [
          2.4,
          2.164,
          1
        ],
        "center": [
          0,
          1.082,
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
      "thumbnailUrl": "/aura-assets/pulseGate.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "pulseGrazeSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseGrazeSfx.d5477d25.wav",
    hash: "sha256-d5477d250fc4058dc28f84c65f6fb88c24ef46429a0f47e75548510066ca2080",
    integrity: {
      "version": 1,
      "digest": "sha256-d5477d250fc4058dc28f84c65f6fb88c24ef46429a0f47e75548510066ca2080"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 15920,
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
        "sourcePath": "assets/sfx/graze.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:02.203Z"
      },
      "sourcePath": "assets/sfx/graze.wav",
      "outputPath": "public/aura-assets/pulseGrazeSfx.d5477d25.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseGrazeSfx.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseJumpSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseJumpSfx.7dd11a30.wav",
    hash: "sha256-7dd11a3063cd4fdf24378346d4f4cbea44754a9fb559074ab84f548fbfa8e9fb",
    integrity: {
      "version": 1,
      "digest": "sha256-7dd11a3063cd4fdf24378346d4f4cbea44754a9fb559074ab84f548fbfa8e9fb"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 21212,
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
        "sourcePath": "assets/sfx/jump.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:02.883Z"
      },
      "sourcePath": "assets/sfx/jump.wav",
      "outputPath": "public/aura-assets/pulseJumpSfx.7dd11a30.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseJumpSfx.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseLaneSwitchSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseLaneSwitchSfx.04ec063b.wav",
    hash: "sha256-04ec063bf597e2b6b7a3a4b821a5ae25b9abe1bb2237e6c71114ef6596927999",
    integrity: {
      "version": 1,
      "digest": "sha256-04ec063bf597e2b6b7a3a4b821a5ae25b9abe1bb2237e6c71114ef6596927999"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 12392,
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
        "sourcePath": "assets/sfx/laneSwitch.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:03.490Z"
      },
      "sourcePath": "assets/sfx/laneSwitch.wav",
      "outputPath": "public/aura-assets/pulseLaneSwitchSfx.04ec063b.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseLaneSwitchSfx.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseLeadStem": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseLeadStem.0c9a6130.wav",
    hash: "sha256-0c9a6130c2b1b682a5a0844fc71672f3c80ee79959d53411e5259c4e3a35b873",
    integrity: {
      "version": 1,
      "digest": "sha256-0c9a6130c2b1b682a5a0844fc71672f3c80ee79959d53411e5259c4e3a35b873"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 3969044,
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
        "sourcePath": "assets/music/lead.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:58.844Z"
      },
      "sourcePath": "assets/music/lead.wav",
      "outputPath": "public/aura-assets/pulseLeadStem.0c9a6130.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseLeadStem.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseObstacle": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseObstacle.15651743.glb",
    hash: "sha256-15651743774b1a446afc228d7cb431bd9cb8520912821382e45841b51a49a0c5",
    integrity: {
      "version": 1,
      "digest": "sha256-15651743774b1a446afc228d7cb431bd9cb8520912821382e45841b51a49a0c5"
    },
    bounds: [
      1.397,
      1.056,
      1.4
    ],
    sizeBytes: 3165224,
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
        "sourcePath": "assets/idol/pulseObstacle.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/pulseObstacle.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:12:41.878Z",
        "evidence": [
          "assets/idol/pulseObstacle.idol.json"
        ],
        "checkedAt": "2026-11-25T16:12:41.878Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/pulseObstacle.glb",
      "outputPath": "public/aura-assets/pulseObstacle.15651743.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.698,
          0,
          -0.7
        ],
        "max": [
          0.698,
          1.056,
          0.7
        ],
        "size": [
          1.397,
          1.056,
          1.4
        ],
        "center": [
          0,
          0.528,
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
      "thumbnailUrl": "/aura-assets/pulseObstacle.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "pulseReactorEncounterWorld": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseReactorEncounterWorld.9723eba7.glb",
    hash: "sha256-9723eba7376782bce15d97d39a813e38ed7d09500e65e3d3cba38c59116f8703",
    integrity: {
      "version": 1,
      "digest": "sha256-9723eba7376782bce15d97d39a813e38ed7d09500e65e3d3cba38c59116f8703"
    },
    bounds: [
      9.699,
      4.281,
      14.8
    ],
    sizeBytes: 2838088,
    metadata: {
      "materials": [
        "V11 reactor cyan power bus",
        "V11 reactor amber hazard bus",
        "V11 reactor service ceramic",
        "V11 reactor machined deck",
        "V11 reactor heat-copper ribs",
        "V11 reactor containment wall",
        "V11 reactor recessed exchange lane",
        "V11 reactor breach warning"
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
      "humanoidStatus": "unknown",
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
        "nodeCount": 276,
        "meshCount": 276,
        "materialCount": 8,
        "textureCount": 3,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "V11 arch crown cyan signal 0",
          "V11 arch crown cyan signal 1",
          "V11 arch crown cyan signal 2",
          "V11 arch crown cyan signal 3",
          "V11 arch crown cyan signal 4",
          "V11 arch crown cyan signal 5",
          "V11 arch crown cyan signal 6",
          "V11 arch crown cyan signal 7",
          "V11 arch crown service block 0",
          "V11 arch crown service block 1",
          "V11 arch crown service block 2",
          "V11 arch crown service block 3",
          "V11 arch crown service block 4",
          "V11 arch crown service block 5",
          "V11 arch crown service block 6",
          "V11 arch crown service block 7",
          "V11 continuous chamfered reactor deck",
          "V11 forged reactor arch 0 joint 0",
          "V11 forged reactor arch 0 joint 1",
          "V11 forged reactor arch 0 joint 2",
          "V11 forged reactor arch 0 joint 3",
          "V11 forged reactor arch 0 joint 4",
          "V11 forged reactor arch 0 joint 5",
          "V11 forged reactor arch 0 joint 6",
          "V11 forged reactor arch 0 segment 0",
          "V11 forged reactor arch 0 segment 1",
          "V11 forged reactor arch 0 segment 2",
          "V11 forged reactor arch 0 segment 3",
          "V11 forged reactor arch 0 segment 4",
          "V11 forged reactor arch 0 segment 5",
          "V11 forged reactor arch 0 segment 6",
          "V11 forged reactor arch 0 segment 7",
          "V11 forged reactor arch 1 joint 0",
          "V11 forged reactor arch 1 joint 1",
          "V11 forged reactor arch 1 joint 2",
          "V11 forged reactor arch 1 joint 3",
          "V11 forged reactor arch 1 joint 4",
          "V11 forged reactor arch 1 joint 5",
          "V11 forged reactor arch 1 joint 6",
          "V11 forged reactor arch 1 segment 0",
          "V11 forged reactor arch 1 segment 1",
          "V11 forged reactor arch 1 segment 2",
          "V11 forged reactor arch 1 segment 3",
          "V11 forged reactor arch 1 segment 4",
          "V11 forged reactor arch 1 segment 5",
          "V11 forged reactor arch 1 segment 6",
          "V11 forged reactor arch 1 segment 7",
          "V11 forged reactor arch 2 joint 0",
          "V11 forged reactor arch 2 joint 1",
          "V11 forged reactor arch 2 joint 2",
          "V11 forged reactor arch 2 joint 3",
          "V11 forged reactor arch 2 joint 4",
          "V11 forged reactor arch 2 joint 5",
          "V11 forged reactor arch 2 joint 6",
          "V11 forged reactor arch 2 segment 0",
          "V11 forged reactor arch 2 segment 1",
          "V11 forged reactor arch 2 segment 2",
          "V11 forged reactor arch 2 segment 3",
          "V11 forged reactor arch 2 segment 4",
          "V11 forged reactor arch 2 segment 5",
          "V11 forged reactor arch 2 segment 6",
          "V11 forged reactor arch 2 segment 7",
          "V11 forged reactor arch 3 joint 0",
          "V11 forged reactor arch 3 joint 1",
          "V11 forged reactor arch 3 joint 2",
          "V11 forged reactor arch 3 joint 3",
          "V11 forged reactor arch 3 joint 4",
          "V11 forged reactor arch 3 joint 5",
          "V11 forged reactor arch 3 joint 6",
          "V11 forged reactor arch 3 segment 0",
          "V11 forged reactor arch 3 segment 1",
          "V11 forged reactor arch 3 segment 2",
          "V11 forged reactor arch 3 segment 3",
          "V11 forged reactor arch 3 segment 4",
          "V11 forged reactor arch 3 segment 5",
          "V11 forged reactor arch 3 segment 6",
          "V11 forged reactor arch 3 segment 7",
          "V11 forged reactor arch 4 joint 0",
          "V11 forged reactor arch 4 joint 1",
          "V11 forged reactor arch 4 joint 2",
          "V11 forged reactor arch 4 joint 3",
          "V11 forged reactor arch 4 joint 4",
          "V11 forged reactor arch 4 joint 5",
          "V11 forged reactor arch 4 joint 6",
          "V11 forged reactor arch 4 segment 0",
          "V11 forged reactor arch 4 segment 1",
          "V11 forged reactor arch 4 segment 2",
          "V11 forged reactor arch 4 segment 3",
          "V11 forged reactor arch 4 segment 4",
          "V11 forged reactor arch 4 segment 5",
          "V11 forged reactor arch 4 segment 6",
          "V11 forged reactor arch 4 segment 7",
          "V11 forged reactor arch 5 joint 0",
          "V11 forged reactor arch 5 joint 1",
          "V11 forged reactor arch 5 joint 2",
          "V11 forged reactor arch 5 joint 3",
          "V11 forged reactor arch 5 joint 4",
          "V11 forged reactor arch 5 joint 5",
          "V11 forged reactor arch 5 joint 6",
          "V11 forged reactor arch 5 segment 0",
          "V11 forged reactor arch 5 segment 1",
          "V11 forged reactor arch 5 segment 2",
          "V11 forged reactor arch 5 segment 3",
          "V11 forged reactor arch 5 segment 4",
          "V11 forged reactor arch 5 segment 5",
          "V11 forged reactor arch 5 segment 6",
          "V11 forged reactor arch 5 segment 7",
          "V11 forged reactor arch 6 joint 0",
          "V11 forged reactor arch 6 joint 1",
          "V11 forged reactor arch 6 joint 2",
          "V11 forged reactor arch 6 joint 3",
          "V11 forged reactor arch 6 joint 4",
          "V11 forged reactor arch 6 joint 5",
          "V11 forged reactor arch 6 joint 6",
          "V11 forged reactor arch 6 segment 0",
          "V11 forged reactor arch 6 segment 1",
          "V11 forged reactor arch 6 segment 2",
          "V11 forged reactor arch 6 segment 3",
          "V11 forged reactor arch 6 segment 4",
          "V11 forged reactor arch 6 segment 5",
          "V11 forged reactor arch 6 segment 6",
          "V11 forged reactor arch 6 segment 7",
          "V11 forged reactor arch 7 joint 0",
          "V11 forged reactor arch 7 joint 1",
          "V11 forged reactor arch 7 joint 2",
          "V11 forged reactor arch 7 joint 3",
          "V11 forged reactor arch 7 joint 4",
          "V11 forged reactor arch 7 joint 5",
          "V11 forged reactor arch 7 joint 6",
          "V11 forged reactor arch 7 segment 0",
          "V11 forged reactor arch 7 segment 1",
          "V11 forged reactor arch 7 segment 2",
          "V11 forged reactor arch 7 segment 3",
          "V11 forged reactor arch 7 segment 4",
          "V11 forged reactor arch 7 segment 5",
          "V11 forged reactor arch 7 segment 6",
          "V11 forged reactor arch 7 segment 7",
          "V11 longitudinal copper hazard rail 1 joint 0",
          "V11 longitudinal copper hazard rail 1 joint 1",
          "V11 longitudinal copper hazard rail 1 segment 0",
          "V11 longitudinal copper hazard rail 1 segment 1",
          "V11 longitudinal copper hazard rail 1 segment 2",
          "V11 longitudinal copper hazard rail -1 joint 0",
          "V11 longitudinal copper hazard rail -1 joint 1",
          "V11 longitudinal copper hazard rail -1 segment 0",
          "V11 longitudinal copper hazard rail -1 segment 1",
          "V11 longitudinal copper hazard rail -1 segment 2",
          "V11 longitudinal cyan service artery 1 joint 0",
          "V11 longitudinal cyan service artery 1 joint 1",
          "V11 longitudinal cyan service artery 1 segment 0",
          "V11 longitudinal cyan service artery 1 segment 1",
          "V11 longitudinal cyan service artery 1 segment 2",
          "V11 longitudinal cyan service artery -1 joint 0",
          "V11 longitudinal cyan service artery -1 joint 1",
          "V11 longitudinal cyan service artery -1 segment 0",
          "V11 longitudinal cyan service artery -1 segment 1",
          "V11 longitudinal cyan service artery -1 segment 2",
          "V11 lower containment wall 1",
          "V11 lower containment wall -1",
          "V11 overhead service cabinet 0",
          "V11 overhead service cabinet 1",
          "V11 overhead service cabinet 2",
          "V11 overhead service cabinet 3",
          "V11 overhead service cabinet 4",
          "V11 overhead service lamp 0",
          "V11 overhead service lamp 1",
          "V11 overhead service lamp 2",
          "V11 overhead service lamp 3",
          "V11 overhead service lamp 4",
          "V11 recessed exchange runway",
          "V11 runway center seam 0",
          "V11 runway center seam 1",
          "V11 runway center seam 2",
          "V11 runway center seam 3",
          "V11 runway center seam 4",
          "V11 runway center seam 5",
          "V11 runway center seam 6",
          "V11 runway center seam 7",
          "V11 runway center seam 8",
          "V11 runway center seam 9",
          "V11 runway inset plate 0",
          "V11 runway inset plate 1",
          "V11 runway inset plate 2",
          "V11 runway inset plate 3",
          "V11 runway inset plate 4",
          "V11 runway inset plate 5",
          "V11 runway inset plate 6",
          "V11 runway inset plate 7",
          "V11 runway inset plate 8",
          "V11 runway inset plate 9",
          "V11 runway panel edge 0 1",
          "V11 runway panel edge 0 -1",
          "V11 runway panel edge 1 1",
          "V11 runway panel edge 1 -1",
          "V11 runway panel edge 2 1",
          "V11 runway panel edge 2 -1",
          "V11 runway panel edge 3 1",
          "V11 runway panel edge 3 -1",
          "V11 runway panel edge 4 1",
          "V11 runway panel edge 4 -1",
          "V11 runway panel edge 5 1",
          "V11 runway panel edge 5 -1",
          "V11 runway panel edge 6 1",
          "V11 runway panel edge 6 -1",
          "V11 runway panel edge 7 1",
          "V11 runway panel edge 7 -1",
          "V11 runway panel edge 8 1",
          "V11 runway panel edge 8 -1",
          "V11 runway panel edge 9 1",
          "V11 runway panel edge 9 -1",
          "V11 side service upright 1 0 3.8",
          "V11 side service upright 1 0 3.56",
          "V11 side service upright 1 1 3.8",
          "V11 side service upright 1 1 3.56",
          "V11 side service upright 1 2 3.8",
          "V11 side service upright 1 2 3.56",
          "V11 side service upright 1 3 3.8",
          "V11 side service upright 1 3 3.56",
          "V11 side service upright 1 4 3.8",
          "V11 side service upright 1 4 3.56",
          "V11 side service upright 1 5 3.8",
          "V11 side service upright 1 5 3.56",
          "V11 side service upright 1 6 3.8",
          "V11 side service upright 1 6 3.56",
          "V11 side service upright 1 7 3.8",
          "V11 side service upright 1 7 3.56",
          "V11 side service upright -1 0 3.8",
          "V11 side service upright -1 0 3.56",
          "V11 side service upright -1 1 3.8",
          "V11 side service upright -1 1 3.56",
          "V11 side service upright -1 2 3.8",
          "V11 side service upright -1 2 3.56",
          "V11 side service upright -1 3 3.8",
          "V11 side service upright -1 3 3.56",
          "V11 side service upright -1 4 3.8",
          "V11 side service upright -1 4 3.56",
          "V11 side service upright -1 5 3.8",
          "V11 side service upright -1 5 3.56",
          "V11 side service upright -1 6 3.8",
          "V11 side service upright -1 6 3.56",
          "V11 side service upright -1 7 3.8",
          "V11 side service upright -1 7 3.56",
          "V11 terminal amber docking marker 1",
          "V11 terminal amber docking marker -1",
          "V11 terminal amber lock iris",
          "V11 terminal full shadow bulkhead",
          "V11 terminal iris blade 0",
          "V11 terminal iris blade 1",
          "V11 terminal iris blade 2",
          "V11 terminal iris blade 3",
          "V11 terminal iris blade 4",
          "V11 terminal iris blade 5",
          "V11 terminal iris blade 6",
          "V11 terminal iris blade 7",
          "V11 terminal iris blade 8",
          "V11 terminal iris blade 9",
          "V11 terminal iris blade 10",
          "V11 terminal iris blade 11",
          "V11 terminal layered armored backwall",
          "V11 terminal outer mechanical iris",
          "V11 terminal overhead articulated arm 1 joint 0",
          "V11 terminal overhead articulated arm 1 joint 1",
          "V11 terminal overhead articulated arm 1 segment 0",
          "V11 terminal overhead articulated arm 1 segment 1",
          "V11 terminal overhead articulated arm 1 segment 2",
          "V11 terminal overhead articulated arm -1 joint 0",
          "V11 terminal overhead articulated arm -1 joint 1",
          "V11 terminal overhead articulated arm -1 segment 0",
          "V11 terminal overhead articulated arm -1 segment 1",
          "V11 terminal overhead articulated arm -1 segment 2",
          "V11 terminal raised command dock",
          "V11 terminal reactor core",
          "V11 terminal recessed reactor well",
          "V11 terminal rose breach iris",
          "V11 upper containment shoulder 1",
          "V11 upper containment shoulder -1"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 276 nodes across 276 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/pulseReactorEncounterWorld.9723eba7.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:07.930Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/pulseReactorEncounterWorld.9723eba7.glb",
      "outputPath": "public/aura-assets/pulseReactorEncounterWorld.9723eba7.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -4.85,
          -0.42,
          -12.15
        ],
        "max": [
          4.85,
          3.861,
          2.65
        ],
        "size": [
          9.699,
          4.281,
          14.8
        ],
        "center": [
          0,
          1.72,
          -4.75
        ],
        "maxDimension": 14.8,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "V11 reactor cyan power bus",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 reactor amber hazard bus",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 reactor service ceramic",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 reactor machined deck",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 reactor heat-copper ribs",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 reactor containment wall",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 reactor recessed exchange lane",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 reactor breach warning",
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
        "V11 arch crown cyan signal 0",
        "V11 arch crown cyan signal 1",
        "V11 arch crown cyan signal 2",
        "V11 arch crown cyan signal 3",
        "V11 arch crown cyan signal 4",
        "V11 arch crown cyan signal 5",
        "V11 arch crown cyan signal 6",
        "V11 arch crown cyan signal 7",
        "V11 arch crown service block 0",
        "V11 arch crown service block 1",
        "V11 arch crown service block 2",
        "V11 arch crown service block 3",
        "V11 arch crown service block 4",
        "V11 arch crown service block 5",
        "V11 arch crown service block 6",
        "V11 arch crown service block 7",
        "V11 continuous chamfered reactor deck",
        "V11 forged reactor arch 0 joint 0",
        "V11 forged reactor arch 0 joint 1",
        "V11 forged reactor arch 0 joint 2",
        "V11 forged reactor arch 0 joint 3",
        "V11 forged reactor arch 0 joint 4",
        "V11 forged reactor arch 0 joint 5",
        "V11 forged reactor arch 0 joint 6",
        "V11 forged reactor arch 0 segment 0",
        "V11 forged reactor arch 0 segment 1",
        "V11 forged reactor arch 0 segment 2",
        "V11 forged reactor arch 0 segment 3",
        "V11 forged reactor arch 0 segment 4",
        "V11 forged reactor arch 0 segment 5",
        "V11 forged reactor arch 0 segment 6",
        "V11 forged reactor arch 0 segment 7",
        "V11 forged reactor arch 1 joint 0",
        "V11 forged reactor arch 1 joint 1",
        "V11 forged reactor arch 1 joint 2",
        "V11 forged reactor arch 1 joint 3",
        "V11 forged reactor arch 1 joint 4",
        "V11 forged reactor arch 1 joint 5",
        "V11 forged reactor arch 1 joint 6",
        "V11 forged reactor arch 1 segment 0",
        "V11 forged reactor arch 1 segment 1",
        "V11 forged reactor arch 1 segment 2",
        "V11 forged reactor arch 1 segment 3",
        "V11 forged reactor arch 1 segment 4",
        "V11 forged reactor arch 1 segment 5",
        "V11 forged reactor arch 1 segment 6",
        "V11 forged reactor arch 1 segment 7",
        "V11 forged reactor arch 2 joint 0",
        "V11 forged reactor arch 2 joint 1",
        "V11 forged reactor arch 2 joint 2",
        "V11 forged reactor arch 2 joint 3",
        "V11 forged reactor arch 2 joint 4",
        "V11 forged reactor arch 2 joint 5",
        "V11 forged reactor arch 2 joint 6",
        "V11 forged reactor arch 2 segment 0",
        "V11 forged reactor arch 2 segment 1",
        "V11 forged reactor arch 2 segment 2",
        "V11 forged reactor arch 2 segment 3",
        "V11 forged reactor arch 2 segment 4",
        "V11 forged reactor arch 2 segment 5",
        "V11 forged reactor arch 2 segment 6",
        "V11 forged reactor arch 2 segment 7",
        "V11 forged reactor arch 3 joint 0",
        "V11 forged reactor arch 3 joint 1",
        "V11 forged reactor arch 3 joint 2",
        "V11 forged reactor arch 3 joint 3",
        "V11 forged reactor arch 3 joint 4",
        "V11 forged reactor arch 3 joint 5",
        "V11 forged reactor arch 3 joint 6",
        "V11 forged reactor arch 3 segment 0",
        "V11 forged reactor arch 3 segment 1",
        "V11 forged reactor arch 3 segment 2",
        "V11 forged reactor arch 3 segment 3",
        "V11 forged reactor arch 3 segment 4",
        "V11 forged reactor arch 3 segment 5",
        "V11 forged reactor arch 3 segment 6",
        "V11 forged reactor arch 3 segment 7",
        "V11 forged reactor arch 4 joint 0",
        "V11 forged reactor arch 4 joint 1",
        "V11 forged reactor arch 4 joint 2",
        "V11 forged reactor arch 4 joint 3",
        "V11 forged reactor arch 4 joint 4",
        "V11 forged reactor arch 4 joint 5",
        "V11 forged reactor arch 4 joint 6",
        "V11 forged reactor arch 4 segment 0",
        "V11 forged reactor arch 4 segment 1",
        "V11 forged reactor arch 4 segment 2",
        "V11 forged reactor arch 4 segment 3",
        "V11 forged reactor arch 4 segment 4",
        "V11 forged reactor arch 4 segment 5",
        "V11 forged reactor arch 4 segment 6",
        "V11 forged reactor arch 4 segment 7",
        "V11 forged reactor arch 5 joint 0",
        "V11 forged reactor arch 5 joint 1",
        "V11 forged reactor arch 5 joint 2",
        "V11 forged reactor arch 5 joint 3",
        "V11 forged reactor arch 5 joint 4",
        "V11 forged reactor arch 5 joint 5",
        "V11 forged reactor arch 5 joint 6",
        "V11 forged reactor arch 5 segment 0",
        "V11 forged reactor arch 5 segment 1",
        "V11 forged reactor arch 5 segment 2",
        "V11 forged reactor arch 5 segment 3",
        "V11 forged reactor arch 5 segment 4",
        "V11 forged reactor arch 5 segment 5",
        "V11 forged reactor arch 5 segment 6",
        "V11 forged reactor arch 5 segment 7",
        "V11 forged reactor arch 6 joint 0",
        "V11 forged reactor arch 6 joint 1",
        "V11 forged reactor arch 6 joint 2",
        "V11 forged reactor arch 6 joint 3",
        "V11 forged reactor arch 6 joint 4",
        "V11 forged reactor arch 6 joint 5",
        "V11 forged reactor arch 6 joint 6",
        "V11 forged reactor arch 6 segment 0",
        "V11 forged reactor arch 6 segment 1",
        "V11 forged reactor arch 6 segment 2",
        "V11 forged reactor arch 6 segment 3",
        "V11 forged reactor arch 6 segment 4",
        "V11 forged reactor arch 6 segment 5",
        "V11 forged reactor arch 6 segment 6",
        "V11 forged reactor arch 6 segment 7",
        "V11 forged reactor arch 7 joint 0",
        "V11 forged reactor arch 7 joint 1",
        "V11 forged reactor arch 7 joint 2",
        "V11 forged reactor arch 7 joint 3",
        "V11 forged reactor arch 7 joint 4",
        "V11 forged reactor arch 7 joint 5",
        "V11 forged reactor arch 7 joint 6",
        "V11 forged reactor arch 7 segment 0",
        "V11 forged reactor arch 7 segment 1",
        "V11 forged reactor arch 7 segment 2",
        "V11 forged reactor arch 7 segment 3",
        "V11 forged reactor arch 7 segment 4",
        "V11 forged reactor arch 7 segment 5",
        "V11 forged reactor arch 7 segment 6",
        "V11 forged reactor arch 7 segment 7",
        "V11 longitudinal copper hazard rail 1 joint 0",
        "V11 longitudinal copper hazard rail 1 joint 1",
        "V11 longitudinal copper hazard rail 1 segment 0",
        "V11 longitudinal copper hazard rail 1 segment 1",
        "V11 longitudinal copper hazard rail 1 segment 2",
        "V11 longitudinal copper hazard rail -1 joint 0",
        "V11 longitudinal copper hazard rail -1 joint 1",
        "V11 longitudinal copper hazard rail -1 segment 0",
        "V11 longitudinal copper hazard rail -1 segment 1",
        "V11 longitudinal copper hazard rail -1 segment 2",
        "V11 longitudinal cyan service artery 1 joint 0",
        "V11 longitudinal cyan service artery 1 joint 1",
        "V11 longitudinal cyan service artery 1 segment 0",
        "V11 longitudinal cyan service artery 1 segment 1",
        "V11 longitudinal cyan service artery 1 segment 2",
        "V11 longitudinal cyan service artery -1 joint 0",
        "V11 longitudinal cyan service artery -1 joint 1",
        "V11 longitudinal cyan service artery -1 segment 0",
        "V11 longitudinal cyan service artery -1 segment 1",
        "V11 longitudinal cyan service artery -1 segment 2",
        "V11 lower containment wall 1",
        "V11 lower containment wall -1",
        "V11 overhead service cabinet 0",
        "V11 overhead service cabinet 1",
        "V11 overhead service cabinet 2",
        "V11 overhead service cabinet 3",
        "V11 overhead service cabinet 4",
        "V11 overhead service lamp 0",
        "V11 overhead service lamp 1",
        "V11 overhead service lamp 2",
        "V11 overhead service lamp 3",
        "V11 overhead service lamp 4",
        "V11 recessed exchange runway",
        "V11 runway center seam 0",
        "V11 runway center seam 1",
        "V11 runway center seam 2",
        "V11 runway center seam 3",
        "V11 runway center seam 4",
        "V11 runway center seam 5",
        "V11 runway center seam 6",
        "V11 runway center seam 7",
        "V11 runway center seam 8",
        "V11 runway center seam 9",
        "V11 runway inset plate 0",
        "V11 runway inset plate 1",
        "V11 runway inset plate 2",
        "V11 runway inset plate 3",
        "V11 runway inset plate 4",
        "V11 runway inset plate 5",
        "V11 runway inset plate 6",
        "V11 runway inset plate 7",
        "V11 runway inset plate 8",
        "V11 runway inset plate 9",
        "V11 runway panel edge 0 1",
        "V11 runway panel edge 0 -1",
        "V11 runway panel edge 1 1",
        "V11 runway panel edge 1 -1",
        "V11 runway panel edge 2 1",
        "V11 runway panel edge 2 -1",
        "V11 runway panel edge 3 1",
        "V11 runway panel edge 3 -1",
        "V11 runway panel edge 4 1",
        "V11 runway panel edge 4 -1",
        "V11 runway panel edge 5 1",
        "V11 runway panel edge 5 -1",
        "V11 runway panel edge 6 1",
        "V11 runway panel edge 6 -1",
        "V11 runway panel edge 7 1",
        "V11 runway panel edge 7 -1",
        "V11 runway panel edge 8 1",
        "V11 runway panel edge 8 -1",
        "V11 runway panel edge 9 1",
        "V11 runway panel edge 9 -1",
        "V11 side service upright 1 0 3.8",
        "V11 side service upright 1 0 3.56",
        "V11 side service upright 1 1 3.8",
        "V11 side service upright 1 1 3.56",
        "V11 side service upright 1 2 3.8",
        "V11 side service upright 1 2 3.56",
        "V11 side service upright 1 3 3.8",
        "V11 side service upright 1 3 3.56",
        "V11 side service upright 1 4 3.8",
        "V11 side service upright 1 4 3.56",
        "V11 side service upright 1 5 3.8",
        "V11 side service upright 1 5 3.56",
        "V11 side service upright 1 6 3.8",
        "V11 side service upright 1 6 3.56",
        "V11 side service upright 1 7 3.8",
        "V11 side service upright 1 7 3.56",
        "V11 side service upright -1 0 3.8",
        "V11 side service upright -1 0 3.56",
        "V11 side service upright -1 1 3.8",
        "V11 side service upright -1 1 3.56",
        "V11 side service upright -1 2 3.8",
        "V11 side service upright -1 2 3.56",
        "V11 side service upright -1 3 3.8",
        "V11 side service upright -1 3 3.56",
        "V11 side service upright -1 4 3.8",
        "V11 side service upright -1 4 3.56",
        "V11 side service upright -1 5 3.8",
        "V11 side service upright -1 5 3.56",
        "V11 side service upright -1 6 3.8",
        "V11 side service upright -1 6 3.56",
        "V11 side service upright -1 7 3.8",
        "V11 side service upright -1 7 3.56",
        "V11 terminal amber docking marker 1",
        "V11 terminal amber docking marker -1",
        "V11 terminal amber lock iris",
        "V11 terminal full shadow bulkhead",
        "V11 terminal iris blade 0",
        "V11 terminal iris blade 1",
        "V11 terminal iris blade 2",
        "V11 terminal iris blade 3",
        "V11 terminal iris blade 4",
        "V11 terminal iris blade 5",
        "V11 terminal iris blade 6",
        "V11 terminal iris blade 7",
        "V11 terminal iris blade 8",
        "V11 terminal iris blade 9",
        "V11 terminal iris blade 10",
        "V11 terminal iris blade 11",
        "V11 terminal layered armored backwall",
        "V11 terminal outer mechanical iris",
        "V11 terminal overhead articulated arm 1 joint 0",
        "V11 terminal overhead articulated arm 1 joint 1",
        "V11 terminal overhead articulated arm 1 segment 0",
        "V11 terminal overhead articulated arm 1 segment 1",
        "V11 terminal overhead articulated arm 1 segment 2",
        "V11 terminal overhead articulated arm -1 joint 0",
        "V11 terminal overhead articulated arm -1 joint 1",
        "V11 terminal overhead articulated arm -1 segment 0",
        "V11 terminal overhead articulated arm -1 segment 1",
        "V11 terminal overhead articulated arm -1 segment 2",
        "V11 terminal raised command dock",
        "V11 terminal reactor core",
        "V11 terminal recessed reactor well",
        "V11 terminal rose breach iris",
        "V11 upper containment shoulder 1",
        "V11 upper containment shoulder -1"
      ],
      "textures": [
        "reactor-deck",
        "reactor-wall",
        "reactor-lane"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/pulseReactorEncounterWorld.thumb.png",
      "quality": "candidate",
      "role": "world"
    },
  },
  "pulseRiderCraftA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseRiderCraftA.910e59fe.glb",
    hash: "sha256-910e59fe99379d9e689ab9eab95b523b43e073235091a7a1c0c42025455ebde8",
    integrity: {
      "version": 1,
      "digest": "sha256-910e59fe99379d9e689ab9eab95b523b43e073235091a7a1c0c42025455ebde8"
    },
    bounds: [
      2.053,
      0.98,
      2.2
    ],
    sizeBytes: 6567772,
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
        "sourcePath": "assets/idol/pulseRiderCraftA.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/pulseRiderCraftA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:59:35.666Z",
        "evidence": [
          "assets/idol/pulseRiderCraftA.idol.json"
        ],
        "checkedAt": "2026-11-25T15:59:35.666Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/pulseRiderCraftA.glb",
      "outputPath": "public/aura-assets/pulseRiderCraftA.910e59fe.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.027,
          0,
          -1.1
        ],
        "max": [
          1.027,
          0.98,
          1.1
        ],
        "size": [
          2.053,
          0.98,
          2.2
        ],
        "center": [
          0,
          0.49,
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
      "thumbnailUrl": "/aura-assets/pulseRiderCraftA.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "pulseRiderCraftB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseRiderCraftB.9957abd9.glb",
    hash: "sha256-9957abd93975fe52ee24b376b95f3077fd5e3bc46693130a3547090aeac3f439",
    integrity: {
      "version": 1,
      "digest": "sha256-9957abd93975fe52ee24b376b95f3077fd5e3bc46693130a3547090aeac3f439"
    },
    bounds: [
      2.043,
      1.828,
      2.2
    ],
    sizeBytes: 5459888,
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
        "sourcePath": "assets/idol/pulseRiderCraftB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/pulseRiderCraftB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:02:26.403Z",
        "evidence": [
          "assets/idol/pulseRiderCraftB.idol.json"
        ],
        "checkedAt": "2026-11-25T16:02:26.403Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/pulseRiderCraftB.glb",
      "outputPath": "public/aura-assets/pulseRiderCraftB.9957abd9.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.022,
          0,
          -1.1
        ],
        "max": [
          1.022,
          1.828,
          1.1
        ],
        "size": [
          2.043,
          1.828,
          2.2
        ],
        "center": [
          0,
          0.914,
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
      "thumbnailUrl": "/aura-assets/pulseRiderCraftB.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "pulseRiderCraftC": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseRiderCraftC.2147581f.glb",
    hash: "sha256-2147581fb9147d993979834b38b29ca985261f5ceecd6ed3ee7f31315381a3db",
    integrity: {
      "version": 1,
      "digest": "sha256-2147581fb9147d993979834b38b29ca985261f5ceecd6ed3ee7f31315381a3db"
    },
    bounds: [
      1.978,
      0.875,
      2.2
    ],
    sizeBytes: 7766880,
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
        "sourcePath": "assets/idol/pulseRiderCraftC.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/pulseRiderCraftC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:06:04.900Z",
        "evidence": [
          "assets/idol/pulseRiderCraftC.idol.json"
        ],
        "checkedAt": "2026-11-25T16:06:04.900Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/pulseRiderCraftC.glb",
      "outputPath": "public/aura-assets/pulseRiderCraftC.2147581f.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.989,
          0,
          -1.1
        ],
        "max": [
          0.989,
          0.875,
          1.1
        ],
        "size": [
          1.978,
          0.875,
          2.2
        ],
        "center": [
          0,
          0.437,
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
      "thumbnailUrl": "/aura-assets/pulseRiderCraftC.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "pulseRunnerCraft": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseRunnerCraft.0146f91b.glb",
    hash: "sha256-0146f91bb386b7e30494563b5b96f7204a1685f1c8dfbd343a698be02866dc3d",
    integrity: {
      "version": 1,
      "digest": "sha256-0146f91bb386b7e30494563b5b96f7204a1685f1c8dfbd343a698be02866dc3d"
    },
    bounds: [
      4.243,
      1.185,
      3.54
    ],
    sizeBytes: 538584,
    metadata: {
      "materials": [
        "V11 runner heat copper trim",
        "V11 runner ceramic edge",
        "V11 runner pearl panel shell",
        "V11 runner graphite underframe",
        "V11 runner phase emissive",
        "V11 runner smoked canopy"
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
      "humanoidStatus": "unknown",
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
        "nodeCount": 33,
        "meshCount": 33,
        "materialCount": 6,
        "textureCount": 2,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "V11 runner canopy dorsal spine",
          "V11 runner canopy forward frame",
          "V11 runner ceramic leading edge 1",
          "V11 runner ceramic leading edge -1",
          "V11 runner continuous arrowhead fuselage",
          "V11 runner copper wing cap 1",
          "V11 runner copper wing cap -1",
          "V11 runner dorsal stabilizer 1",
          "V11 runner dorsal stabilizer -1",
          "V11 runner forward shield collar",
          "V11 runner integrated cockpit canopy",
          "V11 runner nose light bar",
          "V11 runner recessed turbine nacelle 1",
          "V11 runner recessed turbine nacelle -1",
          "V11 runner rivet 1",
          "V11 runner rivet 2",
          "V11 runner rivet 3",
          "V11 runner rivet 4",
          "V11 runner swept delta wing 1",
          "V11 runner swept delta wing -1",
          "V11 runner turbine copper race 1",
          "V11 runner turbine copper race -1",
          "V11 runner turbine cyan aperture 1",
          "V11 runner turbine cyan aperture -1",
          "V11 runner turbine phase pupil 1",
          "V11 runner turbine phase pupil -1",
          "V11 runner ventral armored keel",
          "V11 runner wing service panel 1 0",
          "V11 runner wing service panel 1 1",
          "V11 runner wing service panel 1 2",
          "V11 runner wing service panel -1 0",
          "V11 runner wing service panel -1 1",
          "V11 runner wing service panel -1 2"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 33 nodes across 33 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/pulseRunnerCraft.0146f91b.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:08.630Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/pulseRunnerCraft.0146f91b.glb",
      "outputPath": "public/aura-assets/pulseRunnerCraft.0146f91b.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -2.121,
          -0.12,
          -1.96
        ],
        "max": [
          2.121,
          1.065,
          1.58
        ],
        "size": [
          4.243,
          1.185,
          3.54
        ],
        "center": [
          0,
          0.473,
          -0.19
        ],
        "maxDimension": 4.243,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "V11 runner heat copper trim",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 runner ceramic edge",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 runner pearl panel shell",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 runner graphite underframe",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 runner phase emissive",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 runner smoked canopy",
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
        "V11 runner canopy dorsal spine",
        "V11 runner canopy forward frame",
        "V11 runner ceramic leading edge 1",
        "V11 runner ceramic leading edge -1",
        "V11 runner continuous arrowhead fuselage",
        "V11 runner copper wing cap 1",
        "V11 runner copper wing cap -1",
        "V11 runner dorsal stabilizer 1",
        "V11 runner dorsal stabilizer -1",
        "V11 runner forward shield collar",
        "V11 runner integrated cockpit canopy",
        "V11 runner nose light bar",
        "V11 runner recessed turbine nacelle 1",
        "V11 runner recessed turbine nacelle -1",
        "V11 runner rivet 1",
        "V11 runner rivet 2",
        "V11 runner rivet 3",
        "V11 runner rivet 4",
        "V11 runner swept delta wing 1",
        "V11 runner swept delta wing -1",
        "V11 runner turbine copper race 1",
        "V11 runner turbine copper race -1",
        "V11 runner turbine cyan aperture 1",
        "V11 runner turbine cyan aperture -1",
        "V11 runner turbine phase pupil 1",
        "V11 runner turbine phase pupil -1",
        "V11 runner ventral armored keel",
        "V11 runner wing service panel 1 0",
        "V11 runner wing service panel 1 1",
        "V11 runner wing service panel 1 2",
        "V11 runner wing service panel -1 0",
        "V11 runner wing service panel -1 1",
        "V11 runner wing service panel -1 2"
      ],
      "textures": [
        "runner-shell",
        "runner-underframe"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/pulseRunnerCraft.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "pulseRunOverSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseRunOverSfx.9245490e.wav",
    hash: "sha256-9245490ea8b305ad05a71f1d2893f3e4a57bbfc770ef7aa00991bdf593d9521e",
    integrity: {
      "version": 1,
      "digest": "sha256-9245490ea8b305ad05a71f1d2893f3e4a57bbfc770ef7aa00991bdf593d9521e"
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
        "sourcePath": "assets/sfx/runOver.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:04.095Z"
      },
      "sourcePath": "assets/sfx/runOver.wav",
      "outputPath": "public/aura-assets/pulseRunOverSfx.9245490e.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseRunOverSfx.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseSectionRiseSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseSectionRiseSfx.6118617e.wav",
    hash: "sha256-6118617ebaf747ae03a3980e2f59ff0547c24d64c7a3d05f471a6d2fb8be9c76",
    integrity: {
      "version": 1,
      "digest": "sha256-6118617ebaf747ae03a3980e2f59ff0547c24d64c7a3d05f471a6d2fb8be9c76"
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
        "sourcePath": "assets/sfx/sectionRise.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:04.748Z"
      },
      "sourcePath": "assets/sfx/sectionRise.wav",
      "outputPath": "public/aura-assets/pulseSectionRiseSfx.6118617e.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseSectionRiseSfx.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseShieldBreakSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseShieldBreakSfx.11fdb891.wav",
    hash: "sha256-11fdb8917d84e0fdd81b0caecd20150c33f429b423fda41f5d7643657ed26be5",
    integrity: {
      "version": 1,
      "digest": "sha256-11fdb8917d84e0fdd81b0caecd20150c33f429b423fda41f5d7643657ed26be5"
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
        "sourcePath": "assets/sfx/shieldBreak.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:05.380Z"
      },
      "sourcePath": "assets/sfx/shieldBreak.wav",
      "outputPath": "public/aura-assets/pulseShieldBreakSfx.11fdb891.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseShieldBreakSfx.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseShieldHitSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseShieldHitSfx.6c2b8476.wav",
    hash: "sha256-6c2b8476915941ba9e3a4abbea5ae18e61fcc7e0dcf0a4754aa9223e92dbb20f",
    integrity: {
      "version": 1,
      "digest": "sha256-6c2b8476915941ba9e3a4abbea5ae18e61fcc7e0dcf0a4754aa9223e92dbb20f"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 30032,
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
        "sourcePath": "assets/sfx/shieldHit.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:06.005Z"
      },
      "sourcePath": "assets/sfx/shieldHit.wav",
      "outputPath": "public/aura-assets/pulseShieldHitSfx.6c2b8476.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseShieldHitSfx.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseSlideSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseSlideSfx.b88a1c77.wav",
    hash: "sha256-b88a1c77a16957811b71f00c2de012b4918af5f2e01fbdbe2409e83da3e210fc",
    integrity: {
      "version": 1,
      "digest": "sha256-b88a1c77a16957811b71f00c2de012b4918af5f2e01fbdbe2409e83da3e210fc"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 26504,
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
        "sourcePath": "assets/sfx/slide.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:06.630Z"
      },
      "sourcePath": "assets/sfx/slide.wav",
      "outputPath": "public/aura-assets/pulseSlideSfx.b88a1c77.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseSlideSfx.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
  "pulseSpeakerPylon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseSpeakerPylon.54721097.glb",
    hash: "sha256-54721097449723b0b9224a60b1dfe0746ef88f0e162a09629c0bcef58daf97cd",
    integrity: {
      "version": 1,
      "digest": "sha256-54721097449723b0b9224a60b1dfe0746ef88f0e162a09629c0bcef58daf97cd"
    },
    bounds: [
      1.218,
      3.2,
      1.23
    ],
    sizeBytes: 2598724,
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
        "sourcePath": "assets/idol/pulseSpeakerPylon.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/pulseSpeakerPylon.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:17:54.924Z",
        "evidence": [
          "assets/idol/pulseSpeakerPylon.idol.json"
        ],
        "checkedAt": "2026-11-25T16:17:54.924Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/pulseSpeakerPylon.glb",
      "outputPath": "public/aura-assets/pulseSpeakerPylon.54721097.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.609,
          0,
          -0.615
        ],
        "max": [
          0.609,
          3.2,
          0.615
        ],
        "size": [
          1.218,
          3.2,
          1.23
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
      "thumbnailUrl": "/aura-assets/pulseSpeakerPylon.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
  "pulseTerminalSentry": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseTerminalSentry.0d38226c.glb",
    hash: "sha256-0d38226c385a82c58b83554bcb240bf376ee4bf4f2430b90372eacc521b7ad61",
    integrity: {
      "version": 1,
      "digest": "sha256-0d38226c385a82c58b83554bcb240bf376ee4bf4f2430b90372eacc521b7ad61"
    },
    bounds: [
      5.02,
      3.779,
      1.764
    ],
    sizeBytes: 965460,
    metadata: {
      "materials": [
        "V11 sentry gunmetal panel shell",
        "V11 sentry exposed heat mechanics",
        "V11 sentry obsidian skeleton",
        "V11 sentry ivory armor plates",
        "V11 sentry furnace threat",
        "V11 sentry cyan optics"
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
        "nodeCount": 66,
        "meshCount": 66,
        "materialCount": 6,
        "textureCount": 2,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "V11 sentry armored reactor thorax",
          "V11 sentry articulated shoulder spar 1 joint 0",
          "V11 sentry articulated shoulder spar 1 joint 1",
          "V11 sentry articulated shoulder spar 1 segment 0",
          "V11 sentry articulated shoulder spar 1 segment 1",
          "V11 sentry articulated shoulder spar 1 segment 2",
          "V11 sentry articulated shoulder spar -1 joint 0",
          "V11 sentry articulated shoulder spar -1 joint 1",
          "V11 sentry articulated shoulder spar -1 segment 0",
          "V11 sentry articulated shoulder spar -1 segment 1",
          "V11 sentry articulated shoulder spar -1 segment 2",
          "V11 sentry brow inset",
          "V11 sentry cannon ceramic shroud 1",
          "V11 sentry cannon ceramic shroud -1",
          "V11 sentry cannon ember muzzle ring 1",
          "V11 sentry cannon ember muzzle ring -1",
          "V11 sentry cannon optic muzzle 1",
          "V11 sentry cannon optic muzzle -1",
          "V11 sentry central cyan optic",
          "V11 sentry crown antenna mast",
          "V11 sentry crown fin 1",
          "V11 sentry crown fin -1",
          "V11 sentry crown load ring",
          "V11 sentry crown threat ring",
          "V11 sentry crown warning beacon",
          "V11 sentry eye gimbal",
          "V11 sentry foot ceramic toe 1",
          "V11 sentry foot ceramic toe -1",
          "V11 sentry forearm heat vent 1 0",
          "V11 sentry forearm heat vent 1 1",
          "V11 sentry forearm heat vent 1 2",
          "V11 sentry forearm heat vent -1 0",
          "V11 sentry forearm heat vent -1 1",
          "V11 sentry forearm heat vent -1 2",
          "V11 sentry forward ceramic brow",
          "V11 sentry grounded talon 1",
          "V11 sentry grounded talon -1",
          "V11 sentry ivory threat wing 1",
          "V11 sentry ivory threat wing -1",
          "V11 sentry lower reliquary",
          "V11 sentry reactor copper race",
          "V11 sentry reactor outer threat ring",
          "V11 sentry recessed furnace iris",
          "V11 sentry reverse joint leg 1 joint 0",
          "V11 sentry reverse joint leg 1 joint 1",
          "V11 sentry reverse joint leg 1 segment 0",
          "V11 sentry reverse joint leg 1 segment 1",
          "V11 sentry reverse joint leg 1 segment 2",
          "V11 sentry reverse joint leg -1 joint 0",
          "V11 sentry reverse joint leg -1 joint 1",
          "V11 sentry reverse joint leg -1 segment 0",
          "V11 sentry reverse joint leg -1 segment 1",
          "V11 sentry reverse joint leg -1 segment 2",
          "V11 sentry rivet 1",
          "V11 sentry rivet 2",
          "V11 sentry rivet 3",
          "V11 sentry rivet 4",
          "V11 sentry rotary cannon housing 1",
          "V11 sentry rotary cannon housing -1",
          "V11 sentry shoulder armor pod 1",
          "V11 sentry shoulder armor pod -1",
          "V11 sentry shoulder optic ring 1",
          "V11 sentry shoulder optic ring -1",
          "V11 sentry shoulder service plate 1",
          "V11 sentry shoulder service plate -1",
          "V11 sentry throat guard"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 66 nodes across 66 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/pulseTerminalSentry.0d38226c.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:09.307Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/pulseTerminalSentry.0d38226c.glb",
      "outputPath": "public/aura-assets/pulseTerminalSentry.0d38226c.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -2.51,
          -0.019,
          -1.154
        ],
        "max": [
          2.51,
          3.76,
          0.61
        ],
        "size": [
          5.02,
          3.779,
          1.764
        ],
        "center": [
          0,
          1.871,
          -0.272
        ],
        "maxDimension": 5.02,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "V11 sentry gunmetal panel shell",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 sentry exposed heat mechanics",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 sentry obsidian skeleton",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 sentry ivory armor plates",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 sentry furnace threat",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "V11 sentry cyan optics",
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
        "V11 sentry armored reactor thorax",
        "V11 sentry articulated shoulder spar 1 joint 0",
        "V11 sentry articulated shoulder spar 1 joint 1",
        "V11 sentry articulated shoulder spar 1 segment 0",
        "V11 sentry articulated shoulder spar 1 segment 1",
        "V11 sentry articulated shoulder spar 1 segment 2",
        "V11 sentry articulated shoulder spar -1 joint 0",
        "V11 sentry articulated shoulder spar -1 joint 1",
        "V11 sentry articulated shoulder spar -1 segment 0",
        "V11 sentry articulated shoulder spar -1 segment 1",
        "V11 sentry articulated shoulder spar -1 segment 2",
        "V11 sentry brow inset",
        "V11 sentry cannon ceramic shroud 1",
        "V11 sentry cannon ceramic shroud -1",
        "V11 sentry cannon ember muzzle ring 1",
        "V11 sentry cannon ember muzzle ring -1",
        "V11 sentry cannon optic muzzle 1",
        "V11 sentry cannon optic muzzle -1",
        "V11 sentry central cyan optic",
        "V11 sentry crown antenna mast",
        "V11 sentry crown fin 1",
        "V11 sentry crown fin -1",
        "V11 sentry crown load ring",
        "V11 sentry crown threat ring",
        "V11 sentry crown warning beacon",
        "V11 sentry eye gimbal",
        "V11 sentry foot ceramic toe 1",
        "V11 sentry foot ceramic toe -1",
        "V11 sentry forearm heat vent 1 0",
        "V11 sentry forearm heat vent 1 1",
        "V11 sentry forearm heat vent 1 2",
        "V11 sentry forearm heat vent -1 0",
        "V11 sentry forearm heat vent -1 1",
        "V11 sentry forearm heat vent -1 2",
        "V11 sentry forward ceramic brow",
        "V11 sentry grounded talon 1",
        "V11 sentry grounded talon -1",
        "V11 sentry ivory threat wing 1",
        "V11 sentry ivory threat wing -1",
        "V11 sentry lower reliquary",
        "V11 sentry reactor copper race",
        "V11 sentry reactor outer threat ring",
        "V11 sentry recessed furnace iris",
        "V11 sentry reverse joint leg 1 joint 0",
        "V11 sentry reverse joint leg 1 joint 1",
        "V11 sentry reverse joint leg 1 segment 0",
        "V11 sentry reverse joint leg 1 segment 1",
        "V11 sentry reverse joint leg 1 segment 2",
        "V11 sentry reverse joint leg -1 joint 0",
        "V11 sentry reverse joint leg -1 joint 1",
        "V11 sentry reverse joint leg -1 segment 0",
        "V11 sentry reverse joint leg -1 segment 1",
        "V11 sentry reverse joint leg -1 segment 2",
        "V11 sentry rivet 1",
        "V11 sentry rivet 2",
        "V11 sentry rivet 3",
        "V11 sentry rivet 4",
        "V11 sentry rotary cannon housing 1",
        "V11 sentry rotary cannon housing -1",
        "V11 sentry shoulder armor pod 1",
        "V11 sentry shoulder armor pod -1",
        "V11 sentry shoulder optic ring 1",
        "V11 sentry shoulder optic ring -1",
        "V11 sentry shoulder service plate 1",
        "V11 sentry shoulder service plate -1",
        "V11 sentry throat guard"
      ],
      "textures": [
        "sentry-shell",
        "sentry-underframe"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/pulseTerminalSentry.thumb.png",
      "quality": "candidate",
      "role": "enemy"
    },
  },
  "pulseTunnelRib": {
    type: "model",
    format: "glb",
    url: "/aura-assets/pulseTunnelRib.5fc9b490.glb",
    hash: "sha256-5fc9b49078eb6ba83f907a8eb58f276544dea69125c4d77c052bc5f86d73a99a",
    integrity: {
      "version": 1,
      "digest": "sha256-5fc9b49078eb6ba83f907a8eb58f276544dea69125c4d77c052bc5f86d73a99a"
    },
    bounds: [
      3.245,
      0.311,
      4
    ],
    sizeBytes: 4280956,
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
        "sourcePath": "assets/idol/pulseTunnelRib.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/pulseTunnelRib.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:21:54.942Z",
        "evidence": [
          "assets/idol/pulseTunnelRib.idol.json"
        ],
        "checkedAt": "2026-11-25T16:21:54.942Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/pulseTunnelRib.glb",
      "outputPath": "public/aura-assets/pulseTunnelRib.5fc9b490.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.623,
          0,
          -2
        ],
        "max": [
          1.623,
          0.311,
          2
        ],
        "size": [
          3.245,
          0.311,
          4
        ],
        "center": [
          0,
          0.156,
          0
        ],
        "maxDimension": 4,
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
      "thumbnailUrl": "/aura-assets/pulseTunnelRib.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
  "pulseUiConfirmSfx": {
    type: "audio",
    format: "wav",
    url: "/aura-assets/pulseUiConfirmSfx.0f07af09.wav",
    hash: "sha256-0f07af091851320279eb7a5976df249e960f1328fbb3b70abb27b752730a5f27",
    integrity: {
      "version": 1,
      "digest": "sha256-0f07af091851320279eb7a5976df249e960f1328fbb3b70abb27b752730a5f27"
    },
    bounds: [
      0,
      0,
      0
    ],
    sizeBytes: 17684,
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
        "sourcePath": "assets/sfx/uiConfirm.wav",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Pulse Tunnel source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:47:07.250Z"
      },
      "sourcePath": "assets/sfx/uiConfirm.wav",
      "outputPath": "public/aura-assets/pulseUiConfirmSfx.0f07af09.wav",
      "license": "CC0-1.0",
      "author": "AuraOne",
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
      "thumbnailUrl": "/aura-assets/pulseUiConfirmSfx.thumb.svg",
      "quality": "candidate",
      "role": "audio"
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
