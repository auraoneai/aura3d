export async function createSorter(device: unknown, options?: import("@aura3d/rendering/webgpu").NativeGpuSortOptions) {
  const { createNativeGpuSort } = await import("@aura3d/rendering/webgpu");
  return createNativeGpuSort(device, options);
}
