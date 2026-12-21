import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** showcase slug -> example folder (the example page is the source of truth for markup and styling). */
export const PORT_PAGES = [
  ["strange-orbit", "strange-orbit-port"],
  ["splat-rush", "splat-rush-port"],
  ["serpentine-sky-run", "saiyan-snake-way-port"],
  ["drift-and-deliver", "drift-and-deliver-port"],
  ["heatsink", "heatsink-port"],
  ["ninja-runner", "ninja-runner-port"],
  ["last-train", "last-train-port"],
  ["roadster-hours", "roadster-hours-port"],
  ["where-the-wind-wanders", "where-the-wind-wanders-port"],
  ["silt-and-signal", "silt-and-signal-port"],
  ["cloud-runner", "kid-goku-beyond-the-clouds-port"]
];

export const appPagePath = (slug) => resolve(root, "apps", `showcase-${slug}-port`, "index.html");
export const examplePagePath = (folder) => resolve(root, "examples", folder, "index.html");
export const labelsPath = (slug) => resolve(root, "apps", `showcase-${slug}-port`, "src", "labels.ts");

/** Neutral display names for the renamed ports (read from the app's labels.ts so there is one source). */
export function readNeutralLabels(slug) {
  const file = labelsPath(slug);
  if (!existsSync(file)) return [];
  const text = readFileSync(file, "utf8");
  const pairs = [];
  for (const match of text.matchAll(/\[\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\]/g)) pairs.push([match[1], match[2]]);
  return pairs;
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * "Built with Aura3D" credit (audit 2026-10-29, cross-cutting: the fixed bottom-left link sat over Splat's mute button and
 * The Bellkeeper's Walk's joystick, so a tap could leave the game). The credit now
 *  1. takes the first corner whose box overlaps no visible control (buttons, links, inputs, `.no-steer`, touch and joystick
 *     layers) and no fixed or absolute HUD element (Duneglide's flight readout sat under it too), re-checked on resize
 *     and when the game changes its HUD, including after the initial mount, and
 *  2. fades out on the first key press or pointer press outside it, so it never covers play, and
 *  3. carries `no-steer`, so a press on it does not also steer or start the game (Splat reads that class).
 * pickCreditSpot is pure so tests can drive it; the page runs the same source (read from this file).
 */
export function pickCreditSpot(view, size, obstacles, margin) {
  var m = margin == null ? 8 : margin;
  var spots = [
    { left: m, bottom: m },
    { right: m, bottom: m },
    { right: m, top: m },
    { left: m, top: m }
  ];
  var best = null;
  function hits(x, y) {
    var list = [];
    for (var j = 0; j < obstacles.length; j++) {
      var o = obstacles[j];
      var ox = Math.max(0, Math.min(x + size.w, o.x + o.w) - Math.max(x, o.x));
      var oy = Math.max(0, Math.min(y + size.h, o.y + o.h) - Math.max(y, o.y));
      if (ox * oy > 0) list.push({ o: o, area: ox * oy });
    }
    return list;
  }
  function area(list) { var a = 0; for (var k = 0; k < list.length; k++) a += list[k].area; return a; }
  for (var i = 0; i < spots.length; i++) {
    var s = spots[i];
    var x = s.left != null ? s.left : view.w - m - size.w;
    var y = s.top != null ? s.top : view.h - m - size.h;
    var overlap = area(hits(x, y));
    if (overlap === 0) return { spot: s, overlap: 0, index: i };
    if (!best || overlap < best.overlap) best = { spot: s, overlap: overlap, index: i };
  }
  // Every corner covers a control (a phone, where the credit spans the width): slide each corner's box along the edge's
  // normal, bottom ones up past what they cover and top ones down, and take the first position that covers nothing.
  for (var i2 = 0; i2 < spots.length; i2++) {
    var s2 = spots[i2];
    var x2 = s2.left != null ? s2.left : view.w - m - size.w;
    var y2 = s2.top != null ? s2.top : view.h - m - size.h;
    for (var step = 0; step < 8; step++) {
      var list = hits(x2, y2);
      if (list.length === 0) {
        var shifted = s2.left != null ? { left: m } : { right: m };
        if (s2.top != null) shifted.top = Math.round(y2); else shifted.bottom = Math.round(view.h - y2 - size.h);
        return { spot: shifted, overlap: 0, index: i2 };
      }
      var edge = s2.top != null ? -Infinity : Infinity;
      for (var k2 = 0; k2 < list.length; k2++) edge = s2.top != null ? Math.max(edge, list[k2].o.y + list[k2].o.h) : Math.min(edge, list[k2].o.y);
      y2 = s2.top != null ? edge + m : edge - m - size.h;
      if (y2 < m || y2 + size.h > view.h - m) break;
    }
  }
  return best;
}

const CREDIT_CONTROLS = "button,a[href],input,select,textarea,[role=button],[role=slider],.no-steer,[data-touch],[class*=touch],[class*=joystick],[class*=joy-],[class*=dpad],[id*=touch],[id*=joystick],[id$=-pad],[id$=-stick]";
// The page source is read from this file, not from Function.prototype.toString: test runners transform modules
// (vitest adds semicolons), so toString() would make the composed page depend on who imported this file.
const PICK_CREDIT_SPOT_SOURCE = (() => {
  const text = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const start = text.indexOf("function pickCreditSpot(");
  const end = text.indexOf("\n}\n", start);
  return text.slice(start, end + 2);
})();
// Coalesce even continuously animated HUD mutations into at most one layout scan per 200ms. Pause observation only
// around our own writes (after draining pending game mutations), so style/data-spot cannot trigger a placement loop.
// Wrap the host timer before passing it to forEach: some implementations require the window receiver.
const creditScript = () => `(function(){var c=document.currentScript&&document.currentScript.parentElement;if(!c)return;var clearTimeout=function(id){window.clearTimeout(id);},pick=${PICK_CREDIT_SPOT_SOURCE};` +
  `var observer=null,pending=null,checks=[],poll=null,stopped=false,options={subtree:true,childList:true,characterData:true,attributes:true};` +
  `function obstacles(){var out=[],vw=innerWidth,vh=innerHeight;document.querySelectorAll("body *").forEach(function(el){if(c.contains(el)||el.contains(c)||el.tagName==="CANVAS"||el.tagName==="SCRIPT"||el.tagName==="STYLE")return;var s=getComputedStyle(el);var control=el.matches(${JSON.stringify(CREDIT_CONTROLS)});if(!control&&s.position!=="fixed"&&s.position!=="absolute"&&s.position!=="sticky")return;if(s.visibility==="hidden"||s.display==="none"||+s.opacity===0)return;var r=el.getBoundingClientRect();if(r.width<1||r.height<1||r.width*r.height>vw*vh*0.5)return;out.push({x:r.left,y:r.top,w:r.width,h:r.height});});return out;}` +
  `function stop(){if(stopped)return;stopped=true;if(observer){observer.disconnect();observer=null;}if(pending!==null)clearTimeout(pending);checks.forEach(clearTimeout);if(poll!==null)clearInterval(poll);removeEventListener("resize",schedule);removeEventListener("keydown",hide,true);removeEventListener("pointerdown",hide,true);}` +
  `function place(){if(stopped)return;if(c.classList.contains("is-hidden")||!document.body.contains(c)){stop();return;}var r=c.getBoundingClientRect(),p=pick({w:innerWidth,h:innerHeight},{w:r.width,h:r.height},obstacles(),8).spot,queued=observer&&observer.takeRecords().length;if(observer)observer.disconnect();["left","right","top","bottom"].forEach(function(k){var value=p[k]==null?"auto":p[k]+"px";if(c.style[k]!==value)c.style[k]=value;});var spot=(p.top!=null?"top":"bottom")+"-"+(p.left!=null?"left":"right");if(c.dataset.spot!==spot)c.dataset.spot=spot;if(observer){observer.observe(document.body,options);if(queued)schedule();}}` +
  `function schedule(){if(stopped)return;if(c.classList.contains("is-hidden")||!document.body.contains(c)){stop();return;}if(pending===null)pending=setTimeout(function(){pending=null;place();},200);}` +
  `function hide(e){if(e&&e.type==="keydown"&&(e.key==="Tab"||e.key==="Shift"))return;if(e&&e.target&&e.target.nodeType===1&&c.contains(e.target))return;stop();c.classList.add("is-hidden");}` +
  `addEventListener("keydown",hide,true);addEventListener("pointerdown",hide,true);addEventListener("resize",schedule);if(typeof MutationObserver==="function"){try{observer=new MutationObserver(function(){schedule();});observer.observe(document.body,options);}catch(_){if(observer)observer.disconnect();observer=null;}}if(!observer)poll=setInterval(schedule,500);[0,600,2000,5000].forEach(function(t){checks.push(setTimeout(t===0?place:schedule,t));});})();`;

/** Apply the site typeface to the showcase shell while retaining each game's own display and HUD fonts. */
export function applyGameBrandTypography(html) {
  let page = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (style) =>
    style.replaceAll('"Graphik Web"', '"Aeonik Pro"').replaceAll("'Graphik Web'", "'Aeonik Pro'"));
  if (/<a\b[^>]*\bclass=["']a3d-credit["']/.test(page)) {
    const creditStyle = '<style>.aura3d-top-bar .a3d-credit{font-family:"Aeonik Pro",sans-serif}</style>';
    if (!page.includes(creditStyle)) page = page.replace(/([ \t]*)<\/head>/, (_end, indent) => `${indent}  ${creditStyle}\n${indent}</head>`);
  }
  if (/["']Aeonik Pro["']/.test(page) && !/href=["']\/fonts\/local\.css(?:\?[^"']*)?["']/.test(page)) {
    page = page.replace(/([ \t]*)<\/head>/, (_end, indent) => `${indent}  <link rel="stylesheet" href="/fonts/local.css" />\n${indent}</head>`);
  }
  return page;
}

/** One source for the credit markup; rename.mjs and composePortPage both write exactly these. */
export const CREDIT_STYLE = '<style>.aura-credit{position:fixed;left:8px;bottom:8px;z-index:2147483000;max-width:min(560px,calc(100vw - 16px));padding:5px 9px;border-radius:6px;background:rgba(11,16,32,.82);color:#e8ecf4;font:400 12px/1.4 "Aeonik Pro",sans-serif;pointer-events:none;transition:opacity .35s ease,visibility 0s linear 0s}.aura-credit.is-hidden{opacity:0;visibility:hidden;transition:opacity .35s ease,visibility 0s linear .35s}.aura-credit a{color:#4ade9d;pointer-events:auto;text-decoration:none}.aura-credit.is-hidden a{pointer-events:none}.aura-credit a:hover{text-decoration:underline}@media (max-width:560px){.aura-credit{font-size:11px;max-width:calc(100vw - 16px)}}</style>';
export const CREDIT_NOTE = `<aside class="aura-credit no-steer" role="note"><a href="/apps/showcase-index/">Built with Aura3D</a> · independent game, not affiliated with any other game or studio.<script>${creditScript()}</script></aside>`;

const SEO_HEAD_TAG_RE =
  /<meta\s+(?:name=["'](?:description|robots|twitter:[^"']*)["']|property=["']og:[^"']*["'])[^>]*>|<link\s+rel=["']canonical["'][^>]*>|<script\s+type=["']application\/ld\+json["']>[\s\S]*?<\/script>/gi;

/** Pieces of the existing app page that are NOT in the example page: head metadata, SEO block, and the port banner. */
export function extractAppExtras(appHtml) {
  const headMatch = appHtml.match(/<head>([\s\S]*?)<\/head>/);
  const head = headMatch ? headMatch[1] : "";
  const matches = [...head.matchAll(SEO_HEAD_TAG_RE)];
  const seoTags = matches.map((m) => m[0]);
  // Keep adjacent social tags and their whitespace in the format used by the site artwork generator.
  const seoGroups = [];
  let previousEnd = -1;
  for (const match of matches) {
    const gap = head.slice(previousEnd, match.index);
    if (previousEnd >= 0 && !gap.trim()) seoGroups[seoGroups.length - 1] += gap + match[0];
    else seoGroups.push(match[0]);
    previousEnd = match.index + match[0].length;
  }
  const seoSet = new Set(seoTags);
  const metas = [...head.matchAll(/<meta\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => !/charset=|name="viewport"/.test(tag) && !seoSet.has(tag));
  const links = [...head.matchAll(/<link\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => !seoSet.has(tag));
  const noteStyle = (head.match(/<style>\.aura-(?:port-note|credit)[\s\S]*?<\/style>/) ?? [""])[0];
  const title = (head.match(/<title>[\s\S]*?<\/title>/) ?? [""])[0];
  const note = (appHtml.match(/<aside class="aura-(?:port-note|credit)[^"]*"[\s\S]*?<\/aside>/) ?? [""])[0];
  const srOnlyH1 = (appHtml.match(/<h1\s+style="position:absolute;width:1px;height:1px;[^"]*">[\s\S]*?<\/h1>/i) ?? [""])[0];
  // Page-only head styles the app adds on top of the example (Duneglide lifts its bottom HUD clear of the credit).
  const styles = [...head.matchAll(/<style>[\s\S]*?<\/style>/g)].map((m) => m[0]).filter((tag) => tag !== noteStyle && !/^<style>\.aura-(?:port-note|credit)/.test(tag));
  return { metas, links, seoTags, seoGroups, noteStyle, title, note, srOnlyH1, styles };
}

/**
 * Compose a showcase app page: the example page verbatim (all markup, ids, CSS) plus the app's head metadata and
 * banner, with the entry script pointed at the app's src/main.ts. Neutral labels are applied to static HTML text.
 */
export function composePortPage({ exampleHtml, appHtml, labels = [] }) {
  const found = extractAppExtras(applyGameBrandTypography(appHtml.replace(/<style>\.aura-(?:port-note|credit)[\s\S]*?<\/style>/, CREDIT_STYLE)));
  // The credit is always the canonical one, so a fix to its placement reaches every page on the next sync.
  const extras = { ...found, noteStyle: found.noteStyle ? CREDIT_STYLE : "", note: found.note ? CREDIT_NOTE : "" };
  // An example page reaches its app's public files through the dev path ../../apps/showcase-<slug>/public/<file>; the
  // built app serves the same files from its own root, so the app page uses ./<file> (and the app's own link is not added
  // a second time).
  let html = applyGameBrandTypography(exampleHtml).replace(/\b(href|src)="\.\.\/\.\.\/apps\/showcase-[^/"]+\/public\//g, '$1="./');

  // Examples use the stable path; public app pages carry its current content digest.
  const fontHref = found.links.find((tag) => tag.includes('href="/fonts/local.css?'))?.match(/href="([^"]+)"/)?.[1];
  if (fontHref) html = html.replaceAll('href="/fonts/local.css"', `href="${fontHref}"`);
  // The app owns the route's structured data, including the current preview image. An app page can carry one
  // block per host (auraone.ai/aura3d and aura3d.auraone.ai); an example block for any of those routes is dropped.
  const schemaRoute = (tag) => tag.match(/"url"\s*:\s*"([^"]+)"/)?.[1];
  const appSchemaRoutes = new Set(found.seoTags
    .filter((tag) => tag.startsWith('<script type="application/ld+json">'))
    .map(schemaRoute)
    .filter(Boolean));
  if (appSchemaRoutes.size > 0) {
    html = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>\n? */g, (tag) =>
      appSchemaRoutes.has(schemaRoute(tag)) ? "" : tag);
  }
  const hasHref = (href) => html.includes(`href="${href}"`);
  const headAdditions = [
    ...extras.metas.filter((tag) => !html.includes(tag)),
    ...extras.links.filter((tag) => {
      const href = (tag.match(/href="([^"]+)"/) ?? [])[1];
      return !href || !hasHref(href);
    }),
    extras.noteStyle,
    ...extras.styles.filter((tag) => !html.includes(tag))
  ].filter(Boolean).map((line) => `  ${line.trim()}`).join("\n");

  const seoAdditions = extras.seoGroups
    .filter((tag) => !html.includes(tag))
    .map((line) => `    ${line.trim()}`)
    .join("\n");

  if (extras.title) html = html.replace(/<title>[\s\S]*?<\/title>/, extras.title.trim());
  html = html.replace(
    /(<title>[\s\S]*?<\/title>)/,
    (titleTag) => `${headAdditions ? `${headAdditions}\n  ` : ""}${titleTag}${seoAdditions ? `\n${seoAdditions}` : ""}`,
  );

  if (extras.srOnlyH1 && !/<h1[\s>]/i.test(html)) {
    html = html.replace(/<body[^>]*>/i, (m) => `${m}\n    ${extras.srOnlyH1.trim()}`);
  }

  html = html.replace(/<script type="module" src="\.\/main\.ts"><\/script>/, '<script type="module" src="./src/main.ts"></script>');
  if (extras.note) html = html.replace(/<\/body>/, () => `  ${extras.note.trim()}\n</body>`);

  return applyNeutralLabels(html, labels);
}

/**
 * Replace names in visible text and a few accessible-name attributes only. Ids, classes, CSS and scripts are left
 * untouched so the game's own element lookups keep working.
 */
export function applyNeutralLabels(html, labels, caseAware = false) {
  if (labels.length === 0) return html;
  // Inline scripts (the credit placement script) contain "<" comparisons that the tag split below would read as tags,
  // so whole <script> and <style> elements are set aside first and restored untouched.
  const kept = [];
  const masked = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (block) => `\u0000${kept.push(block) - 1}\u0000`);
  return applyNeutralLabelsToMarkup(masked, labels, caseAware).replace(/\u0000(\d+)\u0000/g, (_m, i) => kept[Number(i)]);
}

function applyNeutralLabelsToMarkup(html, labels, caseAware) {
  const swap = (text) => labels.reduce((acc, [from, to]) => acc.replace(new RegExp(escapeRegExp(from), "gi"), (m) => (caseAware && /[A-Z]/.test(m) && m === m.toUpperCase() ? to.toUpperCase() : to)), text);
  let skip = null; // "style" | "script" while inside those elements
  return html.split(/(<[^>]*>)/g).map((chunk) => {
    if (chunk.startsWith("<")) {
      const open = chunk.match(/^<(style|script)\b/i);
      if (open) skip = open[1].toLowerCase();
      else if (skip && new RegExp(`^</${skip}\\s*>`, "i").test(chunk)) skip = null;
      return chunk.replace(/\b(aria-label|title|alt|placeholder)="([^"]*)"/gi, (_m, name, value) => `${name}="${swap(value)}"`);
    }
    return skip ? chunk : swap(chunk);
  }).join("");
}

export function readFileText(path) {
  return readFileSync(path, "utf8");
}

export function idsOf(html) {
  return new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
}
