/**
 * Polygon utilities backed by Aura3D's independent triangulator.
 *
 * Coordinates must be finite. Triangulation accepts simple contours with
 * disjoint holes strictly inside the contour; crossings and touches throw.
 * Empty or collinear contours produce no faces and collinear holes are ignored.
 * Up to 4,096 holes are accepted, and an eight-million-predicate budget bounds
 * triangulation. Large convex rings and some concave rings use certified fast
 * paths; other valid complex inputs can still exceed the predicate budget.
 * When that budget runs out, a sweep-line monotone partition retriangulates the
 * input under a second budget of the same size; `earcutLarge` uses the sweep
 * directly and accepts up to 65,536 holes.
 * Area and winding queries do not use the triangulation budget.
 *
 * Triangles wind counterclockwise in XY. Shape indices refer to the contour
 * followed by its holes, after removing one repeated closing point from each
 * ring. Flat-data indices refer to the original, unmodified vertex array.
 */
export { earcut, earcutLarge, shapeArea, isClockWise, triangulateShape, ShapeUtils } from "./independent/PolygonTriangulation.js";
