import { defineAuraAssets } from "@aura3d/engine";

export const assets = defineAuraAssets({
  supercarBody: {
    type: "model",
    format: "glb",
    url: "/models/directing-stage/gt-supercar-body.glb?v=b8c76c663bd2",
    hash: "sha256-b8c76c663bd21d9461d97a014263e5dcb4728c8d10a3ead016075ea3c8900920"
  },
  supercarWheelL: {
    type: "model",
    format: "glb",
    url: "/models/directing-stage/gt-supercar-wheel-l.glb?v=f014d3c8d5be",
    hash: "sha256-f014d3c8d5be8aed829d2b66ac3ca50fdc7dff752390737c94402b71fde3e343"
  },
  supercarWheelR: {
    type: "model",
    format: "glb",
    url: "/models/directing-stage/gt-supercar-wheel-r.glb?v=e5e73d3cc323",
    hash: "sha256-e5e73d3cc3230a1ecfbf8384a9ac9923665e55eb3227f5542b69c6f86f7934a1"
  }
} as const);
