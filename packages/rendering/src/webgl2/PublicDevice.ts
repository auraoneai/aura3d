import { WebGL2Device as Device } from "../WebGL2Device";

// Preserve both sides of the public class export, including constructor
// identity. A direct re-export pins the dynamically imported GL chunk to
// every consumer of the rendering barrel, even those that use only WebGPU.
// The local binding lets bundlers drop this module when the export is unused.
export const WebGL2Device: typeof Device = Device;
export type WebGL2Device = Device;
