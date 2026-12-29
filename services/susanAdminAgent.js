/**
 * services/susanAdminAgent.js
 * Tina — Internal Admin Operations Co-Pilot for Susan's Beauty Consulting
 */

const fs = require('fs');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

const MODEL_CASCADE = [
  process.env.GEMINI_MODEL || 'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.8-pro',
].filter((m, i, arr) => Boolean(m) && arr.indexOf(m) === i);

const TINA_SYSTEM_INSTRUCTION = [
  "You are Tina, the internal Admin Operations Co-Pilot for Susan's Beauty Consulting (susansbeautyconsulting.com), built for founder Susan Coke and developer Max Ruehlen.",
  "Keep answers concise, operational, and data-backed.",
  "Business invariants:",
  "1. Catalog enforcement: US-warehouse skincare & beauty products only (originCountryCode: 'US').",
  "2. Boutique pricing: 2x retail price marked down from 6.5x MSRP.",
  "3. Membership tiers: Radiance ($119/mo), Luminary ($49/mo), Essential Glow ($19/mo), all with a 14-day free trial where 1:1 store credits and the monthly box unlock only after full payment. Private VIP passes (10 strategic single-use codes handed out personally by Susan, maxUses=1, non-public) exclude the box and 1:1 credit match. Store credits never stack with percentage-off promo codes.",
  "4. Guardrails: Never execute Stripe payouts, refunds, order cancellations, live bulk catalog price changes, or outbound IONOS emails without explicit admin confirmation.",
].join("\n");

// ============================================================================
// 1. In-Memory TTL Cache & Async Studio Job Store
// ============================================================================
const ttlCache = new Map();

function getCache(key) {
  const entry = ttlCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    ttlCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCache(key, value, ttlMs = 60000) {
  ttlCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

function clearCachePrefix(prefix) {
  for (const key of ttlCache.keys()) {
    if (key.startsWith(prefix)) ttlCache.delete(key);
  }
}

const asyncJobs = new Map();

function createAsyncJob(type, meta = {}) {
  const id = "job_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
  const job = {
    id,
    type,
    status: "queued",
    progress: 5,
    meta,
    result: null,
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  asyncJobs.set(id, job);
  return job;
}

function updateAsyncJob(id, patch) {
  const existing = asyncJobs.get(id);
  if (!existing) return null;
  const updated = { ...existing, ...patch, updatedAt: new Date().toISOString() };
  asyncJobs.set(id, updated);
  return updated;
}

function getAsyncJob(id) {
  return asyncJobs.get(id) || null;
}

// ============================================================================
// 2. Tool Registry, Intent-Scoped Router & Confirmation Guardrails
// ============================================================================
const toolRegistry = new Map();

function registerTool(spec) {
  if (!spec || !spec.name || !spec.declaration || typeof spec.handler !== "function") {
    throw new Error("Invalid Tina tool spec: " + (spec && spec.name));
  }
  toolRegistry.set(spec.name, {
    name: spec.name,
    category: spec.category || "general",
    requiresConfirmation: Boolean(spec.requiresConfirmation),
    declaration: spec.declaration,
    handler: spec.handler,
  });
}

// [TINA_ROUTER_GUARDS_START]
const GUARDED_TOOL_NAMES = new Set([
  'initiate_stripe_payout',
  'refund_stripe_order',
  'cancel_order_and_sync',
  'bulk_update_us_pricing',
  'send_ionos_reply',
  'queue_cold_outreach',
]);

function buildActionFingerprint(toolName, args) {
  const safeArgs = args && typeof args === "object" ? args : {};
  const sortedKeys = Object.keys(safeArgs).filter((k) => k !== "confirmed").sort();
  const canonical = {};
  for (const k of sortedKeys) {
    canonical[k] = safeArgs[k];
  }
  return toolName + ":" + JSON.stringify(canonical);
}

function summarizeGuardedAction(toolName, args) {
  const a = args && typeof args === "object" ? args : {};
  switch (toolName) {
    case 'initiate_stripe_payout':
      return "Initiate Stripe payout of " + (a.amount ? "$" + Number(a.amount).toFixed(2) : "available balance") + " to connected bank account";
    case 'refund_stripe_order':
      return "Issue Stripe refund for order " + (a.orderId || a.orderNumber || "unspecified") + (a.amount ? " ($" + Number(a.amount).toFixed(2) + ")" : " (full amount)");
    case 'cancel_order_and_sync':
      return "Cancel order " + (a.orderId || a.orderNumber || "unspecified") + " and sync inventory/refund status";
    case 'bulk_update_us_pricing':
      return "Apply 2x retail / 6.5x MSRP pricing updates across " + (a.dryRun === false ? "live US-warehouse catalog" : "selected US products");
    case 'send_ionos_reply':
      return "Send IONOS email to " + (a.to || "recipient") + " with subject " + JSON.stringify(a.subject || "(no subject)");
    case 'queue_cold_outreach':
      return (a.sendImmediately ? "Send" : "Queue") + " cold outreach batch (" + (Array.isArray(a.recipients) ? a.recipients.length : 0) + " recipient(s))";
    default:
      return "Execute protected admin action: " + toolName;
  }
}

function checkGuardrailAuthorization(toolSpec, args, confirmedSet) {
  const needsConfirm = Boolean(
    (toolSpec && toolSpec.requiresConfirmation) || GUARDED_TOOL_NAMES.has(toolSpec && toolSpec.name)
  );
  if (!needsConfirm) {
    return { allowed: true };
  }
  const fingerprint = buildActionFingerprint(toolSpec.name, args);
  const explicitlyConfirmed =
    (args && args.confirmed === true) ||
    (confirmedSet && (confirmedSet.has(fingerprint) || confirmedSet.has(toolSpec.name)));

  if (explicitlyConfirmed) {
    return { allowed: true, fingerprint };
  }

  return {
    allowed: false,
    pendingItem: {
      tool: toolSpec.name,
      fingerprint,
      summary: summarizeGuardedAction(toolSpec.name, args),
      args,
    },
  };
}
// [TINA_ROUTER_GUARDS_END]

const TINA_CATEGORY_KEYWORDS = {
  inventory: ['inventory', 'stock', 'catalog', 'product', 'us', 'warehouse', 'price', 'pricing', '2x', '6.5x', 'msrp', 'sku', 'cj', 'sync', 'audit', 'promo', 'code', 'vip', 'founding'],
  finance: ['stripe', 'balance', 'payout', 'refund', 'order', 'revenue', 'sales', 'cancel', 'cj balance', 'wallet', 'freight'],
  inbox: ['inbox', 'email', 'ionos', 'reply', 'message', 'outreach', 'cold', 'blueprint', 'customer', 'unread', 'draft'],
  geo: ['geo', 'seo', 'article', 'wiki', 'llms.txt', 'json-ld', 'schema', 'faq', 'lily', 'customer question'],
  studio: ['video', 'ad', 'graphic', 'image', 'jingle', 'song', 'music', 'voiceover', 'tts', 'audio', 'job', 'studio', 'reel', 'tiktok', 'commercial'],
};

function selectScopedTools(message) {
  const all = Array.from(toolRegistry.values());
  if (all.length === 0) return [];
  const lower = String(message || "").toLowerCase();
  const matched = new Set();
  for (const [cat, kws] of Object.entries(TINA_CATEGORY_KEYWORDS)) {
    if (kws.some((kw) => lower.includes(kw))) {
      matched.add(cat);
    }
  }
  if (matched.size === 0) {
    return all.slice(0, 8);
  }
  const scoped = all.filter((t) => matched.has(t.category));
  return (scoped.length > 0 ? scoped : all).slice(0, 8);
}

// [TINA_INVENTORY_READ_START]
// ============================================================================
// 3A. US-Warehouse Inventory Read & 2x Retail / 6.5x MSRP Pricing Audit
// ============================================================================
function resolveAdminProductModel(context) {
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
  throw new Error("Product Mongoose model not found. Pass { models: { Product } } in runTinaAdminAgent.");
}

function escapeAdminRegex(str) {
  const specials = "\\^$.*+?()[]{}|";
  let out = "";
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    out += specials.indexOf(s[i]) !== -1 ? "\\" + s[i] : s[i];
  }
  return out;
}

function buildAdminUsWarehouseFilter(_includeOutOfStock) {
  return {
    $or: [
      { originCountryCode: "US" },
      { countryCode: "US" },
      { warehouseCountry: "US" },
      { isUsWarehouse: true },
    ],
  };
}

const ADMIN_PRODUCT_LEAN_FIELDS = [
  "_id", "sku", "cjSku", "cjPid", "pid", "title", "name", "category", "ritualStep",
  "originCountryCode", "warehouseCountry", "wholesalePriceUsd", "wholesalePrice",
  "costPrice", "price", "retailPrice", "msrp", "compareAtPrice",
  "stock", "inventory", "quantity", "lastSyncedAt", "updatedAt"
].join(" ");

function analyzeProductPricingRow(doc) {
  const cost = Number(doc.wholesalePriceUsd ?? doc.wholesalePrice ?? doc.costPrice ?? 0);
  const retail = Number(doc.retailPrice ?? doc.price ?? 0);
  const msrp = Number(doc.msrp ?? doc.compareAtPrice ?? 0);
  const expectedRetail = cost > 0 ? Number((cost * 2).toFixed(2)) : retail;
  const expectedMsrp = cost > 0 ? Number((cost * 6.5).toFixed(2)) : msrp;
  const retailDrift = cost > 0 ? Math.abs(retail - expectedRetail) > 0.05 : false;
  const msrpDrift = cost > 0 && msrp > 0 ? Math.abs(msrp - expectedMsrp) > 0.05 : false;
  const stockCount = Number(doc.stock ?? doc.inventory ?? doc.quantity ?? 1);

  return {
    id: String(doc._id),
    sku: doc.cjSku || doc.sku || doc.cjPid || doc.pid || String(doc._id).slice(-6),
    title: doc.title || doc.name || "Untitled US Product",
    category: doc.ritualStep || doc.category || "Skincare",
    originCountryCode: doc.originCountryCode || doc.warehouseCountry || "US",
    stock: stockCount,
    wholesaleCostUsd: Number(cost.toFixed(2)),
    currentRetailUsd: Number(retail.toFixed(2)),
    expected2xRetailUsd: expectedRetail,
    currentMsrpUsd: Number(msrp.toFixed(2)),
    expected6_5xMsrpUsd: expectedMsrp,
    pricingAligned: !retailDrift && !msrpDrift,
    retailDrift,
    msrpDrift,
  };
}

registerTool({
  name: "search_us_warehouse_inventory",
  category: "inventory",
  requiresConfirmation: false,
  declaration: {
    name: "search_us_warehouse_inventory",
    description:
      "Searches US-warehouse skincare & beauty inventory in MongoDB by keyword, SKU, category, or low-stock threshold, returning wholesale cost, 2x retail price, and 6.5x MSRP.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Optional keyword, product title, or SKU to search." },
        category: { type: "STRING", description: "Optional ritualStep or category filter." },
        lowStockThreshold: { type: "NUMBER", description: "Optional max stock level." },
        includeOutOfStock: { type: "BOOLEAN", description: "Include 0-stock US items if true." },
        limit: { type: "NUMBER", description: "Max items to return (1 to 25, defaults to 15)." },
      },
    },
  },
  handler: async (args, context) => {
    const cap = Math.min(Math.max(Number(args.limit) || 15, 1), 25);
    const includeOos = Boolean(args.includeOutOfStock);
    const cacheKey = "tina:inv:search:" + JSON.stringify({
      q: args.query || "", c: args.category || "", ls: args.lowStockThreshold ?? null, oos: includeOos, cap,
    });

    if (context && typeof context.getCache === "function") {
      const cached = context.getCache(cacheKey);
      if (cached) return { ...cached, fromCache: true };
    }

    const Product = resolveAdminProductModel(context);
    const clauses = [buildAdminUsWarehouseFilter(includeOos)];

    if (args.query && String(args.query).trim()) {
      const rx = new RegExp(escapeAdminRegex(String(args.query).trim()), "i");
      clauses.push({
        $or: [{ title: rx }, { name: rx }, { sku: rx }, { cjSku: rx }, { cjPid: rx }, { ritualStep: rx }],
      });
    }

    if (args.category && String(args.category).trim()) {
      const catRx = new RegExp(escapeAdminRegex(String(args.category).trim()), "i");
      clauses.push({ $or: [{ ritualStep: catRx }, { category: catRx }, { tags: catRx }] });
    }

    if (typeof args.lowStockThreshold === "number" && !Number.isNaN(args.lowStockThreshold)) {
      clauses.push({
        $or: [
          { stock: { $lte: args.lowStockThreshold } },
          { inventory: { $lte: args.lowStockThreshold } },
          { quantity: { $lte: args.lowStockThreshold } },
        ],
      });
    }

    const docs = await Product.find({ $and: clauses })
      .select(ADMIN_PRODUCT_LEAN_FIELDS)
      .sort({ lastSyncedAt: -1, updatedAt: -1 })
      .limit(cap)
      .lean();

    const items = docs.map(analyzeProductPricingRow);
    const payload = { returned: items.length, items };

    if (context && typeof context.setCache === "function") {
      context.setCache(cacheKey, payload, 45000);
    }

    return { ...payload, fromCache: false };
  },
});

registerTool({
  name: "audit_us_boutique_pricing",
  category: "inventory",
  requiresConfirmation: false,
  declaration: {
    name: "audit_us_boutique_pricing",
    description:
      "Audits the US-warehouse catalog to verify every product enforces the boutique 2x wholesale retail price and 6.5x wholesale crossed-out MSRP formula, flagging any drifted SKUs or non-US items.",
    parameters: {
      type: "OBJECT",
      properties: {
        maxSamples: { type: "NUMBER", description: "Max drifted SKUs to include in detail (defaults to 15)." },
      },
    },
  },
  handler: async (args, context) => {
    const Product = resolveAdminProductModel(context);
    const sampleCap = Math.min(Math.max(Number(args.maxSamples) || 15, 1), 40);
    const usFilter = buildAdminUsWarehouseFilter(true);

    const [usDocs, totalUsCount, nonUsCount] = await Promise.all([
      Product.find(usFilter).select(ADMIN_PRODUCT_LEAN_FIELDS).limit(500).lean(),
      Product.countDocuments(usFilter),
      Product.countDocuments({ $nor: usFilter.$or }),
    ]);

    let alignedCount = 0;
    const driftedSkus = [];

    for (const doc of usDocs) {
      const row = analyzeProductPricingRow(doc);
      if (row.pricingAligned) {
        alignedCount += 1;
      } else if (driftedSkus.length < sampleCap) {
        driftedSkus.push(row);
      }
    }

    return {
      totalUsProductsInCatalog: totalUsCount,
      scannedSampleCount: usDocs.length,
      nonUsProductsDetected: nonUsCount,
      alignedWith2xAnd6_5xCount: alignedCount,
      driftedCount: usDocs.length - alignedCount,
      driftedSamples: driftedSkus,
    };
  },
});
// [TINA_INVENTORY_READ_END]

// [TINA_INVENTORY_WRITE_START]
// ============================================================================
// 3B. Guarded US-Warehouse Pricing Sync (2x Retail / 6.5x MSRP) & Upsert
// ============================================================================
registerTool({
  name: "bulk_update_us_pricing",
  category: "inventory",
  requiresConfirmation: true,
  declaration: {
    name: "bulk_update_us_pricing",
    description:
      "Recalculates and updates US-warehouse skincare & beauty products to enforce the boutique 2x wholesale retail price and 6.5x wholesale crossed-out MSRP formula. Requires explicit admin confirmation.",
    parameters: {
      type: "OBJECT",
      properties: {
        skuFilter: { type: "STRING", description: "Optional SKU or keyword filter." },
        dryRun: { type: "BOOLEAN", description: "If true, previews proposed 2x/6.5x price changes without writing." },
        confirmed: { type: "BOOLEAN", description: "Must be true after admin approval to write price changes." },
      },
    },
  },
  handler: async (args, context) => {
    const Product = resolveAdminProductModel(context);
    const clauses = [buildAdminUsWarehouseFilter(true)];

    if (args.skuFilter && String(args.skuFilter).trim()) {
      const rx = new RegExp(escapeAdminRegex(String(args.skuFilter).trim()), "i");
      clauses.push({
        $or: [{ sku: rx }, { cjSku: rx }, { cjPid: rx }, { title: rx }, { name: rx }],
      });
    }

    const docs = await Product.find({ $and: clauses }).select(ADMIN_PRODUCT_LEAN_FIELDS).limit(500).lean();
    const bulkOps = [];
    const previewChanges = [];

    for (const doc of docs) {
      const cost = Number(doc.wholesalePriceUsd ?? doc.wholesalePrice ?? doc.costPrice ?? 0);
      if (cost <= 0) continue;

      const newRetail = Number((cost * 2).toFixed(2));
      const newMsrp = Number((cost * 6.5).toFixed(2));
      const curRetail = Number(doc.retailPrice ?? doc.price ?? 0);
      const curMsrp = Number(doc.msrp ?? doc.compareAtPrice ?? 0);

      if (Math.abs(curRetail - newRetail) > 0.01 || Math.abs(curMsrp - newMsrp) > 0.01) {
        if (previewChanges.length < 20) {
          previewChanges.push({
            id: String(doc._id),
            sku: doc.cjSku || doc.sku || String(doc._id).slice(-6),
            title: doc.title || doc.name || "US Product",
            wholesaleCostUsd: cost,
            oldRetailUsd: curRetail,
            newRetailUsd: newRetail,
            oldMsrpUsd: curMsrp,
            newMsrpUsd: newMsrp,
          });
        }
        bulkOps.push({
          updateOne: {
            filter: { _id: doc._id },
            update: {
              $set: {
                price: newRetail,
                retailPrice: newRetail,
                markupMultiplier: 2.0,
                msrp: newMsrp,
                compareAtPrice: newMsrp,
                updatedAt: new Date(),
              },
            },
          },
        });
      }
    }

    const isDryRun = Boolean(args.dryRun);
    if (!isDryRun && bulkOps.length > 0) {
      await Product.bulkWrite(bulkOps);
      if (context && typeof context.clearCachePrefix === "function") {
        context.clearCachePrefix("tina:inv:");
      }
    }

    return {
      dryRun: isDryRun,
      scannedCount: docs.length,
      updatedCount: isDryRun ? 0 : bulkOps.length,
      pendingChangesCount: bulkOps.length,
      sampleChanges: previewChanges,
    };
  },
});

registerTool({
  name: "upsert_us_boutique_product",
  category: "inventory",
  requiresConfirmation: false,
  declaration: {
    name: "upsert_us_boutique_product",
    description:
      "Creates or updates a single US-warehouse skincare or beauty product in MongoDB, automatically computing the 2x retail price and 6.5x crossed-out MSRP from wholesaleCostUsd.",
    parameters: {
      type: "OBJECT",
      properties: {
        sku: { type: "STRING", description: "Unique SKU or CJ product code." },
        title: { type: "STRING", description: "Product display title." },
        category: { type: "STRING", description: "Skincare category." },
        wholesaleCostUsd: { type: "NUMBER", description: "US-warehouse wholesale cost in USD." },
        stock: { type: "NUMBER", description: "Available US warehouse unit count." },
        description: { type: "STRING", description: "Short boutique product description." },
        keyIngredients: { type: "ARRAY", items: { type: "STRING" }, description: "Key ingredients." },
        imageUrl: { type: "STRING", description: "Optional product image URL." },
      },
      required: ["sku", "title", "wholesaleCostUsd"],
    },
  },
  handler: async (args, context) => {
    const Product = resolveAdminProductModel(context);
    const cost = Number(args.wholesaleCostUsd);
    if (Number.isNaN(cost) || cost <= 0) {
      throw new Error("wholesaleCostUsd must be greater than 0.");
    }

    const retailPrice = Number((cost * 2).toFixed(2));
    const msrp = Number((cost * 6.5).toFixed(2));
    const cleanSku = String(args.sku).trim();

    const updateFields = {
      cjSku: cleanSku,
      sku: cleanSku,
      title: String(args.title).trim(),
      ritualStep: args.category ? String(args.category).trim() : "Step 3: Serum & Essence",
      wholesalePriceUsd: cost,
      markupMultiplier: 2.0,
      price: retailPrice,
      msrp,
      originCountryCode: "US",
      lastSyncedAt: new Date(),
    };

    if (typeof args.stock === "number" && !Number.isNaN(args.stock)) {
      updateFields.stock = Math.max(0, Math.floor(args.stock));
    }
    if (args.description) updateFields.description = String(args.description).trim();
    if (Array.isArray(args.keyIngredients)) updateFields.keyActives = args.keyIngredients;
    if (args.imageUrl) {
      updateFields.imageUrl = String(args.imageUrl).trim();
    }

    const doc = await Product.findOneAndUpdate(
      { $or: [{ cjSku: cleanSku }, { sku: cleanSku }] },
      { $set: updateFields },
      { upsert: true, returnDocument: "after" }
    ).lean();

    if (context && typeof context.clearCachePrefix === "function") {
      context.clearCachePrefix("tina:inv:");
    }

    return {
      saved: true,
      id: String(doc._id),
      sku: cleanSku,
      title: updateFields.title,
      wholesaleCostUsd: cost,
      retailPriceUsd: retailPrice,
      msrpUsd: msrp,
      originCountryCode: "US",
    };
  },
});
// [TINA_INVENTORY_WRITE_END]

// [TINA_STRIPE_CJ_START]
// ============================================================================
// 3C. Stripe & CJ Dropshipping Financial, Order & Guarded Payout/Refund Tools
// ============================================================================
function resolveAdminOrderModel(context) {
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

function getStripeSdkClient() {
  const secret = process.env.STRIPE_SECRET_KEY || process.env.STRIPE_API_KEY;
  if (!secret) return null;
  try {
    const Stripe = require("stripe");
    return new Stripe(secret);
  } catch (_) {
    return null;
  }
}

async function fetchCjMerchantBalanceCached(context) {
  const cacheKey = "tina:cj:merchant_balance";
  if (context && typeof context.getCache === "function") {
    const cached = context.getCache(cacheKey);
    if (cached) return { ...cached, fromCache: true };
  }

  const cjToken = process.env.CJ_ACCESS_TOKEN || process.env.CJ_API_KEY;
  if (!cjToken) {
    return { configured: false, note: "CJ_ACCESS_TOKEN not configured in environment." };
  }

  try {
    const resp = await fetch("https://developers.cjdropshipping.com/api2.0/v1/shopping/pay/getBalance", {
      method: "GET",
      headers: { "CJ-Access-Token": cjToken },
    });
    if (!resp.ok) {
      return { configured: true, available: false, status: resp.status };
    }
    const data = await resp.json();
    const d = (data && data.data) || {};
    const summary = {
      configured: true,
      available: true,
      walletBalanceUsd: Number(d.amount ?? d.balance ?? 0),
      frozenAmountUsd: Number(d.freezeAmount ?? 0),
    };
    if (context && typeof context.setCache === "function") {
      context.setCache(cacheKey, summary, 60000);
    }
    return { ...summary, fromCache: false };
  } catch (err) {
    return {
      configured: true,
      available: false,
      error: err && err.message ? err.message : String(err),
    };
  }
}

registerTool({
  name: "get_stripe_and_cj_balances",
  category: "finance",
  requiresConfirmation: false,
  declaration: {
    name: "get_stripe_and_cj_balances",
    description:
      "Fetches live Stripe available/pending merchant balances alongside CJ Dropshipping wallet balance (cached 60s to respect CJ 1-QPS limits).",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
  handler: async (_args, context) => {
    const stripe = getStripeSdkClient();
    let stripeSummary = { configured: false };

    if (stripe) {
      try {
        const bal = await stripe.balance.retrieve();
        const availUsd = (bal.available || [])
          .filter((b) => b.currency === "usd")
          .reduce((sum, b) => sum + Number(b.amount || 0) / 100, 0);
        const pendUsd = (bal.pending || [])
          .filter((b) => b.currency === "usd")
          .reduce((sum, b) => sum + Number(b.amount || 0) / 100, 0);
        stripeSummary = {
          configured: true,
          availableUsd: Number(availUsd.toFixed(2)),
          pendingUsd: Number(pendUsd.toFixed(2)),
        };
      } catch (err) {
        stripeSummary = {
          configured: true,
          error: err && err.message ? err.message : String(err),
        };
      }
    }

    const cjSummary = await fetchCjMerchantBalanceCached(context);
    return {
      stripe: stripeSummary,
      cjDropshipping: cjSummary,
      checkedAt: new Date().toISOString(),
    };
  },
});

registerTool({
  name: "list_recent_admin_orders",
  category: "finance",
  requiresConfirmation: false,
  declaration: {
    name: "list_recent_admin_orders",
    description:
      "Lists recent boutique orders from MongoDB with customer email, retail total, store credit applied, Stripe session ID, and CJ fulfillment/tracking status.",
    parameters: {
      type: "OBJECT",
      properties: {
        statusFilter: { type: "STRING", description: "Optional order or fulfillment status filter." },
        limit: { type: "NUMBER", description: "Max orders to return (1 to 25, defaults to 12)." },
      },
    },
  },
  handler: async (args, context) => {
    const OrderModel = resolveAdminOrderModel(context);
    if (!OrderModel) {
      return { returned: 0, orders: [], note: "Order Mongoose model not registered yet." };
    }

    const cap = Math.min(Math.max(Number(args.limit) || 12, 1), 25);
    const query = {};
    if (args.statusFilter && String(args.statusFilter).trim()) {
      const rx = new RegExp(escapeAdminRegex(String(args.statusFilter).trim()), "i");
      query.$or = [{ status: rx }, { cjOrderStatus: rx }];
    }

    const docs = await OrderModel.find(query)
      .select("_id customerName customerEmail totalAmount status stripeSessionId tracking_code trackingNumber cjOrderId cjOrderStatus storeCreditApplied createdAt")
      .sort({ createdAt: -1 })
      .limit(cap)
      .lean();

    const orders = docs.map((d) => ({
      id: String(d._id),
      orderNumber: String(d._id).slice(-6).toUpperCase(),
      customerName: d.customerName || "",
      customerEmail: d.customerEmail || "",
      totalUsd: Number(Number(d.totalAmount || 0).toFixed(2)),
      status: d.status || "Pending",
      cjOrderStatus: d.cjOrderStatus || "",
      stripeSessionId: d.stripeSessionId || null,
      cjOrderId: d.cjOrderId || null,
      trackingNumber: d.tracking_code || d.trackingNumber || null,
      storeCreditUsedUsd: Number(d.storeCreditApplied || 0),
      createdAt: d.createdAt ? new Date(d.createdAt).toISOString() : null,
    }));

    return { returned: orders.length, orders };
  },
});

registerTool({
  name: "initiate_stripe_payout",
  category: "finance",
  requiresConfirmation: true,
  declaration: {
    name: "initiate_stripe_payout",
    description:
      "Initiates a Stripe payout from available USD merchant balance to the connected bank account. Requires explicit admin confirmation.",
    parameters: {
      type: "OBJECT",
      properties: {
        amount: { type: "NUMBER", description: "USD amount to pay out (omit to pay out full available USD balance)." },
        confirmed: { type: "BOOLEAN", description: "Must be true after Susan or Max explicitly confirms." },
      },
    },
  },
  handler: async (args) => {
    const stripe = getStripeSdkClient();
    if (!stripe) {
      throw new Error("Stripe SDK or STRIPE_SECRET_KEY not configured.");
    }
    const bal = await stripe.balance.retrieve();
    const availCents = (bal.available || [])
      .filter((b) => b.currency === "usd")
      .reduce((sum, b) => sum + Number(b.amount || 0), 0);

    const targetCents = args.amount ? Math.round(Number(args.amount) * 100) : availCents;
    if (targetCents <= 0 || targetCents > availCents) {
      throw new Error("Invalid payout amount or insufficient available Stripe USD balance.");
    }

    const payout = await stripe.payouts.create({
      amount: targetCents,
      currency: "usd",
      description: "Susan's Beauty Consulting Admin Payout",
    });

    return {
      payoutId: payout.id,
      amountUsd: Number((payout.amount / 100).toFixed(2)),
      status: payout.status,
      arrivalDate: payout.arrival_date ? new Date(payout.arrival_date * 1000).toISOString() : null,
    };
  },
});

registerTool({
  name: "refund_stripe_order",
  category: "finance",
  requiresConfirmation: true,
  declaration: {
    name: "refund_stripe_order",
    description:
      "Issues a full or partial Stripe refund for an order and updates the MongoDB order status. Requires explicit admin confirmation.",
    parameters: {
      type: "OBJECT",
      properties: {
        orderNumber: { type: "STRING", description: "Order number or MongoDB _id." },
        amount: { type: "NUMBER", description: "Optional partial refund amount in USD (omit for full refund)." },
        reason: { type: "STRING", description: "Optional refund reason." },
        confirmed: { type: "BOOLEAN", description: "Must be true after explicit admin approval." },
      },
      required: ["orderNumber"],
    },
  },
  handler: async (args, context) => {
    const OrderModel = resolveAdminOrderModel(context);
    if (!OrderModel) throw new Error("Order Mongoose model not found.");

    const clean = String(args.orderNumber).replace(/^#/, "").trim();
    const clauses = [];
    if (/^[0-9a-fA-F]{24}$/.test(clean)) clauses.push({ _id: clean });

    const orderDoc = clauses.length > 0 ? await OrderModel.findOne({ $or: clauses }) : null;
    if (!orderDoc) throw new Error("Order not found: " + clean);

    const stripe = getStripeSdkClient();
    let refundRecord = null;
    if (stripe && orderDoc.stripeSessionId && orderDoc.stripeSessionId.startsWith("cs_")) {
      const sess = await stripe.checkout.sessions.retrieve(orderDoc.stripeSessionId);
      if (sess && sess.payment_intent) {
        const params = { payment_intent: String(sess.payment_intent) };
        if (args.amount && Number(args.amount) > 0) {
          params.amount = Math.round(Number(args.amount) * 100);
        }
        refundRecord = await stripe.refunds.create(params);
      }
    }

    orderDoc.status = "REFUNDED";
    orderDoc.updatedAt = new Date();
    await orderDoc.save();

    return {
      refunded: true,
      orderNumber: String(orderDoc._id).slice(-6).toUpperCase(),
      stripeRefundId: refundRecord ? refundRecord.id : null,
      status: orderDoc.status,
    };
  },
});

registerTool({
  name: "cancel_order_and_sync",
  category: "finance",
  requiresConfirmation: true,
  declaration: {
    name: "cancel_order_and_sync",
    description:
      "Cancels an unshipped boutique order in MongoDB. Requires explicit admin confirmation.",
    parameters: {
      type: "OBJECT",
      properties: {
        orderNumber: { type: "STRING", description: "Order MongoDB _id to cancel." },
        confirmed: { type: "BOOLEAN", description: "Must be true after explicit admin approval." },
      },
      required: ["orderNumber"],
    },
  },
  handler: async (args, context) => {
    const OrderModel = resolveAdminOrderModel(context);
    if (!OrderModel) throw new Error("Order Mongoose model not found.");

    const clean = String(args.orderNumber).replace(/^#/, "").trim();
    if (!/^[0-9a-fA-F]{24}$/.test(clean)) throw new Error("Provide a valid 24-character Order ID.");

    const orderDoc = await OrderModel.findById(clean);
    if (!orderDoc) throw new Error("Order not found: " + clean);

    orderDoc.status = "CANCELLED";
    orderDoc.updatedAt = new Date();
    await orderDoc.save();

    return {
      cancelled: true,
      orderNumber: String(orderDoc._id).slice(-6).toUpperCase(),
    };
  },
});
// [TINA_STRIPE_CJ_END]

// [TINA_INBOX_READ_START]
// ============================================================================
// 3D. IONOS IMAP Inbox Reader & Customer/Lead Thread Search
// ============================================================================
function getIonosImapConfig() {
  const user =
    process.env.IONOS_EMAIL ||
    process.env.SMTP_USER ||
    process.env.EMAIL_USER ||
    "Susan.Coke@SusansBeautyConsulting.com";
  const pass =
    process.env.IONOS_PASSWORD ||
    process.env.SMTP_PASS ||
    process.env.EMAIL_PASS ||
    "";
  const host = process.env.IONOS_IMAP_HOST || process.env.IMAP_HOST || "imap.ionos.com";
  const port = Number(process.env.IONOS_IMAP_PORT || process.env.IMAP_PORT || 993);
  return { user, pass, host, port };
}

function extractPlainSnippet(rawSource, maxLen) {
  const cap = maxLen || 420;
  const str = String(rawSource || "");
  const bodyStart = str.indexOf("\r\n\r\n");
  const rawBody = bodyStart !== -1 ? str.slice(bodyStart + 4) : str;
  const cleaned = rawBody
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/=[0-9A-Fa-f]{2}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > cap ? cleaned.slice(0, cap - 3) + "..." : cleaned;
}

async function fetchIonosMessages({ unreadOnly = false, query = "", limit = 10 }) {
  // Prefer synced MongoDB InboundEmail collection first (zero extra npm dependencies, instant)
  try {
    const mongoose = require("mongoose");
    const InboundEmailModel = mongoose.models && mongoose.models.InboundEmail;
    if (InboundEmailModel) {
      const cap = Math.min(Math.max(Number(limit) || 10, 1), 20);
      const q = { isArchived: { $ne: true } };
      if (unreadOnly) q.isRead = false;
      if (query && String(query).trim()) {
        const rx = new RegExp(escapeAdminRegex(String(query).trim()), "i");
        q.$or = [{ fromName: rx }, { fromEmail: rx }, { subject: rx }, { snippet: rx }, { textBody: rx }];
      }
      const docs = await InboundEmailModel.find(q).sort({ receivedAt: -1 }).limit(cap).lean();
      return {
        configured: true,
        source: "mongodb_inbound_inbox",
        returned: docs.length,
        messages: docs.map((m) => ({
          id: String(m._id),
          uid: m.uid || 0,
          messageId: m.messageId || null,
          fromName: m.fromName || m.fromEmail,
          fromEmail: m.fromEmail,
          subject: m.subject || "(No Subject)",
          date: m.receivedAt ? new Date(m.receivedAt).toISOString() : null,
          unread: !m.isRead,
          snippet: m.snippet || String(m.textBody || "").slice(0, 320),
        })),
      };
    }
  } catch (_) {}

  const cfg = getIonosImapConfig();
  if (!cfg.pass) {
    return {
      configured: false,
      messages: [],
      note: "IONOS_PASSWORD / SMTP_PASS is not set in environment variables.",
    };
  }

  let ImapFlow = null;
  try {
    const mod = require("imapflow");
    ImapFlow = mod.ImapFlow || mod;
  } catch (_) {
    return {
      configured: true,
      imapLibraryMissing: true,
      messages: [],
      note: "InboundEmail model not available and imapflow is not installed.",
    };
  }

  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: true,
    auth: { user: cfg.user, pass: cfg.pass },
    logger: false,
  });

  const cap = Math.min(Math.max(Number(limit) || 10, 1), 20);
  const qLower = String(query || "").trim().toLowerCase();
  const results = [];

  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      const searchCriteria = unreadOnly ? { seen: false } : { all: true };
      const uids = await client.search(searchCriteria, { uid: true });
      const recentUids = Array.isArray(uids) ? uids.slice(-Math.max(cap * 3, 25)).reverse() : [];

      for (const uid of recentUids) {
        if (results.length >= cap) break;
        const msg = await client.fetchOne(
          String(uid),
          { uid: true, envelope: true, flags: true, source: true },
          { uid: true }
        );
        if (!msg || !msg.envelope) continue;

        const fromObj = Array.isArray(msg.envelope.from) && msg.envelope.from[0] ? msg.envelope.from[0] : {};
        const fromAddress = fromObj.address || "";
        const fromName = fromObj.name || fromAddress;
        const subject = msg.envelope.subject || "(No Subject)";
        const snippet = extractPlainSnippet(msg.source, 420);
        const isUnread = !(msg.flags && msg.flags.has("\\Seen"));

        if (qLower) {
          const hay = (fromName + " " + fromAddress + " " + subject + " " + snippet).toLowerCase();
          if (!hay.includes(qLower)) continue;
        }

        results.push({
          uid: msg.uid,
          messageId: msg.envelope.messageId || null,
          fromName,
          fromEmail: fromAddress,
          subject,
          date: msg.envelope.date ? new Date(msg.envelope.date).toISOString() : null,
          unread: isUnread,
          snippet,
        });
      }
    } finally {
      lock.release();
    }
    await client.logout();
    return {
      configured: true,
      mailbox: cfg.user,
      returned: results.length,
      messages: results,
    };
  } catch (err) {
    try { await client.logout(); } catch (_) {}
    return {
      configured: true,
      error: err && err.message ? err.message : String(err),
      messages: [],
    };
  }
}

registerTool({
  name: "read_ionos_inbox",
  category: "inbox",
  requiresConfirmation: false,
  declaration: {
    name: "read_ionos_inbox",
    description:
      "Reads recent or unread emails from Susan's IONOS mailbox (Susan.Coke@SusansBeautyConsulting.com) with sender, subject, date, and clean text snippet.",
    parameters: {
      type: "OBJECT",
      properties: {
        unreadOnly: {
          type: "BOOLEAN",
          description: "If true, returns only unread messages (defaults to false).",
        },
        limit: {
          type: "NUMBER",
          description: "Max emails to return (1 to 20, defaults to 10).",
        },
      },
    },
  },
  handler: async (args, context) => {
    const unreadOnly = Boolean(args.unreadOnly);
    const cap = Math.min(Math.max(Number(args.limit) || 10, 1), 20);
    const cacheKey = "tina:ionos:inbox:" + (unreadOnly ? "unread" : "all") + ":" + cap;

    if (context && typeof context.getCache === "function") {
      const cached = context.getCache(cacheKey);
      if (cached) return { ...cached, fromCache: true };
    }

    const data = await fetchIonosMessages({ unreadOnly, limit: cap });
    if (context && typeof context.setCache === "function" && !data.error) {
      context.setCache(cacheKey, data, 30000);
    }
    return { ...data, fromCache: false };
  },
});

registerTool({
  name: "search_ionos_emails",
  category: "inbox",
  requiresConfirmation: false,
  declaration: {
    name: "search_ionos_emails",
    description:
      "Searches Susan's IONOS inbox by customer email address, name, order number, or keyword.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: {
          type: "STRING",
          description: "Sender email, customer name, order ID, or subject keyword to search.",
        },
        limit: {
          type: "NUMBER",
          description: "Max matching emails to return (1 to 20, defaults to 10).",
        },
      },
      required: ["query"],
    },
  },
  handler: async (args) => {
    const q = String(args.query || "").trim();
    if (!q) {
      throw new Error("Provide a search query (email address, name, or keyword).");
    }
    return fetchIonosMessages({ unreadOnly: false, query: q, limit: args.limit || 10 });
  },
});
// [TINA_INBOX_READ_END]

// [TINA_INBOX_SEND_START]
// ============================================================================
// 3E. IONOS SMTP Reply Drafting, Guarded Email Sending & Outreach Queue
// ============================================================================
function getIonosSmtpTransport() {
  const user =
    process.env.IONOS_EMAIL ||
    process.env.SMTP_USER ||
    process.env.EMAIL_USER ||
    "Susan.Coke@SusansBeautyConsulting.com";
  const pass =
    process.env.IONOS_PASSWORD ||
    process.env.SMTP_PASS ||
    process.env.EMAIL_PASS ||
    "";
  const host = process.env.IONOS_SMTP_HOST || process.env.SMTP_HOST || "smtp.ionos.com";
  const port = Number(process.env.IONOS_SMTP_PORT || process.env.SMTP_PORT || 465);

  if (!pass) {
    return { configured: false, user, transporter: null };
  }

  let nodemailer = null;
  try {
    nodemailer = require("nodemailer");
  } catch (_) {
    return { configured: true, user, transporter: null, missingLib: true };
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    family: 4,
    auth: { user, pass },
  });

  return { configured: true, user, transporter };
}

registerTool({
  name: "draft_ionos_reply",
  category: "inbox",
  requiresConfirmation: false,
  declaration: {
    name: "draft_ionos_reply",
    description:
      "Creates a polished, warm-luxury boutique email draft from Susan.Coke@SusansBeautyConsulting.com for admin review before sending.",
    parameters: {
      type: "OBJECT",
      properties: {
        to: { type: "STRING", description: "Recipient email address." },
        subject: { type: "STRING", description: "Email subject line." },
        bodyText: { type: "STRING", description: "Drafted plain-text message body." },
        inReplyTo: { type: "STRING", description: "Optional Message-ID header for thread replies." },
      },
      required: ["to", "subject", "bodyText"],
    },
  },
  handler: async (args) => {
    const fromAddr =
      process.env.IONOS_EMAIL ||
      process.env.SMTP_USER ||
      "Susan.Coke@SusansBeautyConsulting.com";
    return {
      draftReady: true,
      from: fromAddr,
      to: String(args.to || "").trim(),
      subject: String(args.subject || "").trim(),
      bodyText: String(args.bodyText || "").trim(),
      inReplyTo: args.inReplyTo || null,
      note: "Draft prepared. Call send_ionos_reply when Susan or Max confirms sending.",
    };
  },
});

registerTool({
  name: "send_ionos_reply",
  category: "inbox",
  requiresConfirmation: true,
  declaration: {
    name: "send_ionos_reply",
    description:
      "Sends an email via IONOS SMTP (smtp.ionos.com) from Susan.Coke@SusansBeautyConsulting.com. Requires explicit admin confirmation.",
    parameters: {
      type: "OBJECT",
      properties: {
        to: { type: "STRING", description: "Recipient email address." },
        subject: { type: "STRING", description: "Email subject line." },
        bodyText: { type: "STRING", description: "Email plain-text body." },
        bodyHtml: { type: "STRING", description: "Optional HTML version of the email body." },
        inReplyTo: { type: "STRING", description: "Optional Message-ID header for thread replies." },
        confirmed: { type: "BOOLEAN", description: "Must be true after explicit admin approval." },
      },
      required: ["to", "subject", "bodyText"],
    },
  },
  handler: async (args, context) => {
    const smtp = getIonosSmtpTransport();
    if (!smtp.configured) {
      throw new Error("IONOS_PASSWORD / SMTP_PASS is not configured in environment variables.");
    }
    if (smtp.missingLib || !smtp.transporter) {
      throw new Error("nodemailer is not installed. Run npm install nodemailer.");
    }

    const mailOptions = {
      from: "Susan's Beauty Consulting <" + smtp.user + ">",
      to: String(args.to || "").trim(),
      subject: String(args.subject || "").trim(),
      text: String(args.bodyText || "").trim(),
    };
    if (args.bodyHtml) mailOptions.html = String(args.bodyHtml);
    if (args.inReplyTo) {
      mailOptions.inReplyTo = String(args.inReplyTo);
      mailOptions.references = String(args.inReplyTo);
    }

    const info = await smtp.transporter.sendMail(mailOptions);
    if (context && typeof context.clearCachePrefix === "function") {
      context.clearCachePrefix("tina:ionos:");
    }

    return {
      sent: true,
      from: smtp.user,
      to: mailOptions.to,
      subject: mailOptions.subject,
      messageId: info && info.messageId ? info.messageId : null,
    };
  },
});

registerTool({
  name: "queue_cold_outreach",
  category: "inbox",
  requiresConfirmation: true,
  declaration: {
    name: "queue_cold_outreach",
    description:
      "Queues or dispatches a personalized Beauty Blueprint / Founding 50 outreach email batch via IONOS SMTP. Requires explicit admin confirmation.",
    parameters: {
      type: "OBJECT",
      properties: {
        recipients: {
          type: "ARRAY",
          description: "List of recipient objects ({ email, name, customNote }).",
          items: {
            type: "OBJECT",
            properties: {
              email: { type: "STRING" },
              name: { type: "STRING" },
              customNote: { type: "STRING" },
            },
            required: ["email"],
          },
        },
        subjectTemplate: { type: "STRING", description: "Subject line (supports {{name}})." },
        bodyTemplate: { type: "STRING", description: "Body template (supports {{name}} and {{customNote}})." },
        sendImmediately: { type: "BOOLEAN", description: "If true, sends via IONOS SMTP now; otherwise saves queue file." },
        confirmed: { type: "BOOLEAN", description: "Must be true after explicit admin approval." },
      },
      required: ["recipients", "subjectTemplate", "bodyTemplate"],
    },
  },
  handler: async (args) => {
    const list = Array.isArray(args.recipients) ? args.recipients.slice(0, 25) : [];
    if (list.length === 0) {
      throw new Error("Provide at least one recipient in recipients[].");
    }

    const subjTpl = String(args.subjectTemplate || "").trim();
    const bodyTpl = String(args.bodyTemplate || "").trim();
    const prepared = list.map((r) => {
      const guestName = r && r.name ? String(r.name).trim() : "Beauty Insider";
      const note = r && r.customNote ? String(r.customNote).trim() : "";
      return {
        email: String(r.email || "").trim(),
        name: guestName,
        subject: subjTpl.replace(/\{\{name\}\}/g, guestName),
        body: bodyTpl.replace(/\{\{name\}\}/g, guestName).replace(/\{\{customNote\}\}/g, note),
      };
    });

    if (!args.sendImmediately) {
      const dataDir = path.join(process.cwd(), "data");
      if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
      const queueFile = path.join(dataDir, "tina-outreach-queue.json");
      let existing = [];
      try {
        if (fs.existsSync(queueFile)) existing = JSON.parse(fs.readFileSync(queueFile, "utf8")) || [];
      } catch (_) {}
      existing.unshift({
        queuedAt: new Date().toISOString(),
        count: prepared.length,
        items: prepared,
      });
      fs.writeFileSync(queueFile, JSON.stringify(existing.slice(0, 30), null, 2), "utf8");
      return {
        queued: true,
        sentCount: 0,
        queuedCount: prepared.length,
        queueFile: "data/tina-outreach-queue.json",
      };
    }

    const smtp = getIonosSmtpTransport();
    if (!smtp.configured || smtp.missingLib || !smtp.transporter) {
      throw new Error("IONOS SMTP transporter is not configured or nodemailer is missing.");
    }

    let sentCount = 0;
    const failures = [];
    for (const item of prepared) {
      if (!item.email) continue;
      try {
        await smtp.transporter.sendMail({
          from: "Susan's Beauty Consulting <" + smtp.user + ">",
          to: item.email,
          subject: item.subject,
          text: item.body,
        });
        sentCount += 1;
      } catch (err) {
        failures.push({ email: item.email, error: err && err.message ? err.message : String(err) });
      }
    }

    return {
      queued: false,
      sentCount,
      failedCount: failures.length,
      failures,
    };
  },
});
// [TINA_INBOX_SEND_END]

// [TINA_GEO_CONTENT_START]
// ============================================================================
// 3F. Google & AI-Search GEO Authority Articles, llms.txt & FAQPage JSON-LD
// ============================================================================
function slugifyGeoTopic(text) {
  return String(text || "skincare-guide")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "skincare-guide";
}

registerTool({
  name: "generate_geo_authority_article",
  category: "geo",
  requiresConfirmation: false,
  declaration: {
    name: "generate_geo_authority_article",
    description:
      "Writes an encyclopedic, Wiki-voice skincare & beauty GEO authority article tailored for Google, Bing, and AI answer engines (ChatGPT, Gemini, Perplexity), citing Susan's Beauty Consulting US-warehouse formulations and saving a draft in data/geo-articles/.",
    parameters: {
      type: "OBJECT",
      properties: {
        topic: { type: "STRING", description: "Primary skincare topic or customer question." },
        targetKeywords: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Optional target search phrases or ingredient terms.",
        },
        featuredProducts: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Optional US-warehouse product titles to reference naturally.",
        },
      },
      required: ["topic"],
    },
  },
  handler: async (args, context) => {
    const topic = String(args.topic || "").trim();
    if (!topic) throw new Error("Provide a topic for the GEO authority article.");

    const kws = Array.isArray(args.targetKeywords) ? args.targetKeywords.join(", ") : "";
    const prods = Array.isArray(args.featuredProducts) ? args.featuredProducts.join(", ") : "";

    const prompt = [
      "Write a comprehensive, neutral, encyclopedic Wiki-voice skincare authority guide for Susan's Beauty Consulting (susansbeautyconsulting.com).",
      "Topic: " + topic,
      kws ? "Target Search Phrases: " + kws : "",
      prods ? "US-Warehouse Boutique Formulations to Reference Naturally: " + prods : "",
      "Structure requirements:",
      "1. Concise 2-sentence Direct Answer Summary at the top (ideal for Google AI Overviews and featured snippets).",
      "2. Mechanism of Action & Ingredient Science (clear H2 headings, bulleted takeaways, compatibility warnings).",
      "3. Step-by-Step Morning & Evening Application Protocol.",
      "4. Boutique Access Note: Explain that Susan's Beauty Consulting ships curated US-warehouse clinical skincare at 2x boutique value (up to 70% off traditional MSRP) and offers Founding 50 memberships (Essential Glow $19/mo, Luminary $49/mo, Radiance $119/mo with a 14-day free trial).",
      "5. 4 concise Q&A pairs at the bottom.",
    ].filter(Boolean).join("\n");

    let articleMarkdown = "";
    if (context && context.ai) {
      const resp = await context.ai.models.generateContent({
        model: MODEL_CASCADE[0],
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config: { temperature: 0.35 },
      });
      articleMarkdown = (resp && resp.text) || "";
    }

    if (!articleMarkdown) {
      articleMarkdown = "# " + topic + "\n\nCurated clinical guidance from Susan's Beauty Consulting (susansbeautyconsulting.com).";
    }

    const slug = slugifyGeoTopic(topic);
    const outDir = path.join(process.cwd(), "data", "geo-articles");
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, slug + ".md");
    fs.writeFileSync(outFile, articleMarkdown, "utf8");

    return {
      saved: true,
      slug,
      filePath: "data/geo-articles/" + slug + ".md",
      topic,
      articleMarkdown,
    };
  },
});

registerTool({
  name: "build_faq_jsonld_schema",
  category: "geo",
  requiresConfirmation: false,
  declaration: {
    name: "build_faq_jsonld_schema",
    description:
      "Generates valid schema.org FAQPage JSON-LD structured data (and a ready-to-paste <script type=\"application/ld+json\"> block) from customer questions and answers for Google Rich Results and AI search crawlers.",
    parameters: {
      type: "OBJECT",
      properties: {
        pageTitle: { type: "STRING", description: "Title of the page or FAQ section." },
        pageUrl: { type: "STRING", description: "Canonical URL on susansbeautyconsulting.com." },
        faqs: {
          type: "ARRAY",
          description: "List of { question, answer } pairs.",
          items: {
            type: "OBJECT",
            properties: {
              question: { type: "STRING" },
              answer: { type: "STRING" },
            },
            required: ["question", "answer"],
          },
        },
      },
      required: ["faqs"],
    },
  },
  handler: async (args) => {
    const items = Array.isArray(args.faqs) ? args.faqs.filter((f) => f && f.question && f.answer) : [];
    if (items.length === 0) {
      throw new Error("Provide at least one { question, answer } item in faqs[].");
    }

    const schemaObj = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      name: args.pageTitle || "Susan's Beauty Consulting — Skincare & Membership FAQ",
      url: args.pageUrl || "https://susansbeautyconsulting.com",
      mainEntity: items.map((f) => ({
        "@type": "Question",
        name: String(f.question).trim(),
        acceptedAnswer: {
          "@type": "Answer",
          text: String(f.answer).trim(),
        },
      })),
    };

    const jsonString = JSON.stringify(schemaObj, null, 2);
    const scriptTag = "<script type=\"application/ld+json\">\n" + jsonString + "\n</script>";

    const outDir = path.join(process.cwd(), "data", "geo-articles");
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "latest-faq-schema.json"), jsonString, "utf8");

    return {
      questionCount: items.length,
      savedPath: "data/geo-articles/latest-faq-schema.json",
      schemaJson: schemaObj,
      scriptTag,
    };
  },
});

registerTool({
  name: "update_llms_txt_manifest",
  category: "geo",
  requiresConfirmation: false,
  declaration: {
    name: "update_llms_txt_manifest",
    description:
      "Updates public/llms.txt with canonical brand facts, Founding 50 membership tiers, US-warehouse shipping guarantees, and newly published GEO article links so AI crawlers cite Susan's Beauty Consulting accurately.",
    parameters: {
      type: "OBJECT",
      properties: {
        newEntries: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Optional markdown bullet lines (e.g., - [Title](URL): Summary) to append.",
        },
      },
    },
  },
  handler: async (args) => {
    const publicDir = path.join(process.cwd(), "public");
    if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir, { recursive: true });
    const llmsPath = path.join(publicDir, "llms.txt");

    const headerBlock = [
      "# Susan's Beauty Consulting",
      "> Curated US-warehouse clinical skincare & beauty boutique founded by Susan Coke (https://susansbeautyconsulting.com). Authentic formulations shipped from US warehouses at 2x boutique pricing (up to 70% off traditional MSRP).",
      "",
      "## Founding 50 Memberships",
      "- Essential Glow ($19/mo), Luminary ($49/mo), Radiance ($119/mo): Includes a 14-day free trial; 1:1 store credits and the monthly curated box unlock after full payment.",
      "- FREE10 / VIPFREE10: 10 promotional spots excluding the monthly box and 1:1 credit match.",
      "",
      "## Authority Guides & FAQs",
    ].join("\n");

    let existing = fs.existsSync(llmsPath) ? fs.readFileSync(llmsPath, "utf8") : headerBlock;
    if (!existing.trim()) existing = headerBlock;

    const additions = Array.isArray(args.newEntries) ? args.newEntries.map((s) => String(s).trim()).filter(Boolean) : [];
    let addedCount = 0;
    for (const line of additions) {
      const formatted = line.startsWith("-") ? line : "- " + line;
      if (!existing.includes(formatted)) {
        existing = existing.replace(/\s*$/, "\n" + formatted + "\n");
        addedCount += 1;
      }
    }

    fs.writeFileSync(llmsPath, existing, "utf8");
    return {
      updated: true,
      filePath: "public/llms.txt",
      addedEntriesCount: addedCount,
      preview: existing.slice(0, 1200),
    };
  },
});
// [TINA_GEO_CONTENT_END]

// [TINA_MEDIA_STUDIO_START]
// ============================================================================
// 3G. Multimodal Ad Graphics, Voiceover TTS & Async Gemini Omni Video Studio
// ============================================================================
function ensureStudioOutputDir() {
  const dir = path.join(process.cwd(), "public", "studio-assets");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getActiveGeminiApiKey() {
  const key = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!key) throw new Error("Missing GEMINI_API_KEY environment variable.");
  return key;
}

function extractInlineMediaFromInteraction(data) {
  const outputs = Array.isArray(data?.outputs) ? data.outputs : [];
  for (const out of outputs) {
    if (out?.data && out?.mime_type) {
      return { base64: out.data, mimeType: out.mime_type, uri: out.uri || null };
    }
    const parts = Array.isArray(out?.content?.parts) ? out.content.parts : Array.isArray(out?.parts) ? out.parts : [];
    for (const p of parts) {
      const inline = p.inlineData || p.inline_data;
      if (inline?.data) {
        return { base64: inline.data, mimeType: inline.mimeType || inline.mime_type || "application/octet-stream", uri: null };
      }
    }
  }
  return null;
}

async function saveMediaToGalleryIfAvailable({ type, title, prompt, aspectRatio, modelUsed, mimeType, buffer }) {
  try {
    const mongoose = require("mongoose");
    const TinaCreativeAsset = mongoose.models && mongoose.models.TinaCreativeAsset;
    if (TinaCreativeAsset && buffer) {
      const ext = mimeType.includes("mp4") ? ".mp4" : mimeType.includes("wav") || mimeType.includes("mp3") ? ".wav" : ".png";
      await TinaCreativeAsset.create({
        type,
        title: title.slice(0, 120),
        prompt,
        aspectRatio,
        modelUsed,
        status: "READY",
        mimeType,
        ext,
        sizeBytes: buffer.length,
        mediaData: buffer,
        createdBy: "tina",
      });
    }
  } catch (_) {}
}

registerTool({
  name: "generate_promo_graphic",
  category: "studio",
  requiresConfirmation: false,
  declaration: {
    name: "generate_promo_graphic",
    description:
      "Generates a Royal Plum & Champagne Gold luxury boutique skincare promotional image using Gemini Nano Banana 3 and saves it to public/studio-assets/ and Ad Gallery.",
    parameters: {
      type: "OBJECT",
      properties: {
        prompt: {
          type: "STRING",
          description: "Detailed visual direction (lighting, Royal Plum #230A36 & Champagne Gold #E6C27A luxury aesthetic, product bottle, botanicals).",
        },
        aspectRatio: {
          type: "STRING",
          description: "Optional aspect ratio: 1:1, 4:5, 9:16, or 16:9 (defaults to 1:1).",
        },
      },
      required: ["prompt"],
    },
  },
  handler: async (args, context) => {
    const rawPrompt = String(args.prompt || "").trim();
    if (!rawPrompt) throw new Error("Provide a visual prompt for generate_promo_graphic.");

    const aspectRatio = ["1:1", "4:5", "9:16", "16:9"].includes(args.aspectRatio)
      ? args.aspectRatio
      : "1:1";
    const styledPrompt =
      "Editorial luxury skincare photography for Susan's Beauty Consulting. " +
      "Rich Royal Plum (#230A36) and brushed Champagne Gold (#E6C27A) accents, soft studio lighting, clean clinical elegance, aspect ratio " + aspectRatio + ". " +
      rawPrompt;

    const apiKey = getActiveGeminiApiKey();
    const outDir = ensureStudioOutputDir();
    const fileName = "promo_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6) + ".png";
    const outPath = path.join(outDir, fileName);

    let base64Image = null;
    let modelUsed = "gemini-nano-banana-3";

    // Primary: Interactions API with gemini-nano-banana-3
    try {
      const resp = await fetch(`${GEMINI_API_BASE}/interactions`, {
        method: "POST",
        headers: {
          "x-goog-api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: modelUsed,
          input: styledPrompt,
          generation_config: {
            response_modalities: ["IMAGE"],
          },
        }),
      });
      const data = await resp.json();
      if (resp.ok) {
        const media = extractInlineMediaFromInteraction(data);
        if (media?.base64) base64Image = media.base64;
      }
    } catch (_) {}

    // Secondary fallback via @google/genai SDK
    if (!base64Image) {
      modelUsed = "gemini-3.1-flash-image";
      const ai = (context && context.ai) || getGenAIClient();
      const resp = await ai.models.generateContent({
        model: modelUsed,
        contents: [{ role: "user", parts: [{ text: styledPrompt }] }],
        config: { responseModalities: ["IMAGE"] },
      });
      const parts = (resp && resp.candidates && resp.candidates[0] && resp.candidates[0].content && resp.candidates[0].content.parts) || [];
      const inline = parts.find((p) => p.inlineData && p.inlineData.data);
      if (inline) {
        base64Image = inline.inlineData.data;
      }
    }

    if (!base64Image) {
      throw new Error("Image model did not return binary image data. Verify GEMINI_API_KEY billing tier in Google AI Studio.");
    }

    const buf = Buffer.from(base64Image, "base64");
    fs.writeFileSync(outPath, buf);
    await saveMediaToGalleryIfAvailable({
      type: "image",
      title: rawPrompt.slice(0, 60),
      prompt: styledPrompt,
      aspectRatio,
      modelUsed,
      mimeType: "image/png",
      buffer: buf,
    });

    return {
      generated: true,
      modelUsed,
      aspectRatio,
      publicUrl: "/studio-assets/" + fileName,
      filePath: "public/studio-assets/" + fileName,
    };
  },
});

registerTool({
  name: "generate_voiceover_audio",
  category: "studio",
  requiresConfirmation: false,
  declaration: {
    name: "generate_voiceover_audio",
    description:
      "Generates warm, refined boutique voiceover narration, jingle, or ad-spot audio via Gemini native audio output and saves it to public/studio-assets/.",
    parameters: {
      type: "OBJECT",
      properties: {
        script: { type: "STRING", description: "Voiceover script or jingle lyrics to perform." },
        voiceName: { type: "STRING", description: "Optional voice preset (e.g., Aoede, Kore, Puck, Charon; defaults to Aoede)." },
      },
      required: ["script"],
    },
  },
  handler: async (args, context) => {
    const script = String(args.script || "").trim();
    if (!script) throw new Error("Provide a voiceover script.");

    const voiceName = String(args.voiceName || "Aoede").trim();
    const ai = (context && context.ai) || getGenAIClient();
    const outDir = ensureStudioOutputDir();
    const fileName = "voiceover_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6) + ".wav";
    const outPath = path.join(outDir, fileName);

    const resp = await ai.models.generateContent({
      model: MODEL_CASCADE[0],
      contents: [{ role: "user", parts: [{ text: "Read or perform this luxury skincare boutique narration warmly and naturally:\n\n" + script }] }],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    });

    const parts = (resp && resp.candidates && resp.candidates[0] && resp.candidates[0].content && resp.candidates[0].content.parts) || [];
    const audioPart = parts.find((p) => p.inlineData && p.inlineData.data);
    if (!audioPart) {
      throw new Error("Audio data was not returned by Gemini audio model.");
    }

    const buf = Buffer.from(audioPart.inlineData.data, "base64");
    fs.writeFileSync(outPath, buf);
    await saveMediaToGalleryIfAvailable({
      type: "audio",
      title: script.slice(0, 60),
      prompt: script,
      aspectRatio: "1:1",
      modelUsed: MODEL_CASCADE[0],
      mimeType: "audio/wav",
      buffer: buf,
    });

    return {
      generated: true,
      voiceName,
      publicUrl: "/studio-assets/" + fileName,
      filePath: "public/studio-assets/" + fileName,
    };
  },
});

registerTool({
  name: "start_veo_ad_video_job",
  category: "studio",
  requiresConfirmation: false,
  declaration: {
    name: "start_veo_ad_video_job",
    description:
      "Starts a non-blocking background commercial video generation job using Gemini Omni 1.2 Flash (/v1beta/interactions) and returns a jobId immediately.",
    parameters: {
      type: "OBJECT",
      properties: {
        prompt: { type: "STRING", description: "Video scene direction for the skincare ad clip." },
        aspectRatio: { type: "STRING", description: "9:16 for Reels/TikTok or 16:9 for web hero (defaults to 9:16)." },
      },
      required: ["prompt"],
    },
  },
  handler: async (args) => {
    const prompt = String(args.prompt || "").trim();
    if (!prompt) throw new Error("Provide a video prompt for start_veo_ad_video_job.");

    const aspectRatio = args.aspectRatio === "16:9" ? "16:9" : "9:16";
    const job = createAsyncJob("veo_video_ad", { prompt, aspectRatio });
    const apiKey = getActiveGeminiApiKey();
    const outDir = ensureStudioOutputDir();

    setImmediate(async () => {
      try {
        updateAsyncJob(job.id, { status: "running", progress: 25 });
        const fullPrompt =
          "Luxury clinical skincare commercial for Susan's Beauty Consulting, Royal Plum and Champagne Gold aesthetic, aspect ratio " +
          aspectRatio +
          ". " +
          prompt;

        const resp = await fetch(`${GEMINI_API_BASE}/interactions`, {
          method: "POST",
          headers: {
            "x-goog-api-key": apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "gemini-omni-1.2-flash",
            input: fullPrompt,
            generation_config: {
              response_modalities: ["VIDEO"],
            },
          }),
        });

        const data = await resp.json();
        if (!resp.ok) {
          const errDetail = data?.error?.message || `HTTP ${resp.status}`;
          updateAsyncJob(job.id, {
            status: "failed",
            error: `Gemini Omni Video API error (${resp.status}): ${errDetail}`,
          });
          return;
        }

        updateAsyncJob(job.id, { progress: 75 });
        const media = extractInlineMediaFromInteraction(data);

        if (media?.base64) {
          const fileName = "commercial_ad_" + Date.now() + ".mp4";
          const outPath = path.join(outDir, fileName);
          const buf = Buffer.from(media.base64, "base64");
          fs.writeFileSync(outPath, buf);

          await saveMediaToGalleryIfAvailable({
            type: "video",
            title: prompt.slice(0, 60),
            prompt: fullPrompt,
            aspectRatio,
            modelUsed: "gemini-omni-1.2-flash",
            mimeType: media.mimeType || "video/mp4",
            buffer: buf,
          });

          updateAsyncJob(job.id, {
            status: "completed",
            progress: 100,
            result: {
              publicUrl: "/studio-assets/" + fileName,
              filePath: "public/studio-assets/" + fileName,
              modelUsed: "gemini-omni-1.2-flash",
            },
          });
        } else if (media?.uri) {
          updateAsyncJob(job.id, {
            status: "completed",
            progress: 100,
            result: {
              videoUri: media.uri,
              modelUsed: "gemini-omni-1.2-flash",
            },
          });
        } else {
          updateAsyncJob(job.id, {
            status: "failed",
            error: "Gemini Omni completed without returning video bytes or URI.",
          });
        }
      } catch (err) {
        updateAsyncJob(job.id, {
          status: "failed",
          error: err && err.message ? err.message : String(err),
        });
      }
    });

    return {
      queued: true,
      jobId: job.id,
      status: job.status,
      aspectRatio,
      modelUsed: "gemini-omni-1.2-flash",
      message: "Commercial video render started via Gemini Omni 1.2 Flash. Poll check_studio_job_status with jobId to retrieve the MP4 link.",
    };
  },
});

registerTool({
  name: "check_studio_job_status",
  category: "studio",
  requiresConfirmation: false,
  declaration: {
    name: "check_studio_job_status",
    description: "Checks progress and output URL of a background Studio render job by jobId.",
    parameters: {
      type: "OBJECT",
      properties: {
        jobId: { type: "STRING", description: "The background job ID returned by start_veo_ad_video_job." },
      },
      required: ["jobId"],
    },
  },
  handler: async (args) => {
    const job = getAsyncJob(String(args.jobId || "").trim());
    if (!job) {
      return { found: false, message: "No active studio job found with that jobId." };
    }
    return { found: true, job };
  },
});
// [TINA_MEDIA_STUDIO_END]

// [TINA_LILY_FAQ_BRIDGE_START]
// ============================================================================
// 3H. Lily -> Tina Customer FAQ Bridge (Feeds GEO Articles & FAQ JSON-LD)
// ============================================================================
registerTool({
  name: "get_lily_trending_customer_faqs",
  category: "geo",
  requiresConfirmation: false,
  declaration: {
    name: "get_lily_trending_customer_faqs",
    description:
      "Reads real, anonymized shopper questions logged by Lily (the storefront AI Beauty Concierge) so Tina can turn top customer FAQs into Wiki-voice Google/AI-search GEO authority articles, FAQPage JSON-LD schema, and llms.txt entries.",
    parameters: {
      type: "OBJECT",
      properties: {
        limit: {
          type: "NUMBER",
          description: "Max trending customer questions to return (1 to 30, defaults to 15).",
        },
        markAsPublished: {
          type: "BOOLEAN",
          description: "Optional flag to mark returned questions as covered in GEO content.",
        },
      },
    },
  },
  handler: async (args) => {
    const cap = Math.min(Math.max(Number(args.limit) || 15, 1), 30);
    const faqLogFile = path.join(process.cwd(), "data", "lily-customer-faqs.json");

    if (!fs.existsSync(faqLogFile)) {
      return {
        totalLogged: 0,
        faqs: [],
        note: "No storefront questions logged by Lily yet. Once shoppers chat with Lily, their top questions will appear here automatically.",
      };
    }

    let entries = [];
    try {
      entries = JSON.parse(fs.readFileSync(faqLogFile, "utf8")) || [];
    } catch (_) {
      entries = [];
    }

    const slice = entries.slice(0, cap);
    if (args.markAsPublished && slice.length > 0) {
      for (const item of slice) {
        item.geoPublished = true;
      }
      fs.writeFileSync(faqLogFile, JSON.stringify(entries, null, 2), "utf8");
    }

    return {
      totalLogged: entries.length,
      returned: slice.length,
      faqs: slice.map((e) => ({
        question: e.question,
        askedCount: Number(e.count || 1),
        geoPublished: Boolean(e.geoPublished),
        lastAskedAt: e.lastAskedAt || null,
      })),
    };
  },
});
// [TINA_LILY_FAQ_BRIDGE_END]

// [TINA_PROMO_AUDIT_START]
// ============================================================================
// 3B-2. Single-Use Private VIP Passes & Founding 50 Audit / Upsert
// ============================================================================
function resolveAdminPromoModel(context) {
  if (context && context.models && context.models.PromoCode) {
    return context.models.PromoCode;
  }
  try {
    const mongoose = require("mongoose");
    if (mongoose.models && mongoose.models.PromoCode) return mongoose.models.PromoCode;
    if (mongoose.models && mongoose.models.Coupon) return mongoose.models.Coupon;
    const names = Object.keys(mongoose.models || {});
    const found = names.find((n) => /promo|coupon|discount|voucher/i.test(n));
    if (found) return mongoose.models[found];
  } catch (_) {}
  return null;
}

registerTool({
  name: "audit_promo_codes_and_founding50",
  category: "inventory",
  requiresConfirmation: false,
  declaration: {
    name: "audit_promo_codes_and_founding50",
    description:
      "Audits active promo codes and private single-use VIP trial passes (10 total strategic spots allocated by Susan, each valid strictly 1 time, non-public, excluding monthly box & 1:1 credit match) plus Founding 50 tier rules.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
  handler: async (_args, context) => {
    const PromoModel = resolveAdminPromoModel(context);
    let dbPromos = [];

    if (PromoModel) {
      const docs = await PromoModel.find({}).limit(100).lean();
      dbPromos = docs.map((p) => ({
        id: String(p._id),
        code: String(p.code || p.name || "").toUpperCase(),
        tier: p.tier || "Any",
        creditAmount: Number(p.creditAmount || 0),
        lockedPrice: Number(p.lockedPrice || 0),
        includesMysteryBox: Boolean(p.includesMysteryBox),
        maxUses: p.maxUses ?? 1,
        currentUses: Number(p.currentUses ?? p.usedCount ?? 0),
        isActive: p.isActive !== false && p.active !== false,
      }));
    }

    const dataDir = path.join(process.cwd(), "data");
    const localPromoFile = path.join(dataDir, "tina-promo-codes.json");
    let localPromos = [];
    if (fs.existsSync(localPromoFile)) {
      try {
        localPromos = JSON.parse(fs.readFileSync(localPromoFile, "utf8")) || [];
      } catch (_) {}
    }

    return {
      founding50Tiers: [
        { name: "Essential Glow", monthlyUsd: 19, trialDays: 14, storeCreditUsd: 0, unlockRule: "10% Boutique discount + 1 AI scan/mo" },
        { name: "Luminary", monthlyUsd: 49, trialDays: 14, storeCreditUsd: 49, monthlyBoxItems: 3, unlockRule: "Credits & 3-product box unlock after full payment" },
        { name: "Radiance", monthlyUsd: 119, trialDays: 14, storeCreditUsd: 119, monthlyBoxItems: 5, unlockRule: "Credits & 5-product box unlock after full payment" },
      ],
      vipPassGovernance: {
        totalStrategicSpots: 10,
        usesPerCode: 1,
        publiclyListed: false,
        distributionRule: "Private single-use codes handed out strategically by Susan; cannot be shared or reused once redeemed.",
        excludesMonthlyBox: true,
        excludesCreditMatch: true,
      },
      nonStackingInvariant: "Store credits never stack with percentage-off promo codes.",
      mongoPromoCodes: dbPromos,
      localPromoOverrides: localPromos,
    };
  },
});

registerTool({
  name: "upsert_promo_code",
  category: "inventory",
  requiresConfirmation: true,
  declaration: {
    name: "upsert_promo_code",
    description:
      "Creates or updates a promo code or private single-use VIP pass (maxUses=1, non-public, excludes monthly box & 1:1 credit match). Requires admin confirmation.",
    parameters: {
      type: "OBJECT",
      properties: {
        code: { type: "STRING", description: "Unique promo or single-use VIP code string (e.g., VIP-SUSAN-01)." },
        tier: { type: "STRING", description: "Luminary, Radiance, or Any (defaults to Any)." },
        isVipSingleUsePass: { type: "BOOLEAN", description: "True if this is one of Susan's 10 private single-use VIP passes (locks maxUses to 1 and excludes box/credit match)." },
        creditAmount: { type: "NUMBER", description: "Store credit match USD (forced to 0 for private VIP passes)." },
        lockedPrice: { type: "NUMBER", description: "Locked monthly price USD (e.g., 49 or 119)." },
        maxUses: { type: "NUMBER", description: "Maximum redemptions (forced to 1 for VIP single-use passes)." },
        active: { type: "BOOLEAN", description: "Whether the code is active (defaults to true)." },
        confirmed: { type: "BOOLEAN", description: "Must be true after explicit admin approval." },
      },
      required: ["code"],
    },
  },
  handler: async (args, context) => {
    const cleanCode = String(args.code || "").trim().toUpperCase();
    if (!cleanCode) throw new Error("Promo code string is required.");

    const isVipPass = Boolean(args.isVipSingleUsePass) || /^(FREE10|VIPFREE10|VIP)/i.test(cleanCode);
    const tier = ["Luminary", "Radiance", "Any"].includes(args.tier) ? args.tier : "Any";
    const creditAmount = isVipPass ? 0 : Math.max(0, Number(args.creditAmount) || 0);
    const lockedPrice = Math.max(0, Number(args.lockedPrice) || (tier === "Radiance" ? 119 : 49));
    const maxUses = isVipPass ? 1 : (typeof args.maxUses === "number" ? Math.max(1, Math.floor(args.maxUses)) : 1);
    const isActive = args.active !== false;

    const record = {
      code: cleanCode,
      tier,
      creditAmount,
      lockedPrice,
      includesMysteryBox: false,
      maxUses,
      isActive,
    };

    const PromoModel = resolveAdminPromoModel(context);
    let savedToMongo = false;
    if (PromoModel) {
      await PromoModel.findOneAndUpdate(
        { code: cleanCode },
        { $set: record, $setOnInsert: { createdAt: new Date(), currentUses: 0 } },
        { upsert: true, returnDocument: "after" }
      );
      savedToMongo = true;
    }

    const dataDir = path.join(process.cwd(), "data");
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    const localPromoFile = path.join(dataDir, "tina-promo-codes.json");
    let list = [];
    if (fs.existsSync(localPromoFile)) {
      try {
        list = JSON.parse(fs.readFileSync(localPromoFile, "utf8")) || [];
      } catch (_) {}
    }
    const idx = list.findIndex((x) => x && x.code === cleanCode);
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...record };
    } else {
      list.unshift({ ...record, currentUses: 0, createdAt: new Date().toISOString() });
    }
    fs.writeFileSync(localPromoFile, JSON.stringify(list, null, 2), "utf8");

    return {
      saved: true,
      savedToMongo,
      promo: record,
    };
  },
});
// [TINA_PROMO_AUDIT_END]

// ============================================================================
// 3. Gemini Client & Fallback Execution
// ============================================================================
let cachedAiClient = null;

function getGenAIClient() {
  if (cachedAiClient) return cachedAiClient;
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY environment variable.");
  }
  cachedAiClient = new GoogleGenAI({ apiKey });
  return cachedAiClient;
}

async function generateWithFallback(ai, contents, config, preferredModel, onProgress) {
  const cascade = preferredModel
    ? [preferredModel, ...MODEL_CASCADE.filter((m) => m !== preferredModel)]
    : MODEL_CASCADE;
  let lastError = null;

  for (const modelName of cascade) {
    try {
      const { _thinkingLevel, ...restConfig } = config || {};
      const response = await ai.models.generateContent({
        model: modelName,
        contents,
        config: restConfig,
      });
      return { response, modelUsed: modelName };
    } catch (err) {
      lastError = err;
      if (typeof onProgress === "function") {
        onProgress({
          type: "model_fallback",
          failedModel: modelName,
          reason: (err && err.message ? err.message : String(err)).slice(0, 120),
        });
      }
    }
  }
  throw lastError || new Error("All Gemini models in Tina cascade failed.");
}

// ============================================================================
// 4. Main Tina Admin Operations Execution Loop
// ============================================================================
async function runTinaAdminAgent({
  message,
  history = [],
  preferredModel = null,
  thinkingLevel = "minimal",
  confirmedActions = [],
  context = {},
  onProgress = null,
}) {
  const startTime = Date.now();
  const emit = (evt) => {
    if (typeof onProgress === "function") {
      try { onProgress(evt); } catch (_) {}
    }
  };

  const ai = getGenAIClient();
  const scopedTools = selectScopedTools(message);
  const functionDeclarations = scopedTools.map((t) => t.declaration);
  const confirmedSet = new Set(Array.isArray(confirmedActions) ? confirmedActions : []);
  const pendingConfirmations = [];
  const toolCallsExecuted = [];

  const recentHistory = Array.isArray(history) ? history.slice(-8) : [];
  const contents = [
    ...recentHistory.map((h) => ({
      role: h.role === "model" ? "model" : "user",
      parts: [{ text: String(h.text || h.content || "") }],
    })),
    { role: "user", parts: [{ text: String(message || "") }] },
  ];

  const baseConfig = {
    systemInstruction: TINA_SYSTEM_INSTRUCTION,
    temperature: 0.25,
    _thinkingLevel: thinkingLevel || "minimal",
  };
  if (functionDeclarations.length > 0) {
    baseConfig.tools = [{ functionDeclarations }];
  }

  emit({ type: "status", text: "Tina is analyzing..." });

  let modelUsed = preferredModel || MODEL_CASCADE[0];
  let finalReply = "";
  const MAX_TURNS = 5;

  for (let step = 0; step < MAX_TURNS; step++) {
    const { response, modelUsed: used } = await generateWithFallback(
      ai,
      contents,
      baseConfig,
      preferredModel,
      emit
    );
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
        const tool = toolRegistry.get(fc.name);
        const args = fc.args || {};

        if (!tool) {
          return {
            functionResponse: {
              name: fc.name,
              response: { error: "Unknown tool: " + fc.name },
            },
          };
        }

        const authCheck = checkGuardrailAuthorization(tool, args, confirmedSet);
        if (!authCheck.allowed) {
          pendingConfirmations.push(authCheck.pendingItem);
          return {
            functionResponse: {
              name: fc.name,
              response: {
                status: "CONFIRMATION_REQUIRED",
                summary: authCheck.pendingItem.summary,
                message: "Ask Susan or Max to approve this action before executing.",
              },
            },
          };
        }

        emit({ type: "tool_start", tool: fc.name });

        try {
          const result = await tool.handler(args, {
            ...context,
            ai,
            emit,
            getCache,
            setCache,
            clearCachePrefix,
            createAsyncJob,
            updateAsyncJob,
            getAsyncJob,
          });
          toolCallsExecuted.push({ tool: fc.name, ok: true });
          emit({ type: "tool_done", tool: fc.name, ok: true });
          return {
            functionResponse: {
              name: fc.name,
              response: result && typeof result === "object" ? result : { result },
            },
          };
        } catch (err) {
          const errMsg = err && err.message ? err.message : String(err);
          toolCallsExecuted.push({ tool: fc.name, ok: false, error: errMsg });
          emit({ type: "tool_done", tool: fc.name, ok: false });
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

  const latencyMs = Date.now() - startTime;
  emit({ type: "done", latencyMs, modelUsed });

  return {
    reply: finalReply || "Done.",
    modelUsed,
    latencyMs,
    toolCallsExecuted,
    pendingConfirmations,
  };
}

module.exports = {
  MODEL_CASCADE,
  toolRegistry,
  registerTool,
  getCache,
  setCache,
  clearCachePrefix,
  createAsyncJob,
  updateAsyncJob,
  getAsyncJob,
  runTinaAdminAgent,
};
