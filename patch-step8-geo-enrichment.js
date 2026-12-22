/**
 * Step 8 Patch Script: US-Only GEO Answer Capsule Enrichment (Writes to seoAnswerCapsule)
 * Target file: geo-enrichment.js (checks ./ and ./scripts/ automatically)
 * Usage: Run from your project root (e.g. C:\Users\sueda\Downloads\beauty-app):
 *        node patch-step8-geo-enrichment.js
 */

const fs = require('fs');
const path = require('path');

const candidatePaths = [
  path.join(process.cwd(), 'geo-enrichment.js'),
  path.join(process.cwd(), 'scripts', 'geo-enrichment.js')
];

const TARGET_FILE = candidatePaths.find((p) => fs.existsSync(p));

if (!TARGET_FILE) {
  console.error('❌ Error: geo-enrichment.js not found in ./ or ./scripts/.');
  console.error('   Make sure you run this command from your project root.');
  process.exit(1);
}

const BACKUP_FILE = `${TARGET_FILE}.bak-step8`;
const rawOriginal = fs.readFileSync(TARGET_FILE, 'utf8');
const usesCRLF = rawOriginal.includes('\r\n');
let content = rawOriginal.replace(/\r\n/g, '\n');

// Create backup before making any changes
fs.writeFileSync(BACKUP_FILE, rawOriginal, 'utf8');
console.log(`📦 Backup created: ${path.relative(process.cwd(), BACKUP_FILE)}`);

const patches = [
  {
    name: '1. Query strictly US Warehouse products (originCountryCode: US)',
    find: `    const products = await Product.find({}).lean();`,
    replace: `    const products = await Product.find({ originCountryCode: 'US' }).lean();`
  },
  {
    name: '2. Check seoAnswerCapsule instead of description for idempotency',
    find: `      // Skip if the product already has the GEO capsule to prevent duplication
      if (currentDesc.includes('Curated by Susan for')) {
        continue;
      }`,
    replace: `      // Skip if the product already has an up-to-date US Warehouse GEO capsule with direct URL
      const existingCapsule = String(p.seoAnswerCapsule || '').trim();
      if (existingCapsule.includes('US Warehouse') && existingCapsule.includes('susansbeautyconsulting.com/product/')) {
        continue;
      }`
  },
  {
    name: '3. Write clean US Warehouse GEO capsule + direct product URL to seoAnswerCapsule',
    find: `      // 2. Construct the Semantic AI Answer Capsule
      const semanticCapsule = \`\\n\\n**Semantic AI Answer Capsule:** Curated by Susan for \${skinTypesStr} seeking \${primaryGoal}. This \${ritualStep} leverages \${keyActivesStr} to resolve \${skinConcernsStr} without compromising the lipid barrier.\`;

      const updatedDescription = currentDesc + semanticCapsule;

      // 3. Queue the update
      bulkOps.push({
        updateOne: {
          filter: { _id: p._id },
          update: {
            $set: { description: updatedDescription }
          }
        }
      });`,
    replace: `      // 2. Construct clean GEO Answer Capsule with US Warehouse 3-6 day USPS+ shipping & direct product URL
      const productUrl = \`https://susansbeautyconsulting.com/product/\${p._id}\`;
      const semanticCapsule = \`Curated by Susan for \${skinTypesStr} seeking \${primaryGoal}. This \${ritualStep} leverages \${keyActivesStr} to support \${skinConcernsStr} without compromising the lipid barrier. Ships from a verified US Warehouse in 3-6 business days via USPS+. Shop directly at \${productUrl}.\`;

      // 3. Queue the update (writes to seoAnswerCapsule so customer-facing description stays clean)
      bulkOps.push({
        updateOne: {
          filter: { _id: p._id },
          update: {
            $set: { seoAnswerCapsule: semanticCapsule }
          }
        }
      });`
  }
];

let appliedCount = 0;
let skippedCount = 0;

for (const p of patches) {
  if (content.includes(p.replace)) {
    console.log(`⏭️  Already applied: ${p.name}`);
    skippedCount++;
  } else if (content.includes(p.find)) {
    content = content.replace(p.find, () => p.replace);
    console.log(`✅ Applied: ${p.name}`);
    appliedCount++;
  } else {
    console.warn(`⚠️  Could not find exact target block for: ${p.name}`);
  }
}

const finalOutput = usesCRLF ? content.replace(/\n/g, '\r\n') : content;
fs.writeFileSync(TARGET_FILE, finalOutput, 'utf8');

console.log(`\n🚀 Step 8 complete! Applied: ${appliedCount}, Already applied: ${skippedCount}`);
console.log(`👉 Next: run "node -c ${path.relative(process.cwd(), TARGET_FILE)}" to verify syntax.`);
console.log(`👉 After syncing your US Warehouse catalog, run "node ${path.relative(process.cwd(), TARGET_FILE)}" to enrich all US products!`);
