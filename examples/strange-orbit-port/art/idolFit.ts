/**
 * Craterline GP Idol bikes (rider-less, wheel-less generations): measured points of each normalised GLB (metres, facing
 * +Z, grounded at y = 0), as `[y, z]`. Hubs: the round end of the fork legs (front) and of the swingarm (rear), from the
 * lowest geometry at each end of the side silhouette. Saddle and grips drive `bikeBodyTransform` (hubs onto the rig's
 * spinning wheels) and `bikeRiderFrame` (where the rigged rider sits and holds the bars) in `idolModels.ts`.
 */
export type IdolBikeKey =
  | "cgBikeMotoSol"
  | "cgBikeMotoCobalt"
  | "cgBikeMotoCrimson"
  | "cgBikeVioletNR"
  | "cgBikeTealNR"
  | "cgBikeSandNR2";

export const IDOL_BIKE_HUBS: Readonly<Record<IdolBikeKey, { readonly front: readonly [number, number]; readonly rear: readonly [number, number] }>> = {
  cgBikeMotoSol: { front: [0.162, 0.825], rear: [0.184, -0.807] },
  cgBikeMotoCobalt: { front: [0.204, 0.91], rear: [0.272, -0.775] },
  cgBikeMotoCrimson: { front: [0.185, 0.877], rear: [0.223, -0.763] },
  cgBikeVioletNR: { front: [0.239, 0.817], rear: [0.157, -0.783] },
  cgBikeTealNR: { front: [0.214, 0.883], rear: [0.193, -0.841] },
  cgBikeSandNR2: { front: [0.229, 0.884], rear: [0.19, -0.854] }
};

export interface IdolBikeSeatSpec {
  readonly saddle: readonly [number, number];
  readonly grip: readonly [number, number];
  readonly gripHalfX: number;
}

/** Fallback saddle and grip points in GLB space `[y, z]` for the legacy rival bodies. */
export const IDOL_BIKE_SEAT: IdolBikeSeatSpec = { saddle: [0.72, -0.35] as const, grip: [0.77, 0.4] as const, gripHalfX: 0.28 };

/** Per-bike saddle and clip-on grip coordinates in GLB space `[y, z]`. */
export const IDOL_BIKE_SEAT_BY_KEY: Readonly<Partial<Record<IdolBikeKey, IdolBikeSeatSpec>>> = {
  cgBikeMotoSol: { saddle: [0.79, -0.35], grip: [0.85, 0.45], gripHalfX: 0.36 },
  cgBikeMotoCobalt: { saddle: [0.8, -0.33], grip: [0.87, 0.47], gripHalfX: 0.36 },
  cgBikeMotoCrimson: { saddle: [0.775, -0.33], grip: [0.82, 0.49], gripHalfX: 0.36 }
};
