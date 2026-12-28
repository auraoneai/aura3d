import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gameGuidePath } from "./game-guide.mjs";
import { interactiveExamples } from "./interactive-examples.mjs";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const sitePublic = join(root, "marketing/public");
const catalog = JSON.parse(readFileSync(join(root, "tools/site/games.catalog.json"), "utf8"));
const docFrames = {
  "agent-quickstart": "vesper-gt", "agent-rules": "top-tennis@2x", api: "relay-workcell",
  assets: "vesper-gt", "aura3d-vs-threejs": "vesper-gt", claims: "top-tennis@2x",
  claude: "where-the-wind-wanders-port@2x", cursor: "drift-and-deliver-port@2x",
  deployment: "roadster-rush@2x", evidence: "heatsink@2x", index: "ember-courier",
  "webgpu-vs-webgl2": "heatsink@2x", "choose-a-browser-game-engine": "top-tennis@2x", "build-a-browser-game-with-ai": "pips-big-leap@2x",
  "migration/4-to-5": "relay-workcell", "prompt-recipes": "ember-courier", templates: "serpentine-sky-run-port@2x",
  "migrate-from-threejs": "vesper-gt",
  "react-3d-without-threejs": "relay-workcell",
  "gltf-glb-asset-pipeline": "ember-courier",
  "browser-3d-physics-rapier": "slingshot-siege@2x",
  "3d-product-viewer-ecommerce": "vesper-gt",
  "browser-3d-character-animation": "iron-crown@2x",
  "webgpu-worker-performance": "heatsink@2x",
  "ai-3d-model-generation-workflow": "bunker-zero@2x",
  "browser-3d-game-architecture": "top-tennis@2x",
  "procedural-3d-modeling-typescript": "where-the-wind-wanders-port@2x",
  showdown: "ember-courier",
  "mcp-server-for-3d-coding-agents": "relay-workcell",
  "test-3d-scenes-in-ci": "cross-hop@2x",
  "fix-black-webgl-canvas": "bunker-zero@2x",
  "browser-3d-post-processing-effects": "vesper-gt",
  "instancing-lod-large-3d-scenes": "ramayan@2x",
  "procedural-game-audio-web-audio": "beat-hopper@2x",
  "tsl-node-materials-webgpu-webgl2": "polarity-orbs@2x",
  "game-feel-hit-stop-screen-shake": "iron-crown@2x",
  "procedural-pbr-materials-no-textures": "vesper-gt",
  "webgpu-water-sky-fire-typescript": "tidebound@2x",
  "animation-studio": "directing-stage",
  cli: "relay-workcell",
  packages: "ember-courier",
  "browser-sand-snow-mud-water-simulation": "material-yard",
};
const sceneLabels = { "directing-stage": "Live WebGPU stage", "ember-courier": "Character game", "vesper-gt": "Automotive studio", "relay-workcell": "Robotics simulation", "material-yard": "Material simulation" };
const sceneSubjects = {
  "directing-stage": "a sunlit highland gorge with stone viaduct arches, cascading waterfall, botanical trees, mossy granite boulders and a drivable emerald grand tourer",
  "ember-courier": "an armored courier in a rain-slicked night-shift port with parallax harbor towers",
  "vesper-gt": "a gloss oxblood grand touring coupe in a photography studio",
  "relay-workcell": "an industrial robot transferring a part in a parallax cleanroom workcell",
  "material-yard": "a yellow dozer cutting tracks through beds of sand, snow and mud beside a water tank",
};
const frame = (slug) => join(sitePublic, "previews/showcase-index", slug + ".webp");
const sceneImage = (slug) => join(sitePublic, "previews/showcase", slug + ".png");
const brandPath = "/store-assets/brand/social/";
const docs = readdirSync(join(root, "marketing/docs"), { recursive: true }).filter((p) => p.endsWith(".html")).sort();
// The home card shows shipped gameplay; captions and alt text come from the catalog titles.
const homeGames = ["where-the-wind-wanders-port", "roadster-rush", "iron-crown"].map((slug) => catalog.games.find((g) => g.previewSlug === slug));

export const cards = [
  { route: "/", file: "marketing/index.html", layout: "home", title: "Three.js is only a renderer. Aura3D is the full engine.", label: "TypeScript 3D engine",
    output: brandPath + "og-1200x630.png", twitter: brandPath + "twitter-1200x630.png",
    frames: homeGames.map((g) => frame(g.previewSlug + "@2x")), captions: homeGames.map((g) => g.title),
    alt: "Three.js is only a renderer. Aura3D is the full engine. Gameplay captured in " + homeGames.slice(0, -1).map((g) => g.title).join(", ") + " and " + homeGames.at(-1).title + ", all running on Aura3D." },
  { route: "/apps/showcase-index/", file: "apps/showcase-index/index.html", layout: "play", title: "The games", label: "Playable collection",
    output: "/previews/social/games.jpg", frame: frame("top-tennis@2x"), alt: "Aura3D game gallery featuring two Aura Slam players on a grass court." },
  ...interactiveExamples.map(({ slug, title }) => ({
    route: "/apps/" + slug + "/", file: "apps/" + slug + "/index.html", layout: "play", title, label: sceneLabels[slug],
    frame: sceneImage(slug), output: "/previews/social/examples/" + slug + ".jpg", alt: title + " in Aura3D, showing " + sceneSubjects[slug] + ".",
  })),
  ...docs.map((file) => {
    const slug = file.slice(0, -5);
    const source = "marketing/docs/" + file;
    if (!docFrames[slug]) throw Error("Missing documentation social frame for " + source);
    const title = readFileSync(join(root, source), "utf8").match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, "");
    if (!title) throw Error("Missing documentation heading for " + source);
    const capture = docFrames[slug];
    const game = catalog.games.find((item) => item.previewSlug + "@2x" === capture);
    const subject = sceneSubjects[capture] || ("a frame from " + game.title);
    return { route: slug === "index" ? "/docs/" : "/docs/" + slug, file: source, layout: "article", title, label: "Developer documentation",
      frame: frame(capture), output: "/previews/docs/" + slug + ".jpg", alt: title + " — Aura3D documentation featuring " + subject + "." };
  }),
  ...catalog.games.flatMap((g) => {
    const guide = gameGuidePath(g);
    return [
      { route: g.url, file: "apps/" + g.appFolder + "/index.html", layout: "play", title: g.title, label: catalog.genres[g.genre],
        frame: frame(g.previewSlug + "@2x"), output: "/previews/social/play/" + g.previewSlug + ".jpg", alt: g.title + " gameplay captured in Aura3D. " + g.guide.summary },
      { route: guide, file: "marketing/public" + guide + "index.html", layout: "article", title: g.title, label: "Inside the game",
        frame: frame(g.previewSlug + "@2x"), output: "/previews/social/guides/" + g.previewSlug + ".jpg", alt: "Inside " + g.title + ", an Aura3D game. " + g.guide.summary },
    ];
  }),
];
const byRoute = new Map(cards.map((c) => [c.route, c]));
const hashes = new Map();
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function versioned(origin, path) {
  if (!hashes.has(path)) hashes.set(path, createHash("sha256").update(readFileSync(join(sitePublic, path))).digest("hex").slice(0, 12));
  return origin + path + "?v=" + hashes.get(path);
}

export function withBrandAssets(html) {
  return html.replace(/\b(src|href)=(["'])(\/(?:store-assets\/brand\/aura3d-logo(?:-light)?\.svg|fonts\/local\.css|games\/editorial\.css|site-chrome\.(?:css|js)))(?:\?v=[\w.-]+)?\2/g,
    (_attribute, name, quote, path) => name + "=" + quote + versioned("", path) + quote);
}

/**
 * Game and scene captures keep their file name when re-shot and /previews/* is cached for a week, so site pages
 * (gallery, game guides, docs) address every src and srcset candidate by content hash. Absolute URLs in metadata
 * are left alone. Game and example routes under apps/ are not passed through this.
 */
export function withCaptureVersions(html) {
  return html.replace(/(?<![\w.:-])(\/previews\/showcase-index\/[A-Za-z0-9@_-]+\.webp)(?:\?v=[\w.-]+)?(?![\w.-])/g, (_match, path) => versioned("", path));
}

/** Update share artwork only, preserving compiled scripts, editorial markup and other structured data. */
export function withSocialCard(html) {
  const canonical = html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i)?.[1];
  if (!canonical) return html;
  const url = new URL(canonical);
  const hasSubpath = url.pathname === "/aura3d" || url.pathname.startsWith("/aura3d/");
  const routePath = hasSubpath ? (url.pathname.slice("/aura3d".length) || "/") : url.pathname;
  const siteOrigin = hasSubpath ? `${url.origin}/aura3d` : url.origin;
  const card = byRoute.get(routePath);
  if (!card) return html;
  const og = versioned(siteOrigin, card.output);
  const twitter = versioned(siteOrigin, card.twitter ?? card.output);
  const tag = (attribute, name, value) => '<meta ' + attribute + '="' + name + '" content="' + escape(value) + '" />';
  const type = card.output.endsWith(".png") ? "image/png" : "image/jpeg";
  const imageTags = [
    tag("property", "og:image", og), tag("property", "og:image:width", "1200"), tag("property", "og:image:height", "630"),
    tag("property", "og:image:type", type), tag("property", "og:image:alt", card.alt),
    tag("name", "twitter:image", twitter), tag("name", "twitter:image:alt", card.alt),
  ].join("");
  return withBrandAssets(html).replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, (head) => {
    // Stable filenames remain available for direct requests, while returning browsers see new art immediately.
    let withIcons = head.replace(/<link\b[^>]+\brel=["'](?:shortcut icon|icon|apple-touch-icon)["'][^>]*>/gi, (link) =>
      link.replace(/href=(["'])(?:https:\/\/aura3d\.auraone\.ai)?(\/(?:favicon\.(?:svg|ico)|apple-touch-icon\.png))(?:\?[^"']*)?\1/i,
        (_href, quote, path) => "href=" + quote + versioned("", path) + quote));
    if (!/<link\b[^>]+\brel=["'](?:shortcut icon|icon)["']/i.test(withIcons)) {
      withIcons = withIcons.replace("</head>", '<link rel="icon" type="image/svg+xml" href="' + versioned("", "/favicon.svg") + '" />\n</head>');
    }
    const cleaned = withIcons.replace(/<meta\s+(?:property|name)=["'](?:og|twitter):image(?::[\w-]+)?["'][^>]*>/gi, "").replace(/^[ \t]+$/gm, "");
    return cleaned.replace(/<meta\s+name=["']twitter:card["'][^>]*>/i, (match) => imageTags + match)
      .replace(/(<script\s+type=["']application\/ld\+json["']>)([\s\S]*?)(<\/script>)/gi, (full, open, data, close) => {
        const value = JSON.parse(data);
        if (!["WebPage", "TechArticle", "WebApplication", "SoftwareApplication", "VideoGame", "CollectionPage"].includes(value["@type"])) return full;
        if (value.image === og) return full;
        value.image = og;
        return open + JSON.stringify(value, null, data.includes("\n") ? 2 : undefined).replaceAll("<", "\\u003c") + close;
      });
  });
}
