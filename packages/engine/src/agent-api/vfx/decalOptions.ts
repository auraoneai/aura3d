/** Decal options that work at run time and are not part of the published `AuraDecalOptions` type yet. */
import type { AuraDecalOptions } from "../../contracts/effects";
import type { AuraAssetRef } from "../nodes/types.js";

export interface TexturedDecalOptions extends AuraDecalOptions {
  /**
   * Image drawn on the decal: a texture asset or an image URL (straight alpha), multiplied by `color` (default white)
   * and `opacity` (default 0.85). The decal stays hidden until the image has loaded. On a floor the image top points to -Z.
   */
  readonly texture?: AuraAssetRef<"texture"> | string;
  /** Seconds at the end of `lifetime` over which the decal fades out (default 0: it ends at once). */
  readonly fadeOut?: number;
  /** Fade by viewing angle, in degrees from the surface normal (default 55 to 80), and by distance in metres (default none). */
  readonly fade?: { readonly angleStart?: number; readonly angleEnd?: number; readonly near?: number; readonly far?: number };
}
