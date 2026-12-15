import type { PostPassDescriptor } from "../contracts/post";
import type { RenderTarget } from "../RenderDevice";

/** An external target stays with its caller even if the draw fails or the chain is destroyed. */
export function postDestination(pass: PostPassDescriptor, size: { width: number; height: number }): RenderTarget | undefined {
  const reject = (reason: string): never => { throw new Error(`POSTPROCESS_DESTINATION_INVALID:${pass.id}:${reason}`); };
  if (pass.loadOp !== undefined && pass.loadOp !== "load" && pass.loadOp !== "clear") reject("loadOp");
  if (pass.storeOp !== undefined && pass.storeOp !== "store") reject("storeOp");
  if (!pass.destination) {
    if (pass.viewport || pass.loadOp || pass.storeOp) reject("missing-target");
    return;
  }
  const target = typeof pass.destination === "function" ? pass.destination() : pass.destination;
  if (!target || target.disposed || target.colorTexture?.disposed) reject("disposed");
  if (target.width !== size.width || target.height !== size.height) reject("resize");
  if (pass.swap !== false || pass.outputs?.length || target.depthOnly || (target.colorTextures?.length ?? 1) !== 1
    || (target.sampleCount ?? 1) !== 1 || (target.dimension ?? "2d") !== "2d"
    || target.colorTexture?.format !== (pass.space === "display" ? "rgba8" : "rgba16f")) reject("format");
  const v = pass.viewport;
  if (v && (![v.x, v.y, v.width, v.height].every(Number.isInteger) || v.x < 0 || v.y < 0 || v.width < 1 || v.height < 1
    || v.x + v.width > size.width || v.y + v.height > size.height)) reject("viewport");
  return target;
}
