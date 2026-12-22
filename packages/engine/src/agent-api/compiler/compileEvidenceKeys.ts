// Page globals of the compile evidence: a leaf the live-app registry reads at startup without the evidence store.

/** Page globals the compiler may publish, in the shape browser specs read them. */
export const COMPILE_EVIDENCE_GLOBALS = ["__A3D_SHADOW_PROXIES__", "__A3D_DENSE_SHADOW_CAP__", "__A3D_SHADOW_TAP_TIER__"] as const;

export type CompileEvidenceKey = (typeof COMPILE_EVIDENCE_GLOBALS)[number];
