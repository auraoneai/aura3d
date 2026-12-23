import { registerPrd04TransmissionContributor } from "../forward/Transmission.js";
import { registerPrd04ShaderFeatures } from "./features.js";
import { registerPrd04MaterialLobes } from "./lobes.js";

/** Everything a physical material draws with: lobes and their chunks, shader features, and the capture transmission reads. */
export function registerPhysicalMaterials(): void {
  registerPrd04MaterialLobes();
  registerPrd04ShaderFeatures();
  registerPrd04TransmissionContributor();
}
