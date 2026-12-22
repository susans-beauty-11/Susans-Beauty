/**
 * Overhaul Step 3 Patch Script: Dark-Luxury Gold & Neon Overhaul for Sparkles, Buttons, Filter Bar, Product Cards & Modal
 * Target file: client/src/App.js (checks ./client/src/App.js, ./src/App.js, and ./App.js)
 * Usage: Run from your project root (e.g. C:\Users\sueda\Downloads\beauty-app):
 *        node patch-overhaul-step3-components.js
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

const BACKUP_FILE = `${TARGET_FILE}.bak-overhaul-step3`;
const rawOriginal = fs.readFileSync(TARGET_FILE, 'utf8');
const usesCRLF = rawOriginal.includes('\r\n');
let content = rawOriginal.replace(/\r\n/g, '\n');

// Create backup before making any changes
fs.writeFileSync(BACKUP_FILE, rawOriginal, 'utf8');
console.log(`📦 Backup created: ${path.relative(process.cwd(), BACKUP_FILE)}`);

const patches = [
  {
    name: '1. FallingSparkles -> Champagne Gold & Electric Orchid starlight',
    find: `    const colors = ['#FFFFFF', '#E8C5C8', '#B38B8F'];`,
    replace: `    const colors = ['#FFF3D1', '#E6C27A', '#FF55D3', '#E040FB'];`
  },
  {
    name: '2. EmpowermentButton -> Metallic Gold CTA with Neon-Gold Hover Glow',
    find: `const EmpowermentButton = ({ text, onClick }) => (
  <button style={{
    backgroundColor: '#F2D4D7', color: '#5C5454', border: '1px solid #E8C5C8',
    padding: '12px 50px', fontSize: '32px', fontFamily: "'Alex Brush', cursive", fontWeight: '400',
    cursor: 'pointer', transition: 'all 0.5s ease', borderRadius: '30px', boxShadow: '0 4px 15px rgba(232, 197, 200, 0.3)',
  }}
  onClick={onClick}
  onMouseOver={(e) => { e.target.style.backgroundColor = '#FFFFFF'; e.target.style.color = '#B38B8F'; e.target.style.boxShadow = '0 6px 20px rgba(232, 197, 200, 0.5)'; }}
  onMouseOut={(e) => { e.target.style.backgroundColor = '#F2D4D7'; e.target.style.color = '#5C5454'; e.target.style.boxShadow = '0 4px 15px rgba(232, 197, 200, 0.3)'; }}
  >
    {text}
  </button>
);`,
    replace: `const EmpowermentButton = ({ text, onClick }) => (
  <button
    className="sbc-gold-cta"
    style={{
      background: 'linear-gradient(135deg, #F7DDA4 0%, #D9A74A 55%, #B88128 100%)',
      color: '#14061F',
      border: '1.5px solid #FFF2CC',
      padding: '12px 52px',
      fontSize: '32px',
      fontFamily: "'Alex Brush', cursive",
      fontWeight: '400',
      cursor: 'pointer',
      transition: 'all 0.35s ease',
      borderRadius: '34px',
      boxShadow: '0 6px 24px rgba(230, 194, 122, 0.42), 0 0 14px rgba(255, 85, 211, 0.25)',
    }}
    onClick={onClick}
    onMouseOver={(e) => {
      e.target.style.transform = 'translateY(-2px)';
      e.target.style.boxShadow = '0 10px 30px rgba(230, 194, 122, 0.65), 0 0 22px rgba(255, 85, 211, 0.45)';
    }}
    onMouseOut={(e) => {
      e.target.style.transform = 'translateY(0)';
      e.target.style.boxShadow = '0 6px 24px rgba(230, 194, 122, 0.42), 0 0 14px rgba(255, 85, 211, 0.25)';
    }}
  >
    {text}
  </button>
);`
  },
  {
    name: '3. BoutiqueSmartFilterSection -> Dark Velvet Glass & Gold/Neon Border',
    find: `      {/* ✨ My Blueprint Reference & Smart Filter Bar */}
      <div style={{
        backgroundColor: '#FFFFFF',
        border: '1.5px solid #B38B8F',
        borderRadius: '20px',
        padding: '22px 24px',
        boxShadow: '0 8px 25px rgba(232, 197, 200, 0.2)',
        textAlign: 'left'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '14px', borderBottom: '1px solid #E8C5C8', paddingBottom: '12px' }}>
          <div>
            <h3 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.65rem', color: '#5C5454', margin: 0 }}>
              ✨ My Blueprint Reference & Smart Boutique Filter Bar
            </h3>
            <p style={{ margin: '3px 0 0 0', fontSize: '0.88rem', color: '#8A797A', fontFamily: 'sans-serif' }}>`,
    replace: `      {/* ✨ My Blueprint Reference & Smart Filter Bar */}
      <div className="sbc-gold-frame" style={{
        backgroundColor: 'rgba(22, 8, 36, 0.88)',
        border: '1.5px solid rgba(230, 194, 122, 0.5)',
        borderRadius: '20px',
        padding: '22px 24px',
        boxShadow: '0 10px 30px rgba(0, 0, 0, 0.55), 0 0 18px rgba(255, 85, 211, 0.14)',
        textAlign: 'left'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '14px', borderBottom: '1px solid rgba(230, 194, 122, 0.28)', paddingBottom: '12px' }}>
          <div>
            <h3 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.65rem', color: '#F7DDA4', margin: 0 }}>
              ✨ My Blueprint Reference & Smart Boutique Filter Bar
            </h3>
            <p style={{ margin: '3px 0 0 0', fontSize: '0.88rem', color: '#D3C0DE', fontFamily: 'sans-serif' }}>`
  },
  {
    name: '4. ProductDetailModal -> Dark Obsidian Velvet Modal with Gold/Orchid Frame',
    find: `      <div style={{
        backgroundColor: '#FFF9F9', border: bpMatch.isMatch ? '2px solid #B38B8F' : '1px solid #E8C5C8',
        borderRadius: '22px', padding: '28px', maxWidth: '600px', width: '100%',
        boxShadow: '0 12px 36px rgba(92, 84, 84, 0.32)', position: 'relative',
        maxHeight: '92vh', overflowY: 'auto', textAlign: 'left', boxSizing: 'border-box'
      }} onClick={(e) => e.stopPropagation()}>`,
    replace: `      <div style={{
        backgroundColor: '#160726', border: bpMatch.isMatch ? '2px solid #FF55D3' : '1.5px solid #E6C27A',
        borderRadius: '22px', padding: '28px', maxWidth: '600px', width: '100%',
        boxShadow: '0 18px 50px rgba(0, 0, 0, 0.78), 0 0 26px rgba(255, 85, 211, 0.24)', position: 'relative',
        maxHeight: '92vh', overflowY: 'auto', textAlign: 'left', boxSizing: 'border-box', color: '#E8DCEB'
      }} onClick={(e) => e.stopPropagation()}>`
  },
  {
    name: '5. ProductDetailModal Title & Price -> Crisp White & Champagne Gold',
    find: `        <h2 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.85rem', color: '#5C5454', margin: '0 0 6px 0', lineHeight: '1.25' }}>{title}</h2>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
          <p style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.6rem', color: '#B38B8F', fontWeight: 'bold', margin: 0 }}>`,
    replace: `        <h2 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.85rem', color: '#FFFFFF', margin: '0 0 6px 0', lineHeight: '1.25' }}>{title}</h2>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
          <p style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.6rem', color: '#F7DDA4', fontWeight: 'bold', margin: 0 }}>`
  },
  {
    name: '6. ProductCard -> Dark Velvet Glass Card with Neon/Gold Hover Glow',
    find: `      style={{
        backgroundColor: 'rgba(255, 255, 255, 0.9)',
        border: bpMatch.isMatch ? '1.5px solid #B38B8F' : '1px solid #E8C5C8',
        borderRadius: '16px',
        padding: '15px',
        textAlign: 'center',
        transition: 'transform 0.3s ease, box-shadow 0.3s ease',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        boxShadow: bpMatch.isMatch ? '0 6px 20px rgba(179, 139, 143, 0.25)' : '0 4px 15px rgba(232, 197, 200, 0.15)',
        height: '100%',
        cursor: 'pointer',
        position: 'relative',
        boxSizing: 'border-box'
      }}
      onMouseOver={(e) => { e.currentTarget.style.transform = 'translateY(-5px)'; e.currentTarget.style.boxShadow = '0 10px 26px rgba(179, 139, 143, 0.32)'; }}
      onMouseOut={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = bpMatch.isMatch ? '0 6px 20px rgba(179, 139, 143, 0.25)' : '0 4px 15px rgba(232, 197, 200, 0.15)'; }}`,
    replace: `      style={{
        backgroundColor: 'rgba(26, 11, 42, 0.88)',
        border: bpMatch.isMatch ? '1.5px solid #FF55D3' : '1px solid rgba(230, 194, 122, 0.45)',
        borderRadius: '18px',
        padding: '15px',
        textAlign: 'center',
        transition: 'transform 0.3s ease, box-shadow 0.3s ease',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        boxShadow: bpMatch.isMatch
          ? '0 8px 24px rgba(0, 0, 0, 0.55), 0 0 18px rgba(255, 85, 211, 0.32)'
          : '0 8px 24px rgba(0, 0, 0, 0.5)',
        height: '100%',
        cursor: 'pointer',
        position: 'relative',
        boxSizing: 'border-box',
        backdropFilter: 'blur(10px)'
      }}
      onMouseOver={(e) => { e.currentTarget.style.transform = 'translateY(-5px)'; e.currentTarget.style.boxShadow = '0 14px 32px rgba(0, 0, 0, 0.65), 0 0 22px rgba(230, 194, 122, 0.35)'; }}
      onMouseOut={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = bpMatch.isMatch ? '0 8px 24px rgba(0, 0, 0, 0.55), 0 0 18px rgba(255, 85, 211, 0.32)' : '0 8px 24px rgba(0, 0, 0, 0.5)'; }}`
  },
  {
    name: '7. ProductCard Title & Price -> Crisp White & Champagne Gold',
    find: `        <h4 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.15rem', color: '#5C5454', margin: '0 0 6px 0', minHeight: '42px', lineHeight: '1.28' }}>{title}</h4>
        
        <p style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.38rem', color: '#B38B8F', fontWeight: 'bold', margin: '0 0 4px 0' }}>`,
    replace: `        <h4 style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.15rem', color: '#FFFFFF', margin: '0 0 6px 0', minHeight: '42px', lineHeight: '1.28' }}>{title}</h4>
        
        <p style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: '1.42rem', color: '#F7DDA4', fontWeight: 'bold', margin: '0 0 4px 0' }}>`
  },
  {
    name: '8. ProductCard Add to Ritual Button -> Metallic Gold CTA',
    find: `        style={{ backgroundColor: '#F2D4D7', border: '1px solid #B38B8F', color: '#5C5454', padding: '10px 15px', borderRadius: '20px', fontFamily: "'Cormorant Garamond', serif", fontSize: '1.05rem', fontWeight: 'bold', cursor: 'pointer', width: '100%', marginTop: 'auto', transition: 'all 0.3s ease' }}
        onMouseOver={(e) => { e.target.style.backgroundColor = '#FFFFFF'; e.target.style.color = '#B38B8F'; }}
        onMouseOut={(e) => { e.target.style.backgroundColor = '#F2D4D7'; e.target.style.color = '#5C5454'; }}`,
    replace: `        style={{ background: 'linear-gradient(135deg, #F7DDA4 0%, #D9A74A 55%, #B88128 100%)', border: '1px solid #FFF2CC', color: '#14061F', padding: '10px 15px', borderRadius: '22px', fontFamily: "'Cormorant Garamond', serif", fontSize: '1.08rem', fontWeight: 'bold', cursor: 'pointer', width: '100%', marginTop: 'auto', transition: 'all 0.3s ease', boxShadow: '0 4px 14px rgba(230, 194, 122, 0.3)' }}
        onMouseOver={(e) => { e.target.style.boxShadow = '0 6px 20px rgba(230, 194, 122, 0.55), 0 0 12px rgba(255, 85, 211, 0.35)'; }}
        onMouseOut={(e) => { e.target.style.boxShadow = '0 4px 14px rgba(230, 194, 122, 0.3)'; }}`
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

console.log(`\n🚀 Overhaul Step 3 complete! Applied: ${appliedCount}, Already applied: ${skippedCount}`);
console.log('👉 Next: run "cd client && set CI=false && npm run build && cd .." to verify the build.');
