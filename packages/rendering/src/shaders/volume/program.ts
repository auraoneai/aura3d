/** Thresholds are in source scalar units. MIP stops early only at an authored ceiling. */
export type VolumeProgram =
  | { readonly type: "composite"; readonly earlyExitAlpha?: number }
  | { readonly type: "mip"; readonly earlyExitValue?: number }
  | { readonly type: "isosurface"; readonly threshold: number };

export function volumeProgramCode(program: VolumeProgram | undefined, wgsl: boolean) {
  const literal = (value: number) => {
    if (typeof value !== "number" || !Number.isFinite(Math.fround(value))) throw new RangeError("Volume program requires a finite float32 threshold");
    return Number.isInteger(value) && Math.abs(value) < 1e21 ? value + ".0" : String(value);
  };
  if (program === undefined || program?.type === "composite") {
    const alpha = program?.earlyExitAlpha ?? 0.995;
    if (!(alpha > 0 && alpha <= 1)) throw new RangeError("Volume earlyExitAlpha must be in (0, 1]");
    return { setup: "", guard: " || result.a >= " + literal(alpha), select: "", finish: "" };
  }
  if (program?.type !== "mip" && program?.type !== "isosurface") throw new TypeError("Unknown volume program");
  const iso = program.type === "isosurface";
  const threshold = iso ? literal(program.threshold) : program.earlyExitValue === undefined ? undefined : literal(program.earlyExitValue);
  // Select on the scalar field before transfer, even for non-monotone transfer
  // functions. hit doubles as a sentinel so all-negative volumes work.
  return {
    setup: iso ? "" : (wgsl ? "var" : "float") + " peakScalar = 0.0;",
    guard: "",
    select: `
      ${wgsl ? "let" : "float"} fieldValue = scalarAt(point);
      ${iso ? `if (fieldValue < ${threshold}) { continue; }` : `if (hit >= 0.0 && fieldValue <= peakScalar) { continue; }
      peakScalar = fieldValue;`}`,
    finish: `
      hit = t;
      ${iso ? "break;" : threshold ? `if (fieldValue >= ${threshold}) { break; }` : ""}
    }
    if (hit < 0.0) { discard; }
    {
      ${wgsl ? "let" : "float"} t = hit;
      ${wgsl ? "let" : "vec3"} point = origin + direction * t;`
  };
}
