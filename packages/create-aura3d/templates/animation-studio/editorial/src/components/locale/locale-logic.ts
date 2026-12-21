/**
 * Pure RTL mirroring for editorial overlay cards (no React; unit-tested).
 *
 * Right-to-left locales (ar/he/fa/ur) read from the right edge, so left-anchored cards and
 * normalized boxes are reflected across the vertical centre line. Centred anchors are unchanged.
 */
import type { EditorialOverlayCard, NormalizedBox } from "../../types";

type CardPosition = NonNullable<EditorialOverlayCard["position"]>;

/** Swap top-left/top-right; other anchors have no mirrored counterpart in the card schema. */
export function mirrorCardPosition(position: CardPosition | undefined): CardPosition | undefined {
  if (position === "top-left") return "top-right";
  if (position === "top-right") return "top-left";
  return position;
}

/** Reflect a normalized 0..1 box across x = 0.5. */
export function mirrorBox(box: NormalizedBox | undefined): NormalizedBox | undefined {
  if (!box) return box;
  const x = Math.round(Math.min(1, Math.max(0, 1 - box.x - box.w)) * 1e6) / 1e6;
  return { ...box, x };
}

/** Lower-third anchor for a card in an RTL locale (LowerThird supports bottom-right). */
export function lowerThirdAnchor(
  position: CardPosition | undefined,
  rtl: boolean
): "top-left" | "bottom-left" | "bottom-right" {
  if (position === "top-left") return "top-left";
  return rtl ? "bottom-right" : "bottom-left";
}

/** Mirror every overlay card for RTL; returns the input untouched for LTR locales. */
export function mirrorOverlaysForRtl(
  overlays: readonly EditorialOverlayCard[],
  rtl: boolean
): readonly EditorialOverlayCard[] {
  if (!rtl) return overlays;
  return overlays.map((card) => {
    const position = mirrorCardPosition(card.position);
    const box = mirrorBox(card.box);
    const portraitBox = mirrorBox(card.portraitBox);
    return {
      ...card,
      ...(position !== undefined ? { position } : {}),
      ...(box ? { box } : {}),
      ...(portraitBox ? { portraitBox } : {})
    };
  });
}
