import { mkdtempSync, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import type { EpisodeDocument } from "../src/episode-document";
import { emptyDocument } from "../src/empty-document";
import {
  checkHookEvidence,
  checkLegibility168,
  checkTimestampZone,
  deriveHooks,
  imageDHash,
  parseLayouts,
  pickDistinctFrames,
  runThumbnailLab,
  THUMBNAIL_LAYOUTS,
  variantDistinctness
} from "../scripts/thumbnail-lab";
import { buildThumbnailLayoutOverlay, buildThumbnailOverlaySvg } from "../scripts/thumbnail-compose";

const doc: EpisodeDocument = {
  ...emptyDocument,
  id: "speed-test",
  duration: 12,
  shots: [
    { shotId: "s1", presetId: "establishing", startTime: 0, endTime: 4, cameraSubject: [0, 0.75, 0] },
    { shotId: "s2", presetId: "medium", startTime: 4, endTime: 8, cameraSubject: [0, 0.75, 0] },
    { shotId: "s3", presetId: "close-up", startTime: 8, endTime: 12, cameraSubject: [0, 0.75, 0] }
  ],
  dialogue: {
    language: "en",
    lines: [
      { lineId: "l1", speakerId: "narrator", text: "The new build is 40% faster than last year.", startTime: 0, endTime: 3 },
      { lineId: "l2", speakerId: "narrator", text: "Rust vs Go is the wrong question.", startTime: 4, endTime: 7 }
    ]
  },
  editorial: {
    composition: "EpisodeCut",
    fps: 30,
    aspectRatios: ["16:9"],
    overlays: [
      { id: "m1", startSec: 1, endSec: 3, kind: "metric", headline: "Cold start time", metricValue: "1.2s" },
      { id: "c1", startSec: 5, endSec: 7, kind: "counter", headline: "Downloads", data: { type: "counter", from: 0, to: 12000 } }
    ],
    thumbnail: { title: "Why builds got faster" }
  }
};

async function synthFrame(kind: "h" | "v" | "checker" | "flat", color = [30, 60, 120]): Promise<Buffer> {
  const w = 640;
  const h = 360;
  const buf = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 3;
      let v = 0.5;
      if (kind === "h") v = x / w;
      else if (kind === "v") v = y / h;
      else if (kind === "checker") v = (Math.floor(x / 40) + Math.floor(y / 40)) % 2 ? 0.9 : 0.1;
      buf[o] = Math.round(color[0]! * v * 2) % 256;
      buf[o + 1] = Math.round(color[1]! * v * 2) % 256;
      buf[o + 2] = Math.round(color[2]! * v * 2) % 256;
    }
  }
  return sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("thumbnail lab — evidence (Decision 13)", () => {
  it("accepts numbers present in dialogue / overlay metricValue / data", () => {
    expect(checkHookEvidence("40% FASTER", doc).status).toBe("supported");
    expect(checkHookEvidence("1.2S COLD START", doc).status).toBe("supported");
    expect(checkHookEvidence("12K DOWNLOADS", doc).status).toBe("supported");
    expect(checkHookEvidence("12,000 DOWNLOADS", doc).status).toBe("supported");
  });

  it("rejects invented numbers as unsupported-claim", () => {
    const ev = checkHookEvidence("10X FASTER", doc);
    expect(ev.status).toBe("unsupported-claim");
    expect(ev.unsupported).toEqual(["10X"]);
    expect(checkHookEvidence("$99 SAVED", doc).status).toBe("unsupported-claim");
  });

  it("treats number-free hooks as no-claim", () => {
    expect(checkHookEvidence("WHAT CHANGED?", doc).status).toBe("no-claim");
  });

  it("derives ≤5 short uppercase hooks, all evidence-backed", () => {
    const hooks = deriveHooks(doc);
    expect(hooks.length).toBeGreaterThan(0);
    expect(hooks.length).toBeLessThanOrEqual(5);
    for (const h of hooks) {
      expect(h).toBe(h.toUpperCase());
      expect(h.split(" ").length).toBeLessThanOrEqual(4);
      expect(checkHookEvidence(h, doc).status).not.toBe("unsupported-claim");
    }
    expect(hooks.some((h) => h.includes("40%"))).toBe(true);
  });
});

describe("thumbnail lab — legibility, timestamp zone, distinctness", () => {
  it("rejects tiny text at 168 px and accepts the big layout hook", async () => {
    const frame = await synthFrame("flat");
    const overlay = buildThumbnailLayoutOverlay({ hook: "40% FASTER", layoutId: "big-number-left" });
    const base = await sharp(frame).resize(1280, 720).png().toBuffer();
    const png = await sharp(base).composite([{ input: Buffer.from(overlay.svg) }]).png().toBuffer();
    const bg = await sharp(base).composite([{ input: Buffer.from(overlay.backgroundSvg) }]).png().toBuffer();
    const good = await checkLegibility168(png, overlay.textBoxes, { backgroundPng: bg });
    expect(good.ok).toBe(true);

    const tiny = [{ role: "hook" as const, text: "TINY", x: 80, y: 80, w: 120, h: 20, fontSize: 20, color: "#FFFFFF" }];
    const bad = await checkLegibility168(png, tiny, { backgroundPng: bg });
    expect(bad.ok).toBe(false);
    expect(bad.boxes[0]!.reasons.join(" ")).toMatch(/cap-height/);
  });

  it("rejects low contrast text", async () => {
    const white = await sharp({ create: { width: 1280, height: 720, channels: 3, background: { r: 245, g: 245, b: 245 } } }).png().toBuffer();
    const res = await checkLegibility168(white, [{ role: "hook", text: "PALE", x: 100, y: 100, w: 600, h: 150, fontSize: 150, color: "#FFFFFF" }]);
    expect(res.ok).toBe(false);
    expect(res.boxes[0]!.reasons.join(" ")).toMatch(/contrast/);
  });

  it("keeps all layouts out of the lower-right timestamp zone (landscape + vertical)", () => {
    for (const layout of THUMBNAIL_LAYOUTS) {
      for (const [w, h] of [[1280, 720], [1080, 1920]] as const) {
        const o = buildThumbnailLayoutOverlay({ hook: "RUST VS GO", subtitle: "LAUNCH", layoutId: layout.id, width: w, height: h });
        expect(checkTimestampZone(o.textBoxes, w, h).ok, `${layout.id} ${w}x${h}`).toBe(true);
        for (const b of o.textBoxes) expect(b.x + b.w, `${layout.id} overflow`).toBeLessThanOrEqual(w);
      }
    }
    expect(checkTimestampZone([{ role: "hook", text: "X", x: 1100, y: 650, w: 100, h: 40, fontSize: 40, color: "#fff" }], 1280, 720).ok).toBe(false);
  });

  it("flags near-duplicate variants and picks distinct frames", async () => {
    const a = await imageDHash(await synthFrame("h"));
    const a2 = await imageDHash(await synthFrame("h", [31, 61, 121]));
    const b = await imageDHash(await synthFrame("v"));
    const c = await imageDHash(await synthFrame("checker"));
    expect(variantDistinctness([a, a2, b]).ok).toBe(false);
    expect(variantDistinctness([a, c]).ok).toBe(true);
    const picked = pickDistinctFrames([a, a2, b, c], 3);
    expect(picked).toHaveLength(3);
    expect(picked.includes(0) && picked.includes(1)).toBe(false);
  });

  it("parses layouts by index or id; classic overlay unchanged without layoutId", () => {
    expect(parseLayouts("1,3,big-number-left")).toEqual(["big-number-left", "split-contrast", "big-number-left"]);
    expect(() => parseLayouts("9")).toThrow();
    const svg = buildThumbnailOverlaySvg({ title: "Saturn's Rings" });
    expect(svg).toContain('width="1280" height="720"');
    expect(svg).toContain("bottomVignette");
    expect(buildThumbnailOverlaySvg({ title: "X", layoutId: "center-hook", width: 1080, height: 1920 })).toContain('width="1080" height="1920"');
  });
});

describe("thumbnail lab — end to end on synthetic frames", () => {
  it("writes A/B/C png+jpg, contact sheet, evidence and hooks; excludes unsupported hooks", async () => {
    const out = mkdtempSync(join(tmpdir(), "thumb-lab-"));
    tmpDirs.push(out);
    const frames = [await synthFrame("h"), await synthFrame("h", [31, 61, 121]), await synthFrame("v", [120, 40, 20]), await synthFrame("checker", [60, 120, 60])];
    const report = await runThumbnailLab({
      doc,
      frames,
      hooks: ["40% FASTER", "10X FASTER", "RUST VS GO", "WHAT CHANGED?"],
      vertical: true,
      outDir: out,
      log: () => undefined
    });
    for (const id of ["A", "B", "C", "A-vertical", "B-vertical", "C-vertical"]) {
      for (const ext of ["png", "jpg"]) {
        const p = join(out, "variants", `${id}.${ext}`);
        expect(existsSync(p), p).toBe(true);
        expect(statSync(p).size).toBeLessThan(2 * 1024 * 1024);
      }
    }
    const meta = await sharp(join(out, "variants", "A-vertical.png")).metadata();
    expect([meta.width, meta.height]).toEqual([1080, 1920]);
    expect(existsSync(join(out, "contact.html"))).toBe(true);
    const html = readFileSync(join(out, "contact.html"), "utf8");
    expect(html).toContain('width="168"');
    expect(html).toContain('width="320"');
    expect(readFileSync(join(out, "hooks.txt"), "utf8")).toMatch(/10X FASTER\tunsupported-claim/);
    const evidence = JSON.parse(readFileSync(join(out, "evidence.json"), "utf8"));
    expect(evidence.schema).toBe("aura3d.thumbnail-lab/1");
    // Unsupported hook never placed on a variant; the near-duplicate frame is skipped.
    expect(report.variants.every((v) => v.hook !== "10X FASTER")).toBe(true);
    expect(report.frames.map((f) => f.index).sort()).not.toEqual([0, 1, 2]);
    expect(report.distinctness["16:9"].ok).toBe(true);
    expect(report.recommended.length).toBeGreaterThan(0);
  }, 60_000);
});
