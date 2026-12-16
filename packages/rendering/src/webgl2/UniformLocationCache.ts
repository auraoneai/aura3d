/**
 * Per-(WebGL2 context, WebGLProgram) uniform-location cache for fullscreen post and utility
 * passes that bind raw `WebGLProgram` handles directly instead of going through `MultiDraw`.
 *
 * Keying first by `gl` prevents cross-context collisions in tests that reuse mock program
 * objects across multiple fake contexts. `null` (inactive/optimized-out) locations are
 * cached too so repeated frames never re-query `gl.getUniformLocation`.
 */
const uniformLocationsByGl = new WeakMap<object, WeakMap<object, Map<string, WebGLUniformLocation | null>>>();

export function cachedUniformLocation(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  name: string
): WebGLUniformLocation | null {
  if (typeof gl !== "object" || gl === null || typeof program !== "object" || program === null) {
    return gl.getUniformLocation(program, name);
  }
  let byProgram = uniformLocationsByGl.get(gl);
  if (!byProgram) {
    byProgram = new WeakMap();
    uniformLocationsByGl.set(gl, byProgram);
  }
  let byName = byProgram.get(program);
  if (!byName) {
    byName = new Map();
    byProgram.set(program, byName);
  }
  const cached = byName.get(name);
  if (cached !== undefined) return cached;
  const location = gl.getUniformLocation(program, name);
  byName.set(name, location);
  return location;
}
