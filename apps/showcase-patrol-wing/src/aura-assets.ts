import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "patrolDroneA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolDroneB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolFuelProp": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolLandingPad": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolPlaneA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolPlaneB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolPlaneC": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolRadarTower": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolWingDroneA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolWingDroneB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolWingPadBeacon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "patrolWingPlane": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "patrolDroneA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolDroneA.5c79cec8.glb",
    hash: "sha256-5c79cec8627f75acb3b829a304cbd9aab603cb0626aa323edf20c1794cd18528",
    integrity: {
      "version": 1,
      "digest": "sha256-5c79cec8627f75acb3b829a304cbd9aab603cb0626aa323edf20c1794cd18528"
    },
    bounds: [
      2.411,
      0.75,
      2.4
    ],
    sizeBytes: 3306148,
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
        "sourcePath": "assets/idol/patrolDroneA.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/patrolDroneA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:11:58.538Z",
        "evidence": [
          "assets/idol/patrolDroneA.idol.json"
        ],
        "checkedAt": "2026-11-25T16:11:58.538Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/patrolDroneA.glb",
      "outputPath": "public/aura-assets/patrolDroneA.5c79cec8.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.205,
          0,
          -1.2
        ],
        "max": [
          1.205,
          0.75,
          1.2
        ],
        "size": [
          2.411,
          0.75,
          2.4
        ],
        "center": [
          0,
          0.375,
          0
        ],
        "maxDimension": 2.411,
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
      "thumbnailUrl": "/aura-assets/patrolDroneA.thumb.png",
      "quality": "candidate",
      "role": "enemy"
    },
  },
  "patrolDroneB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolDroneB.103a7a94.glb",
    hash: "sha256-103a7a9472238a0cf7efb2e2d6593d2802e1337e5175e8ec3f4ceca6ca55f0e2",
    integrity: {
      "version": 1,
      "digest": "sha256-103a7a9472238a0cf7efb2e2d6593d2802e1337e5175e8ec3f4ceca6ca55f0e2"
    },
    bounds: [
      1.2,
      0.454,
      1.199
    ],
    sizeBytes: 6730892,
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
        "sourcePath": "assets/idol/patrolDroneB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/patrolDroneB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:19:08.122Z",
        "evidence": [
          "assets/idol/patrolDroneB.idol.json"
        ],
        "checkedAt": "2026-11-25T16:19:08.122Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/patrolDroneB.glb",
      "outputPath": "public/aura-assets/patrolDroneB.103a7a94.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.6,
          0,
          -0.6
        ],
        "max": [
          0.6,
          0.454,
          0.6
        ],
        "size": [
          1.2,
          0.454,
          1.199
        ],
        "center": [
          0,
          0.227,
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
      "thumbnailUrl": "/aura-assets/patrolDroneB.thumb.png",
      "quality": "candidate",
      "role": "enemy"
    },
  },
  "patrolFuelProp": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolFuelProp.ee92252d.glb",
    hash: "sha256-ee92252d7254e0565cb3639df5820fcefed7dae3e6386d1b5763c8eb256ed50a",
    integrity: {
      "version": 1,
      "digest": "sha256-ee92252d7254e0565cb3639df5820fcefed7dae3e6386d1b5763c8eb256ed50a"
    },
    bounds: [
      1.174,
      1.144,
      1.2
    ],
    sizeBytes: 2830836,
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
        "sourcePath": "assets/idol/patrolFuelProp.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/patrolFuelProp.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:27:25.252Z",
        "evidence": [
          "assets/idol/patrolFuelProp.idol.json"
        ],
        "checkedAt": "2026-11-25T16:27:25.252Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/patrolFuelProp.glb",
      "outputPath": "public/aura-assets/patrolFuelProp.ee92252d.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.587,
          0,
          -0.6
        ],
        "max": [
          0.587,
          1.144,
          0.6
        ],
        "size": [
          1.174,
          1.144,
          1.2
        ],
        "center": [
          0,
          0.572,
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
      "thumbnailUrl": "/aura-assets/patrolFuelProp.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "patrolLandingPad": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolLandingPad.6cf9a9e8.glb",
    hash: "sha256-6cf9a9e860cd351ca2410189e2a2cee111b5cae654f08b6462881a79b3e8ad07",
    integrity: {
      "version": 1,
      "digest": "sha256-6cf9a9e860cd351ca2410189e2a2cee111b5cae654f08b6462881a79b3e8ad07"
    },
    bounds: [
      6.991,
      3.851,
      8
    ],
    sizeBytes: 3189084,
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
        "sourcePath": "assets/idol/patrolLandingPad.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/patrolLandingPad.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:21:02.248Z",
        "evidence": [
          "assets/idol/patrolLandingPad.idol.json"
        ],
        "checkedAt": "2026-11-25T16:21:02.248Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/patrolLandingPad.glb",
      "outputPath": "public/aura-assets/patrolLandingPad.6cf9a9e8.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -3.496,
          0,
          -4
        ],
        "max": [
          3.496,
          3.851,
          4
        ],
        "size": [
          6.991,
          3.851,
          8
        ],
        "center": [
          0,
          1.925,
          0
        ],
        "maxDimension": 8,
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
      "thumbnailUrl": "/aura-assets/patrolLandingPad.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
  "patrolPlaneA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolPlaneA.21a5ffa0.glb",
    hash: "sha256-21a5ffa0d96cbf4d25ff7d1d98144f1cf7d13fe80dd245f8e74b210f07b65cd1",
    integrity: {
      "version": 1,
      "digest": "sha256-21a5ffa0d96cbf4d25ff7d1d98144f1cf7d13fe80dd245f8e74b210f07b65cd1"
    },
    bounds: [
      7.289,
      4.098,
      7.2
    ],
    sizeBytes: 4149516,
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
        "sourcePath": "assets/idol/patrolPlaneA.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/patrolPlaneA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:59:35.987Z",
        "evidence": [
          "assets/idol/patrolPlaneA.idol.json"
        ],
        "checkedAt": "2026-11-25T15:59:35.987Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/patrolPlaneA.glb",
      "outputPath": "public/aura-assets/patrolPlaneA.21a5ffa0.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -3.645,
          0,
          -3.6
        ],
        "max": [
          3.645,
          4.098,
          3.6
        ],
        "size": [
          7.289,
          4.098,
          7.2
        ],
        "center": [
          0,
          2.049,
          0
        ],
        "maxDimension": 7.289,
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
      "thumbnailUrl": "/aura-assets/patrolPlaneA.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "patrolPlaneB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolPlaneB.057fc3bf.glb",
    hash: "sha256-057fc3bf6aac211b12fdee14a6e6f539960ecd9b92a3def39a261451249ecf9e",
    integrity: {
      "version": 1,
      "digest": "sha256-057fc3bf6aac211b12fdee14a6e6f539960ecd9b92a3def39a261451249ecf9e"
    },
    bounds: [
      7.682,
      3.008,
      7.2
    ],
    sizeBytes: 4331572,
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
        "sourcePath": "assets/idol/patrolPlaneB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/patrolPlaneB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:01:57.485Z",
        "evidence": [
          "assets/idol/patrolPlaneB.idol.json"
        ],
        "checkedAt": "2026-11-25T16:01:57.485Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/patrolPlaneB.glb",
      "outputPath": "public/aura-assets/patrolPlaneB.057fc3bf.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -3.841,
          0,
          -3.6
        ],
        "max": [
          3.841,
          3.008,
          3.6
        ],
        "size": [
          7.682,
          3.008,
          7.2
        ],
        "center": [
          0,
          1.504,
          0
        ],
        "maxDimension": 7.682,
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
      "thumbnailUrl": "/aura-assets/patrolPlaneB.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "patrolPlaneC": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolPlaneC.b0bbe436.glb",
    hash: "sha256-b0bbe43689a2ad8916e7f0667bce0214c656c4bbd6cb265db4db8d00da6d714f",
    integrity: {
      "version": 1,
      "digest": "sha256-b0bbe43689a2ad8916e7f0667bce0214c656c4bbd6cb265db4db8d00da6d714f"
    },
    bounds: [
      7.228,
      3.742,
      7.2
    ],
    sizeBytes: 4242716,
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
        "sourcePath": "assets/idol/patrolPlaneC.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/patrolPlaneC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:13:26.780Z",
        "evidence": [
          "assets/idol/patrolPlaneC.idol.json"
        ],
        "checkedAt": "2026-11-25T16:13:26.780Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/patrolPlaneC.glb",
      "outputPath": "public/aura-assets/patrolPlaneC.b0bbe436.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -3.614,
          0,
          -3.6
        ],
        "max": [
          3.614,
          3.742,
          3.6
        ],
        "size": [
          7.228,
          3.742,
          7.2
        ],
        "center": [
          0,
          1.871,
          0
        ],
        "maxDimension": 7.228,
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
      "thumbnailUrl": "/aura-assets/patrolPlaneC.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "patrolRadarTower": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolRadarTower.6f319154.glb",
    hash: "sha256-6f319154a31ab1348dffbd2019a3b5a8e238553ea07c9d94fcc692b8f8844f3c",
    integrity: {
      "version": 1,
      "digest": "sha256-6f319154a31ab1348dffbd2019a3b5a8e238553ea07c9d94fcc692b8f8844f3c"
    },
    bounds: [
      4.116,
      7,
      5.072
    ],
    sizeBytes: 3222884,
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
        "sourcePath": "assets/idol/patrolRadarTower.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/patrolRadarTower.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:23:18.126Z",
        "evidence": [
          "assets/idol/patrolRadarTower.idol.json"
        ],
        "checkedAt": "2026-11-25T16:23:18.126Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/patrolRadarTower.glb",
      "outputPath": "public/aura-assets/patrolRadarTower.6f319154.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -2.058,
          0,
          -2.536
        ],
        "max": [
          2.058,
          7,
          2.536
        ],
        "size": [
          4.116,
          7,
          5.072
        ],
        "center": [
          0,
          3.5,
          0
        ],
        "maxDimension": 7,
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
      "thumbnailUrl": "/aura-assets/patrolRadarTower.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
  "patrolWingDroneA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolWingDroneA.85a89a42.glb",
    hash: "sha256-85a89a42c35ab35aa6c39a8e187080b3868c5f90f8c2425f3d97ed3dfedd7250",
    integrity: {
      "version": 1,
      "digest": "sha256-85a89a42c35ab35aa6c39a8e187080b3868c5f90f8c2425f3d97ed3dfedd7250"
    },
    bounds: [
      1.545,
      0.64,
      1.8
    ],
    sizeBytes: 12156,
    metadata: {
      "materials": [
        "frame-material",
        "arms-material",
        "rotors-material",
        "eye-material"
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
          "frame",
          "arms",
          "rotors",
          "eye"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 4 nodes across 4 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/patrol-drone-a.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Patrol Wing source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:03.607Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/patrol-drone-a.glb",
      "outputPath": "public/aura-assets/patrolWingDroneA.85a89a42.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -0.72,
          -0.24,
          -0.9
        ],
        "max": [
          0.825,
          0.4,
          0.9
        ],
        "size": [
          1.545,
          0.64,
          1.8
        ],
        "center": [
          0.053,
          0.08,
          0
        ],
        "maxDimension": 1.8,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "frame-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "arms-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "rotors-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "eye-material",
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
        "frame",
        "arms",
        "rotors",
        "eye"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/patrolWingDroneA.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "patrolWingDroneB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolWingDroneB.d3bc4133.glb",
    hash: "sha256-d3bc4133591fa9a6c6770217744b06ee9e3d9a3db626d7baecc141db10a4e6e2",
    integrity: {
      "version": 1,
      "digest": "sha256-d3bc4133591fa9a6c6770217744b06ee9e3d9a3db626d7baecc141db10a4e6e2"
    },
    bounds: [
      1.545,
      0.6,
      1.52
    ],
    sizeBytes: 12152,
    metadata: {
      "materials": [
        "frame-material",
        "arms-material",
        "rotors-material",
        "eye-material"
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
          "frame",
          "arms",
          "rotors",
          "eye"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 4 nodes across 4 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/patrol-drone-b.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Patrol Wing source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:04.270Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/patrol-drone-b.glb",
      "outputPath": "public/aura-assets/patrolWingDroneB.d3bc4133.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -0.72,
          -0.2,
          -0.76
        ],
        "max": [
          0.825,
          0.4,
          0.76
        ],
        "size": [
          1.545,
          0.6,
          1.52
        ],
        "center": [
          0.053,
          0.1,
          0
        ],
        "maxDimension": 1.545,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "frame-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "arms-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "rotors-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "eye-material",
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
        "frame",
        "arms",
        "rotors",
        "eye"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/patrolWingDroneB.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "patrolWingPadBeacon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolWingPadBeacon.e91f8211.glb",
    hash: "sha256-e91f821164182982b3223a1ba7055c74c76cf80ffc081140269aea7dcf3de0e4",
    integrity: {
      "version": 1,
      "digest": "sha256-e91f821164182982b3223a1ba7055c74c76cf80ffc081140269aea7dcf3de0e4"
    },
    bounds: [
      4.4,
      0.54,
      4.4
    ],
    sizeBytes: 9764,
    metadata: {
      "materials": [
        "deck-material",
        "ring-material",
        "beacons-material"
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
        "nodeCount": 3,
        "meshCount": 3,
        "materialCount": 3,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "deck",
          "ring",
          "beacons"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 3 nodes across 3 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/patrol-pad-beacon.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Patrol Wing source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:04.916Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/patrol-pad-beacon.glb",
      "outputPath": "public/aura-assets/patrolWingPadBeacon.e91f8211.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -2.2,
          -0.18,
          -2.2
        ],
        "max": [
          2.2,
          0.36,
          2.2
        ],
        "size": [
          4.4,
          0.54,
          4.4
        ],
        "center": [
          0,
          0.09,
          0
        ],
        "maxDimension": 4.4,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "deck-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "ring-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "beacons-material",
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
        "deck",
        "ring",
        "beacons"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/patrolWingPadBeacon.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "patrolWingPlane": {
    type: "model",
    format: "glb",
    url: "/aura-assets/patrolWingPlane.59b5f485.glb",
    hash: "sha256-59b5f48521f44ec5c56ce95b3d58a4e8c9eb99d7b02e0a36a44429631df09ade",
    integrity: {
      "version": 1,
      "digest": "sha256-59b5f48521f44ec5c56ce95b3d58a4e8c9eb99d7b02e0a36a44429631df09ade"
    },
    bounds: [
      2.96,
      0.88,
      3.56
    ],
    sizeBytes: 22952,
    metadata: {
      "materials": [
        "fuselage-material",
        "canopy-material",
        "wing-material",
        "trim-material",
        "tail-material",
        "engines-material"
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
        "meshCount": 6,
        "materialCount": 6,
        "textureCount": 0,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "fuselage",
          "canopy",
          "wing",
          "trim",
          "tail",
          "engines"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 6 nodes across 6 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/patrol-plane.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Patrol Wing source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:46:05.560Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/patrol-plane.glb",
      "outputPath": "public/aura-assets/patrolWingPlane.59b5f485.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -1.44,
          -0.3,
          -1.78
        ],
        "max": [
          1.52,
          0.58,
          1.78
        ],
        "size": [
          2.96,
          0.88,
          3.56
        ],
        "center": [
          0.04,
          0.14,
          0
        ],
        "maxDimension": 3.56,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "fuselage-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "canopy-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "wing-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "trim-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "tail-material",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "engines-material",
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
        "fuselage",
        "canopy",
        "wing",
        "trim",
        "tail",
        "engines"
      ],
      "textures": [],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/patrolWingPlane.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
