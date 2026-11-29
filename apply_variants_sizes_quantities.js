#!/usr/bin/env node
/**
 * apply_variants_sizes_quantities.js
 *
 * Safely and idempotently upgrades both `server.js` and `App.js` so members see
 * product sizes in American US units (fl oz, oz, lb, in), pack quantities, and
 * ALL CJ Dropshipping variants (with live hydration, clickable option tiles,
 * and a quantity picker).
 *
 * Usage:
 *   node apply_variants_sizes_quantities.js
 *   node apply_variants_sizes_quantities.js path/to/server.js path/to/App.js
 */

const fs = require('fs');
const path = require('path');

// ---------------- FILE DISCOVERY & IO HELPERS ---------------- //

const findFirstExistingFile = (candidates = []) => {
  for (const relPath of candidates) {
    if (!relPath) continue;
    const resolved = path.resolve(process.cwd(), relPath);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return resolved;
    }
  }
  return null;
};

const readNormalized = (filePath) => {
  const raw = fs.readFileSync(filePath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  return {
    text: raw.replace(/\r\n/g, '\n'),
    eol
  };
};

const writeWithOriginalEol = (filePath, normalizedText, eol) => {
  const backupPath = `${filePath}.variants_us_${Date.now()}.bak`;
  fs.copyFileSync(filePath, backupPath);
  const output = eol === '\r\n' ? normalizedText.replace(/\n/g, '\r\n') : normalizedText;
  fs.writeFileSync(filePath, output, 'utf8');
  return backupPath;
};

// ---------------- PART A: SERVER.JS PATCHER ---------------- //

const patchServerVariants = (serverPath) => {
  console.log(`\n🔧 Patching US-unit sizes, quantities & all-variants hydration in: ${serverPath}`);
  let { text, eol } = readNormalized(serverPath);
  let changesApplied = 0;

  // ---- A.1: Extend productSchema with sizeSummary, packQuantitySummary, variantsHydratedAt & rich variant fields ---- //
  const oldVariantsSchema = [
    '  variants: [{',
    '    sku: { type: String, required: true },',
    '    variantName: String, ',
    '    price: Number,',
    '    wholesalePriceUsd: Number,',
    '    imageUrl: String ',
    '  }],'
  ].join('\n');

  const oldVariantsSchemaTrim = [
    '  variants: [{',
    '    sku: { type: String, required: true },',
    '    variantName: String,',
    '    price: Number,',
    '    wholesalePriceUsd: Number,',
    '    imageUrl: String',
    '  }],'
  ].join('\n');

  const newVariantsSchema = [
    "  sizeSummary: { type: String, default: '' },",
    "  packQuantitySummary: { type: String, default: '' },",
    '  variantsHydratedAt: { type: Date, default: null },',
    '  variants: [{',
    "    vid: { type: String, default: '' },",
    '    sku: { type: String, required: true },',
    '    variantName: String,',
    "    variantKey: { type: String, default: '' },",
    "    sizeLabel: { type: String, default: '' },",
    "    packQuantity: { type: String, default: '' },",
    '    weightGrams: { type: Number, default: 0 },',
    "    dimensions: { type: String, default: '' },",
    '    price: Number,',
    '    wholesalePriceUsd: Number,',
    '    imageUrl: String',
    '  }],'
  ].join('\n');

  if (text.includes('variantsHydratedAt: { type: Date, default: null },')) {
    console.log('  ✓ [A.1] productSchema size/quantity & rich variant fields already present (skipped)');
  } else if (text.includes(oldVariantsSchema)) {
    text = text.replace(oldVariantsSchema, newVariantsSchema);
    changesApplied++;
    console.log('  ✅ [A.1] Extended productSchema with sizeSummary, packQuantitySummary & rich variant fields');
  } else if (text.includes(oldVariantsSchemaTrim)) {
    text = text.replace(oldVariantsSchemaTrim, newVariantsSchema);
    changesApplied++;
    console.log('  ✅ [A.1] Extended productSchema with sizeSummary, packQuantitySummary & rich variant fields');
  } else {
    throw new Error('[A.1] Could not find `variants: [{` block inside productSchema in server.js.');
  }

  // ---- A.2: Add US-unit size/quantity parser & hydrateProductVariantsFromCj helpers ---- //
  const resolveVariantAnchor = "// Resolves and caches a product's true CJ Variant ID (vid), Variant SKU (variantSku), weight (grams),";
  const variantHelpersBlock = [
    '// ---------------- PRODUCT SIZE (US UNITS), PACK QUANTITY & ALL-VARIANTS HYDRATION ENGINE ---------------- //',
    "const formatMetricToUsUnit = (value, rawUnit = '') => {",
    '  const num = Number(value);',
    "  if (!Number.isFinite(num) || num <= 0) return '';",
    "  const unit = String(rawUnit || '').toLowerCase().replace(/\\./g, '').replace(/\\s+/g, ' ').trim();",
    "  const fmt = (n) => n.toFixed(1).replace(/\\.0$/, '');",
    "  if (unit === 'fl oz' || unit === 'floz') return `${fmt(num)} fl oz`;",
    "  if (unit === 'oz') return `${fmt(num)} oz`;",
    "  if (unit === 'lb' || unit === 'lbs') return `${fmt(num)} lb`;",
    "  if (unit === 'ml') {",
    '    const flOz = num / 29.5735;',
    "    return `${flOz < 0.1 ? flOz.toFixed(2) : fmt(flOz)} fl oz`;",
    '  }',
    "  if (unit === 'l' || unit === 'liter' || unit === 'liters') {",
    '    const flOz = (num * 1000) / 29.5735;',
    "    return `${fmt(flOz)} fl oz`;",
    '  }',
    "  if (unit === 'g' || unit === 'gr' || unit === 'gram' || unit === 'grams') {",
    '    const oz = num / 28.3495;',
    "    if (oz >= 32) return `${fmt(oz / 16)} lb`;",
    "    return `${oz < 0.1 ? oz.toFixed(2) : fmt(oz)} oz`;",
    '  }',
    "  if (unit === 'kg') {",
    '    const lb = num * 2.20462;',
    "    return `${fmt(lb)} lb`;",
    '  }',
    "  return '';",
    '};',
    '',
    "const extractSizeAndQuantityFromText = (rawText = '') => {",
    "  const textStr = String(rawText || '').replace(/<[^>]*>?/gm, ' ').replace(/\\s+/g, ' ').trim();",
    "  if (!textStr) return { sizeLabel: '', packQuantity: '' };",
    '',
    '  // Prefer existing US units first, otherwise convert metric (ml, L, g, kg) to US fl oz / oz / lb',
    '  const usMatch = textStr.match(/\\b(\\d+(?:\\.\\d+)?)\\s*(fl\\.?\\s*oz|oz|lbs?)\\b/i);',
    '  const metricMatch = !usMatch && textStr.match(/\\b(\\d+(?:\\.\\d+)?)\\s*(ml|mL|L|liters?|g|gr|grams?|kg)\\b/i);',
    "  let sizeLabel = '';",
    '  if (usMatch) {',
    '    sizeLabel = formatMetricToUsUnit(parseFloat(usMatch[1]), usMatch[2]);',
    '  } else if (metricMatch) {',
    '    sizeLabel = formatMetricToUsUnit(parseFloat(metricMatch[1]), metricMatch[2]);',
    '  }',
    '',
    '  // Match pack quantities (e.g. 60 pcs, 3 pcs, 2 Pack, 5 Sheets, 30 Pairs, Set of 4, 5-Piece)',
    '  const qtyMatch =',
    '    textStr.match(/\\b(\\d+\\s*(?:pcs?|pieces?|packs?|count|ct|sheets?|patches?|pairs?|bottles?|jars?|tubes?|sticks?|capsules?|pads?|masks?|sets?))\\b/i) ||',
    '    textStr.match(/\\b(set\\s+of\\s+\\d+|\\d+[-\\s]piece(?:\\s+set)?)\\b/i);',
    '  const packQuantity = qtyMatch',
    "    ? qtyMatch[1].replace(/\\s+/g, ' ').replace(/\\bpcs?\\b/i, 'pcs').trim()",
    "    : '';",
    '',
    '  return { sizeLabel, packQuantity };',
    '};',
    '',
    '// Computes profit-protected retail price for an individual CJ variant using the parent product pricing rules',
    'const computeVariantRetailPrice = (variantWholesaleUsd, productDoc = {}) => {',
    '  const w = Number(Math.max(0.25, Number(variantWholesaleUsd) || Number(productDoc.wholesalePriceUsd) || 2.0).toFixed(2));',
    '  const markup = Number(productDoc.markupMultiplier || 6.5) || 6.5;',
    '  const shipCost = Math.max(5.25, Number(productDoc.shippingCostUsd || 7.84));',
    '  const shipAddon = productDoc.shippingIncludedInPrice !== false ? shipCost : 0;',
    '  const labelCost = productDoc.customLabelConfig?.enabled !== false',
    '    ? Number(productDoc.customLabelConfig?.packagingCostUsd || 1.95)',
    '    : 0;',
    '  const formulaPrice = Number(((w * markup) + shipAddon + labelCost).toFixed(2));',
    '  const allInUnitCost = Number((w + shipCost + labelCost).toFixed(2));',
    '  const minProfitFloor = Number(',
    '    Math.max(allInUnitCost + 8.00, ((w + labelCost + 6.00) / 0.75) + shipCost).toFixed(2)',
    '  );',
    '  return Number(Math.max(formulaPrice, minProfitFloor).toFixed(2));',
    '};',
    '',
    '// Fetches ALL variants (sizes in US fl oz/oz, shades, pack counts, weights & dimensions in inches) from CJ GET /product/query',
    'const hydrateProductVariantsFromCj = async (productDoc, { force = false, timeoutMs = 6500 } = {}) => {',
    '  if (!productDoc || !productDoc._id) return productDoc;',
    '',
    '  const existingVariants = Array.isArray(productDoc.variants) ? productDoc.variants : [];',
    '  const isSinglePlaceholder =',
    '    existingVariants.length <= 1 &&',
    "    (!existingVariants[0]?.variantName || existingVariants[0].variantName === 'Standard');",
    '  const hydratedMs = productDoc.variantsHydratedAt ? new Date(productDoc.variantsHydratedAt).getTime() : 0;',
    '  const isFreshlyHydrated = hydratedMs > 0 && (Date.now() - hydratedMs) < 7 * 24 * 60 * 60 * 1000;',
    '',
    '  if (!force && isFreshlyHydrated && !isSinglePlaceholder) {',
    '    return productDoc;',
    '  }',
    '',
    "  const fallbackParsed = extractSizeAndQuantityFromText(`${productDoc.title || ''} ${productDoc.description || ''}`);",
    '  const headers = getCjHeaders();',
    "  const pid = String(productDoc.cjPid || productDoc.rawCjData?.pid || '').trim();",
    "  const productSku = String(productDoc.cjSku || productDoc.rawCjData?.productSku || '').trim();",
    '',
    '  if (!headers || (!pid && !productSku) || /^(CUSTOM-|SBC-)/i.test(pid || productSku)) {',
    '    return {',
    '      ...productDoc,',
    '      sizeSummary: productDoc.sizeSummary || fallbackParsed.sizeLabel,',
    '      packQuantitySummary: productDoc.packQuantitySummary || fallbackParsed.packQuantity',
    '    };',
    '  }',
    '',
    '  try {',
    '    const queryUrl = pid',
    '      ? `${CJ_BASE_URL}/product/query?pid=${encodeURIComponent(pid)}`',
    '      : `${CJ_BASE_URL}/product/query?productSku=${encodeURIComponent(productSku)}`;',
    '',
    '    const cjRes = await Promise.race([',
    '      axios.get(queryUrl, { headers, timeout: timeoutMs }),',
    "      new Promise((_, reject) => setTimeout(() => reject(new Error('CJ variant hydration timeout')), timeoutMs))",
    '    ]);',
    '',
    '    const detail = cjRes?.data?.data;',
    '    const rawCjVariants = Array.isArray(detail?.variants) ? detail.variants : [];',
    '',
    '    if (rawCjVariants.length === 0) {',
    '      await Product.findByIdAndUpdate(productDoc._id, {',
    '        $set: {',
    '          sizeSummary: productDoc.sizeSummary || fallbackParsed.sizeLabel,',
    '          packQuantitySummary: productDoc.packQuantitySummary || fallbackParsed.packQuantity,',
    '          variantsHydratedAt: new Date()',
    '        }',
    '      }).catch(() => {});',
    '      return {',
    '        ...productDoc,',
    '        sizeSummary: productDoc.sizeSummary || fallbackParsed.sizeLabel,',
    '        packQuantitySummary: productDoc.packQuantitySummary || fallbackParsed.packQuantity,',
    '        variantsHydratedAt: new Date()',
    '      };',
    '    }',
    '',
    '    const mappedVariants = rawCjVariants.map((v, idx) => {',
    "      const vKey = String(v.variantKey || '').trim();",
    "      const vNameEn = String(v.variantNameEn || v.variantEn || '').trim();",
    "      const vStandard = String(v.variantStandard || '').trim();",
    '      const displayOptionName = vKey || vNameEn || vStandard || `Option ${idx + 1}`;',
    '      const parsedVariant = extractSizeAndQuantityFromText(',
    "        `${displayOptionName} ${vStandard} ${productDoc.title || ''}`",
    '      );',
    '      const rawWholesale = parseFloat(',
    "        String(v.variantSellPrice || v.sellPrice || detail.sellPrice || productDoc.wholesalePriceUsd || 2.0).split('-')[0].trim()",
    '      );',
    '      const vWholesale = Number.isFinite(rawWholesale) && rawWholesale > 0',
    '        ? Number(rawWholesale.toFixed(2))',
    '        : Number(productDoc.wholesalePriceUsd || 2.0);',
    '      const vRetail = computeVariantRetailPrice(vWholesale, productDoc);',
    '      const rawWeight = parseFloat(String(v.variantWeight || detail.productWeight || productDoc.estimatedWeightGrams || 0));',
    '      const weightGrams = Number.isFinite(rawWeight) && rawWeight > 0 ? Math.round(rawWeight) : Number(productDoc.estimatedWeightGrams || 120);',
    "      const toIn = (mmVal) => (Number(mmVal) / 25.4).toFixed(1).replace(/\\.0$/, '');",
    '      const dims = (v.variantLength && v.variantWidth && v.variantHeight)',
    '        ? `${toIn(v.variantLength)}" × ${toIn(v.variantWidth)}" × ${toIn(v.variantHeight)}"`',
    "        : '';",
    '',
    '      return {',
    "        vid: String(v.vid || '').trim(),",
    "        sku: String(v.variantSku || v.vid || productSku || `${productDoc._id}-${idx + 1}`).trim(),",
    '        variantName: displayOptionName,',
    '        variantKey: vKey,',
    '        sizeLabel: parsedVariant.sizeLabel || fallbackParsed.sizeLabel,',
    '        packQuantity: parsedVariant.packQuantity || fallbackParsed.packQuantity,',
    '        weightGrams,',
    '        dimensions: dims,',
    '        wholesalePriceUsd: vWholesale,',
    '        price: vRetail,',
    "        imageUrl: v.variantImage || productDoc.imageUrl || ''",
    '      };',
    '    });',
    '',
    '    const uniqueSizes = [...new Set(mappedVariants.map(v => v.sizeLabel).filter(Boolean))];',
    '    const uniqueQtys = [...new Set(mappedVariants.map(v => v.packQuantity).filter(Boolean))];',
    "    const sizeSummary = uniqueSizes.length > 0 ? uniqueSizes.slice(0, 4).join(' / ') : fallbackParsed.sizeLabel;",
    "    const packQuantitySummary = uniqueQtys.length > 0 ? uniqueQtys.slice(0, 3).join(' / ') : fallbackParsed.packQuantity;",
    '    const hydratedAt = new Date();',
    '',
    '    const updateFields = {',
    '      variants: mappedVariants,',
    '      sizeSummary,',
    '      packQuantitySummary,',
    '      variantsHydratedAt: hydratedAt,',
    "      ...(detail.pid ? { cjPid: String(detail.pid).trim() } : {}),",
    "      ...(detail.productSku ? { cjSku: String(detail.productSku).trim() } : {})",
    '    };',
    '',
    '    await Product.findByIdAndUpdate(productDoc._id, { $set: updateFields }).catch(() => {});',
    '',
    '    return {',
    '      ...productDoc,',
    '      ...updateFields',
    '    };',
    '  } catch (err) {',
    "    console.warn(`⚠️ Variant hydration fallback for ${productDoc.title || productDoc._id}:`, err.message);",
    '    return {',
    '      ...productDoc,',
    '      sizeSummary: productDoc.sizeSummary || fallbackParsed.sizeLabel,',
    '      packQuantitySummary: productDoc.packQuantitySummary || fallbackParsed.packQuantity',
    '    };',
    '  }',
    '};',
    ''
  ].join('\n');

  const oldServerHelperStart = '// ---------------- PRODUCT SIZE, PACK QUANTITY & ALL-VARIANTS HYDRATION ENGINE ---------------- //';
  if (text.includes('const formatMetricToUsUnit =')) {
    console.log('  ✓ [A.2] US-unit size/quantity parser & CJ variant hydration already present (skipped)');
  } else if (text.includes(oldServerHelperStart) && text.includes(resolveVariantAnchor)) {
    const hStart = text.indexOf(oldServerHelperStart);
    const hEnd = text.indexOf(resolveVariantAnchor);
    text = text.slice(0, hStart) + variantHelpersBlock + '\n' + text.slice(hEnd);
    changesApplied++;
    console.log('  ✅ [A.2] Upgraded server size/quantity parser & CJ variant hydration to American US units (fl oz, oz, lb, in)');
  } else if (text.includes(resolveVariantAnchor)) {
    text = text.replace(resolveVariantAnchor, `${variantHelpersBlock}\n${resolveVariantAnchor}`);
    changesApplied++;
    console.log('  ✅ [A.2] Added American US-unit size/quantity parser & live CJ all-variants hydration engine');
  } else {
    throw new Error('[A.2] Could not locate `resolveLiveCjVariantForProductOrItem` comment anchor in server.js.');
  }

  // ---- A.3: Protect already-hydrated multi-variants & populate US sizeSummary during syncCJCatalog ---- //
  const oldSyncSelect = "'_id title cjPid cjSku normalizedTitleKey customTitleLocked description seoAnswerCapsule markupMultiplier selectedLogisticName shippingCostUsd shippingIncludedInPrice customLabelConfig availableLogistics variants.sku rawCjData.pid'";
  const newSyncSelect = "'_id title cjPid cjSku normalizedTitleKey customTitleLocked description seoAnswerCapsule sizeSummary packQuantitySummary variantsHydratedAt markupMultiplier selectedLogisticName shippingCostUsd shippingIncludedInPrice customLabelConfig availableLogistics variants rawCjData.pid'";

  if (text.includes(oldSyncSelect)) {
    text = text.replace(oldSyncSelect, newSyncSelect);
    changesApplied++;
    console.log('  ✅ [A.3a] Included hydrated variants & size summaries in syncCJCatalog pre-load');
  }

  const oldSyncVariantsLine = '          variants: mappedVariants,';
  const newSyncVariantsBlock = [
    '          sizeSummary: existingProd?.sizeSummary || extractSizeAndQuantityFromText(`${effectiveTitle} ${rawDesc}`).sizeLabel,',
    '          packQuantitySummary: existingProd?.packQuantitySummary || extractSizeAndQuantityFromText(`${effectiveTitle} ${rawDesc}`).packQuantity,',
    '          // Preserve already-hydrated multi-variant list when /product/list only returns a single placeholder',
    '          variants: (Array.isArray(existingProd?.variants) && existingProd.variants.length > 1 && mappedVariants.length <= 1)',
    '            ? existingProd.variants',
    '            : mappedVariants,'
  ].join('\n');

  if (text.includes('Preserve already-hydrated multi-variant list')) {
    console.log('  ✓ [A.3b] syncCJCatalog already preserves hydrated multi-variants & size summaries (skipped)');
  } else if (text.includes(oldSyncVariantsLine)) {
    text = text.replace(oldSyncVariantsLine, newSyncVariantsBlock);
    changesApplied++;
    console.log('  ✅ [A.3b] Protected hydrated multi-variants & added US sizeSummary/packQuantitySummary in syncCJCatalog');
  }

  // ---- A.4: Upgrade GET /api/products/:id to support ?hydrateVariants=true ---- //
  const getProdByIdAnchor = "app.get('/api/products/:id', async (req, res) => {";
  const pwdResetAnchor = '// ---------------- PASSWORD RESET & AUTH ROUTES ---------------- //';

  const hydratedProdByIdRoute = [
    "app.get('/api/products/:id', async (req, res) => {",
    '  try {',
    "    const pid = String(req.params.id || '').trim();",
    '    if (!mongoose.Types.ObjectId.isValid(pid)) {',
    "      return res.status(404).json({ error: 'Product not found' });",
    '    }',
    "    let prod = await Product.findById(pid).select('-availableLogistics -seoAnswerCapsule -__v').lean();",
    '    if (!prod) {',
    "      return res.status(404).json({ error: 'Product not found' });",
    '    }',
    "    const shouldHydrate = req.query.hydrateVariants !== 'false';",
    "    if (shouldHydrate && typeof hydrateProductVariantsFromCj === 'function') {",
    "      prod = await hydrateProductVariantsFromCj(prod, { force: req.query.force === 'true' });",
    '    }',
    '    // Strip heavy rawCjData before returning to storefront',
    '    const { rawCjData, ...safeProduct } = prod;',
    "    res.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');",
    '    return res.status(200).json(safeProduct);',
    '  } catch (error) {',
    "    return res.status(500).json({ error: 'Failed to fetch product' });",
    '  }',
    '});',
    ''
  ].join('\n');

  if (text.includes("const shouldHydrate = req.query.hydrateVariants !== 'false';")) {
    console.log('  ✓ [A.4] GET /api/products/:id already supports live all-variants hydration (skipped)');
  } else if (text.includes(getProdByIdAnchor) && text.includes(pwdResetAnchor)) {
    const gStart = text.indexOf(getProdByIdAnchor);
    const gEnd = text.indexOf(pwdResetAnchor);
    text = text.slice(0, gStart) + hydratedProdByIdRoute + '\n' + text.slice(gEnd);
    changesApplied++;
    console.log('  ✅ [A.4] Upgraded GET /api/products/:id with live CJ all-variants hydration');
  } else if (text.includes(pwdResetAnchor)) {
    text = text.replace(pwdResetAnchor, `${hydratedProdByIdRoute}\n${pwdResetAnchor}`);
    changesApplied++;
    console.log('  ✅ [A.4] Added GET /api/products/:id with live CJ all-variants hydration');
  }

  if (changesApplied > 0) {
    const backupPath = writeWithOriginalEol(serverPath, text, eol);
    console.log(`  💾 Saved ${serverPath} (${changesApplied} change(s) applied). Backup: ${path.basename(backupPath)}`);
  } else {
    console.log(`  ℹ️ No changes needed for ${serverPath}.`);
  }
};

// ---------------- PART B: APP.JS PATCHER ---------------- //

const patchAppVariants = (appPath) => {
  console.log(`\n🔧 Patching US-unit sizes, quantities & all-variants UI in: ${appPath}`);
  let { text, eol } = readNormalized(appPath);
  let changesApplied = 0;

  // ---- B.1: Add US-unit extractDisplaySizeAndQty helpers right above ProductDetailModal ---- //
  const modalAnchor = 'const ProductDetailModal = ({';
  const sizeQtyHelperBlock = [
    '// Converts any metric volume/weight/dimension (ml, L, g, kg, mm) to American US units (fl oz, oz, lb, in)',
    "const convertSizeToUsUnits = (rawSize = '') => {",
    "  const s = String(rawSize || '').trim();",
    "  if (!s) return '';",
    "  const fmt = (n) => n.toFixed(1).replace(/\\.0$/, '');",
    '  // Already US units (e.g. "1.7 fl oz", "2 oz", "1 lb")',
    '  const usMatch = s.match(/^(\\d+(?:\\.\\d+)?)\\s*(fl\\.?\\s*oz|oz|lbs?)$/i);',
    '  if (usMatch) {',
    "    const u = usMatch[2].toLowerCase().replace(/\\./g, '').replace(/\\s+/g, ' ').trim();",
    "    return `${fmt(parseFloat(usMatch[1]))} ${u === 'floz' ? 'fl oz' : u.replace(/^lbs$/, 'lb')}`;",
    '  }',
    '  // Convert ml / L -> fl oz, g / kg -> oz / lb',
    '  const mMatch = s.match(/(\\d+(?:\\.\\d+)?)\\s*(ml|mL|L|liters?|g|gr|grams?|kg)\\b/i);',
    '  if (mMatch) {',
    '    const val = parseFloat(mMatch[1]);',
    '    const unit = mMatch[2].toLowerCase();',
    "    if (unit === 'ml') {",
    '      const flOz = val / 29.5735;',
    "      return `${flOz < 0.1 ? flOz.toFixed(2) : fmt(flOz)} fl oz`;",
    '    }',
    "    if (unit === 'l' || unit.startsWith('liter')) {",
    "      return `${fmt((val * 1000) / 29.5735)} fl oz`;",
    '    }',
    "    if (unit === 'kg') {",
    "      return `${fmt(val * 2.20462)} lb`;",
    '    }',
    '    const oz = val / 28.3495;',
    "    if (oz >= 32) return `${fmt(oz / 16)} lb`;",
    "    return `${oz < 0.1 ? oz.toFixed(2) : fmt(oz)} oz`;",
    '  }',
    '  return s;',
    '};',
    '',
    'const formatGramsToUsWeight = (grams = 0) => {',
    '  const g = Number(grams);',
    "  if (!Number.isFinite(g) || g <= 0) return '';",
    '  const oz = g / 28.3495;',
    "  const fmt = (n) => n.toFixed(1).replace(/\\.0$/, '');",
    "  if (oz >= 32) return `${fmt(oz / 16)} lb`;",
    "  return `${oz < 0.1 ? oz.toFixed(2) : fmt(oz)} oz`;",
    '};',
    '',
    "const formatDimensionsToInches = (rawDims = '') => {",
    "  const d = String(rawDims || '').trim();",
    "  if (!d) return '';",
    "  if (d.includes('\"') || /\\bin\\b/i.test(d)) return d;",
    '  const mmMatch = d.match(/(\\d+(?:\\.\\d+)?)\\s*[×x*]\\s*(\\d+(?:\\.\\d+)?)\\s*[×x*]\\s*(\\d+(?:\\.\\d+)?)\\s*mm/i);',
    '  if (mmMatch) {',
    "    const toIn = (v) => (parseFloat(v) / 25.4).toFixed(1).replace(/\\.0$/, '');",
    '    return `${toIn(mmMatch[1])}" × ${toIn(mmMatch[2])}" × ${toIn(mmMatch[3])}"`;',
    '  }',
    '  return d;',
    '};',
    '',
    '// Extracts customer-friendly US Size (e.g. 1.7 fl oz, 3.5 oz) and Pack Quantity (e.g. 60 pcs, 3-Piece Set)',
    'const extractDisplaySizeAndQty = (product = {}, activeVariant = null) => {',
    "  const rawDirectSize = String(activeVariant?.sizeLabel || product?.sizeSummary || '').trim();",
    '  const directSize = rawDirectSize',
    "    ? rawDirectSize.split('/').map((part) => convertSizeToUsUnits(part.trim())).filter(Boolean).join(' / ')",
    "    : '';",
    "  const directQty = String(activeVariant?.packQuantity || product?.packQuantitySummary || '').trim();",
    '  const weightGrams = Number(activeVariant?.weightGrams || product?.estimatedWeightGrams || 0);',
    '  const weightUsLabel = formatGramsToUsWeight(weightGrams);',
    '  if (directSize && directQty) {',
    '    return { sizeLabel: directSize, packQuantity: directQty, weightGrams, weightUsLabel };',
    '  }',
    '  const corpus = [',
    "    activeVariant?.variantName || '',",
    "    activeVariant?.variantKey || '',",
    "    product?.title || '',",
    "    typeof product?.description === 'string' ? product.description.slice(0, 260) : ''",
    "  ].join(' ');",
    '  const usMatch = corpus.match(/\\b(\\d+(?:\\.\\d+)?\\s*(?:fl\\.?\\s*oz|oz|lbs?))\\b/i);',
    '  const metricMatch = !usMatch && corpus.match(/\\b(\\d+(?:\\.\\d+)?\\s*(?:ml|mL|L|liters?|g|gr|grams?|kg))\\b/i);',
    '  const parsedSize = usMatch',
    '    ? convertSizeToUsUnits(usMatch[1])',
    '    : metricMatch',
    '    ? convertSizeToUsUnits(metricMatch[1])',
    "    : '';",
    '  const qtyMatch =',
    '    corpus.match(/\\b(\\d+\\s*(?:pcs?|pieces?|packs?|count|ct|sheets?|patches?|pairs?|bottles?|jars?|tubes?|sticks?|capsules?|pads?|masks?|sets?))\\b/i) ||',
    '    corpus.match(/\\b(set\\s+of\\s+\\d+|\\d+[-\\s]piece(?:\\s+set)?)\\b/i);',
    '  return {',
    '    sizeLabel: directSize || parsedSize,',
    "    packQuantity: directQty || (qtyMatch ? qtyMatch[1].replace(/\\s+/g, ' ').trim() : ''),",
    '    weightGrams,',
    '    weightUsLabel',
    '  };',
    '};',
    ''
  ].join('\n');

  const oldClientHelperStart = '// Extracts customer-friendly Size (e.g. 50ml, 1.7 fl oz) and Pack Quantity (e.g. 60 pcs, 3-Piece Set)';
  if (text.includes("const convertSizeToUsUnits = (rawSize = '') => {")) {
    console.log('  ✓ [B.1] US-unit extractDisplaySizeAndQty helpers already present (skipped)');
  } else if (text.includes(oldClientHelperStart) && text.includes(modalAnchor)) {
    const chStart = text.indexOf(oldClientHelperStart);
    const chEnd = text.indexOf(modalAnchor);
    text = text.slice(0, chStart) + sizeQtyHelperBlock + '\n' + text.slice(chEnd);
    changesApplied++;
    console.log('  ✅ [B.1] Upgraded extractDisplaySizeAndQty to American US units (fl oz, oz, lb, in)');
  } else if (text.includes(modalAnchor)) {
    text = text.replace(modalAnchor, `${sizeQtyHelperBlock}\n${modalAnchor}`);
    changesApplied++;
    console.log('  ✅ [B.1] Added US-unit extractDisplaySizeAndQty helpers');
  } else {
    throw new Error('[B.1] Could not find ProductDetailModal anchor in App.js.');
  }

  // ---- B.2: Upgrade ProductDetailModal with Live All-Variants Fetch, US Units, Visual Variant Tiles & Quantity Picker ---- //
  const pdmStartIdx = text.indexOf('const ProductDetailModal = ({');
  const pdmEndIdx = text.indexOf('const ProductCard = ({');

  if (pdmStartIdx === -1 || pdmEndIdx <= pdmStartIdx) {
    throw new Error('[B.2] Could not locate ProductDetailModal -> ProductCard range in App.js.');
  }

  const upgradedProductDetailModal = [
    'const ProductDetailModal = ({ product, onClose, onAddToCart, userBlueprint, hasCompletedQuiz, isFavorite = false, onToggleFavorite = null }) => {',
    '  const [selectedVariantIdx, setSelectedVariantIdx] = useState(0);',
    '  const [orderQuantity, setOrderQuantity] = useState(1);',
    '  const [hydratedProduct, setHydratedProduct] = useState(product);',
    '  const [isLoadingVariants, setIsLoadingVariants] = useState(false);',
    '',
    '  useEffect(() => {',
    '    setHydratedProduct(product);',
    '    setSelectedVariantIdx(0);',
    '    setOrderQuantity(1);',
    '    if (!product || !product._id) return undefined;',
    '',
    '    let cancelled = false;',
    '    setIsLoadingVariants(true);',
    '    fetch(`${API_BASE_URL}/api/products/${product._id}?hydrateVariants=true`)',
    '      .then((res) => (res.ok ? res.json() : null))',
    '      .then((fullProd) => {',
    '        if (!cancelled && fullProd && fullProd._id) {',
    '          setHydratedProduct((prev) => ({ ...(prev || {}), ...fullProd }));',
    '        }',
    '      })',
    '      .catch(() => {})',
    '      .finally(() => {',
    '        if (!cancelled) setIsLoadingVariants(false);',
    '      });',
    '',
    '    return () => {',
    '      cancelled = true;',
    '    };',
    '  }, [product]);',
    '',
    '  if (!product) return null;',
    '',
    '  const activeProd = hydratedProduct || product;',
    "  const title = activeProd.title || 'Untitled Product';",
    '  const variantsList = Array.isArray(activeProd.variants) ? activeProd.variants : [];',
    '  const hasVariants = variantsList.length > 0;',
    '  const safeIdx = selectedVariantIdx < variantsList.length ? selectedVariantIdx : 0;',
    '  const activeVariant = hasVariants ? variantsList[safeIdx] : activeProd;',
    '',
    '  const displayImage = activeVariant?.imageUrl || activeProd.imageUrl;',
    "  const formattedImageUrl = displayImage && displayImage.startsWith('//')",
    '    ? `https:${displayImage}`',
    '    : displayImage;',
    '',
    '  const itemPrice = Number(activeVariant?.price || activeProd.price || 0);',
    '  const unformattedInfo = typeof formatCustomerProductDescription === \'function\'',
    '    ? formatCustomerProductDescription(activeProd)',
    "    : String(activeProd.description || '').replace(/<[^>]*>?/gm, '');",
    "  const shippingTime = activeProd.rawCjData?.deliveryTime ? `${activeProd.rawCjData.deliveryTime} hours` : '7-12 Days';",
    '  const sizeQty = extractDisplaySizeAndQty(activeProd, activeVariant);',
    '  const bpMatch = evaluateBlueprintMatch(activeProd, userBlueprint, hasCompletedQuiz);',
    '',
    '  return (',
    '    <div style={{',
    "      position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh',",
    "      backgroundColor: 'rgba(92, 84, 84, 0.55)', backdropFilter: 'blur(3px)', zIndex: 1200,",
    "      display: 'flex', alignItems: 'center', justifyContent: 'center',",
    "      animation: 'fadeIn 0.3s ease', padding: '20px', boxSizing: 'border-box'",
    '    }} onClick={onClose}>',
    '      <div style={{',
    "        backgroundColor: '#FFF9F9', border: bpMatch.isMatch ? '2px solid #B38B8F' : '1px solid #E8C5C8',",
    "        borderRadius: '22px', padding: '28px', maxWidth: '600px', width: '100%',",
    "        boxShadow: '0 12px 36px rgba(92, 84, 84, 0.32)', position: 'relative',",
    "        maxHeight: '92vh', overflowY: 'auto', textAlign: 'left', boxSizing: 'border-box'",
    '      }} onClick={(e) => e.stopPropagation()}>',
    '',
    "        <button onClick={onClose} style={{ position: 'absolute', top: '15px', right: '20px', background: 'none', border: 'none', fontSize: '1.5rem', cursor: 'pointer', color: '#8A797A', zIndex: 5 }}>✕</button>",
    '',
    "        <div style={{ width: '100%', height: '240px', backgroundColor: '#FFF0F2', borderRadius: '14px', overflow: 'hidden', marginBottom: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', border: '1px solid #E8C5C8' }}>",
    "          <img src={logo} alt=\"Susan's Logo\" style={{ position: 'absolute', top: '10px', right: '10px', width: '35px', height: '35px', objectFit: 'contain', zIndex: 3, filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.2))' }} />",
    '          <span style={{',
    "            position: 'absolute', top: '10px', left: '10px',",
    "            backgroundColor: 'rgba(92, 84, 84, 0.88)', color: '#FFFFFF',",
    "            padding: '5px 12px', borderRadius: '14px', fontSize: '0.78rem',",
    "            fontFamily: \"'Cormorant Garamond', serif\", fontWeight: 'bold', letterSpacing: '0.5px', zIndex: 3",
    '          }}>',
    '            {activeProd.essentialSlotLabel || bpMatch.ritualStep}',
    '          </span>',
    '          {bpMatch.isMatch && (',
    '            <span style={{',
    "              position: 'absolute', bottom: '10px', left: '10px',",
    "              background: 'linear-gradient(135deg, #B38B8F 0%, #D4A5A9 100%)',",
    "              color: '#FFFFFF', padding: '5px 13px', borderRadius: '14px',",
    "              fontSize: '0.8rem', fontFamily: 'sans-serif', fontWeight: 'bold',",
    "              boxShadow: '0 3px 10px rgba(179, 139, 143, 0.45)', zIndex: 3",
    '            }}>',
    '              ✨ Matches Your Blueprint ({bpMatch.matchScore}% Fit)',
    '            </span>',
    '          )}',
    '          {formattedImageUrl ? (',
    "            <img src={formattedImageUrl} alt={title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />",
    '          ) : (',
    "            <span style={{ color: '#B38B8F', fontStyle: 'italic' }}>Susan&apos;s Select SKU</span>",
    '          )}',
    '        </div>',
    '',
    "        <h2 style={{ fontFamily: \"'Cormorant Garamond', serif\", fontSize: '1.85rem', color: '#5C5454', margin: '0 0 6px 0', lineHeight: '1.25' }}>{title}</h2>",
    '',
    "        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>",
    "          <p style={{ fontFamily: \"'Cormorant Garamond', serif\", fontSize: '1.6rem', color: '#B38B8F', fontWeight: 'bold', margin: 0 }}>",
    '            ${itemPrice.toFixed(2)}',
    '          </p>',
    "          <p style={{ fontFamily: 'sans-serif', fontSize: '0.85rem', color: '#A89999', margin: 0, display: 'flex', alignItems: 'center', gap: '5px' }}>",
    '            ✈️ Ships globally ({shippingTime})',
    '          </p>',
    '        </div>',
    '',
    '        {/* Size, Pack Quantity & Variant Specs Strip (US Units) */}',
    "        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: '14px', padding: '10px 13px', backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #E8C5C8', fontFamily: 'sans-serif', fontSize: '0.8rem', color: '#5C5454' }}>",
    '          {sizeQty.sizeLabel && (',
    "            <span style={{ backgroundColor: '#FFF0F2', border: '1px solid #B38B8F', borderRadius: '10px', padding: '3px 10px', fontWeight: 'bold' }}>",
    '              📏 Size: {sizeQty.sizeLabel}',
    '            </span>',
    '          )}',
    '          {sizeQty.packQuantity && (',
    "            <span style={{ backgroundColor: '#F6FBF7', border: '1px solid #A5D6A7', color: '#2E7D32', borderRadius: '10px', padding: '3px 10px', fontWeight: 'bold' }}>",
    '              📦 Pack Qty: {sizeQty.packQuantity}',
    '            </span>',
    '          )}',
    '          {sizeQty.weightUsLabel && (',
    "            <span style={{ backgroundColor: '#FFF9F9', border: '1px solid #E8C5C8', color: '#736A6A', borderRadius: '10px', padding: '3px 9px' }}>",
    '              ⚖️ Weight: {sizeQty.weightUsLabel}',
    '            </span>',
    '          )}',
    '          {activeVariant?.dimensions && (',
    "            <span style={{ backgroundColor: '#FFF9F9', border: '1px solid #E8C5C8', color: '#736A6A', borderRadius: '10px', padding: '3px 9px' }}>",
    '              📐 {formatDimensionsToInches(activeVariant.dimensions)}',
    '            </span>',
    '          )}',
    "          <span style={{ marginLeft: 'auto', color: '#8A797A', fontSize: '0.76rem', fontWeight: 'bold' }}>",
    "            {isLoadingVariants ? '⏳ Loading all options...' : `🎨 ${Math.max(1, variantsList.length)} Option${variantsList.length === 1 ? '' : 's'} Available`}",
    '          </span>',
    '        </div>',
    '',
    '        {/* All Variants / Sizes / Shades Visual Selector */}',
    '        {hasVariants && variantsList.length > 1 && (',
    "          <div style={{ marginBottom: '16px', padding: '12px 14px', backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1.5px solid #B38B8F' }} onClick={(e) => e.stopPropagation()}>",
    "            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '6px' }}>",
    "              <label style={{ fontFamily: \"'Cormorant Garamond', serif\", fontSize: '1.15rem', fontWeight: 'bold', color: '#5C5454' }}>",
    '                Select Size / Variant ({variantsList.length} Options):',
    '              </label>',
    "              <span style={{ fontFamily: 'sans-serif', fontSize: '0.76rem', color: '#B38B8F', fontWeight: 'bold' }}>",
    '                Selected: {activeVariant?.variantName || `Option ${safeIdx + 1}`}',
    '              </span>',
    '            </div>',
    '',
    "            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))', gap: '8px', maxHeight: '210px', overflowY: 'auto', paddingRight: '2px' }}>",
    '              {variantsList.map((v, idx) => {',
    '                const isSel = idx === safeIdx;',
    "                const vImg = v.imageUrl && v.imageUrl.startsWith('//') ? `https:${v.imageUrl}` : v.imageUrl;",
    '                const vLabel = v.variantName && v.variantName !== v.sku ? v.variantName : `Option ${idx + 1}`;',
    "                const vUsSize = convertSizeToUsUnits(v.sizeLabel || '');",
    '                return (',
    '                  <button',
    '                    key={v.vid || v.sku || idx}',
    '                    type="button"',
    '                    onClick={() => setSelectedVariantIdx(idx)}',
    '                    style={{',
    "                      display: 'flex',",
    "                      alignItems: 'center',",
    "                      gap: '8px',",
    "                      padding: '8px 9px',",
    "                      borderRadius: '10px',",
    "                      border: isSel ? '2px solid #B38B8F' : '1px solid #E8C5C8',",
    "                      backgroundColor: isSel ? '#FFF0F2' : '#FFFDFD',",
    "                      textAlign: 'left',",
    "                      cursor: 'pointer',",
    "                      transition: 'all 0.18s ease'",
    '                    }}',
    '                  >',
    '                    {vImg && (',
    '                      <img',
    '                        src={vImg}',
    '                        alt={vLabel}',
    "                        style={{ width: '34px', height: '34px', borderRadius: '6px', objectFit: 'cover', flexShrink: 0, border: '1px solid #E8C5C8' }}",
    "                        onError={(e) => { e.target.style.display = 'none'; }}",
    '                      />',
    '                    )}',
    "                    <div style={{ minWidth: 0, flex: 1 }}>",
    "                      <div style={{ fontFamily: 'sans-serif', fontSize: '0.75rem', fontWeight: isSel ? 'bold' : '600', color: '#5C5454', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>",
    '                        {vLabel}',
    '                      </div>',
    '                      {(vUsSize || v.packQuantity) && (',
    "                        <div style={{ fontFamily: 'sans-serif', fontSize: '0.67rem', color: '#8A797A' }}>",
    "                          {[vUsSize, v.packQuantity].filter(Boolean).join(' • ')}",
    '                        </div>',
    '                      )}',
    "                      <div style={{ fontFamily: 'sans-serif', fontSize: '0.74rem', fontWeight: 'bold', color: '#B38B8F' }}>",
    '                        ${Number(v.price || itemPrice).toFixed(2)}',
    '                      </div>',
    '                    </div>',
    '                  </button>',
    '                );',
    '              })}',
    '            </div>',
    '          </div>',
    '        )}',
    '',
    '        {/* Skin Type & Skin Condition Pill Rows */}',
    "        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px', padding: '12px 14px', backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #E8C5C8' }}>",
    "          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>",
    "            <span style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#8A797A', fontFamily: 'sans-serif', marginRight: '2px' }}>",
    '              Best for:',
    '            </span>',
    '            {bpMatch.skinTypes.map((st, i) => {',
    '              const isHighlighted = bpMatch.matchesSkinTypePill(st);',
    '              return (',
    '                <span',
    '                  key={`modal-st-${i}`}',
    '                  style={{',
    "                    fontSize: '0.76rem',",
    "                    fontFamily: 'sans-serif',",
    "                    padding: '3px 9px',",
    "                    borderRadius: '12px',",
    "                    fontWeight: isHighlighted ? 'bold' : '600',",
    "                    backgroundColor: isHighlighted ? '#F2D4D7' : '#FFF0F2',",
    "                    color: isHighlighted ? '#5C5454' : '#736A6A',",
    "                    border: isHighlighted ? '1.5px solid #B38B8F' : '1px solid #E8C5C8'",
    '                  }}',
    '                >',
    '                  {isHighlighted ? `✓ ${st} Skin` : `${st} Skin`}',
    '                </span>',
    '              );',
    '            })}',
    '          </div>',
    '',
    "          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>",
    "            <span style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#8A797A', fontFamily: 'sans-serif', marginRight: '2px' }}>",
    '              Targets:',
    '            </span>',
    '            {bpMatch.skinConcerns.map((sc, i) => {',
    '              const isHighlighted = bpMatch.matchesConcernPill(sc);',
    '              return (',
    '                <span',
    '                  key={`modal-sc-${i}`}',
    '                  style={{',
    "                    fontSize: '0.76rem',",
    "                    fontFamily: 'sans-serif',",
    "                    padding: '3px 9px',",
    "                    borderRadius: '12px',",
    "                    fontWeight: isHighlighted ? 'bold' : '600',",
    "                    backgroundColor: isHighlighted ? '#F2D4D7' : '#F6FBF7',",
    "                    color: isHighlighted ? '#5C5454' : '#2E7D32',",
    "                    border: isHighlighted ? '1.5px solid #B38B8F' : '1px solid #A5D6A7'",
    '                  }}',
    '                >',
    '                  {isHighlighted ? `✨ ${sc}` : sc}',
    '                </span>',
    '              );',
    '            })}',
    '          </div>',
    '        </div>',
    '',
    '        {/* 📝 Blueprint Compatibility Check Box */}',
    '        <div style={{',
    "          marginBottom: '18px',",
    "          padding: '15px 16px',",
    "          borderRadius: '14px',",
    "          backgroundColor: bpMatch.isMatch ? '#FFF0F2' : '#FFFFFF',",
    "          border: bpMatch.isMatch ? '1.5px solid #B38B8F' : '1px solid #E8C5C8',",
    "          boxShadow: '0 4px 12px rgba(232, 197, 200, 0.15)'",
    '        }}>',
    "          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>",
    "            <strong style={{ fontFamily: \"'Cormorant Garamond', serif\", fontSize: '1.2rem', color: '#5C5454' }}>",
    '              📝 Blueprint Compatibility Check',
    '            </strong>',
    '            <span style={{',
    "              fontSize: '0.75rem',",
    "              fontFamily: 'sans-serif',",
    "              fontWeight: 'bold',",
    "              padding: '3px 9px',",
    "              borderRadius: '10px',",
    "              backgroundColor: bpMatch.sensitivitySafe ? '#F6FBF7' : '#FFF8E7',",
    "              color: bpMatch.sensitivitySafe ? '#2E7D32' : '#B26A00',",
    "              border: `1px solid ${bpMatch.sensitivitySafe ? '#A5D6A7' : '#FFE082'}`",
    '            }}>',
    "              {bpMatch.sensitivitySafe ? '🛡️ ' : '⚡ '}{bpMatch.sensitivityLabel}",
    '            </span>',
    '          </div>',
    '',
    '          {bpMatch.hasValidBlueprint ? (',
    '            <div>',
    '              {bpMatch.matchedTraits.length > 0 ? (',
    "                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: bpMatch.cautionNote ? '8px' : '10px' }}>",
    '                  {bpMatch.matchedTraits.map((trait, idx) => (',
    '                    <span',
    '                      key={idx}',
    '                      style={{',
    "                        backgroundColor: '#FFFFFF',",
    "                        color: '#5C5454',",
    "                        border: '1px solid #B38B8F',",
    "                        borderRadius: '10px',",
    "                        padding: '4px 10px',",
    "                        fontSize: '0.78rem',",
    "                        fontFamily: 'sans-serif',",
    "                        fontWeight: 'bold'",
    '                      }}',
    '                    >',
    '                      {trait}',
    '                    </span>',
    '                  ))}',
    '                </div>',
    '              ) : (',
    "                <p style={{ margin: '0 0 8px 0', fontSize: '0.84rem', color: '#736A6A', fontFamily: 'sans-serif' }}>",
    "                  General boutique essential — formulated primarily for {bpMatch.skinTypes.join(', ')} skin and {bpMatch.skinConcerns.join(', ')}.",
    '                </p>',
    '              )}',
    '              {bpMatch.cautionNote && (',
    "                <div style={{ padding: '8px 10px', borderRadius: '8px', backgroundColor: '#FFF8E7', border: '1px solid #FFE082', color: '#B26A00', fontSize: '0.8rem', fontFamily: 'sans-serif', marginBottom: '8px' }}>",
    '                  ⚠️ <strong>Sensitivity Note:</strong> {bpMatch.cautionNote}',
    '                </div>',
    '              )}',
    '            </div>',
    '          ) : (',
    "            <p style={{ margin: '0 0 8px 0', fontSize: '0.83rem', color: '#8A797A', fontFamily: 'sans-serif', fontStyle: 'italic' }}>",
    '              Complete your 10-step Beauty Blueprint Quiz in your Member Sanctuary to unlock live personalized compatibility scoring on every product.',
    '            </p>',
    '          )}',
    '',
    '          {bpMatch.keyActives && bpMatch.keyActives.length > 0 && (',
    "            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', borderTop: '1px dashed #E8C5C8', paddingTop: '8px', marginTop: '4px' }}>",
    "              <span style={{ fontSize: '0.76rem', color: '#8A797A', fontFamily: 'sans-serif', fontWeight: 'bold' }}>",
    '                Key Actives &amp; Highlights:',
    '              </span>',
    '              {bpMatch.keyActives.map((act, idx) => (',
    "                <span key={idx} style={{ fontSize: '0.74rem', fontFamily: 'sans-serif', backgroundColor: '#FFF9F9', color: '#B38B8F', border: '1px solid #E8C5C8', borderRadius: '8px', padding: '2px 8px', fontWeight: 'bold' }}>",
    '                  ✦ {act}',
    '                </span>',
    '              ))}',
    '            </div>',
    '          )}',
    '        </div>',
    '',
    '        {unformattedInfo && (',
    "          <p style={{ fontFamily: 'sans-serif', fontSize: '0.94rem', color: '#736A6A', lineHeight: '1.6', margin: '0 0 18px 0' }}>",
    '            {unformattedInfo}',
    '          </p>',
    '        )}',
    '',
    '        {/* Quantity Selector + Add to Ritual Button */}',
    "        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '10px' }}>",
    "          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', backgroundColor: '#FFFFFF', border: '1px solid #B38B8F', borderRadius: '25px', padding: '6px 12px' }}>",
    "            <span style={{ fontFamily: 'sans-serif', fontSize: '0.78rem', color: '#8A797A', fontWeight: 'bold' }}>Qty:</span>",
    '            <button',
    '              type="button"',
    '              onClick={() => setOrderQuantity((q) => Math.max(1, q - 1))}',
    "              style={{ background: '#F2D4D7', border: '1px solid #E8C5C8', borderRadius: '50%', width: '26px', height: '26px', cursor: 'pointer', fontWeight: 'bold', color: '#5C5454' }}",
    '            >',
    '              -',
    '            </button>',
    "            <span style={{ fontFamily: 'sans-serif', fontSize: '0.95rem', fontWeight: 'bold', color: '#5C5454', minWidth: '20px', textAlign: 'center' }}>{orderQuantity}</span>",
    '            <button',
    '              type="button"',
    '              onClick={() => setOrderQuantity((q) => Math.min(20, q + 1))}',
    "              style={{ background: '#F2D4D7', border: '1px solid #E8C5C8', borderRadius: '50%', width: '26px', height: '26px', cursor: 'pointer', fontWeight: 'bold', color: '#5C5454' }}",
    '            >',
    '              +',
    '            </button>',
    '          </div>',
    '',
    '          <button',
    '            type="button"',
    '            onClick={() => {',
    '              onAddToCart({',
    '                ...activeProd,',
    '                vid: activeVariant?.vid || activeProd.vid || \'\',',
    '                sku: activeVariant?.sku || activeProd.sku || activeProd._id,',
    '                price: itemPrice,',
    '                quantity: orderQuantity,',
    '                selectedVariantName: activeVariant?.variantName,',
    '                imageUrl: activeVariant?.imageUrl || activeProd.imageUrl,',
    '                title: title',
    '              });',
    '              onClose();',
    '            }}',
    "            style={{ flex: 1, backgroundColor: '#F2D4D7', border: '1px solid #B38B8F', color: '#5C5454', padding: '12px 20px', borderRadius: '25px', fontFamily: \"'Cormorant Garamond', serif\", fontSize: '1.2rem', fontWeight: 'bold', cursor: 'pointer', transition: 'all 0.3s ease' }}",
    '          >',
    '            Add to Ritual ✧ (${(itemPrice * orderQuantity).toFixed(2)})',
    '          </button>',
    '        </div>',
    '',
    '        {onToggleFavorite && (',
    '          <button',
    '            type="button"',
    '            onClick={() => onToggleFavorite(activeProd)}',
    '            style={{',
    "              backgroundColor: isFavorite ? '#FFF0F2' : '#FFFFFF',",
    "              border: isFavorite ? '1.5px solid #B38B8F' : '1px solid #E8C5C8',",
    "              color: isFavorite ? '#B38B8F' : '#5C5454',",
    "              padding: '10px 20px',",
    "              borderRadius: '25px',",
    "              fontFamily: \"'Cormorant Garamond', serif\",",
    "              fontSize: '1.1rem',",
    "              fontWeight: 'bold',",
    "              cursor: 'pointer',",
    "              width: '100%',",
    "              transition: 'all 0.25s ease'",
    '            }}',
    '          >',
    "            {isFavorite ? '♥ Saved to Favorites' : '♡ Save to Favorites'}",
    '          </button>',
    '        )}',
    '      </div>',
    '    </div>',
    '  );',
    '};',
    ''
  ].join('\n');

  if (text.includes('sizeQty.weightUsLabel')) {
    console.log('  ✓ [B.2] ProductDetailModal already upgraded with US units, live all-variants & quantity picker (skipped)');
  } else {
    text = text.slice(0, pdmStartIdx) + upgradedProductDetailModal + '\n' + text.slice(pdmEndIdx);
    changesApplied++;
    console.log('  ✅ [B.2] Upgraded ProductDetailModal with US units (fl oz, oz, in), live CJ all-variants hydration & quantity picker');
  }

  // ---- B.3: Display US Size, Pack Quantity & Variant Count Pills on ProductCard ---- //
  const pcStartIdx = text.indexOf('const ProductCard = ({');
  const pcEndIdx = text.indexOf('const ElegantInput = ({');

  if (pcStartIdx === -1 || pcEndIdx <= pcStartIdx) {
    throw new Error('[B.3] Could not locate ProductCard -> ElegantInput range in App.js.');
  }

  let pcSection = text.slice(pcStartIdx, pcEndIdx);
  let pcChanged = false;

  if (!pcSection.includes('const cardSizeQty = extractDisplaySizeAndQty(product, activeVariant);')) {
    const priceLineAnchor = "        <p style={{ fontFamily: \"'Cormorant Garamond', serif\", fontSize: '1.38rem', color: '#B38B8F', fontWeight: 'bold', margin: '0 0 4px 0' }}>";
    const cardSizeVarOld = '  const itemPrice = activeVariant?.price || product.price || 0;';
    const cardSizeVarNew = [
      '  const itemPrice = activeVariant?.price || product.price || 0;',
      '  const cardSizeQty = extractDisplaySizeAndQty(product, activeVariant);',
      '  const totalVariantOptions = Array.isArray(product.variants) ? product.variants.length : 1;'
    ].join('\n');

    if (pcSection.includes(cardSizeVarOld)) {
      pcSection = pcSection.replace(cardSizeVarOld, cardSizeVarNew);
      pcChanged = true;
    }

    const sizeBadgeRow = [
      priceLineAnchor,
      '          ${parseFloat(itemPrice).toFixed(2)}',
      '        </p>',
      '',
      '        {/* US Size, Pack Quantity & Variant Count Pills */}',
      '        {(cardSizeQty.sizeLabel || cardSizeQty.packQuantity || totalVariantOptions > 1) && (',
      "          <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: '5px', marginBottom: '8px', fontFamily: 'sans-serif', fontSize: '0.7rem' }}>",
      '            {cardSizeQty.sizeLabel && (',
      "              <span style={{ backgroundColor: '#FFF0F2', color: '#5C5454', border: '1px solid #B38B8F', borderRadius: '9px', padding: '2px 7px', fontWeight: 'bold' }}>",
      '                📏 {cardSizeQty.sizeLabel}',
      '              </span>',
      '            )}',
      '            {cardSizeQty.packQuantity && (',
      "              <span style={{ backgroundColor: '#F6FBF7', color: '#2E7D32', border: '1px solid #A5D6A7', borderRadius: '9px', padding: '2px 7px', fontWeight: 'bold' }}>",
      '                📦 {cardSizeQty.packQuantity}',
      '              </span>',
      '            )}',
      '            {totalVariantOptions > 1 && (',
      "              <span style={{ backgroundColor: '#FFF9F9', color: '#B38B8F', border: '1px solid #E8C5C8', borderRadius: '9px', padding: '2px 7px', fontWeight: 'bold' }}>",
      '                🎨 {totalVariantOptions} Options',
      '              </span>',
      '            )}',
      '          </div>',
      '        )}'
    ].join('\n');

    const oldPriceBlock = [
      priceLineAnchor,
      '          ${parseFloat(itemPrice).toFixed(2)}',
      '        </p>'
    ].join('\n');

    if (pcSection.includes(oldPriceBlock)) {
      pcSection = pcSection.replace(oldPriceBlock, sizeBadgeRow);
      pcChanged = true;
      console.log('  ✅ [B.3] Added US Size, Pack Quantity & Options Count pills to ProductCard');
    }
  } else {
    console.log('  ✓ [B.3] ProductCard already displays Size, Pack Quantity & Options Count pills (skipped)');
  }

  if (pcChanged) {
    text = text.slice(0, pcStartIdx) + pcSection + text.slice(pcEndIdx);
    changesApplied++;
  }

  // ---- B.4: Honor multi-quantity additions in handleAddToCart ---- //
  const oldAddCartSet = [
    '    setCart(prevCart => {',
    '      const existingItem = prevCart.find(item => item.sku === product.sku);',
    '      if (existingItem) {',
    '        return prevCart.map(item => item.sku === product.sku ? { ...item, quantity: item.quantity + 1 } : item);',
    '      }',
    '      return [...prevCart, { ...product, quantity: 1 }];',
    '    });'
  ].join('\n');

  const newAddCartSet = [
    '    const addQty = Math.max(1, Number(product?.quantity) || 1);',
    '    setCart(prevCart => {',
    '      const existingItem = prevCart.find(item => item.sku === product.sku);',
    '      if (existingItem) {',
    '        return prevCart.map(item => item.sku === product.sku ? { ...item, quantity: item.quantity + addQty } : item);',
    '      }',
    '      return [...prevCart, { ...product, quantity: addQty }];',
    '    });'
  ].join('\n');

  if (text.includes('const addQty = Math.max(1, Number(product?.quantity) || 1);')) {
    console.log('  ✓ [B.4] handleAddToCart already supports multi-quantity additions (skipped)');
  } else if (text.includes(oldAddCartSet)) {
    text = text.replace(oldAddCartSet, newAddCartSet);
    changesApplied++;
    console.log('  ✅ [B.4] Updated handleAddToCart to honor selected quantity from ProductDetailModal');
  }

  if (changesApplied > 0) {
    const backupPath = writeWithOriginalEol(appPath, text, eol);
    console.log(`  💾 Saved ${appPath} (${changesApplied} change(s) applied). Backup: ${path.basename(backupPath)}`);
  } else {
    console.log(`  ℹ️ No changes needed for ${appPath}.`);
  }
};

// ---------------- MAIN EXECUTION ---------------- //

try {
  const cliServerArg = process.argv[2];
  const cliAppArg = process.argv[3];

  const serverPath = findFirstExistingFile([
    cliServerArg,
    'server.js',
    'server_2.js'
  ]);

  const appPath = findFirstExistingFile([
    cliAppArg,
    'client/src/App.js',
    'src/App.js',
    'App.js',
    'App_2.js'
  ]);

  if (!serverPath) {
    throw new Error('Could not locate server.js. Pass it explicitly: node apply_variants_sizes_quantities.js path/to/server.js path/to/App.js');
  }
  if (!appPath) {
    throw new Error('Could not locate App.js. Pass it explicitly: node apply_variants_sizes_quantities.js path/to/server.js path/to/App.js');
  }

  patchServerVariants(serverPath);
  patchAppVariants(appPath);

  console.log('\n✨ Product US Sizes (fl oz / oz / lb / in), Pack Quantities & All CJ Variants applied successfully!');
  console.log('Next steps:');
  console.log(`  1. Syntax-check backend:  node --check "${serverPath}"`);
  console.log('  2. Build React frontend:  cd client && npm run build');
  console.log('  3. Commit & push to Render.');
} catch (err) {
  console.error('\n❌ Variants/Sizes/Quantities patch failed:', err.message);
  process.exit(1);
}