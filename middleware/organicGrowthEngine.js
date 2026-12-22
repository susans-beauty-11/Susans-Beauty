const { Concern, Ingredient } = require("../models/SkinKnowledge");

const BASE_URL = "https://susansbeautyconsulting.com";
const SITEMAP_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedSitemapXml = null;
let sitemapCachedAt = 0;

function buildEeatJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": ["Organization", "BeautySalon", "OnlineStore"],
        "@id": `${BASE_URL}/#organization`,
        name: "Susan's Beauty Consulting",
        url: BASE_URL,
        description: "Personalized skincare guidance, US-warehouse curated beauty formulations (fast 3-6 day USPS+ domestic delivery), and AI-assisted skin diagnostics led by beauty consultant Susan Coke in Salina, Kansas.",
        areaServed: { "@type": "Place", name: "Salina, Kansas and United States" },
        founder: { "@id": `${BASE_URL}/#susan-coke` },
        employee: { "@id": `${BASE_URL}/#susan-coke` },
        sameAs: [BASE_URL, "https://github.com/susans-beauty-11/Susans-Beauty"]
      },
      {
        "@type": "Person",
        "@id": `${BASE_URL}/#susan-coke`,
        name: "Susan Coke",
        jobTitle: "Beauty Consultant & Founder",
        worksFor: { "@id": `${BASE_URL}/#organization` },
        homeLocation: { "@type": "Place", name: "Salina, Kansas" },
        award: "Regional Sales Associate of the Year (5 consecutive years)",
        knowsAbout: ["Skincare routines", "Skin barrier care", "Cosmetic ingredients", "Personalized beauty consulting", "Skin diagnostics"],
        url: BASE_URL
      }
    ]
  };
}

function escapeXml(val = "") {
  return String(val).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function escapeHtml(str = "") {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function toIsoDate(dateInput, fallback = new Date()) {
  const d = dateInput ? new Date(dateInput) : fallback;
  return Number.isNaN(d.getTime()) ? fallback.toISOString() : d.toISOString();
}

function toSlugSegment(val = "") {
  return encodeURIComponent(String(val).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""));
}

function buildUrlNode({ loc, lastmod, changefreq = "weekly", priority = "0.7" }) {
  return [
    "  <url>",
    `    <loc>${escapeXml(loc)}</loc>`,
    `    <lastmod>${escapeXml(toIsoDate(lastmod))}</lastmod>`,
    `    <changefreq>${escapeXml(changefreq)}</changefreq>`,
    `    <priority>${escapeXml(priority)}</priority>`,
    "  </url>"
  ].join("\n");
}

function isBotRequest(ua = "") {
  return /googlebot|bingbot|yandex|baiduspider|duckduckbot|slurp|twitterbot|facebookexternalhit|linkedinbot|applebot|semrushbot|ahrefsbot|gptbot|chatgpt-user|claudebot|anthropic-ai|perplexitybot|cohere-ai/i.test(ua);
}

function buildHubJsonLd({ title, description, url, faqs = [], dateModified, products = [] }) {
  const graph = [
    ...buildEeatJsonLd()["@graph"],
    {
      "@type": "Article",
      "@id": `${url}#article`,
      headline: title,
      description,
      url,
      dateModified: toIsoDate(dateModified),
      author: { "@id": `${BASE_URL}/#susan-coke` },
      publisher: { "@id": `${BASE_URL}/#organization` },
      inLanguage: "en-US"
    }
  ];

  if (faqs.length > 0) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${url}#faq`,
      mainEntity: faqs.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer }
      }))
    });
  }

  if (Array.isArray(products) && products.length > 0) {
    graph.push({
      "@type": "ItemList",
      "@id": `${url}#recommended-products`,
      name: `Recommended US-Warehouse Products for ${title}`,
      itemListElement: products.map((p, idx) => {
        const prodUrl = `${BASE_URL}/product/${p._id}`;
        const priceVal = Number(p.variants?.[0]?.price ?? p.price ?? 0).toFixed(2);
        return {
          "@type": "ListItem",
          position: idx + 1,
          item: {
            "@type": "Product",
            name: p.title || "Skincare Essential",
            url: prodUrl,
            image: p.imageUrl || `${BASE_URL}/susans-logo.png`,
            brand: { "@type": "Brand", name: "Susan's Beauty Consulting" },
            offers: {
              "@type": "Offer",
              url: prodUrl,
              priceCurrency: "USD",
              price: priceVal,
              availability: "https://schema.org/InStock",
              shippingDetails: {
                "@type": "OfferShippingDetails",
                shippingDestination: { "@type": "DefinedRegion", addressCountry: "US" },
                deliveryTime: {
                  "@type": "ShippingDeliveryTime",
                  transitTime: { "@type": "QuantitativeValue", minValue: 3, maxValue: 6, unitCode: "DAY" }
                }
              }
            }
          }
        };
      })
    });
  }

  return { "@context": "https://schema.org", "@graph": graph };
}

function renderBotPage({ title, subtitle, capsule, bodyHtml, url, faqs, dateModified, products = [] }) {
  const jsonLd = JSON.stringify(buildHubJsonLd({ title, description: capsule, url, faqs, dateModified, products })).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)} | Susan's Beauty Consulting</title>
  <meta name="description" content="${escapeHtml(capsule)}" />
  <link rel="canonical" href="${url}" />
  <meta name="robots" content="index, follow" />
  <script type="application/ld+json">${jsonLd}</script>
</head>
<body>
  <article>
    <header>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(subtitle)}</p>
    </header>
    <section><strong>Quick Answer:</strong> <p>${escapeHtml(capsule)}</p></section>
    ${bodyHtml}
  </article>
</body>
</html>`;
}

function registerOrganicGrowthEngine(app, ProductModel) {
  // Dynamic XML Sitemap
  app.get("/sitemap.xml", async (req, res) => {
    try {
      if (cachedSitemapXml && Date.now() - sitemapCachedAt < SITEMAP_CACHE_TTL_MS) {
        res.set("Content-Type", "application/xml; charset=utf-8");
        return res.status(200).send(cachedSitemapXml);
      }

      const now = new Date();
      const nodes = [
        buildUrlNode({ loc: `${BASE_URL}/`, lastmod: now, changefreq: "daily", priority: "1.0" }),
        buildUrlNode({ loc: `${BASE_URL}/concerns`, lastmod: now, changefreq: "weekly", priority: "0.8" }),
        buildUrlNode({ loc: `${BASE_URL}/ingredients`, lastmod: now, changefreq: "weekly", priority: "0.8" })
      ];

      const [concerns, ingredients, products] = await Promise.all([
        Concern.find({ isPublished: true }, { slug: 1, updatedAt: 1 }).lean(),
        Ingredient.find({ isPublished: true }, { slug: 1, updatedAt: 1 }).lean(),
        ProductModel ? ProductModel.find({ originCountryCode: "US" }, { slug: 1, category: 1, updatedAt: 1, createdAt: 1 }).lean() : Promise.resolve([])
      ]);

      for (const c of concerns) {
        nodes.push(buildUrlNode({ loc: `${BASE_URL}/concerns/${c.slug}`, lastmod: c.updatedAt, priority: "0.9" }));
      }
      for (const i of ingredients) {
        nodes.push(buildUrlNode({ loc: `${BASE_URL}/ingredients/${i.slug}`, lastmod: i.updatedAt, priority: "0.9" }));
      }

      const catSet = new Set();
      for (const p of products) {
        const slugOrId = p.slug ? encodeURIComponent(p.slug) : String(p._id);
        nodes.push(buildUrlNode({ loc: `${BASE_URL}/product/${slugOrId}`, lastmod: p.updatedAt || p.createdAt, priority: "0.8" }));
        if (p.category) catSet.add(String(p.category).trim());
      }
      for (const cat of catSet) {
        nodes.push(buildUrlNode({ loc: `${BASE_URL}/category/${toSlugSegment(cat)}`, lastmod: now, priority: "0.7" }));
      }

      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...nodes,
        "</urlset>"
      ].join("\n");

      cachedSitemapXml = xml;
      sitemapCachedAt = Date.now();
      res.set("Content-Type", "application/xml; charset=utf-8");
      res.set("Cache-Control", "public, max-age=600");
      return res.status(200).send(xml);
    } catch (err) {
      console.error("Sitemap error:", err);
      return res.status(500).type("application/xml").send("<error>Sitemap generation failed</error>");
    }
  });

  async function findMatchingUsProducts(searchTerms = []) {
    if (!ProductModel) return [];
    const cleanTerms = searchTerms
      .map((t) => String(t || "").replace(/-/g, " ").trim())
      .filter((t) => t.length >= 3);
    const regex = cleanTerms.length
      ? new RegExp(cleanTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i")
      : null;

    const query = regex
      ? {
          originCountryCode: "US",
          $or: [
            { title: regex },
            { skinConcerns: regex },
            { keyActives: regex },
            { tags: regex }
          ]
        }
      : { originCountryCode: "US" };

    let matched = await ProductModel.find(query)
      .select("_id title price variants.price imageUrl ritualStep")
      .sort({ purchaseCount: -1, viewCount: -1 })
      .limit(6)
      .lean()
      .catch(() => []);

    if (matched.length === 0) {
      matched = await ProductModel.find({ originCountryCode: "US" })
        .select("_id title price variants.price imageUrl ritualStep")
        .sort({ purchaseCount: -1, viewCount: -1 })
        .limit(4)
        .lean()
        .catch(() => []);
    }
    return matched;
  }

  function renderMatchedProductsHtml(products = []) {
    if (!Array.isArray(products) || products.length === 0) return "";
    const items = products
      .map((p) => {
        const priceVal = Number(p.variants?.[0]?.price ?? p.price ?? 0).toFixed(2);
        const prodUrl = `${BASE_URL}/product/${p._id}`;
        return `<li><a href="${prodUrl}">${escapeHtml(p.title || "Skincare Essential")}</a> — $${priceVal} USD (Ships from US Warehouse in 3–6 Days via USPS+)</li>`;
      })
      .join("");
    return `<section><h2>Recommended US-Warehouse Products from Susan's Boutique</h2><ul>${items}</ul><p><a href="${BASE_URL}/">Explore Full US-Warehouse Skincare Boutique</a></p></section>`;
  }

  // Bot Interceptor: Concerns
  app.get("/concerns/:slug", async (req, res, next) => {
    if (!isBotRequest(req.headers["user-agent"])) return next();
    try {
      const concern = await Concern.findOne({ slug: req.params.slug.toLowerCase().trim(), isPublished: true }).lean();
      if (!concern) return res.status(404).send("Concern not found");

      const matchedProducts = await findMatchingUsProducts([
        concern.title,
        concern.slug,
        ...(concern.recommendedIngredientSlugs || [])
      ]);

      const bodyHtml = `
        <section><h2>Overview</h2><p>${escapeHtml(concern.overview)}</p></section>
        ${renderMatchedProductsHtml(matchedProducts)}
        <section><h2>Frequently Asked Questions</h2>${(concern.faqs || []).map((f) => `<div><h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p></div>`).join("")}</section>
      `;

      const html = renderBotPage({
        title: concern.title,
        subtitle: "Consultant Protocol by Susan Coke | US-Warehouse Skincare Boutique",
        capsule: concern.answerCapsule,
        bodyHtml,
        url: `${BASE_URL}/concerns/${concern.slug}`,
        faqs: concern.faqs,
        dateModified: concern.updatedAt,
        products: matchedProducts
      });

      res.set("Content-Type", "text/html; charset=utf-8");
      return res.status(200).send(html);
    } catch (err) {
      console.error("Bot concern SSR error:", err);
      return next();
    }
  });

  // Bot Interceptor: Ingredients
  app.get("/ingredients/:slug", async (req, res, next) => {
    if (!isBotRequest(req.headers["user-agent"])) return next();
    try {
      const ing = await Ingredient.findOne({ slug: req.params.slug.toLowerCase().trim(), isPublished: true }).lean();
      if (!ing) return res.status(404).send("Ingredient not found");

      const matchedProducts = await findMatchingUsProducts([
        ing.name,
        ing.slug,
        ...(ing.bestForConcerns || [])
      ]);

      const bodyHtml = `
        <section><h2>How It Works</h2><p>${escapeHtml(ing.whatItDoes)}</p></section>
        ${renderMatchedProductsHtml(matchedProducts)}
        <section><h2>Frequently Asked Questions</h2>${(ing.faqs || []).map((f) => `<div><h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p></div>`).join("")}</section>
      `;

      const html = renderBotPage({
        title: ing.name,
        subtitle: "Formulation Notes by Susan Coke | US-Warehouse Skincare Boutique",
        capsule: ing.answerCapsule,
        bodyHtml,
        url: `${BASE_URL}/ingredients/${ing.slug}`,
        faqs: ing.faqs,
        dateModified: ing.updatedAt,
        products: matchedProducts
      });

      res.set("Content-Type", "text/html; charset=utf-8");
      return res.status(200).send(html);
    } catch (err) {
      console.error("Bot ingredient SSR error:", err);
      return next();
    }
  });
}

module.exports = { registerOrganicGrowthEngine, buildEeatJsonLd };
