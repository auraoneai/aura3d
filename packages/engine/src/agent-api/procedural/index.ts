export { seededRandom } from "./random.js";
export { createSimplexNoise2D, createSimplexNoise3D, createSimplexNoise4D, createFbm2D, createFbm3D } from "./noise.js";
export type { Noise2D, Noise3D, Noise4D, FbmOptions } from "./noise.js";
export { Path2D, path2d } from "./path2d.js";
export type { Path2DPointsOptions } from "./path2d.js";
export { polylineCurve, catmullRomCurve, cubicBezierCurve, sampleCurve } from "./curves.js";
export type { ProceduralCurve3, CurveSamples } from "./curves.js";
export { latheGeometry } from "./lathe.js";
export type { LatheOptions } from "./lathe.js";
export { sweepGeometry } from "./sweep.js";
export type { SweepOptions } from "./sweep.js";
export { parametricSurface, heightfieldGeometry } from "./surfaces.js";
export type { ParametricSurfaceOptions, HeightfieldOptions } from "./surfaces.js";
export { composeGeometry } from "./compose.js";
export type { ComposePart } from "./compose.js";
export type { ProceduralVec2, ProceduralVec3, ProceduralColor, ProceduralGeometry } from "./types.js";
// three.js r187 parity (docs/api/parity-geometry-addons-helpers.md): classic Perlin noise, named curves,
// surface functions, space-filling curves, box line geometry, colour maps and HSV conversion.
export { createPerlinNoise3D } from "./perlin.js";
export { curvePresets } from "./curvePresets.js";
export { surfacePresets } from "./surfacePresets.js";
export { boxLineGeometry, gosperCurve, hilbertCurve2D, hilbertCurve3D, orientPath2D, randomPointInTriangle } from "./spaceFilling.js";
export type { BoxLineOptions } from "./spaceFilling.js";
export { createColorMap, hsvToRgb, rgbToHsv } from "./colorMap.js";
export type { ColorMap, ColorMapName, ColorMapOptions, ColorMapStop } from "./colorMap.js";
