/**
 * IRON CROWN flash safety (WCAG 2.3.1): what the game itself lights up. Every hit shakes the camera, so bright inlays on the
 * dark deck swing over the same pixels, and strikes land up to six times a second. The inlays therefore stay close to the
 * deck's brightness, and the big glows of a hit (ring, slash, spark sheet, rim flash) come at most twice a second. The
 * small spark streaks, sound, hit-stop and shake still answer every hit. Presentation only.
 */
import type { AuraSceneNode } from "@aura3d/engine";
import type { ComfortStrength } from "../../../../examples/shared/motion-comfort";

/**
 * How the shared motion pass (examples/shared/motion-comfort.ts) treats the hall while a hit shakes the camera. Mostly a
 * brightness limit: the smear covers less than one frame at 60 Hz, so the hall stays a hall behind the fighters.
 */
export const HALL_COMFORT: ComfortStrength = {
  from: 0.3, full: 0.7, smear: { seconds: 0.012, longest: 0.016, spacing: 5, taps: 5, behind: 0.15 },
  limit: { knee: 0.02, bright: 0.05, dark: 0.08 }, gain: [0.4, 1.8], centre: 1
};

/** Shortest time between two big glows, both fighters together. */
export const GLOW_GAP_SECONDS = 0.5;

/** Lets one hit in a while glow. A K.O. always does, and holds the next one back like any other. */
export class GlowPacer {
  private last = Number.NEGATIVE_INFINITY;

  allow(now: number, always = false): boolean {
    if (!always && now - this.last < GLOW_GAP_SECONDS) return false;
    this.last = now;
    return true;
  }

  reset(): void { this.last = Number.NEGATIVE_INFINITY; }
}

/**
 * Red cloth of the Crown (linear for the banner shader, hex for the rest): oxblood, not signal red. The grade's contrast takes green
 * and blue of any dim red to zero, so a clean crimson is fully saturated on screen, and a saturated red that shifts with every
 * camera shake is the strictest flash there is (WCAG 2.3.1). These stay under the red step at the light the hall gives them.
 */
export const OXBLOOD = { banner: [0.13, 0.056, 0.052], sheen: [0.2, 0.1, 0.085], flag: "#5f3f3c", velvet: "#3a1d1b", velvetSheen: "#5e3c39" } as const;

/** Linear luminance an inlay emits, and the most it reflects. */
export const INLAY = { glow: 0.05, albedo: 0.05 } as const;
const INLAY_NODE = /-(?:gold-trim-(?:combat|courses)|inlay-(?:combat-edge|courses)|stage-ring(?:-inner)?|stage-medallion-hub|stage-star|ring-lip-glow|approach-rails(?:-orig)?)$/;

const channels = (hex: string): number[] => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
export const linearLuminance = (hex: string): number => { const [r, g, b] = channels(hex); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const scaled = (hex: string, k: number): string => `#${channels(hex).map((v) => { const c = v * k; return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0"); }).join("")}`;

/** The deck with its glowing inlays in the same hues, dim and matt. Everything else is passed through. */
export function calmInlays(nodes: readonly AuraSceneNode[]): AuraSceneNode[] {
  return nodes.map((node) => {
    const { name, material } = node as { name?: string; material?: { color?: unknown; emissive?: unknown; emissiveIntensity?: number } };
    if (!name || !INLAY_NODE.test(name) || typeof material?.color !== "string" || typeof material.emissive !== "string") return node;
    const glow = Math.min(material.emissiveIntensity ?? 1, INLAY.glow / linearLuminance(material.emissive));
    return {
      ...node,
      material: { ...material, color: scaled(material.color, Math.min(1, INLAY.albedo / linearLuminance(material.color))), emissiveIntensity: Number(glow.toFixed(3)), roughness: 0.6, metallic: 0.2, metalness: 0.2, clearcoat: 0, practical: true }
    } as unknown as AuraSceneNode;
  });
}
