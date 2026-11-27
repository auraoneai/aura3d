import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "enemyMech": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "hangarToolCart": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "mechArmLeft": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "mechArmRight": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "mechLegs": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "mechPilotA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "mechTorso": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "mechWeapon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "enemyMech": {
    type: "model",
    format: "glb",
    url: "/aura-assets/enemyMech.946c3623.glb",
    hash: "sha256-946c362362a3d839b7f7cc05d32de4b73b2d92e3c5e8fce84d0bfaceff9b07b2",
    integrity: {
      "version": 1,
      "digest": "sha256-946c362362a3d839b7f7cc05d32de4b73b2d92e3c5e8fce84d0bfaceff9b07b2"
    },
    bounds: [
      4.178,
      4.2,
      2.878
    ],
    sizeBytes: 8348464,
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
        "sourcePath": "assets/idol/enemyMech.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/enemyMech.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:50:59.023Z",
        "evidence": [
          "assets/idol/enemyMech.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:50:59.023Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/enemyMech.glb",
      "outputPath": "public/aura-assets/enemyMech.946c3623.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -2.089,
          0,
          -1.439
        ],
        "max": [
          2.089,
          4.2,
          1.439
        ],
        "size": [
          4.178,
          4.2,
          2.878
        ],
        "center": [
          0,
          2.1,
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
        "assetHash": "sha256-946c362362a3d839b7f7cc05d32de4b73b2d92e3c5e8fce84d0bfaceff9b07b2",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:31:36.420Z",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=enemyMech",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/enemyMech.png",
          "sha256": "sha256-ef6021bc3776e305202654a7120fe7b6d140ab0c597492e26135de2131780c25",
          "assetHash": "sha256-946c362362a3d839b7f7cc05d32de4b73b2d92e3c5e8fce84d0bfaceff9b07b2",
          "checkedAt": "2026-11-26T06:31:36.420Z",
          "route": "tests/browser/r17-probe-mech-hangar-harness?asset=enemyMech"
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
      "thumbnailUrl": "/aura-assets/enemyMech.thumb.png",
      "quality": "candidate",
      "role": "enemy",
      "suitabilityReason": "enemyMech is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/enemyMech.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=enemyMech",
        "checkedAt": "2026-11-26T06:31:36.420Z",
        "sha256": "sha256-ef6021bc3776e305202654a7120fe7b6d140ab0c597492e26135de2131780c25",
        "assetHash": "sha256-946c362362a3d839b7f7cc05d32de4b73b2d92e3c5e8fce84d0bfaceff9b07b2",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 431501,
        "colorBuckets": 26,
        "foregroundBounds": {
          "x": 251,
          "y": 0,
          "width": 333,
          "height": 474
        }
      }
    },
  },
  "hangarToolCart": {
    type: "model",
    format: "glb",
    url: "/aura-assets/hangarToolCart.2923b328.glb",
    hash: "sha256-2923b32801b7f6cd8022983fe6b00f1de482d6de1a98f788fecefe647ca216c1",
    integrity: {
      "version": 1,
      "digest": "sha256-2923b32801b7f6cd8022983fe6b00f1de482d6de1a98f788fecefe647ca216c1"
    },
    bounds: [
      1.293,
      1.3,
      0.803
    ],
    sizeBytes: 2934456,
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
        "sourcePath": "assets/idol/hangarToolCart.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/hangarToolCart.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:58:37.612Z",
        "evidence": [
          "assets/idol/hangarToolCart.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:58:37.612Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/hangarToolCart.glb",
      "outputPath": "public/aura-assets/hangarToolCart.2923b328.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.646,
          0,
          -0.401
        ],
        "max": [
          0.646,
          1.3,
          0.401
        ],
        "size": [
          1.293,
          1.3,
          0.803
        ],
        "center": [
          0,
          0.65,
          0
        ],
        "maxDimension": 1.3,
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
        "assetHash": "sha256-2923b32801b7f6cd8022983fe6b00f1de482d6de1a98f788fecefe647ca216c1",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:31:39.293Z",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=hangarToolCart",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/hangarToolCart.png",
          "sha256": "sha256-98e372e3f7aa9ef95f57a9ffc85b8314b5f924f5dfa3db65a3f000c5ea0b776d",
          "assetHash": "sha256-2923b32801b7f6cd8022983fe6b00f1de482d6de1a98f788fecefe647ca216c1",
          "checkedAt": "2026-11-26T06:31:39.293Z",
          "route": "tests/browser/r17-probe-mech-hangar-harness?asset=hangarToolCart"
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
      "thumbnailUrl": "/aura-assets/hangarToolCart.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "hangarToolCart is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/hangarToolCart.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=hangarToolCart",
        "checkedAt": "2026-11-26T06:31:39.293Z",
        "sha256": "sha256-98e372e3f7aa9ef95f57a9ffc85b8314b5f924f5dfa3db65a3f000c5ea0b776d",
        "assetHash": "sha256-2923b32801b7f6cd8022983fe6b00f1de482d6de1a98f788fecefe647ca216c1",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 449310,
        "colorBuckets": 61,
        "foregroundBounds": {
          "x": 182,
          "y": 0,
          "width": 458,
          "height": 477
        }
      }
    },
  },
  "mechArmLeft": {
    type: "model",
    format: "glb",
    url: "/aura-assets/mechArmLeft.fbe3d8fa.glb",
    hash: "sha256-fbe3d8fa189ecaaa49543d1b5e0438b9dfee0c8b403b216319f8839d906ca65c",
    integrity: {
      "version": 1,
      "digest": "sha256-fbe3d8fa189ecaaa49543d1b5e0438b9dfee0c8b403b216319f8839d906ca65c"
    },
    bounds: [
      1.351,
      0.956,
      1.7
    ],
    sizeBytes: 3949284,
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
        "sourcePath": "assets/idol/mechArmLeft.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/mechArmLeft.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:41:38.686Z",
        "evidence": [
          "assets/idol/mechArmLeft.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:41:38.686Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/mechArmLeft.glb",
      "outputPath": "public/aura-assets/mechArmLeft.fbe3d8fa.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.675,
          0,
          -0.85
        ],
        "max": [
          0.675,
          0.956,
          0.85
        ],
        "size": [
          1.351,
          0.956,
          1.7
        ],
        "center": [
          0,
          0.478,
          0
        ],
        "maxDimension": 1.7,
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
        "assetHash": "sha256-fbe3d8fa189ecaaa49543d1b5e0438b9dfee0c8b403b216319f8839d906ca65c",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:31:42.546Z",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechArmLeft",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/mechArmLeft.png",
          "sha256": "sha256-6d9b9109d1bc7419ee7e68ef07d37796fc6841f279146d04088dcb236649c101",
          "assetHash": "sha256-fbe3d8fa189ecaaa49543d1b5e0438b9dfee0c8b403b216319f8839d906ca65c",
          "checkedAt": "2026-11-26T06:31:42.546Z",
          "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechArmLeft"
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
      "thumbnailUrl": "/aura-assets/mechArmLeft.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "mechArmLeft is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/mechArmLeft.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechArmLeft",
        "checkedAt": "2026-11-26T06:31:42.546Z",
        "sha256": "sha256-6d9b9109d1bc7419ee7e68ef07d37796fc6841f279146d04088dcb236649c101",
        "assetHash": "sha256-fbe3d8fa189ecaaa49543d1b5e0438b9dfee0c8b403b216319f8839d906ca65c",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 457958,
        "colorBuckets": 13,
        "foregroundBounds": {
          "x": 242,
          "y": 85,
          "width": 369,
          "height": 313
        }
      }
    },
  },
  "mechArmRight": {
    type: "model",
    format: "glb",
    url: "/aura-assets/mechArmRight.4610b0d0.glb",
    hash: "sha256-4610b0d094eea4650ab249c7f65dfd99e45c487269d49d2089ef00bcb36442bf",
    integrity: {
      "version": 1,
      "digest": "sha256-4610b0d094eea4650ab249c7f65dfd99e45c487269d49d2089ef00bcb36442bf"
    },
    bounds: [
      1.699,
      1.486,
      1.7
    ],
    sizeBytes: 4543628,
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
        "sourcePath": "assets/idol/mechArmRight.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/mechArmRight.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:43:28.169Z",
        "evidence": [
          "assets/idol/mechArmRight.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:43:28.169Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/mechArmRight.glb",
      "outputPath": "public/aura-assets/mechArmRight.4610b0d0.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.85,
          0,
          -0.85
        ],
        "max": [
          0.85,
          1.486,
          0.85
        ],
        "size": [
          1.699,
          1.486,
          1.7
        ],
        "center": [
          0,
          0.743,
          0
        ],
        "maxDimension": 1.7,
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
        "assetHash": "sha256-4610b0d094eea4650ab249c7f65dfd99e45c487269d49d2089ef00bcb36442bf",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:31:46.026Z",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechArmRight",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/mechArmRight.png",
          "sha256": "sha256-db892acc90a7ce0eed67c6f4b8b57fb891adc650f6c2ef52b394555d30334ada",
          "assetHash": "sha256-4610b0d094eea4650ab249c7f65dfd99e45c487269d49d2089ef00bcb36442bf",
          "checkedAt": "2026-11-26T06:31:46.026Z",
          "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechArmRight"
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
      "thumbnailUrl": "/aura-assets/mechArmRight.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "mechArmRight is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/mechArmRight.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechArmRight",
        "checkedAt": "2026-11-26T06:31:46.026Z",
        "sha256": "sha256-db892acc90a7ce0eed67c6f4b8b57fb891adc650f6c2ef52b394555d30334ada",
        "assetHash": "sha256-4610b0d094eea4650ab249c7f65dfd99e45c487269d49d2089ef00bcb36442bf",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 458148,
        "colorBuckets": 34,
        "foregroundBounds": {
          "x": 153,
          "y": 50,
          "width": 488,
          "height": 345
        }
      }
    },
  },
  "mechLegs": {
    type: "model",
    format: "glb",
    url: "/aura-assets/mechLegs.828983c6.glb",
    hash: "sha256-828983c64a30de7f8b444a4e910ff0190db36e8a53f962fcd76d635e01a71c9b",
    integrity: {
      "version": 1,
      "digest": "sha256-828983c64a30de7f8b444a4e910ff0190db36e8a53f962fcd76d635e01a71c9b"
    },
    bounds: [
      1.956,
      2.2,
      1.261
    ],
    sizeBytes: 5831808,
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
        "sourcePath": "assets/idol/mechLegs.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/mechLegs.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:45:39.137Z",
        "evidence": [
          "assets/idol/mechLegs.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:45:39.137Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/mechLegs.glb",
      "outputPath": "public/aura-assets/mechLegs.828983c6.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.978,
          0,
          -0.63
        ],
        "max": [
          0.978,
          2.2,
          0.63
        ],
        "size": [
          1.956,
          2.2,
          1.261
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
        "assetHash": "sha256-828983c64a30de7f8b444a4e910ff0190db36e8a53f962fcd76d635e01a71c9b",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:31:50.687Z",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechLegs",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/mechLegs.png",
          "sha256": "sha256-74a7f160e6c585e5443a7b32556c1eb75a2b565f88d879b89b74cb15c9d214cd",
          "assetHash": "sha256-828983c64a30de7f8b444a4e910ff0190db36e8a53f962fcd76d635e01a71c9b",
          "checkedAt": "2026-11-26T06:31:50.687Z",
          "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechLegs"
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
      "thumbnailUrl": "/aura-assets/mechLegs.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "mechLegs is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/mechLegs.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechLegs",
        "checkedAt": "2026-11-26T06:31:50.687Z",
        "sha256": "sha256-74a7f160e6c585e5443a7b32556c1eb75a2b565f88d879b89b74cb15c9d214cd",
        "assetHash": "sha256-828983c64a30de7f8b444a4e910ff0190db36e8a53f962fcd76d635e01a71c9b",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 435227,
        "colorBuckets": 22,
        "foregroundBounds": {
          "x": 203,
          "y": 0,
          "width": 397,
          "height": 500
        }
      }
    },
  },
  "mechPilotA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/mechPilotA.c91a8f0e.glb",
    hash: "sha256-c91a8f0ebd24c327f4e73d720f968981550e258b3ae6899ed65bdc89c76795d8",
    integrity: {
      "version": 1,
      "digest": "sha256-c91a8f0ebd24c327f4e73d720f968981550e258b3ae6899ed65bdc89c76795d8"
    },
    bounds: [
      0.959,
      0.999,
      0.171
    ],
    sizeBytes: 5235852,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "sit",
        "operate",
        "celebrate"
      ],
      "animationClips": [
        "idle",
        "sit",
        "operate",
        "celebrate"
      ],
      "animationClipDetails": [
        {
          "name": "idle",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "sit",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "operate",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "celebrate",
          "duration": 2.1666667461395264,
          "channelCount": 29
        }
      ],
      "animationMetadata": {
        "clipCount": 4,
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
            "duration": 2.1666667461395264,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          },
          {
            "index": 1,
            "name": "sit",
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
            "index": 2,
            "name": "operate",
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
            "index": 3,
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
            "duration": 2.1666667461395264,
            "hasRootMotionCandidate": false,
            "frameRate": 30.000028610256777
          }
        ],
        "messages": [
          "Detected 4 embedded animation clips."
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
        "animationClipCount": 4,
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
        "sourcePath": "assets/motion/mechPilotA.animated.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/mechPilotA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:53:57.393Z",
        "evidence": [
          "assets/idol/mechPilotA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:53:57.393Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/motion/mechPilotA.animated.glb",
      "outputPath": "public/aura-assets/mechPilotA.c91a8f0e.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.48,
          0,
          -0.086
        ],
        "max": [
          0.48,
          0.999,
          0.086
        ],
        "size": [
          0.959,
          0.999,
          0.171
        ],
        "center": [
          0,
          0.5,
          0
        ],
        "maxDimension": 0.999,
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
        "assetHash": "sha256-c91a8f0ebd24c327f4e73d720f968981550e258b3ae6899ed65bdc89c76795d8",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:31:53.986Z",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechPilotA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/mechPilotA.png",
          "sha256": "sha256-f876d89995f120f6f2d1886512d4f71cd1c00ec19104362162be2ececceb65de",
          "assetHash": "sha256-c91a8f0ebd24c327f4e73d720f968981550e258b3ae6899ed65bdc89c76795d8",
          "checkedAt": "2026-11-26T06:31:53.986Z",
          "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechPilotA"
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
      "thumbnailUrl": "/aura-assets/mechPilotA.thumb.png",
      "quality": "candidate",
      "role": "character",
      "suitabilityReason": "mechPilotA is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/mechPilotA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechPilotA",
        "checkedAt": "2026-11-26T06:31:53.986Z",
        "sha256": "sha256-f876d89995f120f6f2d1886512d4f71cd1c00ec19104362162be2ececceb65de",
        "assetHash": "sha256-c91a8f0ebd24c327f4e73d720f968981550e258b3ae6899ed65bdc89c76795d8",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 474354,
        "colorBuckets": 31,
        "foregroundBounds": {
          "x": 200,
          "y": 0,
          "width": 434,
          "height": 436
        }
      }
    },
  },
  "mechTorso": {
    type: "model",
    format: "glb",
    url: "/aura-assets/mechTorso.50a42306.glb",
    hash: "sha256-50a42306ca903bfbb3b1f10041e2092369d226fc8a3effc2c65d0eddced098e7",
    integrity: {
      "version": 1,
      "digest": "sha256-50a42306ca903bfbb3b1f10041e2092369d226fc8a3effc2c65d0eddced098e7"
    },
    bounds: [
      1.804,
      1.8,
      1.599
    ],
    sizeBytes: 4528208,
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
        "sourcePath": "assets/idol/mechTorso.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/mechTorso.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:39:53.386Z",
        "evidence": [
          "assets/idol/mechTorso.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:39:53.386Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/mechTorso.glb",
      "outputPath": "public/aura-assets/mechTorso.50a42306.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.902,
          0,
          -0.8
        ],
        "max": [
          0.902,
          1.8,
          0.8
        ],
        "size": [
          1.804,
          1.8,
          1.599
        ],
        "center": [
          0,
          0.9,
          0
        ],
        "maxDimension": 1.804,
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
        "assetHash": "sha256-50a42306ca903bfbb3b1f10041e2092369d226fc8a3effc2c65d0eddced098e7",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:31:58.297Z",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechTorso",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/mechTorso.png",
          "sha256": "sha256-6a0b946f5a68c7bc4a58e149a7fed32aa3a3f688a2e9b7e4d79ca36398198c31",
          "assetHash": "sha256-50a42306ca903bfbb3b1f10041e2092369d226fc8a3effc2c65d0eddced098e7",
          "checkedAt": "2026-11-26T06:31:58.297Z",
          "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechTorso"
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
      "thumbnailUrl": "/aura-assets/mechTorso.thumb.png",
      "quality": "candidate",
      "role": "vehicle",
      "suitabilityReason": "mechTorso is used as a drivable vehicle subject in this route, with inspected footprint, forward orientation evidence requirements, and dimensions appropriate for vehicle placement and motion.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/mechTorso.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechTorso",
        "checkedAt": "2026-11-26T06:31:58.297Z",
        "sha256": "sha256-6a0b946f5a68c7bc4a58e149a7fed32aa3a3f688a2e9b7e4d79ca36398198c31",
        "assetHash": "sha256-50a42306ca903bfbb3b1f10041e2092369d226fc8a3effc2c65d0eddced098e7",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 451904,
        "colorBuckets": 20,
        "foregroundBounds": {
          "x": 228,
          "y": 14,
          "width": 363,
          "height": 406
        }
      }
    },
  },
  "mechWeapon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/mechWeapon.caccf354.glb",
    hash: "sha256-caccf3546dec0f4600054e3df65968e750cc96dcd8346113a1b6305a6712b115",
    integrity: {
      "version": 1,
      "digest": "sha256-caccf3546dec0f4600054e3df65968e750cc96dcd8346113a1b6305a6712b115"
    },
    bounds: [
      2.187,
      2.392,
      2.1
    ],
    sizeBytes: 3277884,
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
        "sourcePath": "assets/idol/mechWeapon.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/mechWeapon.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:47:57.720Z",
        "evidence": [
          "assets/idol/mechWeapon.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:47:57.720Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/mechWeapon.glb",
      "outputPath": "public/aura-assets/mechWeapon.caccf354.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.094,
          0,
          -1.05
        ],
        "max": [
          1.094,
          2.392,
          1.05
        ],
        "size": [
          2.187,
          2.392,
          2.1
        ],
        "center": [
          0,
          1.196,
          0
        ],
        "maxDimension": 2.392,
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
        "assetHash": "sha256-caccf3546dec0f4600054e3df65968e750cc96dcd8346113a1b6305a6712b115",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:32:01.304Z",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechWeapon",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/mechWeapon.png",
          "sha256": "sha256-ca7fa7bbcd71d4a94815d32a477c4dddef3d4647d30482414850c928956dcccf",
          "assetHash": "sha256-caccf3546dec0f4600054e3df65968e750cc96dcd8346113a1b6305a6712b115",
          "checkedAt": "2026-11-26T06:32:01.304Z",
          "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechWeapon"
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
      "thumbnailUrl": "/aura-assets/mechWeapon.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "mechWeapon is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/mechWeapon.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-mech-hangar-harness?asset=mechWeapon",
        "checkedAt": "2026-11-26T06:32:01.304Z",
        "sha256": "sha256-ca7fa7bbcd71d4a94815d32a477c4dddef3d4647d30482414850c928956dcccf",
        "assetHash": "sha256-caccf3546dec0f4600054e3df65968e750cc96dcd8346113a1b6305a6712b115",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 432628,
        "colorBuckets": 44,
        "foregroundBounds": {
          "x": 167,
          "y": 1,
          "width": 461,
          "height": 433
        }
      }
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
