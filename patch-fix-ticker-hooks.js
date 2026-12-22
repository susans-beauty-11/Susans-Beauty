/**
 * Quick Fix Patch Script: Cleanly replace NativeSocialProofTicker to fix React Hooks ESLint error
 * Target file: client/src/App.js (checks ./client/src/App.js, ./src/App.js, and ./App.js)
 * Usage: Run from your project root (e.g. C:\Users\sueda\Downloads\beauty-app):
 *        node patch-fix-ticker-hooks.js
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
  process.exit(1);
}

const rawOriginal = fs.readFileSync(TARGET_FILE, 'utf8');
const usesCRLF = rawOriginal.includes('\r\n');
let content = rawOriginal.replace(/\r\n/g, '\n');

const startMarker = 'const NativeSocialProofTicker = () => {';
const endMarker = 'const Founding50AndGeoAuthoritySection = ({ onClaimFoundingSpot }) => {';

const startIdx = content.indexOf(startMarker);
const endIdx = content.indexOf(endMarker);

if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
  console.error('❌ Could not locate NativeSocialProofTicker block cleanly.');
  process.exit(1);
}

const cleanReplacement = `const NativeSocialProofTicker = () => null;\n\n`;
content = content.slice(0, startIdx) + cleanReplacement + content.slice(endIdx);

const finalOutput = usesCRLF ? content.replace(/\n/g, '\r\n') : content;
fs.writeFileSync(TARGET_FILE, finalOutput, 'utf8');

console.log('✅ Fixed NativeSocialProofTicker (removed unreachable hooks after return null).');
console.log('👉 Next: run "cd client && npm run build && cd .." to verify, then git push to Render!');
