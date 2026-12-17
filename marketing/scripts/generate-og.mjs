#!/usr/bin/env node
// Render branded social artwork from shipped scene frames without a browser.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { cards, root, sitePublic } from "../../tools/site/social-cards.mjs";

const store = join(root, "store-assets/brand/social");
const brandAssets = join(sitePublic, "store-assets/brand");
const paper = "#fbfbf8", ink = "#1a1e26", teal = "#0e6b7c";
// Stage surface of the site (site-chrome.css): --bg, --ink, --ink-2, --accent, --line-mid, --radius.
const stage = "#070a0c", stageInk = "#f6f8f4", stageInk2 = "#aebcc0", mint = "#7ee8c4", hairline = "#2a363a", radius = 12;
const width = 1200, height = 630;
const canvas = (background) => sharp({ create: { width, height, channels: 3, background } });
const shot = (file, w, h, position = "centre") => sharp(file).resize(w, h, { fit: "cover", position }).removeAlpha().png().toBuffer();
const layer = (input, left, top) => ({ input, left, top });

const typeLayers = new Map();
async function words(text, size, color, weight = "Medium", maxWidth = null, family = "Aeonik Pro") {
  const file = family === "DINPro" ? "din-pro/DINPro-" + weight + ".woff" : "aeonik-pro/AeonikPro-" + weight + ".woff2";
  const fontfile = join(sitePublic, "fonts", file);
  const input = JSON.stringify({ text, size, color, family, weight, maxWidth, fontfile });
  if (!typeLayers.has(input)) {
    // FreeType opens the WOFF itself and verifies its internal family and cut.
    // This avoids the silent fallback possible with OS-specific Pango font discovery.
    const data = execFileSync("python3", [join(root, "marketing/scripts/render-card-type.py")], { input });
    typeLayers.set(input, { data, info: await sharp(data).metadata() });
  }
  return typeLayers.get(input);
}
async function brand(left, top, color = ink) {
  const name = color === paper ? "aura3d-logo-light.svg" : "aura3d-logo.svg";
  const logo = await sharp(join(brandAssets, name), { density: 144 }).resize(184, 46).png().toBuffer();
  return [layer(logo, left, top)];
}
/** A capture at its own 16:10 shape, with the site's corner radius and hairline. */
async function pane(file, w, h) {
  const svg = (body) => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' + body + "</svg>");
  const mask = svg('<rect width="' + w + '" height="' + h + '" rx="' + radius + '"/>');
  const edge = svg('<rect x="0.5" y="0.5" width="' + (w - 1) + '" height="' + (h - 1) + '" rx="' + (radius - 0.5) + '" fill="none" stroke="' + hairline + '"/>');
  return sharp(file).resize(w, h, { fit: "cover" }).ensureAlpha().composite([{ input: mask, blend: "dest-in" }, { input: edge }]).png().toBuffer();
}
async function home(card) {
  const left = 48, gap = 12, paneWidth = 360, paneHeight = 225, paneTop = 322;
  const layers = await brand(left, 44, paper);
  // One sentence per line. Each line has a descender (j, g), so the lines are set by their bottom edge.
  const lines = card.title.split(/(?<=\.)\s+/);
  for (const [i, text] of lines.entries()) {
    const line = await words(text, 74, i === lines.length - 1 ? mint : stageInk, "Bold");
    if (line.info.width > width - 2 * left) throw Error("Home card line exceeds the card: " + text);
    layers.push(layer(line.data, left - 1, 206 + i * 86 - line.info.height));
  }
  for (const [i, file] of card.frames.entries()) {
    const x = left + i * (paneWidth + gap);
    layers.push(layer(await pane(file, paneWidth, paneHeight), x, paneTop));
    layers.push(layer((await words(card.captions[i], 20, stageInk2, "Regular")).data, x, paneTop + paneHeight + 16));
  }
  return canvas(stage).composite(layers).png({ palette: true, colours: 256, quality: 95, effort: 6, dither: 0.35 }).toBuffer();
}
async function playable(card) {
  const title = await words(card.title, 56, paper, "Medium", 820);
  const label = await words(card.label, 23, "#adede0", "Medium");
  // Keep the subject's face and all of the gripper inside the wide frame.
  const position = card.route === "/apps/ember-courier/" ? "north" : "centre";
  const layers = [
    layer(await shot(card.frame, 1200, 446, position), 0, 0),
    layer(label.data, 49, 473),
    layer(title.data, 47, 520),
    ...await brand(969, 520, paper),
  ];
  return canvas(ink).composite(layers).jpeg({ quality: 87, mozjpeg: true }).toBuffer();
}
async function article(card) {
  const family = card.route.startsWith("/docs/") ? "DINPro" : "Aeonik Pro";
  const heading = await words(card.title, 58, ink, "Medium", 535, family);
  const label = await words(card.label, 23, teal, "Regular", null, family);
  if (heading.info.height > 337) throw Error("Heading exceeds card: " + card.title);
  return canvas(paper).composite([
    layer(await shot(card.frame, 580, 630), 620, 0),
    ...await brand(48, 44),
    layer(heading.data, 47, 170 + Math.floor((284 - heading.info.height) / 2)),
    layer(label.data, 50, 549),
  ]).jpeg({ quality: 87, mozjpeg: true }).toBuffer();
}
for (const card of cards) {
  if (process.argv.includes("--docs-only") && !card.route.startsWith("/docs/")) continue;
  if ((process.argv.includes("--html-only") || process.argv.includes("--home-only")) && card.layout !== "home") continue;
  const file = join(sitePublic, card.output);
  mkdirSync(dirname(file), { recursive: true });
  const bytes = card.layout === "home" ? await home(card) : card.layout === "play" ? await playable(card) : await article(card);
  writeFileSync(file, bytes);
  if (card.layout !== "home") continue;
  mkdirSync(store, { recursive: true });
  for (const name of ["og-1200x630.png", "twitter-1200x630.png"]) {
    writeFileSync(join(sitePublic, "store-assets/brand/social", name), bytes);
    writeFileSync(join(store, name), bytes);
  }
  await sharp(bytes).resize(1200, 600).png({ palette: true, colours: 256 }).toFile(join(store, "twitter-1200x600.png"));
  const html = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Aura3D social card</title><style>*{margin:0}img{display:block}</style><img class="shot" width="1200" height="630" alt="' + card.alt + '" src="data:image/png;base64,' + bytes.toString("base64") + '"></html>\n';
  writeFileSync(join(store, "og-composite.html"), html);
}
console.log("Rendered Aura3D social artwork from the shipped game and scene captures.");
