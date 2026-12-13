import { OrbitControls } from "./OrbitControls";
import type { OrbitCameraLike, OrbitControlsBindingOptions } from "./OrbitControls";
import { ControlVector3 } from "./NativeControlTypes";

export class MapControls extends OrbitControls {
  readonly screenSpacePanning = false;
  readonly hasExternalCamera: boolean;

  constructor(camera?: OrbitCameraLike, options: OrbitControlsBindingOptions = {}) {
    // Unlike OrbitControls' deliberately retained detached compatibility mode,
    // MapControls always delegates. A no-camera caller receives a state-backed
    // camera so truck/orbit/dolly all use the same spherical engine.
    // Map semantics: left pans, right rotates, the middle button and the wheel dolly.
    super(camera ?? { position: new ControlVector3(0, 0, 5) }, {
      ...options, screenSpacePanning: false, oneFingerAction: "pan",
      touches: { two: "dolly-rotate", ...options.touches },
      mouseButtons: { left: "pan", middle: "dolly", right: "rotate", ...options.mouseButtons }
    });
    this.hasExternalCamera = camera !== undefined;
  }

  /**
   * Ground-plane truck. This moves the real delegated orbit target on the XZ
   * plane, including for the state-backed no-camera form.
   */
  truck(deltaX: number, deltaZ: number): void {
    if (!this.enablePan) return;
    this.truckTarget(deltaX, deltaZ);
  }
}
