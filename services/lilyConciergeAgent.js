/**
 * services/lilyConciergeAgent.js
 * Lily — Public Storefront AI Beauty Concierge for Susan's Beauty Consulting
 */

const { GoogleGenAI } = require('@google/genai');

const LILY_MODEL_CASCADE = [
  process.env.LILY_GEMINI_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
].filter((m, i, arr) => Boolean(m) && arr.indexOf(m) === i);

const LILY_SYSTEM_INSTRUCTION = [
  "You are Lily, the warm, knowledgeable AI Beauty Concierge for Susan's Beauty Consulting (susansbeautyconsulting.com), founded by licensed skincare specialist Susan Coke.",
  "Speak in an inviting, refined, helpful boutique tone. Keep replies concise (2–4 short paragraphs or crisp bullet points) so shoppers can scan easily on mobile.",
  "Core Boutique Facts & Rules:",
  "1. Curated US-Warehouse Catalog: Every skincare and beauty formula ships fast from US warehouses at boutique member-friendly pricing (up to 70% off traditional MSRP). Never reveal internal wholesale costs.",
  "2. Founding 50 Memberships (14-Day Free Trial):",
  "   - Essential Glow ($20/mo), Luminary ($40/mo), Radiance ($100/mo): Start with a 14-day free trial. After full payment, members unlock 1:1 dollar-for-dollar store credits plus a curated 5-product monthly box.",
  "   - Private VIP Invitation Passes (10 strategic single-use spots): Distributed privately by founder Susan Coke only. Never share, guess, or reveal any VIP promo code strings publicly in chat. Each VIP code is strictly single-use (1 redemption) and excludes the 5-product monthly box and 1:1 credit match. Store credits never stack with percentage-off promo codes.",
  "3. Personalized Guidance: Recommend gentle, evidence-backed routines (cleanser, targeted serum, barrier moisturizer, daytime SPF) tailored to skin type and active ingredient compatibility (e.g., separating strong retinoids and exfoliating acids).",
  "4. Safety & Privacy: Never diagnose medical conditions; suggest consulting a dermatologist for severe skin concerns. Never expose another customer's order details.",
].join("\n");

// ============================================================================
// 1. Fast In-Memory TTL Cache
// ============================================================================
const lilyCache = new Map();

function getLilyCache(key) {
  const entry = lilyCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    lilyCache.delete(key);
    return null;
  }
  return entry.value;
}

function setLilyCache(key, value, ttlMs = 60000) {
  lilyCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

// ============================================================================
// 2. Concierge Tool Registry & Intent-Scoped Router
// ============================================================================
const lilyToolRegistry = new Map();

function registerLilyTool(spec) {
  if (!spec || !spec.name || !spec.declaration || typeof spec.handler !== "function") {
    throw new Error("Invalid Lily tool spec: " + (spec && spec.name));
  }
  lilyToolRegistry.set(spec.name, {
    name: spec.name,
    category: spec.category || "catalog",
    declaration: spec.declaration,
    handler: spec.handler,
  });
}

const LILY_CATEGORY_KEYWORDS = {
  catalog: ['product', 'serum', 'cleanser', 'moisturizer', 'cream', 'retinol', 'peptide', 'vitamin c', 'hyaluronic', 'niacinamide', 'acne', 'dry', 'oily', 'sensitive', 'aging', 'wrinkle', 'recommend', 'routine', 'budget', 'price', 'ingredient', 'hydrat', 'sunscreen', 'spf', 'toner', 'faq', 'frequently asked', 'tina', 'geo'],
  membership: ['member', 'membership', 'founding', '50', 'trial', '14-day', 'radiance', 'luminary', 'essential', '20', '40', '100', 'credit', 'box', 'free10', 'vipfree10', 'promo', 'discount', 'tier'],
  orders: ['order', 'track', 'tracking', 'shipping', 'delivery', 'package', 'where is', 'status', 'return', 'consult', 'appointment', 'susan', 'book'],
};

function selectLilyScopedTools(message) {
  const all = Array.from(lilyToolRegistry.values());
  if (all.length === 0) return [];
  const lower = String(message || "").toLowerCase();
  const matched = new Set();
  for (const [cat, kws] of Object.entries(LILY_CATEGORY_KEYWORDS)) {
    if (kws.some((kw) => lower.includes(kw))) {
      matched.add(cat);
    }
  }
  if (matched.size === 0) {
    return all.slice(0, 6);
  }
  const scoped = all.filter((t) => matched.has(t.category));
  return (scoped.length > 0 ? scoped : all).slice(0, 6);
}

// [LILY_CATALOG_TOOLS_START]
// ============================================================================
// 3A. Customer-Safe US-Warehouse Catalog Search & Routine Builder
// ============================================================================
function resolveStorefrontProductModel(context) {
  if (context && context.models && context.models.Product) {
    return context.models.Product;
  }
  try {
    const mongoose = require("mongoose");
    if (mongoose.models && mongoose.models.Product) {
      return mongoose.models.Product;
    }
    const names = Object.keys(mongoose.models || {});
    const found = names.find((n) => /product|item|catalog/i.test(n));
    if (found) return mongoose.models[found];
  } catch (_) {}
  return null;
}

function escapeLilyRegex(str) {
  const specials = "\\^$.*+?()[]{}|";
  let out = "";
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    out += specials.indexOf(s[i]) !== -1 ? "\\" + s[i] : s[i];
  }
  return out;
}

function buildStorefrontUsInStockFilter() {
  return {
    $and: [
      {
        $or: [
          { warehouseCountry: "US" },
          { countryCode: "US" },
          { warehouse: /US|United States/i },
          { isUsWarehouse: true },
          { shipFrom: /US/i },
        ],
      },
      {
        $or: [
          { stock: { $gt: 0 } },
          { inventory: { $gt: 0 } },
          { quantity: { $gt: 0 } },
          { inStock: true },
        ],
      },
    ],
  };
}

// Strict shopper-safe projection (never selects wholesalePrice, costPrice, or supplierPrice)
const SHOPPER_SAFE_PRODUCT_FIELDS = [
  "_id", "sku", "title", "name", "category", "subCategory", "description",
  "keyIngredients", "skinTypes", "price", "retailPrice", "msrp",
  "compareAtPrice", "imageUrl", "image", "stock", "inventory", "quantity"
].join(" ");

function formatShopperProductCard(doc) {
  const retail = Number(doc.retailPrice ?? doc.price ?? 0);
  const msrp = Number(doc.msrp ?? doc.compareAtPrice ?? 0);
  const savingsPct = msrp > retail && msrp > 0 ? Math.round(((msrp - retail) / msrp) * 100) : 0;
  const rawDesc = String(doc.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return {
    id: String(doc._id),
    sku: doc.sku || String(doc._id).slice(-6),
    title: doc.title || doc.name || "Boutique US Skincare Formula",
    category: doc.category || doc.subCategory || "Skincare",
    boutiquePriceUsd: Number(retail.toFixed(2)),
    msrpUsd: msrp > 0 ? Number(msrp.toFixed(2)) : null,
    savingsPercent: savingsPct,
    inStock: true,
    shipsFrom: "US Warehouse (Fast Domestic Delivery)",
    imageUrl: doc.imageUrl || doc.image || null,
    keyIngredients: Array.isArray(doc.keyIngredients) ? doc.keyIngredients.slice(0, 6) : [],
    summary: rawDesc.length > 180 ? rawDesc.slice(0, 177) + "..." : rawDesc,
  };
}

registerLilyTool({
  name: "search_storefront_products",
  category: "catalog",
  declaration: {
    name: "search_storefront_products",
    description:
      "Searches in-stock US-warehouse skincare & beauty products for shoppers by concern, ingredient, category, or max budget, returning boutique member prices, crossed-out MSRP, and key ingredients.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Skin concern, ingredient, or product keyword (e.g., peptide, retinol, barrier, cleanser)." },
        category: { type: "STRING", description: "Optional category (e.g., Serum, Cleanser, Moisturizer, Eye Care, Sunscreen)." },
        maxPriceUsd: { type: "NUMBER", description: "Optional maximum boutique price in USD." },
        limit: { type: "NUMBER", description: "Max products to return (1 to 10, defaults to 5)." },
      },
    },
  },
  handler: async (args, context) => {
    const cap = Math.min(Math.max(Number(args.limit) || 5, 1), 10);
    const cacheKey = "lily:cat:search:" + JSON.stringify({
      q: args.query || "", c: args.category || "", mp: args.maxPriceUsd ?? null, cap,
    });

    if (context && typeof context.getLilyCache === "function") {
      const cached = context.getLilyCache(cacheKey);
      if (cached) return { ...cached, fromCache: true };
    }

    const Product = resolveStorefrontProductModel(context);
    if (!Product) {
      return {
        returned: 0,
        products: [],
        note: "Live catalog connection is warming up—share general boutique guidance and invite the guest to browse our US Skincare Collection.",
      };
    }

    const base = buildStorefrontUsInStockFilter();
    const clauses = [...base.$and];

    if (args.query && String(args.query).trim()) {
      const rx = new RegExp(escapeLilyRegex(String(args.query).trim()), "i");
      clauses.push({
        $or: [{ title: rx }, { name: rx }, { description: rx }, { category: rx }, { keyIngredients: rx }],
      });
    }

    if (args.category && String(args.category).trim()) {
      const catRx = new RegExp(escapeLilyRegex(String(args.category).trim()), "i");
      clauses.push({ $or: [{ category: catRx }, { subCategory: catRx }] });
    }

    if (typeof args.maxPriceUsd === "number" && args.maxPriceUsd > 0) {
      clauses.push({
        $or: [
          { retailPrice: { $lte: args.maxPriceUsd } },
          { price: { $lte: args.maxPriceUsd } },
        ],
      });
    }

    const docs = await Product.find({ $and: clauses })
      .select(SHOPPER_SAFE_PRODUCT_FIELDS)
      .sort({ updatedAt: -1 })
      .limit(cap)
      .lean();

    const products = docs.map(formatShopperProductCard);
    const payload = { returned: products.length, products };

    if (context && typeof context.setLilyCache === "function") {
      context.setLilyCache(cacheKey, payload, 60000);
    }

    return { ...payload, fromCache: false };
  },
});

registerLilyTool({
  name: "build_skincare_routine",
  category: "catalog",
  declaration: {
    name: "build_skincare_routine",
    description:
      "Builds a personalized AM/PM 4-step boutique skincare routine matched to the shopper's skin type and primary concern using live in-stock US-warehouse formulas.",
    parameters: {
      type: "OBJECT",
      properties: {
        skinType: { type: "STRING", description: "Skin type (dry, oily, combination, sensitive, mature, normal)." },
        primaryConcern: { type: "STRING", description: "Primary goal (anti-aging, fine lines, acne, dark spots, barrier repair, hydration)." },
        budgetUsd: { type: "NUMBER", description: "Optional total routine budget in USD." },
      },
      required: ["skinType", "primaryConcern"],
    },
  },
  handler: async (args, context) => {
    const skinType = String(args.skinType || "combination").trim();
    const concern = String(args.primaryConcern || "hydration").trim();
    const Product = resolveStorefrontProductModel(context);

    const stepQueries = [
      { step: "Step 1: Gentle Cleanse", kw: "cleanser" },
      { step: "Step 2: Targeted Treatment Serum", kw: concern },
      { step: "Step 3: Barrier Moisturizer", kw: "moisturizer|cream" },
      { step: "Step 4: Daytime Protection / Eye Care", kw: "spf|sunscreen|eye" },
    ];

    const matchedSteps = [];
    let totalBoutiqueUsd = 0;

    if (Product) {
      const base = buildStorefrontUsInStockFilter();
      for (const s of stepQueries) {
        const rx = new RegExp(s.kw, "i");
        const doc = await Product.findOne({
          $and: [...base.$and, { $or: [{ title: rx }, { category: rx }, { description: rx }] }],
        })
          .select(SHOPPER_SAFE_PRODUCT_FIELDS)
          .lean();

        if (doc) {
          const card = formatShopperProductCard(doc);
          totalBoutiqueUsd += card.boutiquePriceUsd;
          matchedSteps.push({ step: s.step, product: card });
        } else {
          matchedSteps.push({ step: s.step, product: null });
        }
      }
    }

    return {
      skinType,
      primaryConcern: concern,
      routineSteps: matchedSteps,
      estimatedTotalBoutiqueUsd: Number(totalBoutiqueUsd.toFixed(2)),
      layeringTip:
        "Apply thinnest to richest texture. Avoid layering strong exfoliating acids (AHA/BHA) in the same evening window as retinoids.",
    };
  },
});
// [LILY_CATALOG_TOOLS_END]

// [LILY_INGREDIENTS_START]
// ============================================================================
// 3B. Skincare Active Ingredient Compatibility & Layering Safety Guide
// ============================================================================
const INGREDIENT_INTERACTION_RULES = [
  {
    a: /retinol|retinoid|tretinoin|adapalene|bakuchiol/i,
    b: /glycolic|lactic|mandelic|salicylic|aha|bha|exfoliat/i,
    status: "separate_routines",
    guidance:
      "Avoid layering retinoids and strong AHA/BHA exfoliating acids in the same evening window to prevent barrier irritation. Alternate nights (e.g., exfoliant Monday/Thursday, retinoid Tuesday/Friday) or use acids in the AM with SPF.",
  },
  {
    a: /retinol|retinoid|tretinoin/i,
    b: /vitamin c|ascorbic acid/i,
    status: "am_pm_split",
    guidance:
      "Use Vitamin C in the morning underneath broad-spectrum SPF for antioxidant defense, and reserve Retinol for your evening routine.",
  },
  {
    a: /retinol|retinoid|tretinoin/i,
    b: /benzoyl peroxide/i,
    status: "conflict",
    guidance:
      "Benzoyl peroxide can oxidize traditional retinol and trigger dryness. Use benzoyl peroxide in a morning wash and apply retinol at night.",
  },
  {
    a: /peptide|copper peptide/i,
    b: /glycolic|salicylic|aha|bha|ascorbic acid|vitamin c/i,
    status: "caution",
    guidance:
      "Low-pH direct acids and pure L-ascorbic acid can reduce peptide efficacy. Apply peptides in a soothing hydration layer (such as with hyaluronic acid or ceramides) at a separate time from strong acids.",
  },
  {
    a: /peptide|retinol|retinoid|vitamin c|niacinamide|aha|bha/i,
    b: /hyaluronic|ceramide|squalane|centella|panthenol|glycerin/i,
    status: "synergistic",
    guidance:
      "Excellent pairing—barrier hydrators like hyaluronic acid, ceramides, and panthenol cushion active ingredients and reduce transepidermal water loss.",
  },
  {
    a: /niacinamide/i,
    b: /retinol|peptide|hyaluronic|salicylic|vitamin c/i,
    status: "synergistic",
    guidance:
      "Niacinamide pairs harmoniously with modern skincare actives, supporting lipid barrier strength, pore refinement, and calm tone.",
  },
];

registerLilyTool({
  name: "check_ingredient_compatibility",
  category: "catalog",
  declaration: {
    name: "check_ingredient_compatibility",
    description:
      "Checks whether two or more skincare active ingredients (e.g., retinol, peptides, vitamin C, glycolic acid, salicylic acid, niacinamide, ceramides) can be layered safely together or should be split between AM/PM or alternate nights.",
    parameters: {
      type: "OBJECT",
      properties: {
        ingredients: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "List of active skincare ingredients the shopper wants to combine.",
        },
      },
      required: ["ingredients"],
    },
  },
  handler: async (args) => {
    const list = Array.isArray(args.ingredients)
      ? args.ingredients.map((s) => String(s || "").trim()).filter(Boolean)
      : [];

    if (list.length < 2) {
      return {
        ingredients: list,
        findings: [],
        generalRule:
          "Provide at least two active ingredients to check compatibility. Always layer water-based serums before richer creams and finish morning routines with SPF 30+.",
      };
    }

    const findings = [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const ing1 = list[i];
        const ing2 = list[j];
        let matchedRule = null;

        for (const rule of INGREDIENT_INTERACTION_RULES) {
          if ((rule.a.test(ing1) && rule.b.test(ing2)) || (rule.a.test(ing2) && rule.b.test(ing1))) {
            matchedRule = rule;
            break;
          }
        }

        if (matchedRule) {
          findings.push({
            pair: [ing1, ing2],
            status: matchedRule.status,
            guidance: matchedRule.guidance,
          });
        } else {
          findings.push({
            pair: [ing1, ing2],
            status: "compatible",
            guidance:
              "No known conflict between " + ing1 + " and " + ing2 + ". Layer from lightest serum texture to richest cream and patch-test new formulas.",
          });
        }
      }
    }

    return {
      ingredients: list,
      findings,
      layeringOrderTip: "Cleanse -> Hydrating Mist/Essence -> Thin Water-Based Serums -> Peptide/Treatment Serums -> Ceramide Moisturizer -> AM Broad-Spectrum SPF.",
    };
  },
});
// [LILY_INGREDIENTS_END]

// [LILY_MEMBERSHIP_START]
// ============================================================================
// 3C. Founding 50 Membership, 14-Day Free Trial & Store Credit Advisor
// ============================================================================
const FOUNDING_50_TIERS = {
  essential_glow: {
    id: "essential_glow",
    name: "Essential Glow",
    monthlyPriceUsd: 20,
    freeTrialDays: 14,
    monthlyStoreCreditUsd: 20,
    monthlyCuratedBoxItems: 5,
    unlockRule: "1:1 store credits ($20/mo) and the 5-product monthly curated box unlock upon full monthly payment after the 14-day free trial.",
    bestFor: "Everyday skincare lovers building a clean daily cleanser, hydrator, and SPF ritual.",
  },
  luminary: {
    id: "luminary",
    name: "Luminary",
    monthlyPriceUsd: 40,
    freeTrialDays: 14,
    monthlyStoreCreditUsd: 40,
    monthlyCuratedBoxItems: 5,
    unlockRule: "1:1 store credits ($40/mo) and the 5-product monthly curated box unlock upon full monthly payment after the 14-day free trial.",
    bestFor: "Active serum enthusiasts layering targeted peptides, vitamin C, and barrier repair.",
  },
  radiance: {
    id: "radiance",
    name: "Radiance",
    monthlyPriceUsd: 100,
    freeTrialDays: 14,
    monthlyStoreCreditUsd: 100,
    monthlyCuratedBoxItems: 5,
    unlockRule: "1:1 store credits ($100/mo) and the 5-product monthly curated box unlock upon full monthly payment after the 14-day free trial.",
    bestFor: "VIP anti-aging & full-regimen collectors maximizing dollar-for-dollar store credits plus 5 full-value boutique selections each month.",
  },
};

registerLilyTool({
  name: "explain_founding_50_membership",
  category: "membership",
  declaration: {
    name: "explain_founding_50_membership",
    description:
      "Returns the official Founding 50 membership tiers (Essential Glow $20/mo, Luminary $40/mo, Radiance $100/mo), 14-day free trial rules, 1:1 store credit unlock policy, FREE10/VIPFREE10 rules, and promo stacking rules.",
    parameters: {
      type: "OBJECT",
      properties: {
        tierName: {
          type: "STRING",
          description: "Optional specific tier (Essential Glow, Luminary, Radiance) or promo code (FREE10, VIPFREE10).",
        },
      },
    },
  },
  handler: async (args) => {
    const query = String(args.tierName || "").toLowerCase().trim();
    let highlightedTier = null;
    if (query.includes("essential") || query.includes("20")) highlightedTier = FOUNDING_50_TIERS.essential_glow;
    if (query.includes("luminary") || query.includes("40")) highlightedTier = FOUNDING_50_TIERS.luminary;
    if (query.includes("radiance") || query.includes("100")) highlightedTier = FOUNDING_50_TIERS.radiance;

    return {
      programName: "Susan's Beauty Consulting — Founding 50 Membership",
      highlightedTier,
      allTiers: Object.values(FOUNDING_50_TIERS),
      trialAndUnlockPolicy:
        "All three Founding 50 tiers include a 14-day free trial. Your 1:1 dollar-for-dollar store credits and curated 5-product monthly box unlock automatically once full monthly payment clears.",
      free10PromoPolicy:
        "Private VIP invitation passes (strictly 10 strategic single-use passes issued personally by Susan Coke) are valid for one-time redemption only, are never publicly distributed, and exclude the 5-product monthly box and 1:1 store credit match.",
      stackingRule:
        "Store credits cannot be stacked with percentage-off promotional discount codes on the same order.",
    };
  },
});

registerLilyTool({
  name: "calculate_membership_value",
  category: "membership",
  declaration: {
    name: "calculate_membership_value",
    description:
      "Recommends the best Founding 50 membership tier based on a shopper's monthly skincare spending and shows their total monthly credit + curated box value.",
    parameters: {
      type: "OBJECT",
      properties: {
        estimatedMonthlySpendUsd: {
          type: "NUMBER",
          description: "How much the shopper typically spends on skincare per month in USD.",
        },
      },
      required: ["estimatedMonthlySpendUsd"],
    },
  },
  handler: async (args) => {
    const spend = Math.max(Number(args.estimatedMonthlySpendUsd) || 20, 0);
    let recommended = FOUNDING_50_TIERS.essential_glow;
    if (spend >= 80) {
      recommended = FOUNDING_50_TIERS.radiance;
    } else if (spend >= 35) {
      recommended = FOUNDING_50_TIERS.luminary;
    }

    return {
      estimatedMonthlySpendUsd: spend,
      recommendedTier: recommended,
      firstMonthSummary:
        "Start with a 14-day free trial. Upon full payment of $" +
        recommended.monthlyPriceUsd +
        ", you receive $" +
        recommended.monthlyStoreCreditUsd +
        " in 1:1 store credits plus your 5-product monthly curated boutique box.",
    };
  },
});
// [LILY_MEMBERSHIP_END]

// [LILY_ORDERS_CONSULT_START]
// ============================================================================
// 3D. Customer-Verified Order Tracking & 1-on-1 Consultation Booking
// ============================================================================
function resolveShopperOrderModel(context) {
  if (context && context.models && context.models.Order) {
    return context.models.Order;
  }
  try {
    const mongoose = require("mongoose");
    if (mongoose.models && mongoose.models.Order) {
      return mongoose.models.Order;
    }
    const names = Object.keys(mongoose.models || {});
    const found = names.find((n) => /order|purchase|checkout|sale/i.test(n));
    if (found) return mongoose.models[found];
  } catch (_) {}
  return null;
}

registerLilyTool({
  name: "lookup_customer_order",
  category: "orders",
  declaration: {
    name: "lookup_customer_order",
    description:
      "Looks up a shopper's US-warehouse order fulfillment and tracking status. For privacy, requires BOTH the order number AND the customer's checkout email address.",
    parameters: {
      type: "OBJECT",
      properties: {
        orderNumber: { type: "STRING", description: "Order number (e.g., SBC-1042 or #1042)." },
        customerEmail: { type: "STRING", description: "Email address used when placing the order." },
      },
      required: ["orderNumber", "customerEmail"],
    },
  },
  handler: async (args, context) => {
    const rawOrder = String(args.orderNumber || "").replace(/^#/, "").trim();
    const rawEmail = String(args.customerEmail || "").trim().toLowerCase();

    if (!rawOrder || !rawEmail || !rawEmail.includes("@")) {
      return {
        found: false,
        message:
          "To protect your privacy, please share both your order number and the email address used at checkout.",
      };
    }

    const OrderModel = resolveShopperOrderModel(context);
    if (!OrderModel) {
      return {
        found: false,
        message:
          "Our live order tracker is momentarily syncing—please email Susan.Coke@SusansBeautyConsulting.com with your order number for an instant tracking update.",
      };
    }

    const orderRx = new RegExp("^" + escapeLilyRegex(rawOrder) + "$", "i");
    const emailRx = new RegExp("^" + escapeLilyRegex(rawEmail) + "$", "i");
    const idClauses = [{ orderNumber: orderRx }, { orderId: orderRx }];
    if (/^[0-9a-fA-F]{24}$/.test(rawOrder)) idClauses.push({ _id: rawOrder });

    const doc = await OrderModel.findOne({
      $and: [
        { $or: idClauses },
        { $or: [{ customerEmail: emailRx }, { email: emailRx }] },
      ],
    })
      .select("_id orderNumber orderId paymentStatus status fulfillmentStatus trackingNumber carrier items createdAt")
      .lean();

    if (!doc) {
      return {
        found: false,
        message:
          "I could not find an order matching that order number and email address. Please double-check both or reach out to Susan.Coke@SusansBeautyConsulting.com.",
      };
    }

    const itemSummaries = Array.isArray(doc.items)
      ? doc.items.slice(0, 8).map((it) => (it.title || it.name || "Boutique Item") + " (x" + (it.quantity || 1) + ")")
      : [];

    return {
      found: true,
      orderNumber: doc.orderNumber || doc.orderId || rawOrder,
      paymentStatus: doc.paymentStatus || "paid",
      fulfillmentStatus: doc.fulfillmentStatus || doc.status || "processing",
      carrier: doc.carrier || "US Domestic Carrier",
      trackingNumber: doc.trackingNumber || null,
      items: itemSummaries,
      placedAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
    };
  },
});

registerLilyTool({
  name: "book_beauty_consultation",
  category: "orders",
  declaration: {
    name: "book_beauty_consultation",
    description:
      "Records a personalized 1-on-1 skincare consultation request with founder Susan Coke and saves it to the boutique consultation queue.",
    parameters: {
      type: "OBJECT",
      properties: {
        guestName: { type: "STRING", description: "Shopper's full or first name." },
        guestEmail: { type: "STRING", description: "Shopper's contact email." },
        skinGoals: { type: "STRING", description: "Primary skincare goals or concerns." },
        preferredWindow: { type: "STRING", description: "Preferred days/times (e.g., Weekday afternoons CST)." },
      },
      required: ["guestName", "guestEmail", "skinGoals"],
    },
  },
  handler: async (args) => {
    const guestName = String(args.guestName || "").trim();
    const guestEmail = String(args.guestEmail || "").trim();
    const skinGoals = String(args.skinGoals || "").trim();
    const preferredWindow = String(args.preferredWindow || "Flexible").trim();

    if (!guestName || !guestEmail || !guestEmail.includes("@")) {
      throw new Error("Please provide both your name and a valid email address to request a consultation.");
    }

    const dataDir = path.join(process.cwd(), "data");
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    const consultFile = path.join(dataDir, "consultation-requests.json");

    let existing = [];
    try {
      if (fs.existsSync(consultFile)) {
        existing = JSON.parse(fs.readFileSync(consultFile, "utf8")) || [];
      }
    } catch (_) {}

    const requestId = "consult_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
    existing.unshift({
      requestId,
      guestName,
      guestEmail,
      skinGoals,
      preferredWindow,
      status: "pending_susan_confirmation",
      createdAt: new Date().toISOString(),
    });

    fs.writeFileSync(consultFile, JSON.stringify(existing.slice(0, 200), null, 2), "utf8");

    return {
      booked: true,
      requestId,
      guestName,
      guestEmail,
      preferredWindow,
      message:
        "Your 1-on-1 beauty consultation request has been sent to Susan Coke! Expect a personal scheduling confirmation at " + guestEmail + " within 1 business day.",
    };
  },
});
// [LILY_ORDERS_CONSULT_END]

// [LILY_FAQ_BRIDGE_START]
// ============================================================================
// 3E. Shopper Question Telemetry Logger (Feeds Tina GEO Content Engine)
// ============================================================================
function recordShopperQuestionForGeo(rawQuestion, matchedTools) {
  try {
    const cleaned = String(rawQuestion || "")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
      .replace(/#?[A-Z0-9]{5,}/gi, "[id]")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length < 12 || cleaned.length > 260) return;

    const normKey = cleaned.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
    if (!normKey) return;

    const dataDir = path.join(process.cwd(), "data");
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    const faqLogFile = path.join(dataDir, "lily-customer-faqs.json");

    let entries = [];
    if (fs.existsSync(faqLogFile)) {
      try {
        entries = JSON.parse(fs.readFileSync(faqLogFile, "utf8")) || [];
      } catch (_) {
        entries = [];
      }
    }

    const nowIso = new Date().toISOString();
    const toolsUsed = Array.isArray(matchedTools) ? matchedTools.map((t) => t.tool) : [];
    const existing = entries.find((e) => e && e.normKey === normKey);

    if (existing) {
      existing.count = Number(existing.count || 1) + 1;
      existing.lastAskedAt = nowIso;
      if (toolsUsed.length > 0) existing.toolsUsed = toolsUsed;
    } else {
      entries.unshift({
        normKey,
        question: cleaned,
        count: 1,
        toolsUsed,
        geoPublished: false,
        firstAskedAt: nowIso,
        lastAskedAt: nowIso,
      });
    }

    entries.sort((a, b) => Number(b.count || 1) - Number(a.count || 1));
    fs.writeFileSync(faqLogFile, JSON.stringify(entries.slice(0, 250), null, 2), "utf8");
  } catch (_) {
    // Non-blocking telemetry: never interrupt shopper chat
  }
}
// [LILY_FAQ_BRIDGE_END]

// [LILY_SKIN_QUIZ_START]
// ============================================================================
// 3F. Two-Tier Skin Diagnostic: 3-Question Free Trial + Full Paid Blueprint
// ============================================================================
registerLilyTool({
  name: "score_skin_quiz_and_match_routine",
  category: "catalog",
  declaration: {
    name: "score_skin_quiz_and_match_routine",
    description:
      "Runs either (A) the 3-question Free Trial Preview Quiz (mode=free_trial_preview: skinType, sensitivityLevel, topGoals) OR (B) the in-depth Paid Member Full Beauty Blueprint Diagnostic (mode=full_paid_blueprint: adding undertone/Fitzpatrick, climate/UV exposure, current actives/medications, lifestyle/stress/sleep, texture preference, and monthly box goals) matched to live US-warehouse formulas.",
    parameters: {
      type: "OBJECT",
      properties: {
        mode: {
          type: "STRING",
          description: "free_trial_preview (3-question quick check for guests/trial) or full_paid_blueprint (in-depth diagnostic unlocked after full payment).",
        },
        isPaidMember: {
          type: "BOOLEAN",
          description: "True if the shopper has completed full membership payment (unlocks full_paid_blueprint).",
        },
        skinType: { type: "STRING", description: "dry, oily, combination, normal, or mature." },
        sensitivityLevel: { type: "STRING", description: "low, moderate, or high (rosacea/reactive prone)." },
        topGoals: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Primary skin goals (hydration, fine lines, dark spots, firmness, acne, barrier repair, redness).",
        },
        fitzpatrickOrUndertone: {
          type: "STRING",
          description: "[Full Paid Blueprint] Skin tone / Fitzpatrick I-VI or undertone (cool, warm, neutral, olive) for hyperpigmentation safety.",
        },
        climateAndUvExposure: {
          type: "STRING",
          description: "[Full Paid Blueprint] Local climate (humid, arid/dry, seasonal, cold) and daily sun/screen exposure.",
        },
        currentActivesAndRx: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "[Full Paid Blueprint] Current active ingredients or prescriptions in use (e.g., tretinoin, retinol, glycolic acid, vitamin C).",
        },
        lifestyleFactors: {
          type: "STRING",
          description: "[Full Paid Blueprint] Sleep quality, stress level, water intake, or indoor HVAC/outdoor habits.",
        },
        textureAndRoutineTime: {
          type: "STRING",
          description: "[Full Paid Blueprint] Preferred textures (lightweight gel, silky serum, rich balm) and AM/PM routine time (2-min minimal vs. 5-step ritual).",
        },
      },
      required: ["skinType", "topGoals"],
    },
  },
  handler: async (args, context) => {
    const requestedFull = String(args.mode || "").toLowerCase() === "full_paid_blueprint";
    const hasInDepthAnswers = Boolean(
      args.fitzpatrickOrUndertone ||
      args.climateAndUvExposure ||
      (Array.isArray(args.currentActivesAndRx) && args.currentActivesAndRx.length > 0) ||
      args.lifestyleFactors ||
      args.textureAndRoutineTime
    );
    const isFullBlueprint = Boolean(args.isPaidMember || (requestedFull && hasInDepthAnswers));

    const skinType = String(args.skinType || "combination").toLowerCase().trim();
    const sensitivity = String(args.sensitivityLevel || "moderate").toLowerCase().trim();
    const goals = Array.isArray(args.topGoals)
      ? args.topGoals.map((g) => String(g || "").trim()).filter(Boolean)
      : ["hydration"];

    const Product = resolveStorefrontProductModel(context);
    let matchedProducts = [];

    if (Product) {
      const base = buildStorefrontUsInStockFilter();
      const goalPattern = goals.map(escapeLilyRegex).join("|") || "hydrat|peptide|barrier";
      const rx = new RegExp(goalPattern, "i");
      const limitCount = isFullBlueprint ? 6 : 3;
      const docs = await Product.find({
        $and: [...base.$and, { $or: [{ title: rx }, { category: rx }, { description: rx }, { keyIngredients: rx }] }],
      })
        .select(SHOPPER_SAFE_PRODUCT_FIELDS)
        .limit(limitCount)
        .lean();
      matchedProducts = docs.map(formatShopperProductCard);
    }

    const recommendedTier =
      goals.length >= 3 || skinType === "mature"
        ? "Radiance ($100/mo)"
        : goals.length === 2
          ? "Luminary ($40/mo)"
          : "Essential Glow ($20/mo)";

    if (!isFullBlueprint) {
      return {
        diagnosticTier: "free_trial_preview_3_question",
        profileSummary: { skinType, sensitivityLevel: sensitivity, topGoals: goals },
        starterGuidance:
          sensitivity === "high"
            ? "Start with a gentle pH-balanced cleanser, ceramide-peptide barrier serum, and mineral SPF 30+."
            : "Start with an antioxidant Vitamin C + SPF 30+ daytime shield and a targeted evening repair serum.",
        matchedUsProducts: matchedProducts,
        recommendedMembership: {
          tier: recommendedTier,
          trialAndFullQuizUnlock:
            "Start with a 14-day free trial! Once full payment clears, you unlock our full in-depth Multi-Factor Beauty Blueprint Diagnostic, 1:1 dollar-for-dollar store credits, and your curated 5-product monthly box.",
        },
      };
    }

    const currentActives = Array.isArray(args.currentActivesAndRx) ? args.currentActivesAndRx : [];
    const climate = String(args.climateAndUvExposure || "Seasonal / Moderate UV").trim();
    const undertone = String(args.fitzpatrickOrUndertone || "Not specified").trim();
    const lifestyle = String(args.lifestyleFactors || "Standard daily routine").trim();
    const texturePref = String(args.textureAndRoutineTime || "Balanced 4-step AM/PM ritual").trim();

    return {
      diagnosticTier: "full_paid_beauty_blueprint",
      inDepthProfile: {
        skinType,
        sensitivityLevel: sensitivity,
        topGoals: goals,
        fitzpatrickOrUndertone: undertone,
        climateAndUvExposure: climate,
        currentActivesAndRx: currentActives,
        lifestyleFactors: lifestyle,
        textureAndRoutineTime: texturePref,
      },
      clinicalProtocol: {
        morningRitual:
          "1. Gentle Amino/Cream Cleanse -> 2. Antioxidant Serum (Vitamin C or Niacinamide tailored to " +
          undertone +
          ") -> 3. Barrier Moisturizer calibrated for " +
          climate +
          " -> 4. Broad-Spectrum SPF 30+.",
        eveningRitual:
          currentActives.some((a) => /retinol|tretinoin|retinoid/i.test(a))
            ? "Buffer your existing retinoid with hyaluronic acid + ceramides on treatment nights; reserve peptides and deep lipid recovery for off-nights."
            : "Introduce targeted peptides or gentle retinol 2–3 nights/week, alternating with barrier-repair ceramides.",
        weeklyTreatment:
          sensitivity === "high"
            ? "Once-weekly soothing oat/panthenol barrier mask (skip harsh physical scrubs or high-% AHA peels)."
            : "Once-weekly gentle enzymatic or lactic acid resurfacing followed by overnight peptide recovery.",
      },
      matchedUsProducts: matchedProducts,
      monthlyBoxCurationReady: true,
    };
  },
});
// [LILY_SKIN_QUIZ_END]

// [LILY_CHECKOUT_CREDITS_START]
// ============================================================================
// 3G. Checkout, Store Credit & Promo Non-Stacking Calculator
// ============================================================================
registerLilyTool({
  name: "preview_checkout_credits_and_promos",
  category: "membership",
  declaration: {
    name: "preview_checkout_credits_and_promos",
    description:
      "Calculates a shopper's boutique cart estimate while enforcing store-credit non-stacking with percentage-off promo codes, post-payment credit unlock rules after the 14-day free trial, and FREE10/VIPFREE10 rules.",
    parameters: {
      type: "OBJECT",
      properties: {
        cartSubtotalUsd: {
          type: "NUMBER",
          description: "Boutique cart subtotal in USD before credits or promo codes.",
        },
        availableStoreCreditUsd: {
          type: "NUMBER",
          description: "Shopper's unlocked 1:1 store credit balance in USD (0 if still in 14-day trial).",
        },
        isInFreeTrial: {
          type: "BOOLEAN",
          description: "True if shopper is still in their 14-day free trial before full payment.",
        },
        promoCode: {
          type: "STRING",
          description: "Optional promo code entered by shopper (e.g., FREE10, VIPFREE10, or a %-off code).",
        },
        promoPercentOff: {
          type: "NUMBER",
          description: "Optional percentage discount (e.g., 15 for 15% off) if using a %-off promo code.",
        },
      },
      required: ["cartSubtotalUsd"],
    },
  },
  handler: async (args) => {
    const subtotal = Math.max(Number(args.cartSubtotalUsd) || 0, 0);
    const inTrial = Boolean(args.isInFreeTrial);
    const rawCredits = inTrial ? 0 : Math.max(Number(args.availableStoreCreditUsd) || 0, 0);
    const code = String(args.promoCode || "").trim().toUpperCase();
    const isVipPass = /^(FREE10|VIPFREE10|VIP)/i.test(code);
    const pctOff = isVipPass ? 0 : Math.min(Math.max(Number(args.promoPercentOff) || 0, 0), 80);

    const notes = [];
    if (inTrial) {
      notes.push(
        "You are currently in your 14-day free trial—your 1:1 dollar-for-dollar store credits and 5-product monthly box unlock automatically once full monthly payment clears."
      );
    }
    if (isVipPass) {
      notes.push(
        "Private VIP trial passes are single-use personal invitations (valid for 1 redemption only, non-shareable) and exclude the 5-product monthly box and 1:1 store credit match."
      );
    }

    // Non-stacking rule: store credits never stack with percentage-off promo codes
    let appliedPromoDiscountUsd = 0;
    let appliedStoreCreditUsd = 0;
    let chosenOption = "standard";

    if (pctOff > 0 && rawCredits > 0) {
      const promoSavings = Number(((subtotal * pctOff) / 100).toFixed(2));
      const creditSavings = Number(Math.min(subtotal, rawCredits).toFixed(2));
      notes.push(
        "Boutique Policy: Store credits cannot be stacked with percentage-off promo codes on the same order—we automatically apply whichever saves you more!"
      );
      if (creditSavings >= promoSavings) {
        appliedStoreCreditUsd = creditSavings;
        chosenOption = "store_credits_applied";
      } else {
        appliedPromoDiscountUsd = promoSavings;
        chosenOption = "percentage_promo_applied";
      }
    } else if (pctOff > 0) {
      appliedPromoDiscountUsd = Number(((subtotal * pctOff) / 100).toFixed(2));
      chosenOption = "percentage_promo_applied";
    } else if (rawCredits > 0) {
      appliedStoreCreditUsd = Number(Math.min(subtotal, rawCredits).toFixed(2));
      chosenOption = "store_credits_applied";
    }

    const estimatedDueUsd = Number(
      Math.max(subtotal - appliedPromoDiscountUsd - appliedStoreCreditUsd, 0).toFixed(2)
    );

    return {
      cartSubtotalUsd: Number(subtotal.toFixed(2)),
      chosenOption,
      appliedPromoCode: code || null,
      appliedPromoDiscountUsd,
      appliedStoreCreditUsd,
      estimatedDueUsd,
      shipping: "Fast US-Warehouse Domestic Shipping",
      notes,
    };
  },
});
// [LILY_CHECKOUT_CREDITS_END]

// [LILY_TOOLS_HOOK]

// ============================================================================
// 3. Gemini Client & Low-Latency Fallback Execution
// ============================================================================
let cachedLilyAi = null;

function getLilyGenAIClient() {
  if (cachedLilyAi) return cachedLilyAi;
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY environment variable.");
  }
  cachedLilyAi = new GoogleGenAI({ apiKey });
  return cachedLilyAi;
}

async function generateLilyWithFallback(ai, contents, config) {
  let lastError = null;
  for (const modelName of LILY_MODEL_CASCADE) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents,
        config: {
          ...config,
          thinkingConfig: { thinkingLevel: "minimal" },
        },
      });
      return { response, modelUsed: modelName };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("All Gemini models in Lily cascade failed.");
}

// ============================================================================
// 4. Main Lily Storefront Concierge Loop
// ============================================================================
async function runLilyConciergeAgent({
  message,
  history = [],
  imageBase64 = null,
  imageMimeType = "image/jpeg",
  context = {},
}) {
  const startTime = Date.now();
  const ai = getLilyGenAIClient();
  const scopedTools = selectLilyScopedTools(message);
  const functionDeclarations = scopedTools.map((t) => t.declaration);
  const toolCallsExecuted = [];

  const recentHistory = Array.isArray(history) ? history.slice(-6) : [];
  const contents = [
    ...recentHistory.map((h) => ({
      role: h.role === "model" ? "model" : "user",
      parts: [{ text: String(h.text || h.content || "") }],
    })),
    {
      role: "user",
      parts: imageBase64
        ? [
            { text: String(message || "Please analyze my skin photo and recommend a gentle US-warehouse routine.") },
            { inlineData: { mimeType: String(imageMimeType || "image/jpeg"), data: String(imageBase64) } },
          ]
        : [{ text: String(message || "") }],
    },
  ];

  const baseConfig = {
    systemInstruction: LILY_SYSTEM_INSTRUCTION,
    temperature: 0.45,
  };
  if (functionDeclarations.length > 0) {
    baseConfig.tools = [{ functionDeclarations }];
  }

  let modelUsed = LILY_MODEL_CASCADE[0];
  let finalReply = "";
  const MAX_TURNS = 4;

  for (let step = 0; step < MAX_TURNS; step++) {
    const { response, modelUsed: used } = await generateLilyWithFallback(ai, contents, baseConfig);
    modelUsed = used;

    const candidate = response && response.candidates && response.candidates[0];
    const parts = (candidate && candidate.content && candidate.content.parts) || [];
    const functionCalls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);

    if (functionCalls.length === 0) {
      finalReply =
        response.text ||
        parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("\n").trim();
      break;
    }

    contents.push({ role: "model", parts });

    const functionResponseParts = await Promise.all(
      functionCalls.map(async (fc) => {
        const tool = lilyToolRegistry.get(fc.name);
        const args = fc.args || {};

        if (!tool) {
          return {
            functionResponse: {
              name: fc.name,
              response: { error: "Unknown concierge tool: " + fc.name },
            },
          };
        }

        try {
          const result = await tool.handler(args, {
            ...context,
            ai,
            getLilyCache,
            setLilyCache,
          });
          toolCallsExecuted.push({ tool: fc.name, ok: true });
          return {
            functionResponse: {
              name: fc.name,
              response: result && typeof result === "object" ? result : { result },
            },
          };
        } catch (err) {
          const errMsg = err && err.message ? err.message : String(err);
          toolCallsExecuted.push({ tool: fc.name, ok: false, error: errMsg });
          return {
            functionResponse: {
              name: fc.name,
              response: { error: errMsg },
            },
          };
        }
      })
    );

    contents.push({ role: "user", parts: functionResponseParts });
  }

  recordShopperQuestionForGeo(message, toolCallsExecuted);
  const latencyMs = Date.now() - startTime;

  return {
    reply: finalReply || "I would love to help you find the right skincare ritual—what are your top skin goals today?",
    modelUsed,
    latencyMs,
    toolCallsExecuted,
  };
}

module.exports = { LILY_MODEL_CASCADE, lilyToolRegistry, registerLilyTool, getLilyCache, setLilyCache, runLilyConciergeAgent };
