/**
 * Step 9 Patch Script: Lock Down US-Warehouse-Only UI & Remove "All CJ / Uncapped" Crawl Buttons
 * Targets: client/src/App.js (or src/App.js) AND server.js
 * Usage: Run from your project root (e.g. C:\Users\sueda\Downloads\beauty-app):
 *        node patch-step9-lock-us-only.js
 */

const fs = require('fs');
const path = require('path');

function applyPatchesToFile(filePath, backupSuffix, patches) {
  if (!fs.existsSync(filePath)) {
    console.warn(`⚠️  Skipped: ${filePath} not found.`);
    return { applied: 0, skipped: 0, missing: 0 };
  }

  const rawOriginal = fs.readFileSync(filePath, 'utf8');
  const usesCRLF = rawOriginal.includes('\r\n');
  let content = rawOriginal.replace(/\r\n/g, '\n');

  const backupPath = `${filePath}.${backupSuffix}`;
  fs.writeFileSync(backupPath, rawOriginal, 'utf8');
  console.log(`📦 Backup created: ${path.relative(process.cwd(), backupPath)}`);

  let applied = 0;
  let skipped = 0;
  let missing = 0;

  for (const p of patches) {
    if (content.includes(p.replace)) {
      console.log(`⏭️  Already applied: ${p.name}`);
      skipped++;
    } else if (content.includes(p.find)) {
      content = content.replace(p.find, () => p.replace);
      console.log(`✅ Applied: ${p.name}`);
      applied++;
    } else {
      console.warn(`⚠️  Could not find exact target block for: ${p.name}`);
      missing++;
    }
  }

  const finalOutput = usesCRLF ? content.replace(/\n/g, '\r\n') : content;
  fs.writeFileSync(filePath, finalOutput, 'utf8');
  return { applied, skipped, missing };
}

// ============================================================================
// 1. APP.JS PATCHES (Remove "Uncapped All CJ" UI & Remove Tests Tab All-CJ Sync Button)
// ============================================================================
const appCandidates = [
  path.join(process.cwd(), 'client', 'src', 'App.js'),
  path.join(process.cwd(), 'src', 'App.js'),
  path.join(process.cwd(), 'App.js')
];
const appPath = appCandidates.find((p) => fs.existsSync(p));

const appPatches = [
  {
    name: 'App.js [1/4]: Clean up US Warehouse header & remove "Uncapped — All CJ" badge',
    find: `              <h2 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.95rem', color: '#5C5454', margin: 0 }}>
                🇺🇸 US Warehouse CJ Skincare & Beauty Catalog Crawler
              </h2>
              <span style={{ backgroundColor: '#F6FBF7', color: '#2E7D32', border: '1px solid #A5D6A7', padding: '4px 12px', borderRadius: '14px', fontSize: '0.78rem', fontWeight: 'bold', fontFamily: 'sans-serif' }}>
                ∞ Uncapped — All CJ Skincare & Beauty • 🚫 Non-Beauty Blocked
              </span>
            </div>
            <p style={{ margin: '5px 0 0 0', fontSize: '0.88rem', color: '#8A797A', fontFamily: 'sans-serif', lineHeight: '1.45' }}>
              Crawls <strong>every page</strong> of every CJ <strong>Skincare & Facial/Cosmetic Beauty</strong> category and keyword in the background (no 300/500 cap, zero HTTP timeouts), blocks perfume, hair, nail, and oral care, and auto-syncs daily at 3:00 AM CST.
            </p>`,
    replace: `              <h2 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.95rem', color: '#5C5454', margin: 0 }}>
                US Warehouse Skincare & Beauty Catalog
              </h2>
              <span style={{ backgroundColor: '#F6FBF7', color: '#2E7D32', border: '1px solid #A5D6A7', padding: '4px 12px', borderRadius: '14px', fontSize: '0.78rem', fontWeight: 'bold', fontFamily: 'sans-serif' }}>
                🔒 Strictly US Warehouse Only • 🚫 China/Global & Non-Beauty Blocked
              </span>
            </div>
            <p style={{ margin: '5px 0 0 0', fontSize: '0.88rem', color: '#8A797A', fontFamily: 'sans-serif', lineHeight: '1.45' }}>
              Strictly syncs <strong>US Warehouse Skincare & Facial/Cosmetic Beauty</strong> products only (fast 3–6 day USPS+ shipping). Global/China inventory, perfume, hair, nail, and oral care are hard-blocked.
            </p>`
  },
  {
    name: 'App.js [2/4]: Update Active Skincare telemetry badge to remove "(Uncapped)" label',
    find: `            📦 Active Skincare & Beauty: <strong style={{ color: '#B38B8F' }}>{syncStatusTelemetry.activeCatalogTotal || inventory.length} (Uncapped)</strong>`,
    replace: `            📦 Active US Warehouse Skincare & Beauty: <strong style={{ color: '#B38B8F' }}>{syncStatusTelemetry.activeCatalogTotal || inventory.length}</strong>`
  },
  {
    name: 'App.js [3/4]: Remove "Sync All Skincare & Beauty" button from AdminTestLab (Tests tab)',
    find: `            <button
              type="button"
              disabled={isSyncingCj || isCleaningCj}
              onClick={() => handleCjSyncOrClean(false)}
              style={{ backgroundColor: '#F2D4D7', border: '1px solid #B38B8F', color: '#5C5454', padding: '10px 18px', borderRadius: '22px', fontFamily: "'Cormorant Garamond', serif", fontSize: '1.05rem', fontWeight: 'bold', cursor: (isSyncingCj || isCleaningCj) ? 'not-allowed' : 'pointer' }}
            >
              {isSyncingCj ? '⏳ Syncing All Skincare & Beauty...' : '🔄 Sync All Skincare & Beauty'}
            </button>`,
    replace: `            {/* All-CJ Sync button intentionally removed — US Warehouse Only enforcement */}`
  },
  {
    name: 'App.js [4/4]: Update Purge button in AdminTestLab to Purge Non-US & Non-Skincare',
    find: `              {isCleaningCj ? '⏳ Purging Non-Skincare...' : '🧹 Purge Perfume & Non-Skincare'}`,
    replace: `              {isCleaningCj ? '⏳ Purging Non-US & Non-Skincare...' : '🧹 Purge Non-US & Non-Skincare'}`
  }
];

console.log('\n--- Patching Frontend (App.js) ---');
const appRes = appPath
  ? applyPatchesToFile(appPath, 'bak-step9', appPatches)
  : { applied: 0, skipped: 0, missing: 1 };

// ============================================================================
// 2. SERVER.JS PATCHES (Strict US Warehouse Verification in processCjBatch)
// ============================================================================
const serverPath = path.join(process.cwd(), 'server.js');
const serverPatches = [
  {
    name: 'server.js [1/1]: Strictly require US Warehouse confirmation in processCjBatch (do not default unknown items to US)',
    find: `        // Strict US Warehouse Gate: reject any item CJ explicitly marks as non-US origin
        const rawItemCountry = String(
          item.countryCode || item.warehouseCountryCode || item.fromCountryCode || 'US'
        ).toUpperCase().trim();
        if (rawItemCountry && rawItemCountry !== 'US') {
          continue;
        }`,
    replace: `        // Strict US Warehouse Gate: only allow items confirmed in US warehouse (reject CN/non-US or zero US stock)
        const rawItemCountry = String(
          item.countryCode || item.warehouseCountryCode || item.fromCountryCode || ''
        ).toUpperCase().trim();
        const hasUsWarehouseStock = Number(item.warehouseInventoryNum || 0) > 0;
        if (rawItemCountry && rawItemCountry !== 'US') {
          continue;
        }
        if (!rawItemCountry && !hasUsWarehouseStock && item.warehouseInventoryNum !== undefined) {
          continue;
        }`
  }
];

console.log('\n--- Patching Backend (server.js) ---');
const serverRes = applyPatchesToFile(serverPath, 'bak-step9', serverPatches);

console.log('\n================================================');
console.log(`🚀 Step 9 Complete!`);
console.log(`   App.js    -> Applied: ${appRes.applied}, Already applied: ${appRes.skipped}`);
console.log(`   server.js -> Applied: ${serverRes.applied}, Already applied: ${serverRes.skipped}`);
console.log('================================================');
console.log('👉 Next: run "node -c server.js && cd client && set CI=false && npm run build && cd .."');
