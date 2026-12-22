// Kept apart from program.ts, whose fallback program cache brings the whole core shader library with it.
/**
 * A texture coordinate set, glTF `TEXCOORD_0` through `TEXCOORD_7`. Sets 0..3 are the `a_uv`, `a_uv1`, `a_uv2`
 * and `a_uv3` streams; set n + 4 rides in the `.zw` half of set n's stream, which then has four components.
 */
export type UvSetIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
/** Number of texture coordinate sets the generated programs bind and sample. */
export const UV_SET_COUNT = 8;
export function isUvSetIndex(value: unknown): value is UvSetIndex {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < UV_SET_COUNT;
}
