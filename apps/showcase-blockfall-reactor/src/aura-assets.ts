import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "reactorCabinet": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "reactorCoil": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "reactorConsole": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "reactorCoreVessel": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "reactorWarningPylon": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "reactorCabinet": {
    type: "model",
    format: "glb",
    url: "/aura-assets/reactorCabinet.75456210.glb",
    hash: "sha256-754562105a1095417dbad5b1daaea645d42d136a2939a50615f7f42bc135af5e",
    integrity: {
      "version": 1,
      "digest": "sha256-754562105a1095417dbad5b1daaea645d42d136a2939a50615f7f42bc135af5e"
    },
    bounds: [
      2.623,
      3.3,
      2.887
    ],
    sizeBytes: 849484,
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
        "sourcePath": "assets/idol/reactorCabinet.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/reactorCabinet.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:00:27.090Z",
        "evidence": [
          "assets/idol/reactorCabinet.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:00:27.090Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/reactorCabinet.glb",
      "outputPath": "public/aura-assets/reactorCabinet.75456210.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -1.312,
          0,
          -1.443
        ],
        "max": [
          1.312,
          3.3,
          1.443
        ],
        "size": [
          2.623,
          3.3,
          2.887
        ],
        "center": [
          0,
          1.65,
          0
        ],
        "maxDimension": 3.3,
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
        "assetHash": "sha256-754562105a1095417dbad5b1daaea645d42d136a2939a50615f7f42bc135af5e",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:55.064Z",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorCabinet",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/reactorCabinet.png",
          "sha256": "sha256-3c5a3e2a7e1f79a582461967972e2f655f1fce04d07bdb4a21ce05454fb7d3dd",
          "assetHash": "sha256-754562105a1095417dbad5b1daaea645d42d136a2939a50615f7f42bc135af5e",
          "checkedAt": "2026-11-26T06:03:55.064Z",
          "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorCabinet"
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
      "thumbnailUrl": "/aura-assets/reactorCabinet.thumb.png",
      "quality": "candidate",
      "role": "set-dressing",
      "suitabilityReason": "reactorCabinet is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/reactorCabinet.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorCabinet",
        "checkedAt": "2026-11-26T06:03:55.064Z",
        "sha256": "sha256-3c5a3e2a7e1f79a582461967972e2f655f1fce04d07bdb4a21ce05454fb7d3dd",
        "assetHash": "sha256-754562105a1095417dbad5b1daaea645d42d136a2939a50615f7f42bc135af5e",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 364226,
        "colorBuckets": 52,
        "foregroundBounds": {
          "x": 204,
          "y": 0,
          "width": 374,
          "height": 496
        }
      }
    },
  },
  "reactorCoil": {
    type: "model",
    format: "glb",
    url: "/aura-assets/reactorCoil.2d218883.glb",
    hash: "sha256-2d2188834e429248efd907e99d159a47c59b6fa680ee3e5d8e4e025ca000f9a4",
    integrity: {
      "version": 1,
      "digest": "sha256-2d2188834e429248efd907e99d159a47c59b6fa680ee3e5d8e4e025ca000f9a4"
    },
    bounds: [
      1.014,
      0.8,
      0.987
    ],
    sizeBytes: 505916,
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
        "sourcePath": "assets/idol/reactorCoil.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/reactorCoil.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:08:51.211Z",
        "evidence": [
          "assets/idol/reactorCoil.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:08:51.211Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/reactorCoil.glb",
      "outputPath": "public/aura-assets/reactorCoil.2d218883.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.507,
          0,
          -0.494
        ],
        "max": [
          0.507,
          0.8,
          0.494
        ],
        "size": [
          1.014,
          0.8,
          0.987
        ],
        "center": [
          0,
          0.4,
          0
        ],
        "maxDimension": 1.014,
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
        "assetHash": "sha256-2d2188834e429248efd907e99d159a47c59b6fa680ee3e5d8e4e025ca000f9a4",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:03:58.226Z",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorCoil",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/reactorCoil.png",
          "sha256": "sha256-148dd94fa226c8caaf0dd6e556be02716530613f2fb68c7a47aab4c513c64d11",
          "assetHash": "sha256-2d2188834e429248efd907e99d159a47c59b6fa680ee3e5d8e4e025ca000f9a4",
          "checkedAt": "2026-11-26T06:03:58.226Z",
          "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorCoil"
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
      "thumbnailUrl": "/aura-assets/reactorCoil.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "reactorCoil is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/reactorCoil.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorCoil",
        "checkedAt": "2026-11-26T06:03:58.226Z",
        "sha256": "sha256-148dd94fa226c8caaf0dd6e556be02716530613f2fb68c7a47aab4c513c64d11",
        "assetHash": "sha256-2d2188834e429248efd907e99d159a47c59b6fa680ee3e5d8e4e025ca000f9a4",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 433211,
        "colorBuckets": 75,
        "foregroundBounds": {
          "x": 169,
          "y": 64,
          "width": 444,
          "height": 423
        }
      }
    },
  },
  "reactorConsole": {
    type: "model",
    format: "glb",
    url: "/aura-assets/reactorConsole.3ccce090.glb",
    hash: "sha256-3ccce090e0e92d136dab905d23c9d0ee38031cef1669fd2f270c748fa9726857",
    integrity: {
      "version": 1,
      "digest": "sha256-3ccce090e0e92d136dab905d23c9d0ee38031cef1669fd2f270c748fa9726857"
    },
    bounds: [
      1.901,
      1.15,
      1.912
    ],
    sizeBytes: 701224,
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
        "sourcePath": "assets/idol/reactorConsole.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/reactorConsole.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:10:21.338Z",
        "evidence": [
          "assets/idol/reactorConsole.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:10:21.338Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/reactorConsole.glb",
      "outputPath": "public/aura-assets/reactorConsole.3ccce090.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.951,
          0,
          -0.956
        ],
        "max": [
          0.951,
          1.15,
          0.956
        ],
        "size": [
          1.901,
          1.15,
          1.912
        ],
        "center": [
          0,
          0.575,
          0
        ],
        "maxDimension": 1.912,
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
        "assetHash": "sha256-3ccce090e0e92d136dab905d23c9d0ee38031cef1669fd2f270c748fa9726857",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:04:02.007Z",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorConsole",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/reactorConsole.png",
          "sha256": "sha256-4595fee1f52429fee18d2cf5e2414d9477e60c81e892132bae8b3388aadb65d2",
          "assetHash": "sha256-3ccce090e0e92d136dab905d23c9d0ee38031cef1669fd2f270c748fa9726857",
          "checkedAt": "2026-11-26T06:04:02.007Z",
          "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorConsole"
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
      "thumbnailUrl": "/aura-assets/reactorConsole.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "reactorConsole is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/reactorConsole.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorConsole",
        "checkedAt": "2026-11-26T06:04:02.007Z",
        "sha256": "sha256-4595fee1f52429fee18d2cf5e2414d9477e60c81e892132bae8b3388aadb65d2",
        "assetHash": "sha256-3ccce090e0e92d136dab905d23c9d0ee38031cef1669fd2f270c748fa9726857",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 440370,
        "colorBuckets": 56,
        "foregroundBounds": {
          "x": 128,
          "y": 100,
          "width": 528,
          "height": 367
        }
      }
    },
  },
  "reactorCoreVessel": {
    type: "model",
    format: "glb",
    url: "/aura-assets/reactorCoreVessel.e870c4d1.glb",
    hash: "sha256-e870c4d1e075bb926c885a660c22e68f0b8622b5aebc737ffae093af371a80c2",
    integrity: {
      "version": 1,
      "digest": "sha256-e870c4d1e075bb926c885a660c22e68f0b8622b5aebc737ffae093af371a80c2"
    },
    bounds: [
      1.468,
      1.7,
      1.203
    ],
    sizeBytes: 1417716,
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
        "sourcePath": "assets/idol/reactorCoreVessel.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/reactorCoreVessel.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:01:58.296Z",
        "evidence": [
          "assets/idol/reactorCoreVessel.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:01:58.296Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/reactorCoreVessel.glb",
      "outputPath": "public/aura-assets/reactorCoreVessel.e870c4d1.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.734,
          0,
          -0.602
        ],
        "max": [
          0.734,
          1.7,
          0.602
        ],
        "size": [
          1.468,
          1.7,
          1.203
        ],
        "center": [
          0,
          0.85,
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
        "assetHash": "sha256-e870c4d1e075bb926c885a660c22e68f0b8622b5aebc737ffae093af371a80c2",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:04:07.311Z",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorCoreVessel",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/reactorCoreVessel.png",
          "sha256": "sha256-6c8b4fe58f0f123b6ec5241d890ddfc8c0c2d83ef4c86d45001c022faecfeccc",
          "assetHash": "sha256-e870c4d1e075bb926c885a660c22e68f0b8622b5aebc737ffae093af371a80c2",
          "checkedAt": "2026-11-26T06:04:07.311Z",
          "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorCoreVessel"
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
      "thumbnailUrl": "/aura-assets/reactorCoreVessel.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "reactorCoreVessel is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/reactorCoreVessel.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorCoreVessel",
        "checkedAt": "2026-11-26T06:04:07.311Z",
        "sha256": "sha256-6c8b4fe58f0f123b6ec5241d890ddfc8c0c2d83ef4c86d45001c022faecfeccc",
        "assetHash": "sha256-e870c4d1e075bb926c885a660c22e68f0b8622b5aebc737ffae093af371a80c2",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 423677,
        "colorBuckets": 60,
        "foregroundBounds": {
          "x": 179,
          "y": 0,
          "width": 390,
          "height": 491
        }
      }
    },
  },
  "reactorWarningPylon": {
    type: "model",
    format: "glb",
    url: "/aura-assets/reactorWarningPylon.34cd0a14.glb",
    hash: "sha256-34cd0a14b061db4db3a43250b40bed72a0304906fdcea746f639f69b12419c8c",
    integrity: {
      "version": 1,
      "digest": "sha256-34cd0a14b061db4db3a43250b40bed72a0304906fdcea746f639f69b12419c8c"
    },
    bounds: [
      0.435,
      0.7,
      0.426
    ],
    sizeBytes: 652052,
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
        "sourcePath": "assets/idol/reactorWarningPylon.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/reactorWarningPylon.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:15:07.181Z",
        "evidence": [
          "assets/idol/reactorWarningPylon.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:15:07.181Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/reactorWarningPylon.glb",
      "outputPath": "public/aura-assets/reactorWarningPylon.34cd0a14.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.218,
          0,
          -0.213
        ],
        "max": [
          0.218,
          0.7,
          0.213
        ],
        "size": [
          0.435,
          0.7,
          0.426
        ],
        "center": [
          0,
          0.35,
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
        "source": "manifest-override",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y.",
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-34cd0a14b061db4db3a43250b40bed72a0304906fdcea746f639f69b12419c8c",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:04:09.987Z",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorWarningPylon",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/reactorWarningPylon.png",
          "sha256": "sha256-33359109503b4e7fa52d08cc1203ec38a9a5cd6c1644d81a3b943195809898c7",
          "assetHash": "sha256-34cd0a14b061db4db3a43250b40bed72a0304906fdcea746f639f69b12419c8c",
          "checkedAt": "2026-11-26T06:04:09.987Z",
          "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorWarningPylon"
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
      "thumbnailUrl": "/aura-assets/reactorWarningPylon.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "reactorWarningPylon is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/reactorWarningPylon.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-blockfall-reactor-harness?asset=reactorWarningPylon",
        "checkedAt": "2026-11-26T06:04:09.987Z",
        "sha256": "sha256-33359109503b4e7fa52d08cc1203ec38a9a5cd6c1644d81a3b943195809898c7",
        "assetHash": "sha256-34cd0a14b061db4db3a43250b40bed72a0304906fdcea746f639f69b12419c8c",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 458572,
        "colorBuckets": 49,
        "foregroundBounds": {
          "x": 260,
          "y": 0,
          "width": 295,
          "height": 483
        }
      }
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
