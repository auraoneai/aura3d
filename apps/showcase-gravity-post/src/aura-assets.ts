import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "gravityMailBuoy": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gravityPlanetEarth": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gravityPlanetProp": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gravityPostalShipA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gravityPostalShipB": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gravityPostalShipC": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gravityPostCourierSkiff": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gravityPostDockBeacon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gravityServiceDrone": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gravityStationModule": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "gravityMailBuoy": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityMailBuoy.5764d623.glb",
    hash: "sha256-5764d6230a8fb01fdec77efd8b4b00fda1729b54dca9fe05e8a057e9b6bfa055",
    integrity: {
      "version": 1,
      "digest": "sha256-5764d6230a8fb01fdec77efd8b4b00fda1729b54dca9fe05e8a057e9b6bfa055"
    },
    bounds: [
      1.065,
      1.2,
      0.923
    ],
    sizeBytes: 2022520,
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
        "sourcePath": "assets/idol/gravityMailBuoy.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/gravityMailBuoy.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:20:02.699Z",
        "evidence": [
          "assets/idol/gravityMailBuoy.idol.json"
        ],
        "checkedAt": "2026-11-25T16:20:02.699Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/gravityMailBuoy.glb",
      "outputPath": "public/aura-assets/gravityMailBuoy.5764d623.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.533,
          0,
          -0.462
        ],
        "max": [
          0.533,
          1.2,
          0.462
        ],
        "size": [
          1.065,
          1.2,
          0.923
        ],
        "center": [
          0,
          0.6,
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
      "thumbnailUrl": "/aura-assets/gravityMailBuoy.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "gravityPlanetEarth": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityPlanetEarth.05a5aea9.glb",
    hash: "sha256-05a5aea99db8ab472487a06debc3b5d0b2cae7636a1a6b9ecfa40b7d1722ba23",
    integrity: {
      "version": 1,
      "digest": "sha256-05a5aea99db8ab472487a06debc3b5d0b2cae7636a1a6b9ecfa40b7d1722ba23"
    },
    bounds: [
      1000,
      996.647,
      1000
    ],
    sizeBytes: 12916400,
    metadata: {
      "materials": [
        "Default OBJ"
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
        "textureCount": 2,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "Cube.001"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 1 node across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/gravityPlanetEarth.05a5aea9.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Gravity Post source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:48:14.777Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/gravityPlanetEarth.05a5aea9.glb",
      "outputPath": "public/aura-assets/gravityPlanetEarth.05a5aea9.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -500,
          -498.324,
          -500
        ],
        "max": [
          500,
          498.323,
          500
        ],
        "size": [
          1000,
          996.647,
          1000
        ],
        "center": [
          0,
          0,
          0
        ],
        "maxDimension": 1000,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "Default OBJ",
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
        "Cube.001"
      ],
      "textures": [
        "earth_norm.jpg",
        "earth_diff.jpg"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/gravityPlanetEarth.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
  "gravityPlanetProp": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityPlanetProp.39decb48.glb",
    hash: "sha256-39decb4891beac336276cee9e608cd3b9279e86a004c3e70950e9564cd636adf",
    integrity: {
      "version": 1,
      "digest": "sha256-39decb4891beac336276cee9e608cd3b9279e86a004c3e70950e9564cd636adf"
    },
    bounds: [
      3.851,
      3.999,
      4
    ],
    sizeBytes: 1746196,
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
        "sourcePath": "assets/idol/gravityPlanetProp.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/gravityPlanetProp.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:24:59.839Z",
        "evidence": [
          "assets/idol/gravityPlanetProp.idol.json"
        ],
        "checkedAt": "2026-11-25T16:24:59.839Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/gravityPlanetProp.glb",
      "outputPath": "public/aura-assets/gravityPlanetProp.39decb48.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.926,
          0,
          -2
        ],
        "max": [
          1.926,
          3.999,
          2
        ],
        "size": [
          3.851,
          3.999,
          4
        ],
        "center": [
          0,
          1.999,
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
      "thumbnailUrl": "/aura-assets/gravityPlanetProp.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "gravityPostalShipA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityPostalShipA.0a74714f.glb",
    hash: "sha256-0a74714f2763f937a95d3b99dc7d8a898cc2a7ad4f43494a1d46999ac4dc8006",
    integrity: {
      "version": 1,
      "digest": "sha256-0a74714f2763f937a95d3b99dc7d8a898cc2a7ad4f43494a1d46999ac4dc8006"
    },
    bounds: [
      4.886,
      3.719,
      3.2
    ],
    sizeBytes: 4854816,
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
        "sourcePath": "assets/idol/gravityPostalShipA.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/gravityPostalShipA.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:02:25.922Z",
        "evidence": [
          "assets/idol/gravityPostalShipA.idol.json"
        ],
        "checkedAt": "2026-11-25T16:02:25.922Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/gravityPostalShipA.glb",
      "outputPath": "public/aura-assets/gravityPostalShipA.0a74714f.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -2.443,
          0,
          -1.6
        ],
        "max": [
          2.443,
          3.719,
          1.6
        ],
        "size": [
          4.886,
          3.719,
          3.2
        ],
        "center": [
          0,
          1.86,
          0
        ],
        "maxDimension": 4.886,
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
      "thumbnailUrl": "/aura-assets/gravityPostalShipA.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "gravityPostalShipB": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityPostalShipB.1e53707e.glb",
    hash: "sha256-1e53707e3f0d5df85a17d23cd204c281fae987ed41eebebfd9f68408f6c22558",
    integrity: {
      "version": 1,
      "digest": "sha256-1e53707e3f0d5df85a17d23cd204c281fae987ed41eebebfd9f68408f6c22558"
    },
    bounds: [
      5.946,
      4.343,
      3.2
    ],
    sizeBytes: 4590184,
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
        "sourcePath": "assets/idol/gravityPostalShipB.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/gravityPostalShipB.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:03:40.350Z",
        "evidence": [
          "assets/idol/gravityPostalShipB.idol.json"
        ],
        "checkedAt": "2026-11-25T16:03:40.350Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/gravityPostalShipB.glb",
      "outputPath": "public/aura-assets/gravityPostalShipB.1e53707e.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -2.973,
          0,
          -1.6
        ],
        "max": [
          2.973,
          4.343,
          1.6
        ],
        "size": [
          5.946,
          4.343,
          3.2
        ],
        "center": [
          0,
          2.171,
          0
        ],
        "maxDimension": 5.946,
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
      "thumbnailUrl": "/aura-assets/gravityPostalShipB.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "gravityPostalShipC": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityPostalShipC.e978002f.glb",
    hash: "sha256-e978002ff162119c9cff77840bdcc70c10ac293601640efb243a5e534587ba06",
    integrity: {
      "version": 1,
      "digest": "sha256-e978002ff162119c9cff77840bdcc70c10ac293601640efb243a5e534587ba06"
    },
    bounds: [
      3.202,
      2.775,
      3.2
    ],
    sizeBytes: 6692256,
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
        "sourcePath": "assets/idol/gravityPostalShipC.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/gravityPostalShipC.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:13:00.305Z",
        "evidence": [
          "assets/idol/gravityPostalShipC.idol.json"
        ],
        "checkedAt": "2026-11-25T16:13:00.305Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/gravityPostalShipC.glb",
      "outputPath": "public/aura-assets/gravityPostalShipC.e978002f.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.601,
          0,
          -1.6
        ],
        "max": [
          1.601,
          2.775,
          1.6
        ],
        "size": [
          3.202,
          2.775,
          3.2
        ],
        "center": [
          0,
          1.388,
          0
        ],
        "maxDimension": 3.202,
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
      "thumbnailUrl": "/aura-assets/gravityPostalShipC.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "gravityPostCourierSkiff": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityPostCourierSkiff.de425661.glb",
    hash: "sha256-de425661aec1efca380432c908e44ec01d837e5c1e12cbfb00aca2085e6a6c7e",
    integrity: {
      "version": 1,
      "digest": "sha256-de425661aec1efca380432c908e44ec01d837e5c1e12cbfb00aca2085e6a6c7e"
    },
    bounds: [
      2.32,
      0.978,
      2.375
    ],
    sizeBytes: 978772,
    metadata: {
      "materials": [
        "GPCS amber drive light",
        "GPCS brushed alloy",
        "GPCS cyan canopy",
        "GPCS cyan running light",
        "GPCS graphite armored hull",
        "GPCS landing skid",
        "GPCS parcel amber",
        "GPCS parcel cream",
        "GPCS postal identity",
        "GPCS postal navy"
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
        "nodeCount": 10,
        "meshCount": 10,
        "materialCount": 10,
        "textureCount": 9,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "GPCS amber drive light",
          "GPCS brushed alloy",
          "GPCS cyan canopy",
          "GPCS cyan running light",
          "GPCS graphite armored hull",
          "GPCS landing skid",
          "GPCS parcel amber",
          "GPCS parcel cream",
          "GPCS postal identity",
          "GPCS postal navy"
        ],
        "maxDepth": 1,
        "messages": [
          "Detected 10 nodes across 10 roots."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/gravityPostCourierSkiff.de425661.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Gravity Post source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:48:15.490Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/gravityPostCourierSkiff.de425661.glb",
      "outputPath": "public/aura-assets/gravityPostCourierSkiff.de425661.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -1.16,
          0,
          -1.22
        ],
        "max": [
          1.16,
          0.978,
          1.155
        ],
        "size": [
          2.32,
          0.978,
          2.375
        ],
        "center": [
          0,
          0.489,
          -0.033
        ],
        "maxDimension": 2.375,
        "grounded": true
      },
      "materialMetadata": [
        {
          "name": "GPCS amber drive light",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "GPCS brushed alloy",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "GPCS cyan canopy",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "GPCS cyan running light",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "GPCS graphite armored hull",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "GPCS landing skid",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "GPCS parcel amber",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "GPCS parcel cream",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "GPCS postal identity",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "GPCS postal navy",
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
        "GPCS amber drive light",
        "GPCS brushed alloy",
        "GPCS cyan canopy",
        "GPCS cyan running light",
        "GPCS graphite armored hull",
        "GPCS landing skid",
        "GPCS parcel amber",
        "GPCS parcel cream",
        "GPCS postal identity",
        "GPCS postal navy"
      ],
      "textures": [
        "GPCS brushed alloy packed paint",
        "GPCS cyan canopy packed paint",
        "GPCS cyan running light packed paint",
        "GPCS graphite armored hull packed paint",
        "GPCS landing skid packed paint",
        "GPCS parcel amber packed paint",
        "GPCS parcel cream packed paint",
        "GPCS postal identity packed paint",
        "GPCS postal navy packed paint"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/gravityPostCourierSkiff.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "gravityPostDockBeacon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityPostDockBeacon.171e21cb.glb",
    hash: "sha256-171e21cba4f1cca3abeaaa58ec54c3e672274d719bd1e5a7318e3ef681c72a14",
    integrity: {
      "version": 1,
      "digest": "sha256-171e21cba4f1cca3abeaaa58ec54c3e672274d719bd1e5a7318e3ef681c72a14"
    },
    bounds: [
      13.084,
      3.664,
      8.459
    ],
    sizeBytes: 3049428,
    metadata: {
      "materials": [
        "Satellite",
        "Gold",
        "Satellite_2",
        "Packs",
        "Solar_Panel"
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
        "nodeCount": 57,
        "meshCount": 30,
        "materialCount": 5,
        "textureCount": 4,
        "animationClipCount": 0,
        "skinCount": 0,
        "morphTargetCount": 0,
        "rootNodeNames": [
          "Sketchfab_model"
        ],
        "maxDepth": 5,
        "messages": [
          "Detected 57 nodes across 1 root."
        ]
      },
      "provenance": {
        "sourcePath": "public/aura-assets/gravityPostDockBeacon.171e21cb.glb",
        "sourcePage": "https://github.com/auraoneai/aura3d",
        "license": "CC0-1.0",
        "licenseName": "CC0 1.0 Universal",
        "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
        "author": "AuraOne",
        "sourceFamily": "aura3d-legacy",
        "evidence": [
          "Retired Gravity Post source asset restored in-place from the Aura3D repository."
        ],
        "checkedAt": "2026-11-25T17:48:16.158Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "public/aura-assets/gravityPostDockBeacon.171e21cb.glb",
      "outputPath": "public/aura-assets/gravityPostDockBeacon.171e21cb.glb",
      "license": "CC0-1.0",
      "author": "AuraOne",
      "boundsMetadata": {
        "min": [
          -5.193,
          -2.056,
          -6.368
        ],
        "max": [
          7.891,
          1.608,
          2.091
        ],
        "size": [
          13.084,
          3.664,
          8.459
        ],
        "center": [
          1.349,
          -0.224,
          -2.139
        ],
        "maxDimension": 13.084,
        "grounded": false
      },
      "materialMetadata": [
        {
          "name": "Satellite",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Gold",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Satellite_2",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Packs",
          "visible": true,
          "readable": true,
          "opacity": 1,
          "reasons": []
        },
        {
          "name": "Solar_Panel",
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
        "root",
        "GLTF_SceneRootNode",
        "Body_2",
        "Object_4",
        "Object_5",
        "Object_6",
        "Grill1_3",
        "Object_8",
        "Wings.Connector_4",
        "Object_10",
        "Grill2_5",
        "Object_12",
        "Small Discs_6",
        "Object_14",
        "Closings_8",
        "Object_16",
        "CableHolder1_9",
        "Object_18",
        "Object_19",
        "CableHolder2_10",
        "Object_21",
        "Object_22",
        "Packings1_12",
        "Object_24",
        "Small Packings_13",
        "Object_26",
        "CableHolder3_14",
        "Object_28",
        "Object_29",
        "Grill3_16",
        "Object_31",
        "Packings2_17",
        "Object_33",
        "Packings3_18",
        "Object_35",
        "Cable1.001_19",
        "Object_37",
        "Cable2.001_20",
        "Object_39",
        "Cable3.001_21",
        "Object_41",
        "Disc_22",
        "Object_43",
        "Disc.Back_23",
        "Object_45",
        "Disc.Connector_24",
        "Object_47",
        "Lense_25",
        "Object_49",
        "Lense.Connector_26",
        "Object_51",
        "Lense.Ring_27",
        "Object_53",
        "Solar Panels_28",
        "Object_55",
        "Object_56"
      ],
      "textures": [
        "image-0",
        "image-1",
        "image-2",
        "image-3"
      ],
      "dependencies": [],
      "thumbnailUrl": "/aura-assets/gravityPostDockBeacon.thumb.png",
      "quality": "candidate",
      "role": "prop"
    },
  },
  "gravityServiceDrone": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityServiceDrone.c89d2621.glb",
    hash: "sha256-c89d2621fbd14be462e58a4035e88c4732c90f1386a7947b3d714be9e8ca66b2",
    integrity: {
      "version": 1,
      "digest": "sha256-c89d2621fbd14be462e58a4035e88c4732c90f1386a7947b3d714be9e8ca66b2"
    },
    bounds: [
      0.8,
      0.648,
      0.589
    ],
    sizeBytes: 7030740,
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
        "sourcePath": "assets/idol/gravityServiceDrone.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/gravityServiceDrone.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:20:30.467Z",
        "evidence": [
          "assets/idol/gravityServiceDrone.idol.json"
        ],
        "checkedAt": "2026-11-25T16:20:30.467Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/gravityServiceDrone.glb",
      "outputPath": "public/aura-assets/gravityServiceDrone.c89d2621.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.4,
          0,
          -0.294
        ],
        "max": [
          0.4,
          0.648,
          0.294
        ],
        "size": [
          0.8,
          0.648,
          0.589
        ],
        "center": [
          0,
          0.324,
          0
        ],
        "maxDimension": 0.8,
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
      "thumbnailUrl": "/aura-assets/gravityServiceDrone.thumb.png",
      "quality": "candidate",
      "role": "vehicle"
    },
  },
  "gravityStationModule": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gravityStationModule.1d75390e.glb",
    hash: "sha256-1d75390e6af846d827d4ca12746275a4efee528cf8a7bbc4f6a0d70ecea55700",
    integrity: {
      "version": 1,
      "digest": "sha256-1d75390e6af846d827d4ca12746275a4efee528cf8a7bbc4f6a0d70ecea55700"
    },
    bounds: [
      5.39,
      5.157,
      5
    ],
    sizeBytes: 2352428,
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
        "sourcePath": "assets/idol/gravityStationModule.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/gravityStationModule.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:12:36.765Z",
        "evidence": [
          "assets/idol/gravityStationModule.idol.json"
        ],
        "checkedAt": "2026-11-25T16:12:36.765Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/gravityStationModule.glb",
      "outputPath": "public/aura-assets/gravityStationModule.1d75390e.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -2.695,
          0,
          -2.5
        ],
        "max": [
          2.695,
          5.157,
          2.5
        ],
        "size": [
          5.39,
          5.157,
          5
        ],
        "center": [
          0,
          2.579,
          0
        ],
        "maxDimension": 5.39,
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
      "thumbnailUrl": "/aura-assets/gravityStationModule.thumb.png",
      "quality": "candidate",
      "role": "set-dressing"
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
