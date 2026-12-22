/**
 * Overhaul Step 2 Patch Script: Dark-Luxury Midnight Plum, Metallic Gold & Electric Orchid Global Theme
 * Target file: client/src/App.css (checks ./client/src/App.css, ./src/App.css, and ./App.css)
 * Usage: Run from your project root (e.g. C:\Users\sueda\Downloads\beauty-app):
 *        node patch-overhaul-step2-dark-theme.js
 */

const fs = require('fs');
const path = require('path');

const candidatePaths = [
  path.join(process.cwd(), 'client', 'src', 'App.css'),
  path.join(process.cwd(), 'src', 'App.css'),
  path.join(process.cwd(), 'App.css')
];

const TARGET_FILE = candidatePaths.find((p) => fs.existsSync(p));

if (!TARGET_FILE) {
  console.error('❌ Error: App.css not found in ./client/src/App.css, ./src/App.css, or ./App.css.');
  console.error('   Make sure you run this command from your project root.');
  process.exit(1);
}

const BACKUP_FILE = `${TARGET_FILE}.bak-overhaul-step2`;
const rawOriginal = fs.readFileSync(TARGET_FILE, 'utf8');
const usesCRLF = rawOriginal.includes('\r\n');
let content = rawOriginal.replace(/\r\n/g, '\n');

// Create backup before making any changes
fs.writeFileSync(BACKUP_FILE, rawOriginal, 'utf8');
console.log(`📦 Backup created: ${path.relative(process.cwd(), BACKUP_FILE)}`);

const START_MARKER = '/* === SBC DARK LUXURY THEME START === */';
const END_MARKER = '/* === SBC DARK LUXURY THEME END === */';

const darkLuxuryCss = `${START_MARKER}
:root {
  --sbc-bg-deep: #0D0416;
  --sbc-bg-plum: #1B092B;
  --sbc-card-velvet: rgba(26, 11, 42, 0.84);
  --sbc-card-velvet-solid: #180A26;
  --sbc-gold: #E6C27A;
  --sbc-gold-bright: #F7DDA4;
  --sbc-gold-border: rgba(230, 194, 122, 0.42);
  --sbc-orchid: #E040FB;
  --sbc-neon-pink: #FF55D3;
  --sbc-text-white: #FFFFFF;
  --sbc-text-pearl: #E8DCEB;
  --sbc-text-muted: #BCA8C9;
}

/* Global Midnight Plum & Starlight Bokeh Canvas */
html,
body,
#root,
.App {
  background-color: var(--sbc-bg-deep) !important;
  background-image:
    radial-gradient(circle at 12% 10%, rgba(255, 85, 211, 0.18) 0%, transparent 38%),
    radial-gradient(circle at 88% 8%, rgba(247, 221, 164, 0.22) 0%, transparent 35%),
    radial-gradient(circle at 85% 92%, rgba(224, 64, 251, 0.16) 0%, transparent 40%),
    radial-gradient(circle at 15% 88%, rgba(230, 194, 122, 0.12) 0%, transparent 35%),
    linear-gradient(160deg, #1B092B 0%, #11051D 48%, #090210 100%) !important;
  background-attachment: fixed !important;
  color: var(--sbc-text-pearl) !important;
  min-height: 100vh;
}

/* Custom Dark-Luxury Scrollbar */
::-webkit-scrollbar {
  width: 9px;
  height: 9px;
}
::-webkit-scrollbar-track {
  background: #0D0416;
}
::-webkit-scrollbar-thumb {
  background: linear-gradient(180deg, #E6C27A 0%, #B852D6 100%);
  border-radius: 10px;
}

/* Reusable Business-Card Inspired Utility Classes */
.sbc-gold-text {
  background: linear-gradient(135deg, #FFF3D1 0%, #E6C27A 45%, #C9963B 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  text-shadow: 0 0 24px rgba(230, 194, 122, 0.28);
}

.sbc-neon-frame {
  background: rgba(20, 7, 34, 0.86) !important;
  border: 1.5px solid var(--sbc-neon-pink) !important;
  box-shadow:
    0 0 14px rgba(255, 85, 211, 0.35),
    inset 0 0 12px rgba(224, 64, 251, 0.14) !important;
  backdrop-filter: blur(12px);
}

.sbc-gold-frame {
  background: rgba(20, 7, 34, 0.88) !important;
  border: 1.5px solid var(--sbc-gold) !important;
  box-shadow:
    0 0 16px rgba(230, 194, 122, 0.28),
    inset 0 0 10px rgba(247, 221, 164, 0.08) !important;
  backdrop-filter: blur(12px);
}

.sbc-gold-cta {
  background: linear-gradient(135deg, #F7DDA4 0%, #D9A74A 55%, #B88128 100%) !important;
  color: #14061F !important;
  border: 1px solid #FFF2CC !important;
  font-weight: 700 !important;
  box-shadow: 0 6px 24px rgba(230, 194, 122, 0.38) !important;
  transition: transform 0.25s ease, box-shadow 0.25s ease !important;
}

.sbc-gold-cta:hover {
  transform: translateY(-2px);
  box-shadow:
    0 8px 28px rgba(230, 194, 122, 0.55),
    0 0 18px rgba(255, 85, 211, 0.32) !important;
}

/* Sidebar & Ritual Bag Drawer Dark-Velvet Glass */
.sanctuary-sidebar {
  background: rgba(22, 8, 36, 0.9) !important;
  border: 1.5px solid var(--sbc-gold-border) !important;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55), 0 0 18px rgba(224, 64, 251, 0.14) !important;
  backdrop-filter: blur(14px);
}

.sanctuary-sidebar button {
  color: var(--sbc-text-pearl) !important;
}

.sanctuary-sidebar button:hover {
  color: var(--sbc-gold-bright) !important;
  text-shadow: 0 0 10px rgba(247, 221, 164, 0.45);
}

.ritual-bag-drawer {
  background: rgba(20, 7, 34, 0.96) !important;
  border: 1.5px solid var(--sbc-gold) !important;
  color: var(--sbc-text-pearl) !important;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7), 0 0 22px rgba(255, 85, 211, 0.2) !important;
  backdrop-filter: blur(16px);
}

/* Inputs, Selects & Textareas in Dark Luxury */
input,
select,
textarea {
  background-color: rgba(16, 6, 28, 0.88);
  color: #FFFFFF;
  border-color: rgba(230, 194, 122, 0.4);
}

input::placeholder,
textarea::placeholder {
  color: #A894B8;
}

input:focus,
select:focus,
textarea:focus {
  border-color: var(--sbc-neon-pink) !important;
  box-shadow: 0 0 12px rgba(255, 85, 211, 0.32) !important;
}
${END_MARKER}`;

if (content.includes(START_MARKER) && content.includes(END_MARKER)) {
  const regex = new RegExp(`${START_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  content = content.replace(regex, () => darkLuxuryCss);
  console.log('✅ Updated existing Dark Luxury theme block in App.css');
} else {
  content = `${content.trimEnd()}\n\n${darkLuxuryCss}\n`;
  console.log('✅ Installed Dark Luxury theme block in App.css');
}

const finalOutput = usesCRLF ? content.replace(/\n/g, '\r\n') : content;
fs.writeFileSync(TARGET_FILE, finalOutput, 'utf8');

console.log('\n🚀 Overhaul Step 2 complete!');
console.log('👉 Next: run "cd client && set CI=false && npm run build && cd .." to verify the build.');
