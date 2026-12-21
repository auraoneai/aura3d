/**
 * PRD-09 — C-36 diagnostic-only option fields, merge record.
 * Merged into DIAGNOSTIC_ONLY_FIELDS by lanes/prd09.ts.
 *
 * Cleared: `camera.up` (every view matrix: `compiler/renderInput.ts`, `sceneMath.ts`, camera arrays and stereo in
 * `compiler/paritySurfaces.ts`, the retained fast path in `compiler/renderer.ts`) and `camera.roll` (rotates `up`
 * about the view axis in the same places, `cameraUpWithRoll` in `compiler/camera.ts`).
 */
export const PRD09_DIAGNOSTIC_ONLY_FIELDS: Readonly<Record<string, { readonly reason: string; readonly ownerPrd: number }>> = {};
