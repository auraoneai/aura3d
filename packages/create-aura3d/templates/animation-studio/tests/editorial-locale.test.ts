import { describe, expect, it } from "vitest";
import {
  FONT_DISPLAY,
  FONT_MONO,
  FONT_TOKENS,
  LOCALE_FALLBACK_FACES,
  localeInfo,
  withLocaleFallbacks
} from "../editorial/src/design-tokens";
import {
  lowerThirdAnchor,
  mirrorBox,
  mirrorCardPosition,
  mirrorOverlaysForRtl
} from "../editorial/src/components/locale/locale-logic";
import type { EditorialOverlayCard } from "../editorial/src/types";

describe("editorial locale support", () => {
  it("classifies CJK and RTL locales", () => {
    expect(localeInfo(undefined)).toMatchObject({ lang: "en", cjk: false, rtl: false, dir: "ltr" });
    expect(localeInfo("ja")).toMatchObject({ lang: "ja", cjk: true, rtl: false });
    expect(localeInfo("zh-Hant")).toMatchObject({ cjk: true });
    expect(localeInfo("ko_KR")).toMatchObject({ cjk: true });
    expect(localeInfo("ar")).toMatchObject({ rtl: true, dir: "rtl" });
    expect(localeInfo("he-IL")).toMatchObject({ rtl: true, dir: "rtl" });
    expect(localeInfo("pt-BR")).toMatchObject({ cjk: false, rtl: false });
  });

  it("puts CJK/Arabic/Hebrew fallbacks before the generic family of every stack", () => {
    for (const stack of [FONT_DISPLAY, FONT_MONO, ...Object.values(FONT_TOKENS)]) {
      expect(stack).toContain('"PingFang SC"');
      expect(stack).toContain('"Geeza Pro"');
      expect(stack.trim()).toMatch(/(sans-serif|serif|monospace|cursive)$/);
      // Latin faces still lead the stack.
      expect(stack.indexOf("PingFang")).toBeGreaterThan(0);
    }
    expect(withLocaleFallbacks("Inter, sans-serif")).toBe(`Inter, ${LOCALE_FALLBACK_FACES}, sans-serif`);
    expect(withLocaleFallbacks("Inter")).toBe(`Inter, ${LOCALE_FALLBACK_FACES}`);
  });

  it("mirrors anchors and boxes for RTL only", () => {
    expect(mirrorCardPosition("top-left")).toBe("top-right");
    expect(mirrorCardPosition("top-right")).toBe("top-left");
    expect(mirrorCardPosition("center")).toBe("center");
    expect(mirrorBox({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 })).toEqual({ x: 0.6, y: 0.2, w: 0.3, h: 0.4 });
    expect(lowerThirdAnchor(undefined, true)).toBe("bottom-right");
    expect(lowerThirdAnchor(undefined, false)).toBe("bottom-left");
    expect(lowerThirdAnchor("top-left", true)).toBe("top-left");

    const cards: EditorialOverlayCard[] = [
      { id: "a", kind: "callout", headline: "h", startSec: 0, endSec: 1, position: "top-left" },
      { id: "b", kind: "line-chart", headline: "h", startSec: 0, endSec: 1, box: { x: 0, y: 0, w: 0.5, h: 0.5 } }
    ];
    expect(mirrorOverlaysForRtl(cards, false)).toBe(cards);
    const rtl = mirrorOverlaysForRtl(cards, true);
    expect(rtl[0]!.position).toBe("top-right");
    expect(rtl[1]!.box).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
    expect(cards[0]!.position).toBe("top-left");
  });
});
