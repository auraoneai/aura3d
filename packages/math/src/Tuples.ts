/**
 * Plain readonly `[x, y, z]` tuple, for packages that pass positions and directions as arrays rather
 * than `Vector3`. Single owner of the tuple aliases several packages publish under their own names
 * (`VoxelVec3` in `@aura3d/physics` and `@aura3d/rendering`), so those names stay one declaration.
 */
export type Vec3Tuple = readonly [number, number, number];
