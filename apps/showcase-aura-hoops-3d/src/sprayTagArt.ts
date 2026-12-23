/**
 * H47-V3: the 8 spray-tag stencils, drawn in code: white paint on a transparent 512 px canvas, so one set serves every
 * court (the decal multiplies it by the court's `sprayTag` colour). Each has a soft overspray halo, speckle, unpainted
 * stencil bridges and a few drips. Speckle and drips come from a hash of the tag number, never from a game RNG stream.
 */
export const SPRAY_TAG_ART_SIZE = 512;

type Ctx = CanvasRenderingContext2D;
type Draw = (c: Ctx) => void;

const poly = (c: Ctx, points: readonly (readonly [number, number])[]): void => {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fill();
};
const disc = (c: Ctx, x: number, y: number, r: number): void => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };
const line = (c: Ctx, width: number, points: readonly (readonly [number, number])[]): void => {
  c.lineWidth = width;
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.stroke();
};
const flame = (c: Ctx, s: number, y: number): void => {
  c.beginPath();
  c.moveTo(0, y - 150 * s);
  c.bezierCurveTo(20 * s, y - 70 * s, 110 * s, y - 40 * s, 100 * s, y + 50 * s);
  c.bezierCurveTo(95 * s, y + 130 * s, -95 * s, y + 130 * s, -100 * s, y + 50 * s);
  c.bezierCurveTo(-104 * s, y - 5 * s, -55 * s, y - 15 * s, -50 * s, y - 65 * s);
  c.bezierCurveTo(-20 * s, y - 45 * s, 5 * s, y - 80 * s, 0, y - 150 * s);
  c.fill();
};

/** `paint` lays the shape, `cut` lifts the stencil's bridges and details. Units: px from the canvas centre, y down. */
const TAGS: readonly { readonly id: string; readonly paint: Draw; readonly cut: Draw }[] = [
  { id: "ball", paint: (c) => disc(c, 0, 0, 140), cut: (c) => {
    line(c, 13, [[-150, 0], [150, 0]]); line(c, 13, [[0, -150], [0, 150]]);
    for (const x of [-190, 190]) { c.lineWidth = 13; c.beginPath(); c.arc(x, 0, 135, 0, Math.PI * 2); c.stroke(); }
  } },
  { id: "crown", paint: (c) => { poly(c, [[-150, 95], [-165, -70], [-80, 5], [0, -120], [80, 5], [165, -70], [150, 95]]); disc(c, -165, -92, 18); disc(c, 0, -142, 18); disc(c, 165, -92, 18); },
    cut: (c) => { line(c, 13, [[-170, 55], [170, 55]]); for (const x of [-75, 0, 75]) disc(c, x, 25, 12); } },
  { id: "bolt", paint: (c) => poly(c, [[45, -165], [-100, 30], [-15, 30], [-50, 165], [105, -45], [15, -45]]),
    cut: (c) => line(c, 12, [[-120, -30], [120, 22]]) },
  { id: "star", paint: (c) => poly(c, Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 66 : 160; return [Math.cos(a) * r, Math.sin(a) * r] as const; })),
    cut: (c) => { for (let i = 0; i < 5; i += 1) { const a = -Math.PI / 2 + i * Math.PI * 0.4; line(c, 11, [[Math.cos(a) * 24, Math.sin(a) * 24], [Math.cos(a) * 165, Math.sin(a) * 165]]); } } },
  { id: "flame", paint: (c) => flame(c, 1.1, 15), cut: (c) => { flame(c, 0.5, 65); } },
  { id: "hoop", paint: (c) => {
    c.lineWidth = 24; c.beginPath(); c.ellipse(0, -60, 135, 36, 0, 0, Math.PI * 2); c.stroke();
    for (let i = 0; i <= 5; i += 1) { const t = i / 5 * 2 - 1; line(c, 12, [[t * 128, -42], [t * 40 + 44, 135]]); line(c, 12, [[t * 128, -42], [t * 40 - 44, 135]]); }
  }, cut: (c) => { line(c, 12, [[-150, 45], [150, 45]]); } },
  { id: "arrows", paint: (c) => { for (const y of [-95, 5, 105]) poly(c, [[0, y - 75], [140, y + 25], [140, y + 68], [0, y - 28], [-140, y + 68], [-140, y + 25]]); },
    cut: (c) => line(c, 12, [[0, -200], [0, 200]]) },
  { id: "eye", paint: (c) => {
    c.beginPath(); c.moveTo(-170, 0); c.quadraticCurveTo(0, -165, 170, 0); c.quadraticCurveTo(0, 165, -170, 0); c.fill();
    for (const [x, y] of [[-120, -95], [-45, -130], [45, -130], [120, -95]] as const) line(c, 17, [[x * 0.82, y * 0.8], [x * 1.15, y * 1.25]]);
  }, cut: (c) => { c.lineWidth = 15; c.beginPath(); c.arc(0, 0, 52, 0, Math.PI * 2); c.stroke(); disc(c, 0, 0, 18); line(c, 11, [[-180, 0], [-52, 0]]); line(c, 11, [[52, 0], [180, 0]]); } }
];
export const SPRAY_TAG_IDS: readonly string[] = TAGS.map((t) => t.id);

/** Deterministic 0..1 noise stream for tag `n`. */
export function tagNoise(n: number): () => number {
  let s = Math.imul(n + 1, 0x9e3779b1) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Draws tag `n` in white on a cleared `SPRAY_TAG_ART_SIZE` canvas. */
export function drawSprayTag(c: Ctx, n: number, layer: Ctx): void {
  const S = SPRAY_TAG_ART_SIZE, tag = TAGS[n % TAGS.length]!, rnd = tagNoise(n), tilt = (rnd() - 0.5) * 0.3;
  const place = (g: Ctx): void => { g.translate(S / 2, S / 2 - 16); g.rotate(tilt); };
  // The stencilled shape on its own layer, bridges lifted out.
  layer.save();
  layer.clearRect(0, 0, S, S);
  layer.fillStyle = layer.strokeStyle = "#fff";
  layer.lineJoin = layer.lineCap = "round";
  place(layer);
  tag.paint(layer);
  layer.globalCompositeOperation = "destination-out";
  tag.cut(layer);
  layer.restore();

  c.clearRect(0, 0, S, S);
  // Overspray: a wide faint mist under a slightly soft body.
  for (const [blur, alpha] of [[26, 0.42], [9, 0.45], [1.6, 0.9]] as const) {
    c.filter = `blur(${blur}px)`;
    c.globalAlpha = alpha;
    c.drawImage(layer.canvas, 0, 0);
  }
  c.filter = "none";
  c.fillStyle = c.strokeStyle = "#fff";
  c.lineCap = "round";
  for (let i = 0; i < 260; i += 1) {
    const a = rnd() * Math.PI * 2, r = 90 + Math.sqrt(rnd()) * 135;
    c.globalAlpha = 0.12 + rnd() * 0.4;
    disc(c, S / 2 + Math.cos(a) * r, S / 2 - 16 + Math.sin(a) * r, 0.7 + rnd() * rnd() * 3);
  }
  // Drips run down from painted pixels only.
  const alpha = layer.getImageData(0, 0, S, S).data;
  for (let i = 0; i < 4; i += 1) {
    const x = Math.round(S / 2 + (i - 1.5) * 58 + (rnd() - 0.5) * 36);
    let y = S - 1;
    while (y > S / 2 && alpha[(y * S + x) * 4 + 3]! < 200) y -= 1;
    if (y <= S / 2) continue;
    const length = 26 + rnd() * 62, width = 4 + rnd() * 4, end = Math.min(S - 14, y + length);
    c.globalAlpha = 0.85;
    line(c, width, [[x, y - 6], [x, end]]);
    disc(c, x, end, width * 0.8);
  }
  c.globalAlpha = 1;
}

/** Object URLs of the 8 tags, one canvas at a time so no frame carries the whole set. Empty where there is no canvas. */
export async function createSprayTagArt(): Promise<readonly string[]> {
  if (typeof document === "undefined") return [];
  const context = (): Ctx | null => Object.assign(document.createElement("canvas"), { width: SPRAY_TAG_ART_SIZE, height: SPRAY_TAG_ART_SIZE }).getContext("2d", { willReadFrequently: true });
  const main = context(), layer = context();
  if (!main || !layer) return [];
  const urls: string[] = [];
  for (let n = 0; n < TAGS.length; n += 1) {
    drawSprayTag(main, n, layer);
    const blob = await new Promise<Blob | null>((resolve) => main.canvas.toBlob(resolve));
    if (!blob) return [];
    urls.push(URL.createObjectURL(blob));
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  return urls;
}
