#!/usr/bin/env node
// Adds Microsoft Clarity and (when configured) Google Analytics 4 to every built HTML page in marketing/dist.
// IDs live in marketing/content/analytics.json; both tags load async and never block rendering.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const marketingDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(marketingDir, "dist");
const { clarityProjectId, ga4MeasurementId } = JSON.parse(readFileSync(join(marketingDir, "content", "analytics.json"), "utf8"));
const SKIP = new Set(["node_modules", "assets", "aura-assets", "aura-decoders", "aura-environments", "models", "hdri", "packs", "probes", "luts"]);
const MARK = "aura3d-analytics";
const valid = (value, re) => typeof value === "string" && re.test(value);
if (clarityProjectId != null && !valid(clarityProjectId, /^[a-z0-9]{6,16}$/)) throw new Error(`add-analytics: bad Clarity id ${clarityProjectId}`);
if (ga4MeasurementId != null && !valid(ga4MeasurementId, /^G-[A-Z0-9]{6,14}$/)) throw new Error(`add-analytics: bad GA4 id ${ga4MeasurementId}`);

// Consent first: GA4 runs in consent mode v2 with storage denied (cookieless pings), and Clarity's script loads
// only after the visitor accepts, because Clarity sets its third-party cookies on load (measured with Lighthouse). The choice persists in localStorage. The bar is offered on content pages only;
// full-screen game routes (/apps/*) keep the stored choice or the cookieless default.
// The bridge forwards the site's `aura:analytics` CustomEvents (marketing/src/main.ts track()) to GA4 as events.
const CONSENT_KEY = "aura3d-consent";
const consentScript = `<script>(function(w,d){var k="${CONSENT_KEY}",s=null;try{s=w.localStorage.getItem(k)}catch(e){}
w.dataLayer=w.dataLayer||[];w.gtag=w.gtag||function(){w.dataLayer.push(arguments)};
w.clarity=w.clarity||function(){(w.clarity.q=w.clarity.q||[]).push(arguments)};
var cid=${JSON.stringify(clarityProjectId ?? "")},loaded=false;
function clarityLoad(){if(!cid||loaded)return;loaded=true;var t=d.createElement("script");t.async=1;t.src="https://www.clarity.ms/tag/"+cid;(d.head||d.documentElement).appendChild(t)}
function apply(v){var g=v==="granted"?"granted":"denied";w.gtag("consent","update",{analytics_storage:g,ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied"});w.clarity("consentv2",{ad_Storage:"denied",analytics_Storage:g});if(g==="granted")clarityLoad()}
w.gtag("consent","default",{analytics_storage:"denied",ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied"});
w.clarity("consentv2",{ad_Storage:"denied",analytics_Storage:"denied"});if(s)apply(s);
w.addEventListener("aura:analytics",function(e){var x=e.detail||{},n=String(x.event||"interaction"),p={};for(var q in x)if(q!=="event"&&x[q]!=null)p[q]=typeof x[q]==="object"?JSON.stringify(x[q]):x[q];p.page_path=w.location.pathname;w.gtag("event",n,p)});
d.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("[data-cta]"):null;if(!a)return;var href=a.getAttribute("href")||"",detail={event:"cta_click",cta:a.getAttribute("data-cta"),href:href,origin_route:w.location.pathname};var prod=a.getAttribute("data-product"),intent=a.getAttribute("data-intent"),from=a.getAttribute("data-from");if(prod)detail.product=prod;if(intent)detail.intent=intent;if(from)detail.from=from;try{var u=new URL(href,w.location.origin);["source","from","originRoute","originCta","product","intent"].forEach(function(key){var val=u.searchParams.get(key);if(val&&!detail[key])detail[key]=val})}catch(_){}w.dispatchEvent(new CustomEvent("aura:analytics",{detail:detail}))});
if(s||/^(?:\\/aura3d)?\\/apps\\//.test(w.location.pathname))return;
function bar(){var b=d.createElement("div");b.className="a3d-consent";b.setAttribute("role","region");b.setAttribute("aria-label","Analytics choice");
b.innerHTML='<p>Allow anonymous analytics cookies so we can see which docs and games help? Nothing is stored unless you accept.</p><div><button type="button" data-v="granted">Accept</button><button type="button" data-v="denied">Decline</button></div>';
b.addEventListener("click",function(e){var v=e.target&&e.target.getAttribute&&e.target.getAttribute("data-v");if(!v)return;try{w.localStorage.setItem(k,v)}catch(_){}apply(v);b.remove()});d.body.appendChild(b)}
if(d.body)bar();else d.addEventListener("DOMContentLoaded",bar)})(window,document);</script>`;
// The last four rules recolour the banner on the dark stage surface (home, gallery, game guides, 404); the values
// are the stage tokens from marketing/public/site-chrome.css, written out because game routes do not load that sheet.
const consentStyle = `<style>.a3d-consent{position:fixed;z-index:60;left:16px;right:16px;bottom:16px;max-width:560px;margin-inline:auto;display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;padding:14px 16px;background:#fbfbf8;color:#1a1e26;border:1px solid rgba(26,30,38,.18);border-radius:10px;box-shadow:0 8px 28px rgba(16,20,26,.14);font:14px/1.45 "Aeonik Pro",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.a3d-consent p{margin:0;flex:1 1 260px}.a3d-consent div{display:flex;gap:8px}.a3d-consent button{min-height:44px;padding:0 16px;border-radius:7px;border:1px solid #1a1e26;background:#1a1e26;color:#fbfbf8;font:inherit;font-weight:500;cursor:pointer}.a3d-consent button[data-v=denied]{background:transparent;color:#1a1e26}.a3d-consent button:focus-visible{outline:3px solid #0e6b7c;outline-offset:2px}html[data-surface=stage] .a3d-consent{background:#11171a;color:#f6f8f4;border-color:#2a363a;box-shadow:none}html[data-surface=stage] .a3d-consent button{border-color:#7ee8c4;background:#7ee8c4;color:#06231b}html[data-surface=stage] .a3d-consent button[data-v=denied]{border-color:#8c9ba0;background:transparent;color:#f6f8f4}html[data-surface=stage] .a3d-consent button:focus-visible{outline-color:#7ee8c4}</style>`;

const parts = [consentStyle, consentScript];
if (ga4MeasurementId) {
  parts.push(`<script async src="https://www.googletagmanager.com/gtag/js?id=${ga4MeasurementId}"></script>`,
    `<script>gtag("js",new Date());gtag("config","${ga4MeasurementId}");</script>`);
}
const block = ga4MeasurementId || clarityProjectId ? `<!-- ${MARK} -->${parts.join("")}<!-- /${MARK} -->` : "";

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) || entry.name.endsWith("-fonts") ? [] : htmlFiles(path);
    return entry.name.endsWith(".html") ? [path] : [];
  });
}

let tagged = 0;
for (const file of htmlFiles(dist)) {
  // Preserve the guest game’s existing analytics-free runtime.
  if (file === join(dist, "apps/showcase-super-dario/index.html")) continue;
  const html = readFileSync(file, "utf8");
  const cleaned = html.replace(new RegExp(`<!-- ${MARK} -->[\\s\\S]*?<!-- /${MARK} -->`), "");
  if (!block) { if (cleaned !== html) writeFileSync(file, cleaned, "utf8"); continue; }
  if (!/<\/head>/i.test(cleaned)) continue;
  writeFileSync(file, cleaned.replace(/<\/head>/i, `${block}\n</head>`), "utf8");
  tagged += 1;
}
console.log(`add-analytics: ${tagged} pages (clarity=${clarityProjectId ?? "off"}, ga4=${ga4MeasurementId ?? "off"})`);
