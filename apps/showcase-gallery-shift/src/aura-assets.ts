import { defineAuraAssets } from "@aura3d/engine";
import type { AuraAssetDefinition, AuraAssetMap } from "@aura3d/engine";

type AuraGeneratedAssetDefinitions = {
  readonly "galleryDisplayCase": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "galleryExhibitGem": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "galleryExhibitMask": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "galleryExhibitStatue": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "galleryExhibitVase": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "galleryGuardA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "galleryLaserPost": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "gallerySecurityCamera": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
  readonly "galleryThiefA": AuraAssetDefinition & { readonly type: "model"; readonly format: "glb"; readonly url: string; readonly hash: string; readonly bounds: readonly [number, number, number]; readonly integrity: { readonly version: 1; readonly digest: string; readonly dependencies?: Readonly<Record<string, string>>; readonly requireDependencies?: boolean }; };
};

export const assets: AuraAssetMap<AuraGeneratedAssetDefinitions> = defineAuraAssets({
  "galleryDisplayCase": {
    type: "model",
    format: "glb",
    url: "/aura-assets/galleryDisplayCase.918f5254.glb",
    hash: "sha256-918f5254709e7fa9610514d48b4d7d8f795785af9924b9cefe215e3106009e01",
    integrity: {
      "version": 1,
      "digest": "sha256-918f5254709e7fa9610514d48b4d7d8f795785af9924b9cefe215e3106009e01"
    },
    bounds: [
      1.708,
      1.7,
      1.338
    ],
    sizeBytes: 2441388,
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
        "sourcePath": "assets/idol/galleryDisplayCase.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/galleryDisplayCase.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:28:29.295Z",
        "evidence": [
          "assets/idol/galleryDisplayCase.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:28:29.295Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/galleryDisplayCase.glb",
      "outputPath": "public/aura-assets/galleryDisplayCase.918f5254.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.854,
          0,
          -0.669
        ],
        "max": [
          0.854,
          1.7,
          0.669
        ],
        "size": [
          1.708,
          1.7,
          1.338
        ],
        "center": [
          0,
          0.85,
          0
        ],
        "maxDimension": 1.708,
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
        "assetHash": "sha256-918f5254709e7fa9610514d48b4d7d8f795785af9924b9cefe215e3106009e01",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:49:08.872Z",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryDisplayCase",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/galleryDisplayCase.png",
          "sha256": "sha256-719bbcb96a3ee16985e64e6c53207e20b38bdd8460bbdcd4d275885854768ad6",
          "assetHash": "sha256-918f5254709e7fa9610514d48b4d7d8f795785af9924b9cefe215e3106009e01",
          "checkedAt": "2026-11-26T06:49:08.872Z",
          "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryDisplayCase"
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
      "thumbnailUrl": "/aura-assets/galleryDisplayCase.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "galleryDisplayCase is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/galleryDisplayCase.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryDisplayCase",
        "checkedAt": "2026-11-26T06:49:08.872Z",
        "sha256": "sha256-719bbcb96a3ee16985e64e6c53207e20b38bdd8460bbdcd4d275885854768ad6",
        "assetHash": "sha256-918f5254709e7fa9610514d48b4d7d8f795785af9924b9cefe215e3106009e01",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 429142,
        "colorBuckets": 30,
        "foregroundBounds": {
          "x": 164,
          "y": 4,
          "width": 472,
          "height": 502
        }
      }
    },
  },
  "galleryExhibitGem": {
    type: "model",
    format: "glb",
    url: "/aura-assets/galleryExhibitGem.74d20ca6.glb",
    hash: "sha256-74d20ca6a1e3be28e70c6d75e1fbcb9b5b287fe19a94d3c529dedcd707b3fa67",
    integrity: {
      "version": 1,
      "digest": "sha256-74d20ca6a1e3be28e70c6d75e1fbcb9b5b287fe19a94d3c529dedcd707b3fa67"
    },
    bounds: [
      0.293,
      0.35,
      0.298
    ],
    sizeBytes: 1904932,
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
        "sourcePath": "assets/idol/galleryExhibitGem.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/galleryExhibitGem.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:27:38.610Z",
        "evidence": [
          "assets/idol/galleryExhibitGem.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:27:38.610Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/galleryExhibitGem.glb",
      "outputPath": "public/aura-assets/galleryExhibitGem.74d20ca6.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.146,
          0,
          -0.149
        ],
        "max": [
          0.146,
          0.35,
          0.149
        ],
        "size": [
          0.293,
          0.35,
          0.298
        ],
        "center": [
          0,
          0.175,
          0
        ],
        "maxDimension": 0.35,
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
        "assetHash": "sha256-74d20ca6a1e3be28e70c6d75e1fbcb9b5b287fe19a94d3c529dedcd707b3fa67",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:49:11.240Z",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitGem",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/galleryExhibitGem.png",
          "sha256": "sha256-96163ed63656c1f874b8db231f011116441b292b8cf34f9032a0c2f7e6ea7c3a",
          "assetHash": "sha256-74d20ca6a1e3be28e70c6d75e1fbcb9b5b287fe19a94d3c529dedcd707b3fa67",
          "checkedAt": "2026-11-26T06:49:11.240Z",
          "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitGem"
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
      "thumbnailUrl": "/aura-assets/galleryExhibitGem.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "galleryExhibitGem is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/galleryExhibitGem.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitGem",
        "checkedAt": "2026-11-26T06:49:11.240Z",
        "sha256": "sha256-96163ed63656c1f874b8db231f011116441b292b8cf34f9032a0c2f7e6ea7c3a",
        "assetHash": "sha256-74d20ca6a1e3be28e70c6d75e1fbcb9b5b287fe19a94d3c529dedcd707b3fa67",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 456031,
        "colorBuckets": 34,
        "foregroundBounds": {
          "x": 217,
          "y": 0,
          "width": 378,
          "height": 482
        }
      }
    },
  },
  "galleryExhibitMask": {
    type: "model",
    format: "glb",
    url: "/aura-assets/galleryExhibitMask.b89166eb.glb",
    hash: "sha256-b89166ebe4b4c39d43a1d56d616bb51d9808ac0f7a2e536f6ba4ea2ce9da1646",
    integrity: {
      "version": 1,
      "digest": "sha256-b89166ebe4b4c39d43a1d56d616bb51d9808ac0f7a2e536f6ba4ea2ce9da1646"
    },
    bounds: [
      0.542,
      0.65,
      0.321
    ],
    sizeBytes: 1648932,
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
        "sourcePath": "assets/idol/galleryExhibitMask.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/galleryExhibitMask.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:21:50.680Z",
        "evidence": [
          "assets/idol/galleryExhibitMask.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:21:50.680Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/galleryExhibitMask.glb",
      "outputPath": "public/aura-assets/galleryExhibitMask.b89166eb.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.271,
          0,
          -0.16
        ],
        "max": [
          0.271,
          0.65,
          0.16
        ],
        "size": [
          0.542,
          0.65,
          0.321
        ],
        "center": [
          0,
          0.325,
          0
        ],
        "maxDimension": 0.65,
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
        "assetHash": "sha256-b89166ebe4b4c39d43a1d56d616bb51d9808ac0f7a2e536f6ba4ea2ce9da1646",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:49:13.520Z",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitMask",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/galleryExhibitMask.png",
          "sha256": "sha256-e6bdd188263a9ad819dbf222af58355adac1662717231f8c540709b5e2fcbe6d",
          "assetHash": "sha256-b89166ebe4b4c39d43a1d56d616bb51d9808ac0f7a2e536f6ba4ea2ce9da1646",
          "checkedAt": "2026-11-26T06:49:13.520Z",
          "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitMask"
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
      "thumbnailUrl": "/aura-assets/galleryExhibitMask.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "galleryExhibitMask is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/galleryExhibitMask.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitMask",
        "checkedAt": "2026-11-26T06:49:13.520Z",
        "sha256": "sha256-e6bdd188263a9ad819dbf222af58355adac1662717231f8c540709b5e2fcbe6d",
        "assetHash": "sha256-b89166ebe4b4c39d43a1d56d616bb51d9808ac0f7a2e536f6ba4ea2ce9da1646",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 469590,
        "colorBuckets": 24,
        "foregroundBounds": {
          "x": 280,
          "y": 0,
          "width": 320,
          "height": 441
        }
      }
    },
  },
  "galleryExhibitStatue": {
    type: "model",
    format: "glb",
    url: "/aura-assets/galleryExhibitStatue.8b1cec60.glb",
    hash: "sha256-8b1cec60e3f889af15542beaece0dc99f84ed0ff8ba107c9f7acf8b8a5e347d9",
    integrity: {
      "version": 1,
      "digest": "sha256-8b1cec60e3f889af15542beaece0dc99f84ed0ff8ba107c9f7acf8b8a5e347d9"
    },
    bounds: [
      0.61,
      1.1,
      0.554
    ],
    sizeBytes: 2837028,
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
        "sourcePath": "assets/idol/galleryExhibitStatue.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/galleryExhibitStatue.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:23:26.156Z",
        "evidence": [
          "assets/idol/galleryExhibitStatue.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:23:26.156Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/galleryExhibitStatue.glb",
      "outputPath": "public/aura-assets/galleryExhibitStatue.8b1cec60.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.305,
          0,
          -0.277
        ],
        "max": [
          0.305,
          1.1,
          0.277
        ],
        "size": [
          0.61,
          1.1,
          0.554
        ],
        "center": [
          0,
          0.55,
          0
        ],
        "maxDimension": 1.1,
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
        "assetHash": "sha256-8b1cec60e3f889af15542beaece0dc99f84ed0ff8ba107c9f7acf8b8a5e347d9",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:49:15.682Z",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitStatue",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/galleryExhibitStatue.png",
          "sha256": "sha256-67eddef6a49a16528d688c0b46ad1b2b1ed64ee89920fbae0286b71a70650bdc",
          "assetHash": "sha256-8b1cec60e3f889af15542beaece0dc99f84ed0ff8ba107c9f7acf8b8a5e347d9",
          "checkedAt": "2026-11-26T06:49:15.682Z",
          "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitStatue"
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
      "thumbnailUrl": "/aura-assets/galleryExhibitStatue.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "galleryExhibitStatue is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/galleryExhibitStatue.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitStatue",
        "checkedAt": "2026-11-26T06:49:15.682Z",
        "sha256": "sha256-67eddef6a49a16528d688c0b46ad1b2b1ed64ee89920fbae0286b71a70650bdc",
        "assetHash": "sha256-8b1cec60e3f889af15542beaece0dc99f84ed0ff8ba107c9f7acf8b8a5e347d9",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 436872,
        "colorBuckets": 21,
        "foregroundBounds": {
          "x": 271,
          "y": 0,
          "width": 267,
          "height": 485
        }
      }
    },
  },
  "galleryExhibitVase": {
    type: "model",
    format: "glb",
    url: "/aura-assets/galleryExhibitVase.2bb277a6.glb",
    hash: "sha256-2bb277a6aa056c8a1eaaa2a7052dea9e75539f225659932aad2df578a568a31c",
    integrity: {
      "version": 1,
      "digest": "sha256-2bb277a6aa056c8a1eaaa2a7052dea9e75539f225659932aad2df578a568a31c"
    },
    bounds: [
      0.513,
      0.8,
      0.516
    ],
    sizeBytes: 1320572,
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
        "sourcePath": "assets/idol/galleryExhibitVase.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/galleryExhibitVase.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:13:12.500Z",
        "evidence": [
          "assets/idol/galleryExhibitVase.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:13:12.500Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/galleryExhibitVase.glb",
      "outputPath": "public/aura-assets/galleryExhibitVase.2bb277a6.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.256,
          0,
          -0.258
        ],
        "max": [
          0.256,
          0.8,
          0.258
        ],
        "size": [
          0.513,
          0.8,
          0.516
        ],
        "center": [
          0,
          0.4,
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
        "source": "manifest-override",
        "forwardAxis": "+z",
        "upAxis": "+y",
        "messages": [
          "Orientation metadata detected with forwardAxis=+z and upAxis=+y.",
          "The current hash-bound isolated root probe proves a readable static presentation of this asset; no forward-axis or gameplay behavior is inferred."
        ],
        "view": "hash-bound-readable-prop-view",
        "assetHash": "sha256-2bb277a6aa056c8a1eaaa2a7052dea9e75539f225659932aad2df578a568a31c",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:49:17.819Z",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitVase",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/galleryExhibitVase.png",
          "sha256": "sha256-0d2ad8e60c66b537f49dcbcccfba89b55018f9318010d508f1bbaacbf03e41bc",
          "assetHash": "sha256-2bb277a6aa056c8a1eaaa2a7052dea9e75539f225659932aad2df578a568a31c",
          "checkedAt": "2026-11-26T06:49:17.819Z",
          "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitVase"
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
      "thumbnailUrl": "/aura-assets/galleryExhibitVase.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "galleryExhibitVase is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/galleryExhibitVase.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryExhibitVase",
        "checkedAt": "2026-11-26T06:49:17.819Z",
        "sha256": "sha256-0d2ad8e60c66b537f49dcbcccfba89b55018f9318010d508f1bbaacbf03e41bc",
        "assetHash": "sha256-2bb277a6aa056c8a1eaaa2a7052dea9e75539f225659932aad2df578a568a31c",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 458887,
        "colorBuckets": 35,
        "foregroundBounds": {
          "x": 242,
          "y": 0,
          "width": 315,
          "height": 452
        }
      }
    },
  },
  "galleryGuardA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/galleryGuardA.24116e73.glb",
    hash: "sha256-24116e7399f543ce7aa6fa1be2de9ba614aefc041696149b8b014610f6eebf85",
    integrity: {
      "version": 1,
      "digest": "sha256-24116e7399f543ce7aa6fa1be2de9ba614aefc041696149b8b014610f6eebf85"
    },
    bounds: [
      0.968,
      1.001,
      0.171
    ],
    sizeBytes: 5210264,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "patrol",
        "walk",
        "search",
        "chase",
        "alert",
        "capture",
        "radio"
      ],
      "animationClips": [
        "idle",
        "patrol",
        "walk",
        "search",
        "chase",
        "alert",
        "capture",
        "radio"
      ],
      "animationClipDetails": [
        {
          "name": "idle",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "patrol",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "walk",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "search",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "chase",
          "duration": 1.1666666269302368,
          "channelCount": 29
        },
        {
          "name": "alert",
          "duration": 1.1666666269302368,
          "channelCount": 29
        },
        {
          "name": "capture",
          "duration": 1.4666666984558105,
          "channelCount": 29
        },
        {
          "name": "radio",
          "duration": 1.7666666507720947,
          "channelCount": 29
        }
      ],
      "animationMetadata": {
        "clipCount": 8,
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
            "name": "patrol",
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
            "index": 3,
            "name": "search",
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
            "index": 4,
            "name": "chase",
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
            "duration": 1.1666666269302368,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 5,
            "name": "alert",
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
            "duration": 1.1666666269302368,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 6,
            "name": "capture",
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
            "duration": 1.4666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 7,
            "name": "radio",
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
        "animationClipCount": 8,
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
        "sourcePath": "assets/motion/galleryGuardA.animated.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. HY-Motion clips generated with fal-ai/hunyuan-motion. Provenance: assets/idol/galleryGuardA.idol.json and .aura3d/fal/motion/gallery-shift-guard/.",
        "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:05:46.427Z",
        "evidence": [
          "assets/idol/galleryGuardA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:05:46.427Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/motion/galleryGuardA.animated.glb",
      "outputPath": "public/aura-assets/galleryGuardA.24116e73.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.484,
          0,
          -0.085
        ],
        "max": [
          0.484,
          1.001,
          0.085
        ],
        "size": [
          0.968,
          1.001,
          0.171
        ],
        "center": [
          0,
          0.5,
          0
        ],
        "maxDimension": 1.001,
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
        "assetHash": "sha256-24116e7399f543ce7aa6fa1be2de9ba614aefc041696149b8b014610f6eebf85",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:49:20.707Z",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryGuardA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/galleryGuardA.png",
          "sha256": "sha256-f9ba28cea37fc976e220add6d6cd8f4009f757381d38f4e406d58e3afcc68ba2",
          "assetHash": "sha256-24116e7399f543ce7aa6fa1be2de9ba614aefc041696149b8b014610f6eebf85",
          "checkedAt": "2026-11-26T06:49:20.707Z",
          "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryGuardA"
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
      "thumbnailUrl": "/aura-assets/galleryGuardA.thumb.png",
      "quality": "candidate",
      "role": "enemy",
      "suitabilityReason": "galleryGuardA is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/galleryGuardA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryGuardA",
        "checkedAt": "2026-11-26T06:49:20.707Z",
        "sha256": "sha256-f9ba28cea37fc976e220add6d6cd8f4009f757381d38f4e406d58e3afcc68ba2",
        "assetHash": "sha256-24116e7399f543ce7aa6fa1be2de9ba614aefc041696149b8b014610f6eebf85",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 468192,
        "colorBuckets": 26,
        "foregroundBounds": {
          "x": 235,
          "y": 0,
          "width": 393,
          "height": 441
        }
      }
    },
  },
  "galleryLaserPost": {
    type: "model",
    format: "glb",
    url: "/aura-assets/galleryLaserPost.1712ac41.glb",
    hash: "sha256-1712ac4135d617e63f6c5d9062afd2e3a95365e7e14fda12c2f38f7a3ed092f1",
    integrity: {
      "version": 1,
      "digest": "sha256-1712ac4135d617e63f6c5d9062afd2e3a95365e7e14fda12c2f38f7a3ed092f1"
    },
    bounds: [
      0.24,
      0.9,
      0.243
    ],
    sizeBytes: 1908036,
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
        "sourcePath": "assets/idol/galleryLaserPost.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/galleryLaserPost.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:30:03.191Z",
        "evidence": [
          "assets/idol/galleryLaserPost.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:30:03.191Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/galleryLaserPost.glb",
      "outputPath": "public/aura-assets/galleryLaserPost.1712ac41.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.12,
          0,
          -0.122
        ],
        "max": [
          0.12,
          0.9,
          0.122
        ],
        "size": [
          0.24,
          0.9,
          0.243
        ],
        "center": [
          0,
          0.45,
          0
        ],
        "maxDimension": 0.9,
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
        "assetHash": "sha256-1712ac4135d617e63f6c5d9062afd2e3a95365e7e14fda12c2f38f7a3ed092f1",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:49:22.387Z",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryLaserPost",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/galleryLaserPost.png",
          "sha256": "sha256-93946dc53c0372a7928579c5efc89ad13d0f5f83efb2d480a19d87493409b13d",
          "assetHash": "sha256-1712ac4135d617e63f6c5d9062afd2e3a95365e7e14fda12c2f38f7a3ed092f1",
          "checkedAt": "2026-11-26T06:49:22.387Z",
          "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryLaserPost"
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
      "thumbnailUrl": "/aura-assets/galleryLaserPost.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "galleryLaserPost is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/galleryLaserPost.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryLaserPost",
        "checkedAt": "2026-11-26T06:49:22.387Z",
        "sha256": "sha256-93946dc53c0372a7928579c5efc89ad13d0f5f83efb2d480a19d87493409b13d",
        "assetHash": "sha256-1712ac4135d617e63f6c5d9062afd2e3a95365e7e14fda12c2f38f7a3ed092f1",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 460112,
        "colorBuckets": 9,
        "foregroundBounds": {
          "x": 324,
          "y": 0,
          "width": 152,
          "height": 486
        }
      }
    },
  },
  "gallerySecurityCamera": {
    type: "model",
    format: "glb",
    url: "/aura-assets/gallerySecurityCamera.56af87d0.glb",
    hash: "sha256-56af87d07b235fd71788f001c2eb366f413921131e5fc311f0233c4e3da25e35",
    integrity: {
      "version": 1,
      "digest": "sha256-56af87d07b235fd71788f001c2eb366f413921131e5fc311f0233c4e3da25e35"
    },
    bounds: [
      0.347,
      0.45,
      0.305
    ],
    sizeBytes: 1961328,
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
        "sourcePath": "assets/idol/gallerySecurityCamera.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/gallerySecurityCamera.idol.json.",
        "author": "Generated with speridlabs/idol/max on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T16:29:53.694Z",
        "evidence": [
          "assets/idol/gallerySecurityCamera.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T16:29:53.694Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/idol/gallerySecurityCamera.glb",
      "outputPath": "public/aura-assets/gallerySecurityCamera.56af87d0.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.174,
          0,
          -0.152
        ],
        "max": [
          0.174,
          0.45,
          0.152
        ],
        "size": [
          0.347,
          0.45,
          0.305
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
        "assetHash": "sha256-56af87d07b235fd71788f001c2eb366f413921131e5fc311f0233c4e3da25e35",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:49:24.542Z",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=gallerySecurityCamera",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/gallerySecurityCamera.png",
          "sha256": "sha256-fdf7e0f491ec015720c4433f420e6ae041a3ac4a64a9019626d30a84adc53ef8",
          "assetHash": "sha256-56af87d07b235fd71788f001c2eb366f413921131e5fc311f0233c4e3da25e35",
          "checkedAt": "2026-11-26T06:49:24.542Z",
          "route": "tests/browser/r17-probe-gallery-shift-harness?asset=gallerySecurityCamera"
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
      "thumbnailUrl": "/aura-assets/gallerySecurityCamera.thumb.png",
      "quality": "candidate",
      "role": "prop",
      "suitabilityReason": "gallerySecurityCamera is used as a supporting prop or set-dressing element in this route, with readable dimensions and materials appropriate for non-primary scene composition.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/gallerySecurityCamera.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=gallerySecurityCamera",
        "checkedAt": "2026-11-26T06:49:24.542Z",
        "sha256": "sha256-fdf7e0f491ec015720c4433f420e6ae041a3ac4a64a9019626d30a84adc53ef8",
        "assetHash": "sha256-56af87d07b235fd71788f001c2eb366f413921131e5fc311f0233c4e3da25e35",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 459001,
        "colorBuckets": 22,
        "foregroundBounds": {
          "x": 238,
          "y": 0,
          "width": 336,
          "height": 420
        }
      }
    },
  },
  "galleryThiefA": {
    type: "model",
    format: "glb",
    url: "/aura-assets/galleryThiefA.d790adca.glb",
    hash: "sha256-d790adca31e10a0242b150cd817fd27b964cb3666330906c8fbcd86bbd6371de",
    integrity: {
      "version": 1,
      "digest": "sha256-d790adca31e10a0242b150cd817fd27b964cb3666330906c8fbcd86bbd6371de"
    },
    bounds: [
      0.94,
      1,
      0.188
    ],
    sizeBytes: 5714368,
    metadata: {
      "materials": [
        "material-0"
      ],
      "animations": [
        "idle",
        "sneak",
        "walk",
        "run",
        "crouch",
        "crawl",
        "steal",
        "celebrate",
        "captured"
      ],
      "animationClips": [
        "idle",
        "sneak",
        "walk",
        "run",
        "crouch",
        "crawl",
        "steal",
        "celebrate",
        "captured"
      ],
      "animationClipDetails": [
        {
          "name": "idle",
          "duration": 2.1666667461395264,
          "channelCount": 29
        },
        {
          "name": "sneak",
          "duration": 1.9666666984558105,
          "channelCount": 29
        },
        {
          "name": "walk",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "run",
          "duration": 1.1666666269302368,
          "channelCount": 29
        },
        {
          "name": "crouch",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "crawl",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "steal",
          "duration": 1.7666666507720947,
          "channelCount": 29
        },
        {
          "name": "celebrate",
          "duration": 1.9666666984558105,
          "channelCount": 29
        },
        {
          "name": "captured",
          "duration": 2.1666667461395264,
          "channelCount": 29
        }
      ],
      "animationMetadata": {
        "clipCount": 9,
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
            "name": "sneak",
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
            "duration": 1.9666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 2,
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
            "index": 3,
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
            "duration": 1.1666666269302368,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 4,
            "name": "crouch",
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
            "index": 5,
            "name": "crawl",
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
            "name": "steal",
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
            "index": 7,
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
            "duration": 1.9666666984558105,
            "hasRootMotionCandidate": false,
            "frameRate": 30.00000178813945
          },
          {
            "index": 8,
            "name": "captured",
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
          "Detected 9 embedded animation clips."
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
        "animationClipCount": 9,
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
        "sourcePath": "assets/motion/galleryThiefA.animated.glb",
        "sourcePage": "https://fal.ai/models/speridlabs/idol/max",
        "license": "LicenseRef-fal-idol-generated",
        "licenseName": "fal.ai generated output (speridlabs/idol/max)",
        "licenseUrl": "https://fal.ai/models/speridlabs/idol/max",
        "licenseRaw": "Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. HY-Motion clips generated with fal-ai/hunyuan-motion. Provenance: assets/idol/galleryThiefA.idol.json and .aura3d/fal/motion/gallery-shift-thief/.",
        "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
        "sourceFamily": "idol",
        "retrievedAt": "2026-11-25T15:59:37.550Z",
        "evidence": [
          "assets/idol/galleryThiefA.idol.json",
          "local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record."
        ],
        "checkedAt": "2026-11-25T15:59:37.550Z"
      },
      "modelInspection": {
        "version": 1,
        "status": "metadata-only"
      },
      "sourcePath": "assets/motion/galleryThiefA.animated.glb",
      "outputPath": "public/aura-assets/galleryThiefA.d790adca.glb",
      "license": "LicenseRef-fal-idol-generated",
      "author": "Generated with speridlabs/idol/max and HY-Motion on fal.ai",
      "boundsMetadata": {
        "min": [
          -0.47,
          0,
          -0.094
        ],
        "max": [
          0.47,
          1,
          0.094
        ],
        "size": [
          0.94,
          1,
          0.188
        ],
        "center": [
          0,
          0.5,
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
        "assetHash": "sha256-d790adca31e10a0242b150cd817fd27b964cb3666330906c8fbcd86bbd6371de",
        "generatedBy": "tests/browser/r17-release-asset-probes.spec.ts",
        "checkedAt": "2026-11-26T06:49:27.357Z",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryThiefA",
        "renderedProbe": {
          "url": "tests/reports/release-asset-probes/galleryThiefA.png",
          "sha256": "sha256-dab1438041f5102b5777aceb15b40a8e73bad167b8f63eefdbc7460509d33d5c",
          "assetHash": "sha256-d790adca31e10a0242b150cd817fd27b964cb3666330906c8fbcd86bbd6371de",
          "checkedAt": "2026-11-26T06:49:27.357Z",
          "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryThiefA"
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
      "thumbnailUrl": "/aura-assets/galleryThiefA.thumb.png",
      "quality": "candidate",
      "role": "character",
      "suitabilityReason": "galleryThiefA is used as a readable animated character in this route, with humanoid scale, rig/orientation evidence requirements, and dimensions appropriate for player-visible animation.",
      "renderedProbe": {
        "url": "tests/reports/release-asset-probes/galleryThiefA.png",
        "kind": "browser-screenshot",
        "renderer": "createAuraApp @aura3d/engine production-runtime",
        "route": "tests/browser/r17-probe-gallery-shift-harness?asset=galleryThiefA",
        "checkedAt": "2026-11-26T06:49:27.357Z",
        "sha256": "sha256-dab1438041f5102b5777aceb15b40a8e73bad167b8f63eefdbc7460509d33d5c",
        "assetHash": "sha256-d790adca31e10a0242b150cd817fd27b964cb3666330906c8fbcd86bbd6371de",
        "width": 800,
        "height": 600,
        "nonBlankPixels": 466285,
        "colorBuckets": 17,
        "foregroundBounds": {
          "x": 200,
          "y": 0,
          "width": 431,
          "height": 438
        }
      }
    },
  },
} as const);

export type AuraGeneratedAssets = typeof assets;
