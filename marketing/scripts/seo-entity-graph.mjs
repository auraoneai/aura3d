// Single canonical Schema.org entity graph & XSS-safe JSON-LD serializer for https://aura3d.auraone.ai.
// Eliminates duplicate inline Organization nodes across pages and guarantees zero @id collisions.
export const ORIGIN = "https://aura3d.auraone.ai";
export const ORG_ID = `${ORIGIN}/#organization`;
export const WEBSITE_ID = `${ORIGIN}/#website`;
export const SOFTWARE_ID = `${ORIGIN}/#software`;

export const WIKIDATA_AURAONE_URL = "https://www.wikidata.org/wiki/Q140935081";
export const AURAONE_ORG_ID = "https://auraone.ai/#organization";

export const SAME_AS = [
  "https://github.com/auraoneai/aura3d",
  "https://www.npmjs.com/package/@aura3d/engine",
  "https://www.npmjs.com/package/@aura3d/cli",
  "https://www.npmjs.com/package/create-aura3d",
  "https://auraone.ai",
  WIKIDATA_AURAONE_URL,
];

export const OFFERS = [
  {
    "@type": "Offer",
    name: "@aura3d/engine — TypeScript WebGPU & WebGL2 3D Engine",
    url: `${ORIGIN}/docs/api`,
    price: "0",
    priceCurrency: "USD",
    category: "Open-Source 3D Engine (MIT)",
  },
  {
    "@type": "Offer",
    name: "@aura3d/cli — Typed GLB Asset Pipeline, AI Generation & Deploy Checks",
    url: `${ORIGIN}/docs/gltf-glb-asset-pipeline`,
    price: "0",
    priceCurrency: "USD",
    category: "Developer CLI Toolchain (MIT)",
  },
  {
    "@type": "Offer",
    name: "create-aura3d — Vite TypeScript 3D App & Browser Game Templates",
    url: `${ORIGIN}/docs/templates`,
    price: "0",
    priceCurrency: "USD",
    category: "Project Scaffolding Templates (MIT)",
  },
  {
    "@type": "Offer",
    name: "@aura3d/react — React 18 & 19 3D Canvas Adapter",
    url: `${ORIGIN}/docs/react-3d-without-threejs`,
    price: "0",
    priceCurrency: "USD",
    category: "React 3D Integration (MIT)",
  },
  {
    "@type": "Offer",
    name: "Aura3D Browser Game Kit & Genre Kits (@aura3d/engine/game)",
    url: `${ORIGIN}/docs/browser-3d-game-architecture`,
    price: "0",
    priceCurrency: "USD",
    category: "Browser Game Framework (MIT)",
  },
];

export function safeJsonLd(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

export function organizationNode() {
  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: "Aura3D",
    url: `${ORIGIN}/`,
    logo: `${ORIGIN}/apple-touch-icon.png`,
    description:
      "Aura3D builds an open-source TypeScript 3D engine for browser games and interactive 3D apps, with its own WebGPU and WebGL2 renderer, typed GLB assets, AI generation CLI and deploy checks.",
    parentOrganization: {
      "@type": "Organization",
      "@id": AURAONE_ORG_ID,
      name: "AuraOne, Inc.",
      url: "https://auraone.ai",
      founder: {
        "@type": "Person",
        name: "Gurbaksh Chahal",
      },
      address: {
        "@type": "PostalAddress",
        addressLocality: "San Francisco",
        addressRegion: "CA",
        addressCountry: "US",
      },
      email: "support@auraone.ai",
      sameAs: ["https://auraone.ai", WIKIDATA_AURAONE_URL],
    },
    contactPoint: {
      "@type": "ContactPoint",
      email: "support@auraone.ai",
      contactType: "technical support",
    },
    knowsAbout: [
      "WebGPU",
      "WebGL2",
      "TypeScript 3D engines",
      "Browser game development",
      "glTF and GLB asset pipelines",
      "Real-time PBR rendering",
      "Rapier browser physics",
      "AI coding agents",
    ],
    areaServed: "Worldwide",
    sameAs: SAME_AS,
    makesOffer: OFFERS,
  };
}

export function websiteNode() {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    name: "Aura3D",
    url: `${ORIGIN}/`,
    inLanguage: "en",
    publisher: { "@id": ORG_ID },
  };
}

export function softwareApplicationNode(version, image = `${ORIGIN}/store-assets/brand/social/og-1200x630.png`) {
  return {
    "@type": "SoftwareApplication",
    "@id": SOFTWARE_ID,
    name: "Aura3D",
    applicationCategory: "DeveloperApplication",
    applicationSubCategory: "3D game engine",
    operatingSystem: "Web",
    url: `${ORIGIN}/`,
    downloadUrl: "https://www.npmjs.com/package/@aura3d/engine",
    softwareVersion: version,
    description:
      "Aura3D is a TypeScript 3D engine for browser games and apps: WebGPU and WebGL2 renderer, AI-generated 3D assets, a game kit and deploy checks. Free, MIT.",
    image,
    license: "https://opensource.org/licenses/MIT",
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    featureList: [
      "WebGPU renderer with WebGL2 fallback",
      "Typed, hashed 3D assets with provenance",
      "AI 3D model and motion generation via CLI",
      "Game kit with Rapier physics, HUD, touch, audio and autoplay QA",
      "OffscreenCanvas worker rendering and adaptive quality governor",
      "React 18 and 19 adapter (@aura3d/react)",
      "three.js migration codemod and build-time scene bridge",
      "Static and headless-Chromium deploy checks",
    ],
    publisher: { "@id": ORG_ID },
    sameAs: SAME_AS.slice(0, 4),
  };
}

export function techArticleNode({
  headline,
  description,
  url,
  image,
  version,
  datePublished,
  dateModified,
  keywords,
  citation,
}) {
  return {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    "@id": `${url}#article`,
    headline,
    description,
    url,
    mainEntityOfPage: { "@type": "WebPage", "@id": `${url}#webpage`, url, isPartOf: { "@id": WEBSITE_ID } },
    ...(datePublished ? { datePublished } : {}),
    ...(dateModified ? { dateModified } : {}),
    inLanguage: "en",
    author: { "@id": ORG_ID },
    publisher: { "@id": ORG_ID },
    about: {
      "@type": "SoftwareApplication",
      "@id": SOFTWARE_ID,
      name: "Aura3D",
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Web",
      softwareVersion: version,
    },
    ...(keywords ? { keywords } : {}),
    ...(citation?.length ? { citation } : {}),
    ...(image ? { image } : {}),
  };
}

export function faqPageNode(url, faqPairs) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${url}#faq`,
    mainEntity: faqPairs.map(([question, answer]) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: {
        "@type": "Answer",
        text: answer,
      },
    })),
  };
}
