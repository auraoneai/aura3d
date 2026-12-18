import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repaceShotsToDialogue, resolveFfBinary, type EpisodeDocumentLike } from "../scripts/audio-prism";
import {
  appendCutawayToDocument,
  isPermissiveCommonsLicense,
  parseNasaSearchResponse,
  parseWikimediaImageInfo,
  type EpisodeDocumentWithEditorial
} from "../scripts/fetch-cutaways";
import {
  BASE_BED_GAIN,
  computeDuckEnvelope,
  DEFAULT_ATTACK_MS,
  DEFAULT_FADE_OUT_MS,
  DEFAULT_RELEASE_MS,
  DEFAULT_SAMPLE_RATE,
  SPEECH_DUCKED_BED_GAIN
} from "../scripts/mix-broadcast";
import {
  buildYouTubeReleaseManifest,
  formatYouTubeChapters,
  publishToYouTube
} from "../scripts/publish-youtube";
import {
  computePerceptualDHash,
  evaluateDHashMotion,
  hammingDistance64,
  runBroadcastQc
} from "../scripts/qc-broadcast";
import {
  computePerceptualDHash as renderCoreDHash,
  hammingDistance64 as renderCoreHamming,
  sharp
} from "../scripts/render-core";
import { partitionShotsIntoSlices } from "../scripts/render-parallel";
import {
  compositeBroadcastThumbnail,
  MAX_THUMBNAIL_BYTES,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH
} from "../scripts/thumbnail-compose";
import { moonGardenDocument } from "../src/examples/moon-garden.example";
import { pilotBlackHoleShortDocument } from "../src/examples/pilot-black-hole-short";
import { pilotSaturnEarthDocDocument } from "../src/examples/pilot-saturn-earth-doc";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function makePatternRgb(width: number, height: number, phase: number): Uint8Array {
  const buf = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      const sx = (x + phase * 17) % width;
      const sy = (y + phase * 11) % height;
      const stripe = Math.floor(sx / 12) % 2 === 0 ? 220 : 25;
      const band = Math.floor(sy / 10) % 2 === 0 ? 180 : 40;
      const diag = ((sx + sy) % 32) < 16 ? 240 : 15;
      buf[idx] = phase % 2 === 0 ? stripe : diag;
      buf[idx + 1] = band;
      buf[idx + 2] = phase % 3 === 0 ? diag : stripe;
    }
  }
  return buf;
}

function generateSyntheticMp4(outPath: string, filter: string): void {
  const ffmpeg = resolveFfBinary("ffmpeg");
  execFileSync(
    ffmpeg,
    [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      filter,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-r",
      "24",
      "-t",
      "1.2",
      outPath
    ],
    { stdio: "pipe" }
  );
}

describe("dHash Motion Delta & Real-GPU Provenance QC (qc-broadcast.ts)", () => {
  it("computes consistent 64-bit dHashes, FAILS frozen identical frames, and PASSES moving frames", () => {
    const w = 96;
    const h = 54;
    const frozenFrame = makePatternRgb(w, h, 0);
    const hashA = computePerceptualDHash(frozenFrame, w, h, 3);
    const hashB = computePerceptualDHash(new Uint8Array(frozenFrame), w, h, 3);

    expect(hashA).toMatch(/^[0-9a-f]{16}$/);
    expect(hashA).toBe(hashB);
    expect(hammingDistance64(hashA, hashB)).toBe(0);

    // Cross-check render-core dHash / Hamming helpers on RGBA buffer
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = frozenFrame[i * 3]!;
      rgba[i * 4 + 1] = frozenFrame[i * 3 + 1]!;
      rgba[i * 4 + 2] = frozenFrame[i * 3 + 2]!;
      rgba[i * 4 + 3] = 255;
    }
    const coreHash = renderCoreDHash(rgba, w, h);
    expect(coreHash).toBe(hashA);
    expect(renderCoreHamming(coreHash, hashA)).toBe(0);

    // Frozen identical frames (SwiftShader illusion) MUST FAIL
    const frozenResult = evaluateDHashMotion([hashA, hashB, hashA, hashB]);
    expect(frozenResult.passed).toBe(false);
    expect(frozenResult.maxHammingDistance).toBe(0);
    expect(frozenResult.duplicateRatio).toBe(1);

    // Distinct moving frames MUST PASS
    const movingHashes = [0, 1, 2, 3, 4].map((p) => computePerceptualDHash(makePatternRgb(w, h, p), w, h, 3));
    const movingResult = evaluateDHashMotion(movingHashes);
    expect(movingResult.passed).toBe(true);
    expect(movingResult.maxHammingDistance).toBeGreaterThan(0);
    expect(movingResult.duplicateRatio).toBeLessThan(0.5);
  });

  it("runBroadcastQc FAILS frozen video on dHashMotionDelta and enforces realGpuProvenance on SwiftShader / dpr < 1 / frameStride > 1", async () => {
    const dir = makeTempDir("aura3d-qc-test-");
    const frozenMp4 = join(dir, "frozen.mp4");
    const movingMp4 = join(dir, "moving.mp4");
    const captionsSrt = join(dir, "captions.srt");
    const docPath = join(dir, "working.document.json");

    generateSyntheticMp4(frozenMp4, "color=c=0x1d3557:s=320x180:r=24");
    generateSyntheticMp4(movingMp4, "testsrc2=s=320x180:r=24");
    writeFileSync(captionsSrt, "1\n00:00:00,000 --> 00:00:01,000\nSpinning black hole accretion disk.\n");
    writeFileSync(docPath, JSON.stringify(pilotBlackHoleShortDocument, null, 2));

    const writeManifest = (overrides: Record<string, unknown>): string => {
      const p = join(dir, "plate-manifest.json");
      writeFileSync(
        p,
        JSON.stringify(
          {
            schema: "aura3d.plate-manifest/1.1",
            engineVersion: "6.4.2",
            backend: "webgpu",
            glRenderer: "WebGPU (Apple M3 Max)",
            realGpuVerified: true,
            dpr: 1,
            frameStride: 1,
            ...overrides
          },
          null,
          2
        )
      );
      return p;
    };

    // 1. Frozen video fails dHashMotionDelta even with real GPU manifest
    const realManifest = writeManifest({});
    const frozenReport = await runBroadcastQc({
      dir,
      videoPath: frozenMp4,
      plateManifestPath: realManifest,
      documentPath: docPath,
      captionsPath: captionsSrt,
      allowSilent: true,
      allowPreview: true,
      sampleCount: 4
    });
    expect(frozenReport.gates.realGpuProvenance.passed).toBe(true);
    expect(frozenReport.gates.dHashMotionDelta.passed).toBe(false);
    expect(frozenReport.gates.dHashMotionDelta.maxHammingDistance).toBe(0);
    expect(frozenReport.passed).toBe(false);

    // 2. Moving video + real GPU manifest PASSES all active gates
    const passReport = await runBroadcastQc({
      dir,
      videoPath: movingMp4,
      plateManifestPath: realManifest,
      documentPath: docPath,
      captionsPath: captionsSrt,
      allowSilent: true,
      allowPreview: true,
      sampleCount: 4
    });
    expect(passReport.gates.dHashMotionDelta.passed).toBe(true);
    expect(passReport.gates.dHashMotionDelta.maxHammingDistance).toBeGreaterThan(0);
    expect(passReport.gates.realGpuProvenance.passed).toBe(true);
    expect(passReport.passed).toBe(true);

    // 3. SwiftShader renderer MUST FAIL realGpuProvenance
    const swiftManifest = writeManifest({
      glRenderer: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)"
    });
    const swiftReport = await runBroadcastQc({
      dir,
      videoPath: movingMp4,
      plateManifestPath: swiftManifest,
      documentPath: docPath,
      captionsPath: captionsSrt,
      allowSilent: true,
      allowPreview: true,
      sampleCount: 4
    });
    expect(swiftReport.gates.realGpuProvenance.passed).toBe(false);
    expect(swiftReport.passed).toBe(false);

    // 4. dpr < 1 MUST FAIL realGpuProvenance
    const lowDprManifest = writeManifest({ dpr: 0.5 });
    const lowDprReport = await runBroadcastQc({
      dir,
      videoPath: movingMp4,
      plateManifestPath: lowDprManifest,
      documentPath: docPath,
      captionsPath: captionsSrt,
      allowSilent: true,
      allowPreview: true,
      sampleCount: 4
    });
    expect(lowDprReport.gates.realGpuProvenance.passed).toBe(false);

    // 5. frameStride > 1 MUST FAIL realGpuProvenance
    const strideManifest = writeManifest({ frameStride: 2 });
    const strideReport = await runBroadcastQc({
      dir,
      videoPath: movingMp4,
      plateManifestPath: strideManifest,
      documentPath: docPath,
      captionsPath: captionsSrt,
      allowSilent: true,
      allowPreview: true,
      sampleCount: 4
    });
    expect(strideReport.gates.realGpuProvenance.passed).toBe(false);
  }, 20_000);
});

describe("Broadcast Audio Ducking Envelope (mix-broadcast.ts)", () => {
  it("enforces -18 dB base bed, >= 12 dB speech duck with 120 ms attack / 280 ms release ramps, and 1.5s outro fade", () => {
    const sampleRate = DEFAULT_SAMPLE_RATE;
    const durationSec = 6.0;
    const frameCount = Math.round(durationSec * sampleRate);
    // Speech from 1000 ms to 2500 ms (leaves plenty of room before 4500 ms outro fade start)
    const env = computeDuckEnvelope({
      frameCount,
      sampleRate,
      speechIntervalsMs: [[1000, 2500]],
      attackMs: DEFAULT_ATTACK_MS,
      releaseMs: DEFAULT_RELEASE_MS,
      fadeOutMs: DEFAULT_FADE_OUT_MS
    });

    expect(env.length).toBe(frameCount);
    expect(BASE_BED_GAIN).toBeCloseTo(0.125, 6);
    expect(SPEECH_DUCKED_BED_GAIN).toBeLessThanOrEqual(0.0315);
    // Verify >= 12 dB duck attenuation (20 * log10(duck / base) <= -12 dB)
    const duckDb = 20 * Math.log10(SPEECH_DUCKED_BED_GAIN / BASE_BED_GAIN);
    expect(duckDb).toBeLessThanOrEqual(-12.0);

    const sampleAtMs = (ms: number): number => env[Math.min(frameCount - 1, Math.round((ms / 1000) * sampleRate))]!;

    // Base bed before speech look-ahead (at 500 ms): exact -18 dB (0.125)
    expect(sampleAtMs(500)).toBeCloseTo(0.125, 5);

    // Look-ahead attack starts at 1000 - 120/2 = 940 ms and completes 120 ms later at 1060 ms.
    // At speech onset (1000 ms), bed is halfway through the smooth attack ramp.
    const atLookaheadStart = sampleAtMs(935);
    const atSpeechOnset = sampleAtMs(1000);
    const duringSpeech = sampleAtMs(1500);
    expect(atLookaheadStart).toBeCloseTo(0.125, 5);
    expect(atSpeechOnset).toBeLessThan(0.125);
    expect(atSpeechOnset).toBeGreaterThan(0.0315);
    expect(duringSpeech).toBeLessThanOrEqual(0.0315);
    expect(duringSpeech).toBeCloseTo(SPEECH_DUCKED_BED_GAIN, 5);

    // Verify smooth 120 ms attack monotonic ramp without sudden jump
    const atkStart = Math.round(0.94 * sampleRate);
    const atkEnd = Math.round(1.06 * sampleRate);
    for (let i = atkStart + 1; i <= atkEnd; i += 240) {
      expect(env[i]!).toBeLessThanOrEqual(env[i - 1]! + 1e-6);
    }

    // Verify smooth 280 ms release ramp from 2500 ms -> 2780 ms
    const atMidRelease = sampleAtMs(2640);
    const afterRelease = sampleAtMs(2850);
    expect(atMidRelease).toBeGreaterThan(SPEECH_DUCKED_BED_GAIN + 0.02);
    expect(atMidRelease).toBeLessThan(BASE_BED_GAIN - 0.02);
    expect(afterRelease).toBeCloseTo(0.125, 5);

    const relStart = Math.round(2.5 * sampleRate);
    const relEnd = Math.round(2.78 * sampleRate);
    for (let i = relStart + 1; i <= relEnd; i += 240) {
      expect(env[i]!).toBeGreaterThanOrEqual(env[i - 1]! - 1e-6);
    }

    // Verify 1.5s outro fade (from 4500 ms to 6000 ms)
    const beforeOutro = sampleAtMs(4450);
    const midOutro = sampleAtMs(5250);
    const finalSample = env[frameCount - 1]!;
    expect(beforeOutro).toBeCloseTo(0.125, 5);
    expect(midOutro).toBeCloseTo(0.125 * 0.5, 2);
    expect(finalSample).toBeCloseTo(0, 5);
  });
});

describe("Audio-First Beat-to-Shot Repacing (audio-prism.ts)", () => {
  it("enforces 1.8–3.5s cadence on ShortsVertical, zero gaps/overlaps, distinct presets, and valid blocking remaps", () => {
    const shortWithBlocking = {
      ...pilotBlackHoleShortDocument,
      blocking: moonGardenDocument.blocking.slice(0, 1).map((b) => ({
        ...b,
        shots: pilotBlackHoleShortDocument.shots.map((s) => ({
          shotId: s.shotId,
          clip: "Idle",
          waypoints: [{ time: s.startTime, position: [0, 0, 0] as const, yaw: 0 }]
        }))
      }))
    };

    const repaced = repaceShotsToDialogue(shortWithBlocking as unknown as EpisodeDocumentLike, { format: "short" });
    const shots = repaced.shots ?? [];
    expect(shots.length).toBeGreaterThanOrEqual(14);

    // Exact 0..duration coverage, zero gaps, zero overlaps, 1.8-3.5s cadence, distinct consecutive presets
    expect(shots[0]!.startTime).toBe(0);
    expect(shots[shots.length - 1]!.endTime).toBeCloseTo(repaced.duration, 4);

    for (let i = 0; i < shots.length; i += 1) {
      const s = shots[i]!;
      const dur = s.endTime - s.startTime;
      expect(dur, `short shot ${s.shotId} duration >= 1.8s`).toBeGreaterThanOrEqual(1.8 - 1e-3);
      expect(dur, `short shot ${s.shotId} duration <= 3.5s`).toBeLessThanOrEqual(3.5 + 1e-3);
      expect(s.cameraPortrait, `short shot ${s.shotId} has portrait camera`).toBeDefined();
      if (i > 0) {
        const prev = shots[i - 1]!;
        expect(s.startTime, `contiguous boundary at ${s.shotId}`).toBeCloseTo(prev.endTime, 6);
        expect(s.presetId, `distinct preset vs ${prev.shotId}`).not.toBe(prev.presetId);
      }
    }

    // Valid blocking remaps referencing every new shotId
    const remappedShotIds = new Set(shots.map((s) => s.shotId));
    expect(repaced.blocking?.length).toBe(1);
    const charBeats = repaced.blocking![0]!.shots;
    expect(charBeats.length).toBe(shots.length);
    for (let i = 0; i < charBeats.length; i += 1) {
      const beat = charBeats[i]!;
      const matchingShot = shots[i]!;
      expect(remappedShotIds.has(beat.shotId)).toBe(true);
      expect(beat.shotId).toBe(matchingShot.shotId);
      for (const wp of beat.waypoints ?? []) {
        expect(wp.time).toBeGreaterThanOrEqual(matchingShot.startTime - 1e-4);
        expect(wp.time).toBeLessThanOrEqual(matchingShot.endTime + 1e-4);
      }
    }
  });

  it("enforces 4.0–8.0s cadence on long-form DocMaster16x9 with zero gaps/overlaps and distinct presets", () => {
    const repaced = repaceShotsToDialogue(pilotSaturnEarthDocDocument as unknown as EpisodeDocumentLike, { format: "long-form" });
    const shots = repaced.shots ?? [];
    expect(shots.length).toBeGreaterThanOrEqual(22);

    expect(shots[0]!.startTime).toBe(0);
    expect(shots[shots.length - 1]!.endTime).toBeCloseTo(repaced.duration, 4);

    for (let i = 0; i < shots.length; i += 1) {
      const s = shots[i]!;
      const dur = s.endTime - s.startTime;
      expect(dur, `doc shot ${s.shotId} duration >= 4.0s`).toBeGreaterThanOrEqual(4.0 - 1e-3);
      expect(dur, `doc shot ${s.shotId} duration <= 8.0s`).toBeLessThanOrEqual(8.0 + 1e-3);
      if (i > 0) {
        const prev = shots[i - 1]!;
        expect(s.startTime).toBeCloseTo(prev.endTime, 6);
        expect(s.presetId).not.toBe(prev.presetId);
      }
    }

    // Chapters preserved across repacing
    const chapters = shots.filter((s) => Boolean(s.chapterTitle)).map((s) => s.chapterTitle);
    expect(chapters.length).toBeGreaterThanOrEqual(4);
  });
});

describe("Archival Cutaway Fetcher Parsers & License Filter (fetch-cutaways.ts)", () => {
  it("parseNasaSearchResponse extracts public-domain image candidates and skips videos", () => {
    const mockNasa = {
      collection: {
        items: [
          {
            href: "https://images-assets.nasa.gov/image/PIA21046/collection.json",
            data: [
              {
                nasa_id: "PIA21046",
                title: "Saturn Rings Backlit by Sun",
                description: "Cassini spacecraft view of Saturn's ring system.",
                media_type: "image",
                date_created: "2017-09-15T00:00:00Z"
              }
            ],
            links: [
              { href: "https://images-assets.nasa.gov/image/PIA21046/PIA21046~thumb.jpg", render: "image" },
              { href: "https://images-assets.nasa.gov/image/PIA21046/PIA21046~large.jpg", render: "image" }
            ]
          },
          {
            data: [{ nasa_id: "VID001", title: "Video Item", media_type: "video" }],
            links: [{ href: "https://images-assets.nasa.gov/video/VID001/VID001~thumb.jpg", render: "image" }]
          }
        ]
      }
    };

    const parsed = parseNasaSearchResponse(mockNasa);
    expect(parsed.length).toBe(1);
    expect(parsed[0]!.nasaId).toBe("PIA21046");
    expect(parsed[0]!.imageUrl).toContain("~large.jpg");
    expect(parsed[0]!.sourceCredit).toBe("NASA / Public Domain");
    expect(parsed[0]!.sourceUrl).toBe("https://images.nasa.gov/details/PIA21046");
  });

  it("isPermissiveCommonsLicense permits PD/CC0/CC-BY and strictly rejects NC/ND/ARR/Fair Use", () => {
    // Allowed
    expect(isPermissiveCommonsLicense("Public domain")).toBe(true);
    expect(isPermissiveCommonsLicense("PD-USGov-NASA")).toBe(true);
    expect(isPermissiveCommonsLicense("CC0")).toBe(true);
    expect(isPermissiveCommonsLicense("CC BY 4.0")).toBe(true);
    expect(isPermissiveCommonsLicense("CC BY-SA 4.0")).toBe(true);

    // Rejected
    expect(isPermissiveCommonsLicense("CC BY-NC 4.0")).toBe(false);
    expect(isPermissiveCommonsLicense("CC BY-ND 4.0")).toBe(false);
    expect(isPermissiveCommonsLicense("CC BY-NC-SA 3.0")).toBe(false);
    expect(isPermissiveCommonsLicense("All Rights Reserved")).toBe(false);
    expect(isPermissiveCommonsLicense("Fair use")).toBe(false);
    expect(isPermissiveCommonsLicense("CC BY 4.0", "Non-commercial editorial use only")).toBe(false);
    expect(isPermissiveCommonsLicense("")).toBe(false);
  });

  it("parseWikimediaImageInfo filters licenses, cleans artist HTML, and ranks highest resolution first", () => {
    const mockWiki = {
      query: {
        pages: {
          "101": {
            pageid: 101,
            title: "File:Normandy_Map_1944.jpg",
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Normandy_Map_1944.jpg",
                descriptionurl: "https://commons.wikimedia.org/wiki/File:Normandy_Map_1944.jpg",
                width: 2400,
                height: 1600,
                extmetadata: {
                  LicenseShortName: { value: "Public domain" },
                  Artist: { value: "<a href='#'>US Army Corps</a>" }
                }
              }
            ]
          },
          "102": {
            pageid: 102,
            title: "File:Restricted_Photo.jpg",
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/wikipedia/commons/b/bc/Restricted_Photo.jpg",
                width: 4000,
                height: 3000,
                extmetadata: {
                  LicenseShortName: { value: "CC BY-NC 4.0" },
                  Artist: { value: "Someone" }
                }
              }
            ]
          },
          "103": {
            pageid: 103,
            title: "File:Roman_Coin.png",
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/wikipedia/commons/c/cd/Roman_Coin.png",
                width: 1200,
                height: 900,
                extmetadata: {
                  LicenseShortName: { value: "CC BY 4.0" },
                  Artist: { value: "<b>Museum Archive</b>" }
                }
              }
            ]
          }
        }
      }
    };

    const parsed = parseWikimediaImageInfo(mockWiki);
    expect(parsed.length).toBe(2);
    expect(parsed[0]!.pageId).toBe(101);
    expect(parsed[0]!.artist).toBe("US Army Corps");
    expect(parsed[1]!.pageId).toBe(103);
    expect(parsed[1]!.artist).toBe("Museum Archive");
    expect(parsed[1]!.sourceCredit).toContain("CC BY 4.0");
  });

  it("appendCutawayToDocument inserts sorted cutaways immutably and rejects invalid windows", () => {
    const base = structuredClone(pilotSaturnEarthDocDocument) as unknown as EpisodeDocumentWithEditorial;
    const updated = appendCutawayToDocument(base, {
      id: "cw-early",
      startSec: 12,
      endSec: 18,
      imagePath: "dist/episodes/cutaways/cassini.jpg",
      layout: "pip",
      sourceCredit: "NASA / Public Domain"
    });

    expect(updated).not.toBe(base);
    expect(base.editorial?.cutaways?.some((c) => c.id === "cw-early") ?? false).toBe(false);
    const list = updated.editorial?.cutaways ?? [];
    expect(list.some((c) => c.id === "cw-early")).toBe(true);
    for (let i = 1; i < list.length; i += 1) {
      expect(list[i]!.startSec).toBeGreaterThanOrEqual(list[i - 1]!.startSec);
    }

    expect(() =>
      appendCutawayToDocument(base, {
        id: "cw-bad",
        startSec: 10,
        endSec: 5,
        imagePath: "a.jpg",
        layout: "pip"
      })
    ).toThrow();
  });
});

describe("Broadcast Thumbnail Compositor (thumbnail-compose.ts)", () => {
  it("emits a valid 1280x720 PNG strictly < 2 MB from an in-memory frame buffer", async () => {
    const rawFrame = makePatternRgb(320, 180, 2);
    const sourcePng = await sharp(Buffer.from(rawFrame), {
      raw: { width: 320, height: 180, channels: 3 }
    })
      .png()
      .toBuffer();

    const dir = makeTempDir("aura3d-thumb-test-");
    const outPath = join(dir, "thumbnail.png");

    const result = await compositeBroadcastThumbnail({
      frameInput: sourcePng,
      title: "What If Earth Had Saturn's Rings?",
      subtitle: "SPACE DOCUMENTARY · AURA3D",
      accentColor: "#f59e0b",
      outPath
    });

    expect(result.width).toBe(THUMBNAIL_WIDTH);
    expect(result.height).toBe(THUMBNAIL_HEIGHT);
    expect(result.width).toBe(1280);
    expect(result.height).toBe(720);
    expect(result.byteLength).toBeGreaterThan(1024);
    expect(result.byteLength).toBeLessThan(MAX_THUMBNAIL_BYTES);
    expect(existsSync(outPath)).toBe(true);

    // Check PNG magic header and IHDR big-endian width (offset 16) / height (offset 20)
    expect(result.buffer[0]).toBe(0x89);
    expect(result.buffer[1]).toBe(0x50);
    expect(result.buffer[2]).toBe(0x4e);
    expect(result.buffer[3]).toBe(0x47);
    expect(result.buffer.subarray(12, 16).toString("ascii")).toBe("IHDR");
    expect(result.buffer.readUInt32BE(16)).toBe(1280);
    expect(result.buffer.readUInt32BE(20)).toBe(720);
  });
});

describe("YouTube Release Manifest & Chapter Formatter (publish-youtube.ts)", () => {
  it("formats YouTube chapter timestamps cleanly and prepends 0:00 Intro when needed", () => {
    const fromDoc = formatYouTubeChapters(pilotSaturnEarthDocDocument.shots);
    expect(fromDoc).toContain("0:00 A Ringed Sky");
    expect(fromDoc).toContain("0:36 The Roche Limit");
    expect(fromDoc).toContain("1:12 Shadows Across the Equator");

    const lateStart = formatYouTubeChapters([
      { startTime: 15, chapterTitle: "Main Proof" },
      { startTime: 3665, chapterTitle: "Deep Dive" }
    ]);
    expect(lateStart).toBe("0:00 Intro\n0:15 Main Proof\n1:01:05 Deep Dive");
  });

  it("requires qc.json passed === true, defaults to unlisted/not-for-kids/synthetic, and enforces zero human-signature gate", async () => {
    const dir = makeTempDir("aura3d-yt-test-");
    const videoPath = join(dir, "episode-master.mp4");
    const captionsPath = join(dir, "captions.srt");
    const thumbPath = join(dir, "thumbnail.png");
    const docPath = join(dir, "working.document.json");

    writeFileSync(videoPath, Buffer.from("synthetic-mp4-bytes"));
    writeFileSync(captionsPath, "1\n00:00:00,000 --> 00:00:03,000\nRings over Earth.\n");
    writeFileSync(thumbPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(docPath, JSON.stringify(pilotSaturnEarthDocDocument, null, 2));

    // Missing qc.json MUST throw
    expect(() => buildYouTubeReleaseManifest({ dir, docPath })).toThrow(/QC_REQUIRED/);

    // Failed qc.json MUST throw
    writeFileSync(join(dir, "qc.json"), JSON.stringify({ passed: false, videoPath }));
    expect(() => buildYouTubeReleaseManifest({ dir, docPath })).toThrow(/QC_FAILED/);

    // Passing qc.json succeeds completely autonomously with ZERO manual human-signature gate
    writeFileSync(
      join(dir, "qc.json"),
      JSON.stringify({ passed: true, episodeId: pilotSaturnEarthDocDocument.id, videoPath })
    );

    const manifest = buildYouTubeReleaseManifest({ dir, docPath });
    expect(manifest.qcPassed).toBe(true);
    expect(manifest.videosInsert.requestBody.status.privacyStatus).toBe("unlisted");
    expect(manifest.videosInsert.requestBody.status.selfDeclaredMadeForKids).toBe(false);
    expect(manifest.videosInsert.requestBody.status.containsSyntheticMedia).toBe(true);
    expect(manifest.chaptersText).toContain("0:00 A Ringed Sky");
    expect(manifest.videosInsert.requestBody.snippet.description).toContain("0:00 A Ringed Sky");
    expect(manifest.thumbnailsSet?.mediaFile).toBe(thumbPath);
    expect(manifest.captionsInsert?.mediaFile).toBe(captionsPath);

    // Dry-run publish writes youtube-manifest.json offline with zero human-signature checks
    const dryRunResult = await publishToYouTube({ dir, docPath, dryRun: true });
    expect(dryRunResult.mode).toBe("dry-run");
    expect(existsSync(dryRunResult.manifestPath)).toBe(true);
    const persisted = JSON.parse(readFileSync(dryRunResult.manifestPath, "utf8")) as {
      qcPassed: boolean;
      videosInsert: { requestBody: { status: { privacyStatus: string; selfDeclaredMadeForKids: boolean; containsSyntheticMedia: boolean } } };
    };
    expect(persisted.qcPassed).toBe(true);
    expect(persisted.videosInsert.requestBody.status.privacyStatus).toBe("unlisted");
    expect(persisted.videosInsert.requestBody.status.selfDeclaredMadeForKids).toBe(false);
    expect(persisted.videosInsert.requestBody.status.containsSyntheticMedia).toBe(true);
  });
});

describe("Parallel Shot-Boundary Sharding (render-parallel.ts)", () => {
  it("partitions strictly along doc.shots boundaries with zero mid-shot splits and exact 0..duration coverage", () => {
    const cases = [
      { name: "pilot-black-hole-short (4 workers)", doc: pilotBlackHoleShortDocument, workers: 4 },
      { name: "pilot-saturn-earth-doc (4 workers)", doc: pilotSaturnEarthDocDocument, workers: 4 },
      { name: "pilot-black-hole-short (1 worker)", doc: pilotBlackHoleShortDocument, workers: 1 },
      { name: "excess workers clamped to shot count", doc: pilotBlackHoleShortDocument, workers: 99 }
    ] as const;

    for (const tc of cases) {
      const slices = partitionShotsIntoSlices(tc.doc.shots, tc.doc.duration, tc.workers);
      const expectedSliceCount = Math.min(tc.workers, tc.doc.shots.length);
      expect(slices.length, `${tc.name} slice count`).toBe(expectedSliceCount);

      const shotById = new Map(tc.doc.shots.map((s) => [s.shotId, s]));
      const seenShotIds: string[] = [];

      expect(slices[0]!.startSec).toBe(0);
      expect(slices[slices.length - 1]!.endSec).toBeCloseTo(tc.doc.duration, 6);

      let totalDur = 0;
      for (let i = 0; i < slices.length; i += 1) {
        const sl = slices[i]!;
        expect(sl.index).toBe(i);
        expect(sl.shotIds.length).toBeGreaterThan(0);
        expect(sl.endSec).toBeGreaterThan(sl.startSec);
        expect(sl.durationSec).toBeCloseTo(sl.endSec - sl.startSec, 6);
        totalDur += sl.durationSec;

        if (i > 0) {
          expect(sl.startSec).toBeCloseTo(slices[i - 1]!.endSec, 6);
        }

        // Exact alignment to shot boundaries (zero mid-shot splits)
        const firstShot = shotById.get(sl.shotIds[0]!)!;
        const lastShot = shotById.get(sl.shotIds[sl.shotIds.length - 1]!)!;
        if (i === 0) expect(sl.startSec).toBe(0);
        else expect(sl.startSec).toBeCloseTo(firstShot.startTime, 6);
        if (i === slices.length - 1) expect(sl.endSec).toBeCloseTo(tc.doc.duration, 6);
        else expect(sl.endSec).toBeCloseTo(lastShot.endTime, 6);

        seenShotIds.push(...sl.shotIds);
      }

      expect(totalDur).toBeCloseTo(tc.doc.duration, 5);
      // Every shot appears exactly once in original timeline order
      expect(seenShotIds).toEqual(tc.doc.shots.map((s) => s.shotId));
    }
  });
});
