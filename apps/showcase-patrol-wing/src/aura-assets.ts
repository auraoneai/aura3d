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
    url: "/aura-assets/patrolDroneA.8e03a068.glb",
    hash: "sha256-8e03a068184c8ab72b96c210024b69f4c13a9ce00ca18160a0ec3f42755cef8a",
    integrity: {
      "version": 1,
      "digest": "sha256-8e03a068184c8ab72b96c210024b69f4c13a9ce00ca18160a0ec3f42755cef8a"
    },
    bounds: [
      2.411,
      0.75,
      2.4
    ],
    sizeBytes: 563844,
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
      "outputPath": "public/aura-assets/patrolDroneA.8e03a068.glb",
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
    url: "/aura-assets/patrolDroneB.166017f5.glb",
    hash: "sha256-166017f5da35a3960be884401cd8af4a3a09a2376afd11859bd9a61e67c83558",
    integrity: {
      "version": 1,
      "digest": "sha256-166017f5da35a3960be884401cd8af4a3a09a2376afd11859bd9a61e67c83558"
    },
    bounds: [
      1.2,
      0.454,
      1.199
    ],
    sizeBytes: 848460,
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
      "outputPath": "public/aura-assets/patrolDroneB.166017f5.glb",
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
    url: "/aura-assets/patrolFuelProp.cfbc63db.glb",
    hash: "sha256-cfbc63dbf960027403c27629a1fcde8fd87784cce0436a2746b9a46dc12df1aa",
    integrity: {
      "version": 1,
      "digest": "sha256-cfbc63dbf960027403c27629a1fcde8fd87784cce0436a2746b9a46dc12df1aa"
    },
    bounds: [
      1.174,
      1.144,
      1.2
    ],
    sizeBytes: 515620,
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
      "outputPath": "public/aura-assets/patrolFuelProp.cfbc63db.glb",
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
    url: "/aura-assets/patrolLandingPad.d7165d08.glb",
    hash: "sha256-d7165d0831a10fff496d2159cd2aad335c277f60488539aef1fb1f612a7e6aee",
    integrity: {
      "version": 1,
      "digest": "sha256-d7165d0831a10fff496d2159cd2aad335c277f60488539aef1fb1f612a7e6aee"
    },
    bounds: [
      6.991,
      3.851,
      8
    ],
    sizeBytes: 621236,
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
      "outputPath": "public/aura-assets/patrolLandingPad.d7165d08.glb",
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
    url: "/aura-assets/patrolPlaneA.efcd01ff.glb",
    hash: "sha256-efcd01ff1468c02d3e2abf9a2dc49eb34c8f7a6930d8fc71c36a7ddac00639fb",
    integrity: {
      "version": 1,
      "digest": "sha256-efcd01ff1468c02d3e2abf9a2dc49eb34c8f7a6930d8fc71c36a7ddac00639fb"
    },
    bounds: [
      7.289,
      4.098,
      7.2
    ],
    sizeBytes: 719600,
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
      "outputPath": "public/aura-assets/patrolPlaneA.efcd01ff.glb",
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
    url: "/aura-assets/patrolPlaneB.3b6da09b.glb",
    hash: "sha256-3b6da09b0b89cb1a90fa6c91d02848364c08609ba208c2f6af0857f02ec1fab3",
    integrity: {
      "version": 1,
      "digest": "sha256-3b6da09b0b89cb1a90fa6c91d02848364c08609ba208c2f6af0857f02ec1fab3"
    },
    bounds: [
      7.682,
      3.008,
      7.2
    ],
    sizeBytes: 717288,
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
      "outputPath": "public/aura-assets/patrolPlaneB.3b6da09b.glb",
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
    url: "/aura-assets/patrolPlaneC.e2449a4c.glb",
    hash: "sha256-e2449a4c321fa891b12ea38c42d252ccbe974d45fb02765f6ee14b8de8e98623",
    integrity: {
      "version": 1,
      "digest": "sha256-e2449a4c321fa891b12ea38c42d252ccbe974d45fb02765f6ee14b8de8e98623"
    },
    bounds: [
      7.228,
      3.742,
      7.2
    ],
    sizeBytes: 711380,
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
      "outputPath": "public/aura-assets/patrolPlaneC.e2449a4c.glb",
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
    url: "/aura-assets/patrolRadarTower.aa68266f.glb",
    hash: "sha256-aa68266f1b39cb5d65766b66dd27efd3560bbfb8ec1938ed06f7f7c2f04bb800",
    integrity: {
      "version": 1,
      "digest": "sha256-aa68266f1b39cb5d65766b66dd27efd3560bbfb8ec1938ed06f7f7c2f04bb800"
    },
    bounds: [
      4.116,
      7,
      5.072
    ],
    sizeBytes: 669300,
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
      "outputPath": "public/aura-assets/patrolRadarTower.aa68266f.glb",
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
