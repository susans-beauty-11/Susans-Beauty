/**
 * Overhaul Step 1 Patch Script: Remove Urgency Banners, Countdown Bars & Floating Social Proof Popups
 * Target file: client/src/App.js (checks ./client/src/App.js, ./src/App.js, and ./App.js)
 * Usage: Run from your project root (e.g. C:\Users\sueda\Downloads\beauty-app):
 *        node patch-overhaul-step1-remove-urgency.js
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

const BACKUP_FILE = `${TARGET_FILE}.bak-overhaul-step1`;
const rawOriginal = fs.readFileSync(TARGET_FILE, 'utf8');
const usesCRLF = rawOriginal.includes('\r\n');
let content = rawOriginal.replace(/\r\n/g, '\n');

// Create backup before making any changes
fs.writeFileSync(BACKUP_FILE, rawOriginal, 'utf8');
console.log(`📦 Backup created: ${path.relative(process.cwd(), BACKUP_FILE)}`);

const patches = [
  {
    name: '1. Disable NativeSocialProofTicker floating popup cleanly',
    find: `const NativeSocialProofTicker = () => {
  const [activities, setActivities] = useState([`,
    replace: `const NativeSocialProofTicker = () => {
  // Removed floating social proof urgency popup for clean dark-luxury layout
  return null;
  // eslint-disable-next-line no-unreachable
  const [activities, setActivities] = useState([`
  },
  {
    name: '2. Remove Founding 50 countdown/spots-remaining urgency banner & progress bar',
    find: `      {/* 1. FOUNDING 50 VIP MEMBERSHIP & STORE CREDIT VAULT BANNER (NO PUBLIC PROMO CODES DISPLAYED) */}
      <div
        style={{
          background: 'linear-gradient(135deg, #FFFDF9 0%, #FFF3F5 100%)',
          border: '2px solid #D4AF37',
          borderRadius: '24px',
          padding: '26px 28px',
          boxShadow: '0 14px 36px rgba(212, 175, 55, 0.16)',
          marginBottom: '28px'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
          <span style={{ backgroundColor: '#2C1E18', color: '#D4AF37', fontFamily: 'sans-serif', fontSize: '0.76rem', fontWeight: 'bold', padding: '5px 14px', borderRadius: '20px', letterSpacing: '1.2px', textTransform: 'uppercase' }}>
            👑 Limited to First 50 Members • {remainingSpots} of 50 Spots Remaining
          </span>
          <span style={{ fontFamily: 'sans-serif', fontSize: '0.8rem', color: '#B38B8F', fontWeight: 'bold' }}>
            First 50 Founders Only: Lifetime Rate Lock + One-Time 100% Credit Match
          </span>
        </div>

        <h2 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '2.1rem', color: '#2C1E18', margin: '6px 0 10px 0', lineHeight: '1.2' }}>
          Founding 50 VIP Membership &amp; Store Credit Vault
        </h2>
        <p style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.18rem', color: '#5C5454', lineHeight: '1.65', margin: '0 0 16px 0' }}>
          Exclusively for our <strong>First 50 Founding Members</strong>: lock in <strong>$49/mo The Luminary Circle</strong> or <strong>$119/mo The Radiance Elite</strong> pricing for life, receive a <strong>one-time 100% Store Credit Match</strong> (<strong>$49</strong> or <strong>$119</strong> added once to your Store Credit Vault, redeemable dollar-for-dollar on orders), unlock the <strong>AI Beauty &amp; Ritual Consultation</strong>, plus Radiance Founders receive a <strong>FREE 3pc VIP Mystery Box</strong> on their first order. Existing promo codes can be redeemed inside your Member Sanctuary.
        </p>

        {/* Progress Bar */}
        <div style={{ width: '100%', height: '10px', backgroundColor: '#F2D4D7', borderRadius: '8px', overflow: 'hidden', marginBottom: '18px' }}>
          <div
            style={{
              width: \`\${Math.min(95, Math.max(8, Math.round((claimedSpots / 50) * 100)))}%\`,
              height: '100%',
              background: 'linear-gradient(90deg, #B38B8F, #D4AF37)',
              borderRadius: '8px',
              transition: 'width 0.6s ease'
            }}
          />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.05rem', color: '#736A6A', fontStyle: 'italic' }}>
            ✧ Exclusive to our first 50 verified Luminary Circle &amp; Radiance Elite members
          </span>

          <button
            type="button"
            onClick={onClaimFoundingSpot}
            style={{
              backgroundColor: '#2C1E18',
              color: '#FFF9F9',
              border: '1px solid #D4AF37',
              borderRadius: '26px',
              padding: '11px 24px',
              fontFamily: "'Cormorant Garamond', serif",
              fontSize: '1.15rem',
              fontWeight: 'bold',
              cursor: 'pointer',
              boxShadow: '0 6px 18px rgba(44, 30, 24, 0.2)'
            }}
          >
            Explore Founding 50 Memberships →
          </button>
        </div>
      </div>`,
    replace: `      {/* Founding 50 urgency banner & countdown bar removed for clean dark-luxury presentation */}`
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

console.log(`\n🚀 Overhaul Step 1 complete! Applied: ${appliedCount}, Already applied: ${skippedCount}`);
console.log('👉 Next: run "cd client && set CI=false && npm run build && cd .." to verify the React build.');
