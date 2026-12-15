type RGBA = readonly [number, number, number, number];
export interface LDrawColor {
  readonly code: string;
  readonly rgba: RGBA;
  readonly edge: RGBA;
}

const builtin = new Map(Object.entries({
  0: "05131D", 1: "0055BF", 2: "237841", 3: "008F9B", 4: "C91A09", 5: "C870A0",
  6: "583927", 7: "9BA19D", 8: "6D6E5C", 9: "B4D2E3", 10: "4B9F4A", 11: "55A5AF",
  12: "F2705E", 13: "FC97AC", 14: "F2CD37", 15: "FFFFFF", 71: "A0A5A9", 72: "6C6E68"
}));
function rgb(hex: string, alpha = 255): RGBA {
  const n = parseInt(hex, 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha / 255];
}

/** Local !COLOUR declarations shadow inherited codes only within this subfile. */
export class LDrawPalette {
  private readonly colors = new Map<string, LDrawColor>();
  constructor(private readonly diagnostics: Set<string>, private readonly parent?: LDrawPalette) {}

  private lookup(code: string): LDrawColor | undefined {
    return this.colors.get(code) ?? this.parent?.lookup(code);
  }

  resolve(code: string): LDrawColor {
    const known = this.lookup(code);
    if (known) return known;
    const direct = /^0x([23])([0-9a-f]{6})$/i.exec(code);
    const hex = direct?.[2] ?? builtin.get(code);
    if (!hex) this.diagnostics.add("LDRAW_UNSUPPORTED_COLOR_" + code);
    const color = {
      code, rgba: rgb(hex ?? "CCCCCC", direct?.[1] === "3" ? 128 : 255),
      edge: rgb(code === "0" ? "595959" : "333333")
    };
    this.colors.set(code, color);
    return color;
  }

  define(words: string[]): void {
    const tokens = words.map(word => word.toUpperCase());
    const field = (key: string) => {
      const index = tokens.indexOf(key, 3);
      return index < 0 ? undefined : tokens[index + 1] ?? "";
    };
    const code = field("CODE"), value = field("VALUE"), edge = field("EDGE");
    const alpha = field("ALPHA") ?? "255";
    if (!code || !/^\d+$/.test(code) || !value || !/^#[0-9A-F]{6}$/.test(value) ||
        !edge || !/^(#[0-9A-F]{6}|\d+)$/.test(edge) || !/^\d+$/.test(alpha) || Number(alpha) > 255) {
      throw new Error("LDRAW_COLOUR: malformed palette entry");
    }
    this.colors.set(code, {
      code, rgba: rgb(value.slice(1), Number(alpha)),
      edge: edge.startsWith("#") ? rgb(edge.slice(1)) : this.resolve(edge).rgba
    });
    if (tokens.some(t => /^(LUMINANCE|CHROME|PEARLESCENT|RUBBER|MATTE_METALLIC|METAL|MATERIAL)$/.test(t))) {
      this.diagnostics.add("LDRAW_UNSUPPORTED_COLOUR_FINISH");
    }
  }
}
