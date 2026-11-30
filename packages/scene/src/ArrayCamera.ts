import { ValidationError } from "@aura3d/core";
import type { Camera } from "./Camera.js";

/**
 * A rectangle of the picture as fractions of its size: `x` and `y` are the left and bottom edges
 * (0 to 1, origin bottom-left) and `width` and `height` the extent.
 *
 * @example
 * import { type ArrayCameraViewport } from "@aura3d/engine/scene";
 *
 * const topRight: ArrayCameraViewport = { x: 0.5, y: 0.5, width: 0.5, height: 0.5 };
 */
export interface ArrayCameraViewport {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * One camera of an {@link ArrayCamera} and the part of the picture it fills.
 *
 * @example
 * import { type ArrayCameraEntry, PerspectiveCamera } from "@aura3d/engine/scene";
 *
 * declare const mapCamera: PerspectiveCamera;
 * const entry: ArrayCameraEntry = { camera: mapCamera, viewport: { x: 0.75, y: 0.75, width: 0.25, height: 0.25 } };
 */
export interface ArrayCameraEntry {
  readonly camera: Camera;
  readonly viewport: ArrayCameraViewport;
  /** Stable name for the view; defaults to its position in the list. */
  readonly id?: string;
}

/**
 * One view in pixels, ready for a renderer that takes a list of views.
 *
 * @example
 * import { type ArrayCamera, type ArrayCameraView } from "@aura3d/engine/scene";
 *
 * declare const grid: ArrayCamera;
 * const [first]: ArrayCameraView[] = grid.views(1280, 720);
 */
export interface ArrayCameraView {
  readonly id: string | number;
  readonly camera: Camera;
  readonly viewport: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

/**
 * A list of cameras that share one picture, each drawing into its own rectangle: split screen,
 * picture-in-picture, a grid of viewpoints. See {@link createArrayCamera}.
 *
 * @example
 * import { type ArrayCamera, createArrayCamera, PerspectiveCamera } from "@aura3d/engine/scene";
 *
 * declare const camera: PerspectiveCamera;
 * const grid: ArrayCamera = createArrayCamera([{ camera, viewport: { x: 0, y: 0, width: 1, height: 1 } }]);
 */
export interface ArrayCamera {
  /** The cameras and their rectangles. Add, remove or replace entries at any time. */
  readonly cameras: ArrayCameraEntry[];
  /**
   * The views in pixels for a picture of `width` by `height`. Each camera's aspect is set to its
   * rectangle's aspect and its matrices are refreshed. Rectangles are rounded to whole pixels so
   * neighbours meet without a gap or an overlap.
   */
  views(width: number, height: number): ArrayCameraView[];
}

const edge = (fraction: number, size: number): number => Math.round(fraction * size);

/**
 * Creates an array camera from a list of cameras and the rectangles they fill.
 *
 * @example
 * import { Renderer, type RenderItem } from "@aura3d/engine/renderer";
 * import { createArrayCamera, PerspectiveCamera } from "@aura3d/engine/scene";
 *
 * declare const cameraA: PerspectiveCamera;
 * declare const cameraB: PerspectiveCamera;
 * declare const renderer: Renderer;
 * declare const items: RenderItem[];
 * const canvas = document.querySelector("canvas")!;
 * const split = createArrayCamera([
 *   { id: "player-1", camera: cameraA, viewport: { x: 0, y: 0, width: 0.5, height: 1 } },
 *   { id: "player-2", camera: cameraB, viewport: { x: 0.5, y: 0, width: 0.5, height: 1 } }
 * ]);
 * renderer.render({ source: items, views: split.views(canvas.width, canvas.height) });
 */
export function createArrayCamera(cameras: readonly ArrayCameraEntry[] = []): ArrayCamera {
  const array: ArrayCamera = {
    cameras: [...cameras],
    views(width: number, height: number): ArrayCameraView[] {
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw new ValidationError("ARRAY_CAMERA", "Array camera picture size must be finite and positive.");
      }
      const ids = new Set<string | number>();
      return array.cameras.map((entry, index) => {
        const { x, y, width: w, height: h } = entry.viewport;
        if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > 1 + 1e-9 || y + h > 1 + 1e-9) {
          throw new ValidationError("ARRAY_CAMERA", `Array camera viewport ${index} must be a positive rectangle inside the unit square.`);
        }
        const id = entry.id ?? index;
        if (ids.has(id)) throw new ValidationError("ARRAY_CAMERA", `Array camera view id "${String(id)}" is used twice.`);
        ids.add(id);
        const left = edge(x, width), bottom = edge(y, height);
        const pixelWidth = edge(x + w, width) - left, pixelHeight = edge(y + h, height) - bottom;
        if (pixelWidth < 1 || pixelHeight < 1) {
          throw new ValidationError("ARRAY_CAMERA", `Array camera viewport ${index} is smaller than one pixel at ${width} x ${height}.`);
        }
        const camera = entry.camera as Camera & { resize?(width: number, height: number): void };
        if (typeof camera.resize === "function") camera.resize(pixelWidth, pixelHeight);
        else camera.updateCameraMatrices();
        return { id, camera: entry.camera, viewport: { x: left, y: bottom, width: pixelWidth, height: pixelHeight } };
      });
    }
  };
  return array;
}
