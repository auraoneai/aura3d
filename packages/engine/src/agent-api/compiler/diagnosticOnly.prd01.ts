/**
 * PRD-01 diagnostic-only fields (CONTRACTS.md C-36, §4.1). Every lane-declared
 * builder/renderer field that is pre-declared but not yet consumed by a real
 * code path. Lane 01 removes entries as it wires them; the custodian's option-
 * coverage gate treats listed fields as intentionally non-visual.
 *
 * The barrel (`lanes/prd01.ts`) merges these into DIAGNOSTIC_ONLY_FIELDS at
 * import until the PRD-15 index merge lands.
 *
 * Every former entry is consumed, so the record is empty:
 *   - `transform.rotationOrder` / `transform.quaternion`: `compiler/sceneGraph.ts` (01-T1.5).
 *   - `material.blend` / `material.depthWrite`: `productionPrimitiveRenderState` (5.0).
 *   - `renderer.output`: merged into the app output policy (`postBridge.recordAuthoredPostContext`,
 *     `lanes/prd01/outputSurface.ts`, the mount's canvas-context output in `app/frameLoop.ts`).
 *   - `renderer.resolution`: `app/pixelRatio.ts` (backing ratio/cap, governor scale floor) and the frame loop's
 *     governor budget/eligibility.
 *   - `renderer.msaa`: `app/rendererMsaa.ts` pins the forward sample count `resolvePostAntiAlias` resolves.
 *   - `renderer.compile`: `runMountPrecompile` in `app/frameLoop.ts` warms programs/pipelines before the first frame.
 *   - `renderer.strictMount`: `createAuraAppCore` mount failure / first-frame handling and the mount-scoped
 *     degradation sink in `compiler/renderer.ts`.
 *   - `renderer.debug`: `compiler/rendererDebug.ts` (WebGPU debug groups + validation scopes) and WebGL2
 *     `errorCheckMode: "strict"`.
 *   - `material.ior`: lowered into the PBR render item (`compiler/primitives.ts`, `compiler/textures.ts`).
 *   - `primitive.tessellation`: removed as a phantom entry: no primitive builder declares a `tessellation` option
 *     (segment counts are `params.*Segments`, already covered by option probes).
 */

export const PRD01_DIAGNOSTIC_ONLY_FIELDS: Readonly<Record<string, { readonly reason: string; readonly ownerPrd: number }>> = {};
