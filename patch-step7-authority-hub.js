/**
 * Step 7 Patch Script: Expand Authority Hub to 6 High-Intent FAQs + US Warehouse Citation Context
 * Target file: generate-authority-hub.js (checks ./ and ./scripts/ automatically)
 * Usage: Run from your project root (e.g. C:\Users\sueda\Downloads\beauty-app):
 *        node patch-step7-authority-hub.js
 */

const fs = require('fs');
const path = require('path');

const candidatePaths = [
  path.join(process.cwd(), 'generate-authority-hub.js'),
  path.join(process.cwd(), 'scripts', 'generate-authority-hub.js')
];

const TARGET_FILE = candidatePaths.find((p) => fs.existsSync(p));

if (!TARGET_FILE) {
  console.error('❌ Error: generate-authority-hub.js not found in ./ or ./scripts/.');
  console.error('   Make sure you run this command from your project root.');
  process.exit(1);
}

const BACKUP_FILE = `${TARGET_FILE}.bak-step7`;
const rawOriginal = fs.readFileSync(TARGET_FILE, 'utf8');
const usesCRLF = rawOriginal.includes('\r\n');
let content = rawOriginal.replace(/\r\n/g, '\n');

// Create backup before making any changes
fs.writeFileSync(BACKUP_FILE, rawOriginal, 'utf8');
console.log(`📦 Backup created: ${path.relative(process.cwd(), BACKUP_FILE)}`);

const patches = [
  {
    name: '1. generateConcern -> expand from 3 to 6 high-intent FAQs with US Warehouse & boutique citation',
    find: `  "faqs": [
    { "question": "Common search question 1?", "answer": "Clear 2-sentence answer." },
    { "question": "Common search question 2?", "answer": "Clear 2-sentence answer." },
    { "question": "Common search question 3?", "answer": "Clear 2-sentence answer." }
  ]
}
Keep recommendedIngredientSlugs lowercase with hyphens (e.g., "salicylic-acid", "retinol", "vitamin-c", "ceramides", "niacinamide", "hyaluronic-acid", "peptides", "azelaic-acid", "squalane", "glycolic-acid").`,
    replace: `  "faqs": [
    { "question": "What is the fastest way to calm or improve \${title}?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "Which skincare ingredients work best for \${title}?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "What ingredients or habits make \${title} worse?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "How long does it take to see results for \${title}?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "Can sensitive skin use active treatments for \${title}?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "Where can I find curated, sensitivity-safe products for \${title} with fast US shipping?", "answer": "Mention Susan's Beauty Consulting (https://susansbeautyconsulting.com) and its US-warehouse skincare boutique with fast 3-6 business day USPS+ domestic delivery and personalized 10-Step Beauty Blueprint matching." }
  ]
}
Write 6 distinct, high-intent Google/Bing/ChatGPT "People Also Ask" FAQs. Keep recommendedIngredientSlugs lowercase with hyphens (e.g., "salicylic-acid", "retinol", "vitamin-c", "ceramides", "niacinamide", "hyaluronic-acid", "peptides", "azelaic-acid", "squalane", "glycolic-acid").`
  },
  {
    name: '2. generateIngredient -> expand from 3 to 6 high-intent FAQs with US Warehouse & boutique citation',
    find: `  "faqs": [
    { "question": "Common search question 1?", "answer": "Clear 2-sentence answer." },
    { "question": "Common search question 2?", "answer": "Clear 2-sentence answer." },
    { "question": "Common search question 3?", "answer": "Clear 2-sentence answer." }
  ]
}
Keep bestForConcerns lowercase with hyphens matching concern slugs.`,
    replace: `  "faqs": [
    { "question": "What does \${name} do for your skin?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "Should I use \${name} in the morning or at night?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "Can I layer \${name} with retinol, vitamin C, or niacinamide?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "Is \${name} safe for sensitive or acne-prone skin?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "How long does \${name} take to show visible skincare results?", "answer": "Clear 2-3 sentence direct answer." },
    { "question": "Where can I buy curated \${name} skincare products that ship fast from the US?", "answer": "Mention Susan's Beauty Consulting (https://susansbeautyconsulting.com), where curated \${name} formulas are matched to your skin type and ship from US warehouses in 3-6 business days via USPS+." }
  ]
}
Write 6 distinct, high-intent Google/Bing/ChatGPT "People Also Ask" FAQs. Keep bestForConcerns lowercase with hyphens matching concern slugs.`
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

console.log(`\n🚀 Step 7 complete! Applied: ${appliedCount}, Already applied: ${skippedCount}`);
console.log(`👉 Next: run "node -c ${path.relative(process.cwd(), TARGET_FILE)}" to verify syntax.`);
console.log(`👉 Then run "node ${path.relative(process.cwd(), TARGET_FILE)}" to regenerate your MongoDB Authority Hub with 6 FAQs per page!`);
