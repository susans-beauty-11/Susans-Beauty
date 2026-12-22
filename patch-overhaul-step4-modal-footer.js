/**
 * Overhaul Step 4 Patch Script: Dark-Luxury Membership Modal, GEO Hub & Business-Card Contact Signature (No Phone Number)
 * Target file: client/src/App.js (checks ./client/src/App.js, ./src/App.js, and ./App.js)
 * Usage: Run from your project root (e.g. C:\Users\sueda\Downloads\beauty-app):
 *        node patch-overhaul-step4-modal-footer.js
 */

const fs = require('fs');
const path = require('path');

const candidatePaths = [
  path.join(process.cwd(), 'client', 'src', 'App.js'),
  path.join(process.cwd(), 'src', 'App.js'),
  path.join(process.cwd(), 'App.js')
];

const TARGET_FILE = candidatePaths.find((p) => fs.existsSync(p));

if (!TARGET_FILE) {
  console.error('❌ Error: App.js not found in ./client/src/App.js, ./src/App.js, or ./App.js.');
  console.error('   Make sure you run this command from your project root.');
  process.exit(1);
}

const BACKUP_FILE = `${TARGET_FILE}.bak-overhaul-step4`;
const rawOriginal = fs.readFileSync(TARGET_FILE, 'utf8');
const usesCRLF = rawOriginal.includes('\r\n');
let content = rawOriginal.replace(/\r\n/g, '\n');

// Create backup before making any changes
fs.writeFileSync(BACKUP_FILE, rawOriginal, 'utf8');
console.log(`📦 Backup created: ${path.relative(process.cwd(), BACKUP_FILE)}`);

const patches = [
  {
    name: '1. MembershipUpgradeModal -> Dark Obsidian Velvet container with Neon/Gold glow',
    find: `      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: '#FFF9F9',
          border: '2px solid #B38B8F',
          borderRadius: '26px',
          padding: '34px 30px',
          maxWidth: '860px',
          width: '100%',
          maxHeight: '92vh',
          overflowY: 'auto',
          boxShadow: '0 22px 55px rgba(92, 84, 84, 0.38)',
          position: 'relative',
          textAlign: 'center',
          boxSizing: 'border-box'
        }}
      >`,
    replace: `      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'linear-gradient(160deg, #1B092B 0%, #10041C 100%)',
          border: '2px solid #E6C27A',
          borderRadius: '26px',
          padding: '34px 30px',
          maxWidth: '860px',
          width: '100%',
          maxHeight: '92vh',
          overflowY: 'auto',
          boxShadow: '0 22px 60px rgba(0, 0, 0, 0.8), 0 0 28px rgba(255, 85, 211, 0.25)',
          position: 'relative',
          textAlign: 'center',
          boxSizing: 'border-box',
          color: '#E8DCEB'
        }}
      >`
  },
  {
    name: '2. MembershipUpgradeModal Headline & Subtitle -> Champagne Gold & Pearl',
    find: `        <h2
          style={{
            fontFamily: "'Alex Brush', cursive",
            fontSize: '3.4rem',
            color: '#B38B8F',
            fontWeight: '400',
            margin: '0 0 8px 0',
            lineHeight: '1.1'
          }}
        >
          Elevate Your Sanctuary Ritual
        </h2>

        <p
          style={{
            fontFamily: "'Cormorant Garamond', serif",
            fontSize: '1.3rem',
            color: '#5C5454',
            maxWidth: '640px',
            margin: '0 auto 24px auto',
            lineHeight: '1.55'
          }}
        >`,
    replace: `        <h2
          style={{
            fontFamily: "'Alex Brush', cursive",
            fontSize: '3.5rem',
            color: '#F7DDA4',
            fontWeight: '400',
            margin: '0 0 8px 0',
            lineHeight: '1.1',
            textShadow: '0 0 22px rgba(230, 194, 122, 0.4)'
          }}
        >
          Elevate Your Sanctuary Ritual
        </h2>

        <p
          style={{
            fontFamily: "'Cormorant Garamond', serif",
            fontSize: '1.3rem',
            color: '#E8DCEB',
            maxWidth: '640px',
            margin: '0 auto 24px auto',
            lineHeight: '1.55'
          }}
        >`
  },
  {
    name: '3. MembershipUpgradeModal Tier 1 (Luminary) -> Dark Velvet Card',
    find: `          {/* Tier 1: The Luminary Circle ($49/mo) */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: cleanCurrentTier === 'luminary' ? '2px solid #2E7D32' : '1.5px solid #E8C5C8',
              borderRadius: '20px',
              padding: '26px 24px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              boxShadow: '0 8px 24px rgba(232, 197, 200, 0.18)',
              position: 'relative'
            }}
          >`,
    replace: `          {/* Tier 1: The Luminary Circle ($49/mo) */}
          <div
            style={{
              backgroundColor: 'rgba(26, 11, 42, 0.92)',
              border: cleanCurrentTier === 'luminary' ? '2px solid #4CAF50' : '1.5px solid rgba(230, 194, 122, 0.5)',
              borderRadius: '20px',
              padding: '26px 24px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              boxShadow: '0 10px 28px rgba(0, 0, 0, 0.5)',
              position: 'relative',
              color: '#E8DCEB'
            }}
          >`
  },
  {
    name: '4. MembershipUpgradeModal Tier 2 (Radiance Elite) -> Neon Orchid & Gold VIP Card',
    find: `          {/* Tier 2: The Radiance Elite ($119/mo) */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '2px solid #B38B8F',
              borderRadius: '20px',
              padding: '26px 24px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              boxShadow: '0 12px 32px rgba(179, 139, 143, 0.28)',
              position: 'relative'
            }}
          >`,
    replace: `          {/* Tier 2: The Radiance Elite ($119/mo) */}
          <div
            style={{
              backgroundColor: 'rgba(32, 12, 52, 0.94)',
              border: '2px solid #FF55D3',
              borderRadius: '20px',
              padding: '26px 24px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              boxShadow: '0 12px 36px rgba(0, 0, 0, 0.65), 0 0 22px rgba(255, 85, 211, 0.32)',
              position: 'relative',
              color: '#E8DCEB'
            }}
          >`
  },
  {
    name: '5. Clinical GEO Authority Hub -> Dark Luxury Glass + Business-Card Contact Signature (No Phone)',
    find: `      {/* 2. CLINICAL GEO AUTHORITY HUB: WINTER BARRIER REPAIR WITHOUT CLOGGED PORES */}
      <div
        style={{
          backgroundColor: 'rgba(255, 255, 255, 0.9)',
          border: '1px solid #E8C5C8',
          borderRadius: '24px',
          padding: '28px',
          boxShadow: '0 10px 30px rgba(232, 197, 200, 0.2)'
        }}
      >`,
    replace: `      {/* 1. BUSINESS-CARD INSPIRED DARK-LUXURY SIGNATURE & DIRECT CONTACT CARD */}
      <div
        className="sbc-gold-frame"
        style={{
          background: 'linear-gradient(135deg, rgba(27, 9, 43, 0.94) 0%, rgba(13, 4, 22, 0.96) 100%)',
          border: '1.5px solid #E6C27A',
          borderRadius: '24px',
          padding: '30px 26px',
          marginBottom: '28px',
          textAlign: 'center',
          boxShadow: '0 16px 42px rgba(0, 0, 0, 0.65), 0 0 24px rgba(255, 85, 211, 0.18)'
        }}
      >
        <div style={{ fontFamily: 'sans-serif', fontSize: '0.82rem', letterSpacing: '3.2px', color: '#F7DDA4', fontWeight: 'bold', textTransform: 'uppercase', marginBottom: '12px' }}>
          ✦ BECAUSE I DO PRETTY! ✦
        </div>

        <div
          className="sbc-neon-frame"
          style={{
            display: 'inline-block',
            padding: '12px 28px',
            borderRadius: '18px',
            marginBottom: '16px'
          }}
        >
          <div style={{ fontFamily: 'sans-serif', fontSize: '1.45rem', fontWeight: '800', letterSpacing: '1.8px', color: '#F7DDA4' }}>
            SUSAN COKE
          </div>
          <div style={{ fontFamily: 'sans-serif', fontSize: '0.88rem', color: '#E8DCEB', marginTop: '2px' }}>
            Founder &amp; Beauty Consultant
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: '16px', marginTop: '8px' }}>
          <a
            href="mailto:susan.coke@SusansBeautyConsulting.com"
            style={{
              color: '#E8DCEB',
              textDecoration: 'none',
              fontFamily: 'sans-serif',
              fontSize: '0.95rem'
            }}
          >
            ✉️ susan.coke@SusansBeautyConsulting.com
          </a>
        </div>

        <div style={{ marginTop: '14px' }}>
          <a
            href="https://www.susansbeautyconsulting.com"
            style={{
              display: 'inline-block',
              padding: '7px 22px',
              borderRadius: '22px',
              border: '1.5px solid #E6C27A',
              color: '#FFF3D1',
              textDecoration: 'none',
              fontFamily: 'sans-serif',
              fontSize: '0.9rem',
              fontWeight: '600',
              boxShadow: '0 0 14px rgba(230, 194, 122, 0.3)'
            }}
          >
            🌐 www.susansbeautyconsulting.com
          </a>
        </div>
      </div>

      {/* 2. CLINICAL GEO AUTHORITY HUB: WINTER BARRIER REPAIR WITHOUT CLOGGED PORES */}
      <div
        className="sbc-gold-frame"
        style={{
          backgroundColor: 'rgba(22, 8, 36, 0.88)',
          border: '1.5px solid rgba(230, 194, 122, 0.42)',
          borderRadius: '24px',
          padding: '28px',
          boxShadow: '0 12px 34px rgba(0, 0, 0, 0.55)',
          color: '#E8DCEB'
        }}
      >`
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

console.log(`\n🚀 Overhaul Step 4 complete! Applied: ${appliedCount}, Already applied: ${skippedCount}`);
console.log('👉 Next: run "cd client && set CI=false && npm run build && cd .." to verify your final production build!');
