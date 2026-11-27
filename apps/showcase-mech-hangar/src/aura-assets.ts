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
  readonly "quaterniusCubeCrate": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "quaterniusFlyingGunDrone": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "quaterniusMech": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "quaterniusRobotEnemy": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "quaterniusRobotEnemyLarge": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "quaterniusRobotEnemyLargeGun": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "quaterniusWallModular": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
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
          "assets/idol/enemyMech.idol.json"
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
      "thumbnailUrl": "/aura-assets/enemyMech.thumb.png",
      "quality": "candidate",
      "role": "enemy"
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
          "assets/idol/hangarToolCart.idol.json"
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
      "thumbnailUrl": "/aura-assets/hangarToolCart.thumb.png",
      "quality": "candidate",
      "role": "prop"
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
          "assets/idol/mechArmLeft.idol.json"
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
      "thumbnailUrl": "/aura-assets/mechArmLeft.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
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
          "assets/idol/mechArmRight.idol.json"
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
      "thumbnailUrl": "/aura-assets/mechArmRight.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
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
          "assets/idol/mechLegs.idol.json"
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
      "thumbnailUrl": "/aura-assets/mechLegs.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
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
          "assets/idol/mechPilotA.idol.json"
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
      "thumbnailUrl": "/aura-assets/mechPilotA.thumb.png",
      "quality": "candidate",
      "role": "character"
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
          "assets/idol/mechTorso.idol.json"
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
      "thumbnailUrl": "/aura-assets/mechTorso.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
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
          "assets/idol/mechWeapon.idol.json"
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
      "thumbnailUrl": "/aura-assets/mechWeapon.thumb.png",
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
        "sourceFamily": "quaternius",
        "checkedAt": "2026-11-25T17:44:35.330Z"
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
  "quaterniusFlyingGunDrone": {
    type: "model",
    format: "glb",
    url: "/aura-assets/quaterniusFlyingGunDrone.0266e144.glb",
    hash: "sha256-0266e14449e36aa1086a2cdb1d5d34aa50ff3880754ccb9dee9d99f395798dd2",
    integrity: {
      "version": 1,
      "digest": "sha256-0266e14449e36aa1086a2cdb1d5d34aa50ff3880754ccb9dee9d99f395798dd2"
    },
    bounds: [
      2.271,
      0.696,
      1.228
    ],
    sizeBytes: 314124,
    metadata: {
      "materials": [
        "Material.002",
        "Material.001",
        "Material.004",
        "Material.003",
        "Material",
        "Grey",
        "LightGrey",
        "Main2",
        "Edge",
        "Main"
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
        "nodeCount": 22,
        "meshCount": 2,
        "materialCount": 10,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "RootNode"
        ],
        "maxDepth": 9,
        "messages": [
          "Detected 22 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/quaterniusFlyingGunDrone.0266e144.glb",
        "checkedAt": "2026-11-25T19:38:47.453Z",
        "sourcePage": "https://poly.pizza/m/UDTM6X1y9a",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Quaternius",
        "attribution": "Quaternius",
        "sourceFamily": "quaternius",
        "retrievedAt": "2026-10-07T10:22:38.597Z",
        "provenanceEvidence": [
          "Derivative of aura.library.json entry Robot Enemy Flying Gun (drone) acquired from Poly Pizza on 2026-10-07T10:22:38.597Z; current GLB hash differs because the rig was locally repaired/normalized during the retired-17 rebuild."
        ]
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/quaterniusFlyingGunDrone.0266e144.glb",
      "outputPath": "public/aura-assets/quaterniusFlyingGunDrone.0266e144.glb",
      "license": "CC0-1.0",
      "author": "Quaternius",
      "boundsMetadata": {
        "min": [
          -1.135,
          0.235,
          -0.41
        ],
        "max": [
          1.135,
          0.932,
          0.818
        ],
        "size": [
          2.271,
          0.696,
          1.228
        ],
        "center": [
          0,
          0.583,
          0.204
        ],
        "maxDimension": 2.271,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "Material.002",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Material.001",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Material.004",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Material.003",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Grey",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "LightGrey",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Main2",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Edge",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Main",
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
        "Sun.001",
        "Sun",
        "CharacterArmature",
        "Root",
        "Head",
        "Shoulder.L",
        "UpperArm.L",
        "LowerArm.L",
        "Hand.L",
        "Hand.L_end",
        "Shoulder.R",
        "UpperArm.R",
        "LowerArm.R",
        "Hand.R",
        "Hand.R_end",
        "Eye",
        "Eye_end",
        "Gun",
        "Gun_end",
        "Sphere.001",
        "Cube.000"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/quaterniusFlyingGunDrone.thumb.png",
      "quality": "candidate",
      "role": "unknown"
    },
  },
  "quaterniusMech": {
    type: "model",
    format: "glb",
    url: "/aura-assets/quaterniusMech.d61427de.glb",
    hash: "sha256-d61427def92c18148eaa9cebbc0dbd26b8e55ea5d048293840165077180bd181",
    integrity: {
      "version": 1,
      "digest": "sha256-d61427def92c18148eaa9cebbc0dbd26b8e55ea5d048293840165077180bd181"
    },
    bounds: [
      3.383,
      3.063,
      1.986
    ],
    sizeBytes: 672456,
    metadata: {
      "materials": [
        "Atlas"
      ],
      "animations": [
        "RobotArmature|Dance",
        "RobotArmature|Death",
        "RobotArmature|Hello",
        "RobotArmature|HitRecieve_1",
        "RobotArmature|HitRecieve_2",
        "RobotArmature|Idle",
        "RobotArmature|Jump",
        "RobotArmature|Jump_Landing",
        "RobotArmature|Jump_NoHeight",
        "RobotArmature|Kick",
        "RobotArmature|No",
        "RobotArmature|Pickup",
        "RobotArmature|Run",
        "RobotArmature|Shoot_Big",
        "RobotArmature|Shoot_Small",
        "RobotArmature|Walk",
        "RobotArmature|Yes"
      ],
      "animationClips": [
        "RobotArmature|Dance",
        "RobotArmature|Death",
        "RobotArmature|Hello",
        "RobotArmature|HitRecieve_1",
        "RobotArmature|HitRecieve_2",
        "RobotArmature|Idle",
        "RobotArmature|Jump",
        "RobotArmature|Jump_Landing",
        "RobotArmature|Jump_NoHeight",
        "RobotArmature|Kick",
        "RobotArmature|No",
        "RobotArmature|Pickup",
        "RobotArmature|Run",
        "RobotArmature|Shoot_Big",
        "RobotArmature|Shoot_Small",
        "RobotArmature|Walk",
        "RobotArmature|Yes"
      ],
      "animationClipDetails": [
        {
          "name": "RobotArmature|Dance",
          "duration": 0.791666686534882,
          "channelCount": 13
        },
        {
          "name": "RobotArmature|Death",
          "duration": 0.541666686534882,
          "channelCount": 15
        },
        {
          "name": "RobotArmature|Hello",
          "duration": 1.5,
          "channelCount": 9
        },
        {
          "name": "RobotArmature|HitRecieve_1",
          "duration": 0.5,
          "channelCount": 11
        },
        {
          "name": "RobotArmature|HitRecieve_2",
          "duration": 0.666666686534882,
          "channelCount": 11
        },
        {
          "name": "RobotArmature|Idle",
          "duration": 3.33333325386047,
          "channelCount": 9
        },
        {
          "name": "RobotArmature|Jump",
          "duration": 0.833333313465118,
          "channelCount": 13
        },
        {
          "name": "RobotArmature|Jump_Landing",
          "duration": 0.833333313465118,
          "channelCount": 9
        },
        {
          "name": "RobotArmature|Jump_NoHeight",
          "duration": 0.583333313465118,
          "channelCount": 9
        },
        {
          "name": "RobotArmature|Kick",
          "duration": 0.833333313465118,
          "channelCount": 14
        },
        {
          "name": "RobotArmature|No",
          "duration": 1.375,
          "channelCount": 9
        },
        {
          "name": "RobotArmature|Pickup",
          "duration": 1.375,
          "channelCount": 9
        },
        {
          "name": "RobotArmature|Run",
          "duration": 0.833333313465118,
          "channelCount": 13
        },
        {
          "name": "RobotArmature|Shoot_Big",
          "duration": 0.375,
          "channelCount": 11
        },
        {
          "name": "RobotArmature|Shoot_Small",
          "duration": 0.20833332836628,
          "channelCount": 9
        },
        {
          "name": "RobotArmature|Walk",
          "duration": 0.833333313465118,
          "channelCount": 13
        },
        {
          "name": "RobotArmature|Yes",
          "duration": 1.375,
          "channelCount": 9
        }
      ],
      "animationMetadata": {
        "clipCount": 17,
        "clips": [
          {
            "index": 0,
            "name": "RobotArmature|Dance",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.791666686534882,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 1,
            "name": "RobotArmature|Death",
            "channelCount": 15,
            "samplerCount": 15,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "PoleTarget.L",
              "PoleTarget.R",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.541666686534882,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 2,
            "name": "RobotArmature|Hello",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R"
            ],
            "duration": 1.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 3,
            "name": "RobotArmature|HitRecieve_1",
            "channelCount": 11,
            "samplerCount": 11,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 4,
            "name": "RobotArmature|HitRecieve_2",
            "channelCount": 11,
            "samplerCount": 11,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.666666686534882,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 5,
            "name": "RobotArmature|Idle",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R"
            ],
            "duration": 3.33333325386047,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999997138977392
          },
          {
            "index": 6,
            "name": "RobotArmature|Jump",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.833333313465118,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 7,
            "name": "RobotArmature|Jump_Landing",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R"
            ],
            "duration": 0.833333313465118,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 8,
            "name": "RobotArmature|Jump_NoHeight",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R"
            ],
            "duration": 0.583333313465118,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 9,
            "name": "RobotArmature|Kick",
            "channelCount": 14,
            "samplerCount": 14,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "PoleTarget.L",
              "PoleTarget.R",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.833333313465118,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 10,
            "name": "RobotArmature|No",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R"
            ],
            "duration": 1.375,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 11,
            "name": "RobotArmature|Pickup",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R"
            ],
            "duration": 1.375,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 12,
            "name": "RobotArmature|Run",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.833333313465118,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 13,
            "name": "RobotArmature|Shoot_Big",
            "channelCount": 11,
            "samplerCount": 11,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.375,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 14,
            "name": "RobotArmature|Shoot_Small",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R"
            ],
            "duration": 0.20833332836628,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 15,
            "name": "RobotArmature|Walk",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.833333313465118,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 16,
            "name": "RobotArmature|Yes",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation"
            ],
            "targetNodes": [
              "Body",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R"
            ],
            "duration": 1.375,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          }
        ],
        "messages": [
          "Detected 17 embedded animation clips."
        ]
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "skeleton": {
        "skinCount": 1,
        "jointCount": 13,
        "skins": [
          {
            "index": 0,
            "name": "skin-0",
            "jointCount": 13,
            "joints": [
              "Body",
              "Torso",
              "Chest",
              "Neck",
              "Head",
              "UpperLeg.L",
              "LowerLeg.L",
              "UpperLeg.R",
              "LowerLeg.R",
              "PoleTarget.L",
              "PoleTarget.R",
              "Foot.L",
              "Foot.R"
            ],
            "skeleton": "Body"
          }
        ],
        "messages": [
          "Detected 1 skin with 13 unique joints."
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
        "nodeCount": 23,
        "meshCount": 1,
        "materialCount": 1,
        "textureCount": 1,
        "animationClipCount": 17,
        "skinCount": 1,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "RootNode"
        ],
        "maxDepth": 8,
        "messages": [
          "Detected 23 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/quaternius-mech.glb",
        "sourcePage": "https://poly.pizza/m/2l4L8G0Z0D",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Quaternius",
        "sourceFamily": "quaternius",
        "checkedAt": "2026-11-25T17:44:37.304Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/quaternius-mech.glb",
      "outputPath": "public/aura-assets/quaterniusMech.d61427de.glb",
      "license": "CC0-1.0",
      "author": "Quaternius",
      "boundsMetadata": {
        "min": [
          -1.692,
          -0.019,
          -0.742
        ],
        "max": [
          1.692,
          3.044,
          1.243
        ],
        "size": [
          3.383,
          3.063,
          1.986
        ],
        "center": [
          0,
          1.513,
          0.251
        ],
        "maxDimension": 3.383,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "Atlas",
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
        "RobotArmature",
        "Body",
        "Torso",
        "Chest",
        "Neck",
        "Head",
        "Head_end",
        "UpperLeg.L",
        "LowerLeg.L",
        "LowerLeg.L_end",
        "UpperLeg.R",
        "LowerLeg.R",
        "LowerLeg.R_end",
        "PoleTarget.L",
        "PoleTarget.L_end",
        "PoleTarget.R",
        "PoleTarget.R_end",
        "Foot.L",
        "Foot.L_end",
        "Foot.R",
        "Foot.R_end",
        "FinnTheFrog"
      ],
      "textures": [
        "Atlas.png"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/quaterniusMech.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "quaterniusRobotEnemy": {
    type: "model",
    format: "glb",
    url: "/aura-assets/quaterniusRobotEnemy.22022ffc.glb",
    hash: "sha256-22022ffcbd02af23172f4eb3caeab8ac52d0e3a70de36b5c9b3f6649ebc69287",
    integrity: {
      "version": 1,
      "digest": "sha256-22022ffcbd02af23172f4eb3caeab8ac52d0e3a70de36b5c9b3f6649ebc69287"
    },
    bounds: [
      1.296,
      0.71,
      0.462
    ],
    sizeBytes: 556292,
    metadata: {
      "materials": [
        "Main2",
        "Main",
        "Edge",
        "Dark",
        "Eye"
      ],
      "animations": [
        "CharacterArmature|Attack",
        "CharacterArmature|Death",
        "CharacterArmature|Idle",
        "CharacterArmature|Jump",
        "CharacterArmature|Run",
        "CharacterArmature|Shoot",
        "CharacterArmature|Walk"
      ],
      "animationClips": [
        "CharacterArmature|Attack",
        "CharacterArmature|Death",
        "CharacterArmature|Idle",
        "CharacterArmature|Jump",
        "CharacterArmature|Run",
        "CharacterArmature|Shoot",
        "CharacterArmature|Walk"
      ],
      "animationClipDetails": [
        {
          "name": "CharacterArmature|Attack",
          "duration": 1.66666662693024,
          "channelCount": 11
        },
        {
          "name": "CharacterArmature|Death",
          "duration": 0.791666686534882,
          "channelCount": 13
        },
        {
          "name": "CharacterArmature|Idle",
          "duration": 1.875,
          "channelCount": 11
        },
        {
          "name": "CharacterArmature|Jump",
          "duration": 0.625,
          "channelCount": 13
        },
        {
          "name": "CharacterArmature|Run",
          "duration": 0.625,
          "channelCount": 14
        },
        {
          "name": "CharacterArmature|Shoot",
          "duration": 0.333333343267441,
          "channelCount": 11
        },
        {
          "name": "CharacterArmature|Walk",
          "duration": 1.66666662693024,
          "channelCount": 11
        }
      ],
      "animationMetadata": {
        "clipCount": 7,
        "clips": [
          {
            "index": 0,
            "name": "CharacterArmature|Attack",
            "channelCount": 11,
            "samplerCount": 11,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 1.66666662693024,
            "hasRootMotionCandidate": false,
            "frameRate": 24.00000143051156
          },
          {
            "index": 1,
            "name": "CharacterArmature|Death",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.791666686534882,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 2,
            "name": "CharacterArmature|Idle",
            "channelCount": 11,
            "samplerCount": 11,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 1.875,
            "hasRootMotionCandidate": false,
            "frameRate": 24.000005722047263
          },
          {
            "index": 3,
            "name": "CharacterArmature|Jump",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "PT.L",
              "Foot.R",
              "PT.R"
            ],
            "duration": 0.625,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 4,
            "name": "CharacterArmature|Run",
            "channelCount": 14,
            "samplerCount": 14,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.625,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 5,
            "name": "CharacterArmature|Shoot",
            "channelCount": 11,
            "samplerCount": 11,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.333333343267441,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 6,
            "name": "CharacterArmature|Walk",
            "channelCount": 11,
            "samplerCount": 11,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 1.66666662693024,
            "hasRootMotionCandidate": false,
            "frameRate": 24.00000143051156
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
        "jointCount": 15,
        "skins": [
          {
            "index": 0,
            "name": "skin-0",
            "jointCount": 15,
            "joints": [
              "Root",
              "Body",
              "Head",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Gun",
              "Foot.L",
              "PT.L",
              "Foot.R",
              "PT.R"
            ],
            "skeleton": "Root"
          }
        ],
        "messages": [
          "Detected 1 skin with 15 unique joints."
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
        "nodeCount": 27,
        "meshCount": 1,
        "materialCount": 5,
        "textureCount": 0,
        "animationClipCount": 7,
        "skinCount": 1,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "RootNode"
        ],
        "maxDepth": 8,
        "messages": [
          "Detected 27 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/quaterniusRobotEnemy.22022ffc.glb",
        "checkedAt": "2026-11-25T19:36:43.538Z",
        "sourcePage": "https://poly.pizza/m/1gNo5ezvmr",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Quaternius",
        "attribution": "Quaternius",
        "sourceFamily": "quaternius",
        "retrievedAt": "2026-10-07T10:22:26.470Z",
        "provenanceEvidence": [
          "Derivative of aura.library.json entry Robot Enemy acquired from Poly Pizza on 2026-10-07T10:22:26.470Z; current GLB hash differs because the rig was locally repaired/normalized during the retired-17 rebuild."
        ]
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/quaterniusRobotEnemy.22022ffc.glb",
      "outputPath": "public/aura-assets/quaterniusRobotEnemy.22022ffc.glb",
      "license": "CC0-1.0",
      "author": "Quaternius",
      "boundsMetadata": {
        "min": [
          -0.648,
          -0.004,
          -0.234
        ],
        "max": [
          0.648,
          0.707,
          0.229
        ],
        "size": [
          1.296,
          0.71,
          0.462
        ],
        "center": [
          0,
          0.351,
          -0.003
        ],
        "maxDimension": 1.296,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "Main2",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Main",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Edge",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Dark",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Eye",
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
        "CharacterArmature",
        "Root",
        "Body",
        "Head",
        "Head_end",
        "Leg1.L",
        "Leg2.L",
        "Leg3.L",
        "Leg3.L_end",
        "Leg1.R",
        "Leg2.R",
        "Leg3.R",
        "Leg3.R_end",
        "Eye",
        "Eye_end",
        "Gun",
        "Gun_end",
        "Foot.L",
        "Foot.L_end",
        "PT.L",
        "PT.L_end",
        "Foot.R",
        "Foot.R_end",
        "PT.R",
        "PT.R_end",
        "Enemy_Robot_2Legs"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/quaterniusRobotEnemy.thumb.png",
      "quality": "candidate",
      "role": "unknown"
    },
  },
  "quaterniusRobotEnemyLarge": {
    type: "model",
    format: "glb",
    url: "/aura-assets/quaterniusRobotEnemyLarge.1d21ee20.glb",
    hash: "sha256-1d21ee204a8080897623171baadcd3b4b10fd24c9c959eae2a94c0042a5462d7",
    integrity: {
      "version": 1,
      "digest": "sha256-1d21ee204a8080897623171baadcd3b4b10fd24c9c959eae2a94c0042a5462d7"
    },
    bounds: [
      1.447,
      1.075,
      0.968
    ],
    sizeBytes: 430964,
    metadata: {
      "materials": [
        "Edge",
        "Main2",
        "Dark",
        "Main",
        "Eye"
      ],
      "animations": [
        "CharacterArmature|Attack",
        "CharacterArmature|Attack.001",
        "CharacterArmature|Death",
        "CharacterArmature|Idle",
        "CharacterArmature|Jump",
        "CharacterArmature|Run",
        "CharacterArmature|Shoot",
        "CharacterArmature|Walk"
      ],
      "animationClips": [
        "CharacterArmature|Attack",
        "CharacterArmature|Attack.001",
        "CharacterArmature|Death",
        "CharacterArmature|Idle",
        "CharacterArmature|Jump",
        "CharacterArmature|Run",
        "CharacterArmature|Shoot",
        "CharacterArmature|Walk"
      ],
      "animationClipDetails": [
        {
          "name": "CharacterArmature|Attack",
          "duration": 1.33333337306976,
          "channelCount": 10
        },
        {
          "name": "CharacterArmature|Attack.001",
          "duration": 1.33333337306976,
          "channelCount": 10
        },
        {
          "name": "CharacterArmature|Death",
          "duration": 0.625,
          "channelCount": 13
        },
        {
          "name": "CharacterArmature|Idle",
          "duration": 1.5,
          "channelCount": 9
        },
        {
          "name": "CharacterArmature|Jump",
          "duration": 0.5,
          "channelCount": 13
        },
        {
          "name": "CharacterArmature|Run",
          "duration": 0.666666686534882,
          "channelCount": 14
        },
        {
          "name": "CharacterArmature|Shoot",
          "duration": 0.25,
          "channelCount": 9
        },
        {
          "name": "CharacterArmature|Walk",
          "duration": 1.33333337306976,
          "channelCount": 11
        }
      ],
      "animationMetadata": {
        "clipCount": 8,
        "clips": [
          {
            "index": 0,
            "name": "CharacterArmature|Attack",
            "channelCount": 10,
            "samplerCount": 10,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L"
            ],
            "duration": 1.33333337306976,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 1,
            "name": "CharacterArmature|Attack.001",
            "channelCount": 10,
            "samplerCount": 10,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L"
            ],
            "duration": 1.33333337306976,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 2,
            "name": "CharacterArmature|Death",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.625,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 3,
            "name": "CharacterArmature|Idle",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye"
            ],
            "duration": 1.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 4,
            "name": "CharacterArmature|Jump",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "PT.L",
              "Foot.R",
              "PT.R"
            ],
            "duration": 0.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 5,
            "name": "CharacterArmature|Run",
            "channelCount": 14,
            "samplerCount": 14,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.666666686534882,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 6,
            "name": "CharacterArmature|Shoot",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye"
            ],
            "duration": 0.25,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 7,
            "name": "CharacterArmature|Walk",
            "channelCount": 11,
            "samplerCount": 11,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 1.33333337306976,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          }
        ],
        "messages": [
          "Detected 8 embedded animation clips."
        ]
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "skeleton": {
        "skinCount": 2,
        "jointCount": 15,
        "skins": [
          {
            "index": 0,
            "name": "skin-0",
            "jointCount": 15,
            "joints": [
              "Root",
              "Body",
              "Head",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Gun",
              "Foot.L",
              "PT.L",
              "Foot.R",
              "PT.R"
            ],
            "skeleton": "Root"
          },
          {
            "index": 1,
            "name": "skin-1",
            "jointCount": 15,
            "joints": [
              "Root",
              "Body",
              "Head",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Gun",
              "Foot.L",
              "PT.L",
              "Foot.R",
              "PT.R"
            ],
            "skeleton": "Root"
          }
        ],
        "messages": [
          "Detected 2 skins with 15 unique joints."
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
        "nodeCount": 28,
        "meshCount": 2,
        "materialCount": 5,
        "textureCount": 0,
        "animationClipCount": 8,
        "skinCount": 2,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "RootNode"
        ],
        "maxDepth": 8,
        "messages": [
          "Detected 28 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/quaternius-robot-enemy-large.glb",
        "sourcePage": "https://poly.pizza/m/9h2N2a0Z0Z",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Quaternius",
        "sourceFamily": "quaternius",
        "checkedAt": "2026-11-25T17:44:38.680Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/quaternius-robot-enemy-large.glb",
      "outputPath": "public/aura-assets/quaterniusRobotEnemyLarge.1d21ee20.glb",
      "license": "CC0-1.0",
      "author": "Quaternius",
      "boundsMetadata": {
        "min": [
          -0.723,
          -0.004,
          -0.477
        ],
        "max": [
          0.723,
          1.072,
          0.491
        ],
        "size": [
          1.447,
          1.075,
          0.968
        ],
        "center": [
          0,
          0.534,
          0.007
        ],
        "maxDimension": 1.447,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "Edge",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Main2",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Dark",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Main",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Eye",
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
        "CharacterArmature",
        "Root",
        "Body",
        "Head",
        "Head_end",
        "Leg1.L",
        "Leg2.L",
        "Leg3.L",
        "Leg3.L_end",
        "Leg1.R",
        "Leg2.R",
        "Leg3.R",
        "Leg3.R_end",
        "Eye",
        "Eye_end",
        "Gun",
        "Gun_end",
        "Foot.L",
        "Foot.L_end",
        "PT.L",
        "PT.L_end",
        "Foot.R",
        "Foot.R_end",
        "PT.R",
        "PT.R_end",
        "Cube.005",
        "Sphere"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/quaterniusRobotEnemyLarge.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "quaterniusRobotEnemyLargeGun": {
    type: "model",
    format: "glb",
    url: "/aura-assets/quaterniusRobotEnemyLargeGun.5c5f5b28.glb",
    hash: "sha256-5c5f5b28c002592f590b23503c2cb98bf230293b165e56496d650bd6eeaafd9e",
    integrity: {
      "version": 1,
      "digest": "sha256-5c5f5b28c002592f590b23503c2cb98bf230293b165e56496d650bd6eeaafd9e"
    },
    bounds: [
      1.447,
      1.279,
      0.997
    ],
    sizeBytes: 711592,
    metadata: {
      "materials": [
        "Grey",
        "LightGrey",
        "Orange",
        "LightGreen",
        "Edge",
        "Main2",
        "Dark",
        "Main",
        "Eye"
      ],
      "animations": [
        "CharacterArmature|Attack",
        "CharacterArmature|Attack.001",
        "CharacterArmature|Death",
        "CharacterArmature|Idle",
        "CharacterArmature|Jump",
        "CharacterArmature|Run",
        "CharacterArmature|Shoot",
        "CharacterArmature|Walk"
      ],
      "animationClips": [
        "CharacterArmature|Attack",
        "CharacterArmature|Attack.001",
        "CharacterArmature|Death",
        "CharacterArmature|Idle",
        "CharacterArmature|Jump",
        "CharacterArmature|Run",
        "CharacterArmature|Shoot",
        "CharacterArmature|Walk"
      ],
      "animationClipDetails": [
        {
          "name": "CharacterArmature|Attack",
          "duration": 1.33333337306976,
          "channelCount": 10
        },
        {
          "name": "CharacterArmature|Attack.001",
          "duration": 1.33333337306976,
          "channelCount": 10
        },
        {
          "name": "CharacterArmature|Death",
          "duration": 0.625,
          "channelCount": 13
        },
        {
          "name": "CharacterArmature|Idle",
          "duration": 1.5,
          "channelCount": 9
        },
        {
          "name": "CharacterArmature|Jump",
          "duration": 0.5,
          "channelCount": 13
        },
        {
          "name": "CharacterArmature|Run",
          "duration": 0.666666686534882,
          "channelCount": 14
        },
        {
          "name": "CharacterArmature|Shoot",
          "duration": 0.25,
          "channelCount": 9
        },
        {
          "name": "CharacterArmature|Walk",
          "duration": 1.33333337306976,
          "channelCount": 11
        }
      ],
      "animationMetadata": {
        "clipCount": 8,
        "clips": [
          {
            "index": 0,
            "name": "CharacterArmature|Attack",
            "channelCount": 10,
            "samplerCount": 10,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L"
            ],
            "duration": 1.33333337306976,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 1,
            "name": "CharacterArmature|Attack.001",
            "channelCount": 10,
            "samplerCount": 10,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L"
            ],
            "duration": 1.33333337306976,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 2,
            "name": "CharacterArmature|Death",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.625,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 3,
            "name": "CharacterArmature|Idle",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye"
            ],
            "duration": 1.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 4,
            "name": "CharacterArmature|Jump",
            "channelCount": 13,
            "samplerCount": 13,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "PT.L",
              "Foot.R",
              "PT.R"
            ],
            "duration": 0.5,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 5,
            "name": "CharacterArmature|Run",
            "channelCount": 14,
            "samplerCount": 14,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 0.666666686534882,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 6,
            "name": "CharacterArmature|Shoot",
            "channelCount": 9,
            "samplerCount": 9,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye"
            ],
            "duration": 0.25,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          },
          {
            "index": 7,
            "name": "CharacterArmature|Walk",
            "channelCount": 11,
            "samplerCount": 11,
            "targetPaths": [
              "translation",
              "rotation",
              "scale"
            ],
            "targetNodes": [
              "Body",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Foot.L",
              "Foot.R"
            ],
            "duration": 1.33333337306976,
            "hasRootMotionCandidate": false,
            "frameRate": 23.999999284744284
          }
        ],
        "messages": [
          "Detected 8 embedded animation clips."
        ]
      },
      "humanoid": false,
      "humanoidStatus": "unknown",
      "humanoidConfidence": "low",
      "skeleton": {
        "skinCount": 1,
        "jointCount": 15,
        "skins": [
          {
            "index": 0,
            "name": "skin-0",
            "jointCount": 15,
            "joints": [
              "Root",
              "Body",
              "Head",
              "Leg1.L",
              "Leg2.L",
              "Leg3.L",
              "Leg1.R",
              "Leg2.R",
              "Leg3.R",
              "Eye",
              "Gun",
              "Foot.L",
              "PT.L",
              "Foot.R",
              "PT.R"
            ],
            "skeleton": "Root"
          }
        ],
        "messages": [
          "Detected 1 skin with 15 unique joints."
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
        "nodeCount": 27,
        "meshCount": 1,
        "materialCount": 9,
        "textureCount": 0,
        "animationClipCount": 8,
        "skinCount": 1,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "RootNode"
        ],
        "maxDepth": 8,
        "messages": [
          "Detected 27 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/quaternius-robot-enemy-large-gun.glb",
        "sourcePage": "https://poly.pizza/m/6k0d0l0z0A",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Quaternius",
        "sourceFamily": "quaternius",
        "checkedAt": "2026-11-25T17:44:39.339Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/quaternius-robot-enemy-large-gun.glb",
      "outputPath": "public/aura-assets/quaterniusRobotEnemyLargeGun.5c5f5b28.glb",
      "license": "CC0-1.0",
      "author": "Quaternius",
      "boundsMetadata": {
        "min": [
          -0.723,
          -0.004,
          -0.536
        ],
        "max": [
          0.723,
          1.275,
          0.461
        ],
        "size": [
          1.447,
          1.279,
          0.997
        ],
        "center": [
          0,
          0.636,
          -0.038
        ],
        "maxDimension": 1.447,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "Grey",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "LightGrey",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Orange",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "LightGreen",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Edge",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Main2",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Dark",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Main",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Eye",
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
        "CharacterArmature",
        "Root",
        "Body",
        "Head",
        "Head_end",
        "Leg1.L",
        "Leg2.L",
        "Leg3.L",
        "Leg3.L_end",
        "Leg1.R",
        "Leg2.R",
        "Leg3.R",
        "Leg3.R_end",
        "Eye",
        "Eye_end",
        "Gun",
        "Gun_end",
        "Foot.L",
        "Foot.L_end",
        "PT.L",
        "PT.L_end",
        "Foot.R",
        "Foot.R_end",
        "PT.R",
        "PT.R_end",
        "Cylinder.001"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/quaterniusRobotEnemyLargeGun.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "quaterniusWallModular": {
    type: "model",
    format: "glb",
    url: "/aura-assets/quaterniusWallModular.052a5ff5.glb",
    hash: "sha256-052a5ff5a468c946dcfe170d907a0c4554a96c7f253c89ff54e72fdf048d22c6",
    integrity: {
      "version": 1,
      "digest": "sha256-052a5ff5a468c946dcfe170d907a0c4554a96c7f253c89ff54e72fdf048d22c6"
    },
    bounds: [
      2.001,
      2.005,
      0.438
    ],
    sizeBytes: 91404,
    metadata: {
      "materials": [
        "Wall_Dark",
        "Wall_Medium",
        "Wall_Highlights"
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
        "materialCount": 3,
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
        "sourcePath": "public/aura-assets/quaternius-wall-modular.glb",
        "sourcePage": "https://poly.pizza/m/itasw0GWNf",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "Quaternius",
        "sourceFamily": "quaternius",
        "checkedAt": "2026-11-25T17:44:35.981Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/quaternius-wall-modular.glb",
      "outputPath": "public/aura-assets/quaterniusWallModular.052a5ff5.glb",
      "license": "CC0-1.0",
      "author": "Quaternius",
      "boundsMetadata": {
        "min": [
          -1,
          -1.002,
          -0.219
        ],
        "max": [
          1.001,
          1.003,
          0.219
        ],
        "size": [
          2.001,
          2.005,
          0.438
        ],
        "center": [
          0.001,
          0.001,
          0
        ],
        "maxDimension": 2.005,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "Wall_Dark",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Wall_Medium",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "alphaMode": "OPAQUE",
          "reasons": []
        },
        {
          "name": "Wall_Highlights",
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
        "Wall_Modular"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/quaterniusWallModular.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
