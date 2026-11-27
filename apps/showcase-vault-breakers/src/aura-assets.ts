import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "vaultBreakersBall": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "vaultBreakersFlipperReal": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "vaultBreakersMechanisms": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "vaultBreakersVaultDoor": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "vaultDoorMassive": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "vaultFlipperTrim": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "vaultGoldBars": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "vaultMechanism": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "vaultPremiumTable": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "vaultTargetBank": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "vaultBreakersBall": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultBreakersBall.49b8a09b.glb",
    hash: "sha256-49b8a09b2f9333b150eb24a9416073618c49bb11c7a48bc79174789791a17a31",
    integrity: {
      "version": 1,
      "digest": "sha256-49b8a09b2f9333b150eb24a9416073618c49bb11c7a48bc79174789791a17a31"
    },
    bounds: [
      0.28,
      0.28,
      0.28
    ],
    sizeBytes: 81692,
    metadata: {
      "materials": [
        "chrome-material"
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
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "chrome"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/vault-breakers-ball.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Vault Breakers source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:20.414Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/vault-breakers-ball.glb",
      "outputPath": "public/aura-assets/vaultBreakersBall.49b8a09b.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -0.14,
          -0.14,
          -0.14
        ],
        "max": [
          0.14,
          0.14,
          0.14
        ],
        "size": [
          0.28,
          0.28,
          0.28
        ],
        "center": [
          0,
          0,
          0
        ],
        "maxDimension": 0.28,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "chrome-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+Z",
        "upAxis": "+Y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+Z and upAxis=+Y."
        ]
      },
      "nodeNames": [
        "chrome"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/vaultBreakersBall.thumb.png",
      "quality": "candidate",
      "role": "product"
    },
  },
  "vaultBreakersFlipperReal": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultBreakersFlipperReal.ae70acd9.glb",
    hash: "sha256-ae70acd937068af1b31ab1316272c2dedb6072542ed714052d74aec2614a4d16",
    integrity: {
      "version": 1,
      "digest": "sha256-ae70acd937068af1b31ab1316272c2dedb6072542ed714052d74aec2614a4d16"
    },
    bounds: [
      5.235,
      1.394,
      1.86
    ],
    sizeBytes: 256700,
    metadata: {
      "materials": [
        "Material.002"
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
        "nodeCount": 6,
        "meshCount": 1,
        "materialCount": 1,
        "textureCount": 1,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "Sketchfab_model"
        ],
        "maxDepth": 4,
        "messages": [
          "Detected 6 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/vault-breakers-flipper-real.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Vault Breakers source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:21.048Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/vault-breakers-flipper-real.glb",
      "outputPath": "public/aura-assets/vaultBreakersFlipperReal.ae70acd9.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -2.692,
          -0.389,
          -0.93
        ],
        "max": [
          2.543,
          1.004,
          0.93
        ],
        "size": [
          5.235,
          1.394,
          1.86
        ],
        "center": [
          -0.075,
          0.308,
          0
        ],
        "maxDimension": 5.235,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "Material.002",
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
        "Sketchfab_model",
        "Root",
        "flipper",
        "flipper_0",
        "Sun",
        "Sun"
      ],
      "textures": [
        "image-0"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/vaultBreakersFlipperReal.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "vaultBreakersMechanisms": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultBreakersMechanisms.274e6bf9.glb",
    hash: "sha256-274e6bf9d38b2a7a6b78c977d8e0dc726d9139ae479c6af4a5c29dd5c237dbd6",
    integrity: {
      "version": 1,
      "digest": "sha256-274e6bf9d38b2a7a6b78c977d8e0dc726d9139ae479c6af4a5c29dd5c237dbd6"
    },
    bounds: [
      5.13,
      0.34,
      7.06
    ],
    sizeBytes: 460768,
    metadata: {
      "materials": [
        "brassMechanisms-material",
        "cyanMechanisms-material",
        "targetFaces-material",
        "slingshots-material",
        "laneGuides-material"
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
          "brassMechanisms",
          "cyanMechanisms",
          "targetFaces",
          "slingshots",
          "laneGuides"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 5 nodes across 5 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/vault-breakers-mechanisms.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Vault Breakers source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:21.741Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/vault-breakers-mechanisms.glb",
      "outputPath": "public/aura-assets/vaultBreakersMechanisms.274e6bf9.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -2.59,
          0,
          -3.81
        ],
        "max": [
          2.54,
          0.34,
          3.25
        ],
        "size": [
          5.13,
          0.34,
          7.06
        ],
        "center": [
          -0.025,
          0.17,
          -0.28
        ],
        "maxDimension": 7.06,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "brassMechanisms-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "cyanMechanisms-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "targetFaces-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "slingshots-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "laneGuides-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+Z",
        "upAxis": "+Y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+Z and upAxis=+Y."
        ]
      },
      "nodeNames": [
        "brassMechanisms",
        "cyanMechanisms",
        "targetFaces",
        "slingshots",
        "laneGuides"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/vaultBreakersMechanisms.thumb.png",
      "quality": "candidate",
      "role": "world"
    },
  },
  "vaultBreakersVaultDoor": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultBreakersVaultDoor.af04f8d4.glb",
    hash: "sha256-af04f8d4b05a9bf42d11b9248d406d74040022f7fae88b228cf3e5f277d60467",
    integrity: {
      "version": 1,
      "digest": "sha256-af04f8d4b05a9bf42d11b9248d406d74040022f7fae88b228cf3e5f277d60467"
    },
    bounds: [
      0.52,
      0.515,
      0.09
    ],
    sizeBytes: 35736,
    metadata: {
      "materials": [
        "rim-material",
        "disc-material",
        "wheel-material",
        "statusLeds-material"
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
          "rim",
          "disc",
          "wheel",
          "statusLeds"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 4 nodes across 4 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/vault-breakers-vault-door.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Vault Breakers source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:22.383Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/vault-breakers-vault-door.glb",
      "outputPath": "public/aura-assets/vaultBreakersVaultDoor.af04f8d4.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -0.26,
          -0.257,
          0
        ],
        "max": [
          0.26,
          0.257,
          0.09
        ],
        "size": [
          0.52,
          0.515,
          0.09
        ],
        "center": [
          0,
          0,
          0.045
        ],
        "maxDimension": 0.52,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "rim-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "disc-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "wheel-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "statusLeds-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        }
      ],
      "orientation": {
        "source": "gltf-extras",
        "forwardAxis": "+Z",
        "upAxis": "+Y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+Z and upAxis=+Y."
        ]
      },
      "nodeNames": [
        "rim",
        "disc",
        "wheel",
        "statusLeds"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/vaultBreakersVaultDoor.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "vaultDoorMassive": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultDoorMassive.837b905f.glb",
    hash: "sha256-837b905fd836b061c4585fbf39dfd9315cc84af040fe5338374b34b56cf38628",
    integrity: {
      "version": 1,
      "digest": "sha256-837b905fd836b061c4585fbf39dfd9315cc84af040fe5338374b34b56cf38628"
    },
    bounds: [
      2.126,
      2.2,
      1.339
    ],
    sizeBytes: 2769404,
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
        "sourcePath": "assets/idol/vaultDoorMassive.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/vaultDoorMassive.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:02:46.980Z",
        "evidence": [
          "assets/idol/vaultDoorMassive.idol.json"
        ],
        "checkedAt": "2026-11-25T16:02:46.980Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/vaultDoorMassive.glb",
      "outputPath": "public/aura-assets/vaultDoorMassive.837b905f.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.063,
          0,
          -0.669
        ],
        "max": [
          1.063,
          2.2,
          0.669
        ],
        "size": [
          2.126,
          2.2,
          1.339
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
      "thumbnailUrl": "/aura-assets/vaultDoorMassive.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "vaultFlipperTrim": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultFlipperTrim.453de507.glb",
    hash: "sha256-453de5073543e9e711f1f5181bdc65b437212f7185a6cec94d61ba34ecd06c2b",
    integrity: {
      "version": 1,
      "digest": "sha256-453de5073543e9e711f1f5181bdc65b437212f7185a6cec94d61ba34ecd06c2b"
    },
    bounds: [
      13.667,
      6.391,
      0.8
    ],
    sizeBytes: 2257012,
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
        "sourcePath": "assets/idol/vaultFlipperTrim.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/vaultFlipperTrim.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:04:37.817Z",
        "evidence": [
          "assets/idol/vaultFlipperTrim.idol.json"
        ],
        "checkedAt": "2026-11-25T16:04:37.817Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/vaultFlipperTrim.glb",
      "outputPath": "public/aura-assets/vaultFlipperTrim.453de507.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -6.834,
          0,
          -0.4
        ],
        "max": [
          6.834,
          6.391,
          0.4
        ],
        "size": [
          13.667,
          6.391,
          0.8
        ],
        "center": [
          0,
          3.196,
          0
        ],
        "maxDimension": 13.667,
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
      "thumbnailUrl": "/aura-assets/vaultFlipperTrim.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "vaultGoldBars": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultGoldBars.a6e3e652.glb",
    hash: "sha256-a6e3e65207d5ac1998b31c9501d02646adbe0a092a57680a5a7e61b0823d3e15",
    integrity: {
      "version": 1,
      "digest": "sha256-a6e3e65207d5ac1998b31c9501d02646adbe0a092a57680a5a7e61b0823d3e15"
    },
    bounds: [
      0.699,
      0.466,
      0.7
    ],
    sizeBytes: 2853780,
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
        "sourcePath": "assets/idol/vaultGoldBars.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/vaultGoldBars.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:12:07.687Z",
        "evidence": [
          "assets/idol/vaultGoldBars.idol.json"
        ],
        "checkedAt": "2026-11-25T16:12:07.687Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/vaultGoldBars.glb",
      "outputPath": "public/aura-assets/vaultGoldBars.a6e3e652.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.35,
          0,
          -0.35
        ],
        "max": [
          0.35,
          0.466,
          0.35
        ],
        "size": [
          0.699,
          0.466,
          0.7
        ],
        "center": [
          0,
          0.233,
          0
        ],
        "maxDimension": 0.7,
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
      "thumbnailUrl": "/aura-assets/vaultGoldBars.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "vaultMechanism": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultMechanism.86f78c37.glb",
    hash: "sha256-86f78c37ad98d4b67cd822ceb8048cb1c0fe8b935bc89346c8551165f8a1027d",
    integrity: {
      "version": 1,
      "digest": "sha256-86f78c37ad98d4b67cd822ceb8048cb1c0fe8b935bc89346c8551165f8a1027d"
    },
    bounds: [
      1.2,
      1.187,
      0.942
    ],
    sizeBytes: 5252436,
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
        "sourcePath": "assets/idol/vaultMechanism.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/vaultMechanism.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:20:05.142Z",
        "evidence": [
          "assets/idol/vaultMechanism.idol.json"
        ],
        "checkedAt": "2026-11-25T16:20:05.142Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/vaultMechanism.glb",
      "outputPath": "public/aura-assets/vaultMechanism.86f78c37.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.6,
          0,
          -0.471
        ],
        "max": [
          0.6,
          1.187,
          0.471
        ],
        "size": [
          1.2,
          1.187,
          0.942
        ],
        "center": [
          0,
          0.594,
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
      "thumbnailUrl": "/aura-assets/vaultMechanism.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "vaultPremiumTable": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultPremiumTable.52751844.glb",
    hash: "sha256-52751844121a43aa3c955b6388372ebc960a7d41003238440631f8532342f7e5",
    integrity: {
      "version": 1,
      "digest": "sha256-52751844121a43aa3c955b6388372ebc960a7d41003238440631f8532342f7e5"
    },
    bounds: [
      1.493,
      3.084,
      2.8
    ],
    sizeBytes: 3017708,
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
        "sourcePath": "assets/idol/vaultPremiumTable.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/vaultPremiumTable.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:59:10.577Z",
        "evidence": [
          "assets/idol/vaultPremiumTable.idol.json"
        ],
        "checkedAt": "2026-11-25T15:59:10.577Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/vaultPremiumTable.glb",
      "outputPath": "public/aura-assets/vaultPremiumTable.52751844.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.746,
          0,
          -1.4
        ],
        "max": [
          0.746,
          3.084,
          1.4
        ],
        "size": [
          1.493,
          3.084,
          2.8
        ],
        "center": [
          0,
          1.542,
          0
        ],
        "maxDimension": 3.084,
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
      "thumbnailUrl": "/aura-assets/vaultPremiumTable.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
  "vaultTargetBank": {
    type: "model",
    format: "glb",
    url: "/aura-assets/vaultTargetBank.5b5ede55.glb",
    hash: "sha256-5b5ede5574986740208bb092f5b788a06111531c2262feb8dffd14d4cdc0a646",
    integrity: {
      "version": 1,
      "digest": "sha256-5b5ede5574986740208bb092f5b788a06111531c2262feb8dffd14d4cdc0a646"
    },
    bounds: [
      2.327,
      1.72,
      1.3
    ],
    sizeBytes: 5118748,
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
        "sourcePath": "assets/idol/vaultTargetBank.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/vaultTargetBank.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:11:55.713Z",
        "evidence": [
          "assets/idol/vaultTargetBank.idol.json"
        ],
        "checkedAt": "2026-11-25T16:11:55.713Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/vaultTargetBank.glb",
      "outputPath": "public/aura-assets/vaultTargetBank.5b5ede55.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.164,
          0,
          -0.65
        ],
        "max": [
          1.164,
          1.72,
          0.65
        ],
        "size": [
          2.327,
          1.72,
          1.3
        ],
        "center": [
          0,
          0.86,
          0
        ],
        "maxDimension": 2.327,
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
      "thumbnailUrl": "/aura-assets/vaultTargetBank.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
