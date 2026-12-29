/**
 * Covers the forest floor until its texture is there. An act change mounts a new scene, and the engine draws a textured
 * surface in its plain colour until the image is decoded: here white, lit by the sun, for a few frames in a dark wood. That
 * is a full flash of the lower half of the view. The cover is the same ground in the texture's average colour, just above it.
 */
import type { AuraApp } from "@aura3d/engine";

export const FOREST_FLOOR = "forest-terrain", FOREST_COVER_ID = "forest-floor-cover";
/** Average colour of rmForestMoss. */
export const MOSS_AVERAGE = "#3a3a12";
/** Metres above the floor. */
export const COVER_LIFT = 0.02;
/** Seconds between two looks at the texture, and how long the cover stays once it is there (its shader may still compile). */
const LOOK_SECONDS = 0.1, STAY_SECONDS = 0.4;

export class GroundCover {
  private clock = 0;
  private loaded = false;
  private gone = false;

  get lifted(): boolean { return this.gone; }

  /** Once per drawn frame while the forest is mounted. A texture that never loads keeps its cover. */
  frame(app: Pick<AuraApp, "nodes" | "diagnostics">, dt: number): void {
    if (this.gone) return;
    this.clock += dt;
    if (!this.loaded) {
      if (this.clock < LOOK_SECONDS) return;
      this.clock = 0;
      const report = app.diagnostics() as { readonly renderer?: { readonly runtime?: { readonly texturedMaterials?: readonly { readonly nodeName: string; readonly status: string }[] } } };
      this.loaded = report.renderer?.runtime?.texturedMaterials?.some((row) => row.nodeName === FOREST_FLOOR && row.status === "textured") ?? false;
    } else if (this.clock >= STAY_SECONDS) {
      app.nodes.get(FOREST_COVER_ID)?.setVisible(false);
      this.gone = true;
    }
  }
}
