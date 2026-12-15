/**
 * Polygon utilities backed by Aura3D's independent triangulator.
 *
 * Coordinates must be finite. Triangulation accepts simple contours with
 * disjoint holes strictly inside the contour; crossings and touches throw.
 * Empty or collinear contours produce no faces and collinear holes are ignored.
 * Up to 8,192 holes are accepted. A budget of 8 million operations (64 million
 * for the indexed sweep with at least 64 holes) bounds
 * triangulation. Large convex rings and some concave rings use certified fast
 * paths; other valid complex inputs can still exceed the predicate budget.
 * Area and winding queries do not use the triangulation budget.
 *
 * Triangles wind counterclockwise in XY. Shape indices refer to the contour
 * followed by its holes, after removing one repeated closing point from each
 * ring. Flat-data indices refer to the original, unmodified vertex array.
 */
export { earcut, earcutAsync, triangulatePolygonBatch, type PolygonBatch, shapeArea, isClockWise, triangulateShape, ShapeUtils } from "./independent/PolygonTriangulation.js";
