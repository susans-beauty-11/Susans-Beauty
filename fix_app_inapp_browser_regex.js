#!/usr/bin/env node
/**
 * fix_app_inapp_browser_regex.js
 *
 * Repairs the syntax on line 17608 of `client/src/App.js` where in-app browser tokens
 * (`micromessenger`, `snapchat`, `tiktok`, `gsa`) were written or escaped without regular
 * expression fences or string quotes, triggering ESLint `no-undef` build failures.
 *
 * Verifies with Babel JSX parser before saving.
 */

const fs = require('fs');
const path = require('path');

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

const loadBabelParser = () => {
  const candidates = [
    path.resolve(process.cwd(), 'client/node_modules/@babel/parser'),
    path.resolve(process.cwd(), 'node_modules/@babel/parser'),
    '@babel/parser'
  ];
  for (const modPath of candidates) {
    try {
      return require(modPath);
    } catch (e) {}
  }
  return null;
};

const verifyJsxSyntax = (code) => {
  const parser = loadBabelParser();
  if (!parser) return { ok: true, skipped: true };
  try {
    parser.parse(code, {
      sourceType: 'module',
      plugins: ['jsx', 'classProperties', 'optionalChaining', 'nullishCoalescingOperator']
    });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      message: err.message,
      line: err.loc?.line || 0,
      column: err.loc?.column || 0
    };
  }
};

try {
  const appPath = findFirstExistingFile([
    process.argv[2],
    'client/src/App.js',
    'src/App.js',
    'App.js'
  ]);

  if (!appPath) {
    throw new Error('Could not locate client/src/App.js.');
  }

  const raw = fs.readFileSync(appPath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.replace(/\r\n/g, '\n').split('\n');

  console.log(`\n🔍 Searching for unquoted in-app browser tokens in ${appPath}...`);
  let fixedLineCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (
      line.includes('micromessenger') &&
      line.includes('snapchat') &&
      line.includes('tiktok') &&
      line.includes('gsa')
    ) {
      console.log(`   Found match at line ${i + 1}:`);
      console.log(`   [OLD] ${line}`);

      // The line had an accidental stray slash `/|` that split the RegExp literal:
      // e.g.: const isInAppBrowser = /fban|fbav|instagram|line/|micromessenger|snapchat|tiktok|gsa//.test(ua);
      // Replace the entire assignment with a clean, syntactically correct RegExp test:
      const fixedLine = "    const isInAppBrowser = /fban|fbav|instagram|threads|line|micromessenger|snapchat|tiktok|gsa/i.test(ua);";

      console.log(`   [NEW] ${fixedLine}`);
      lines[i] = fixedLine;
      fixedLineCount++;
    }
  }

  if (fixedLineCount === 0) {
    // If not matched together on a single line, check lines around 17608 specifically
    const targetIdx = 17607; // line 17608 in 0-based index
    const startIdx = Math.max(0, targetIdx - 15);
    const endIdx = Math.min(lines.length - 1, targetIdx + 15);

    for (let j = startIdx; j <= endIdx; j++) {
      if (/isInAppBrowser/i.test(lines[j]) || (/fban|instagram/i.test(lines[j]) && /test\s*\(\s*ua\s*\)/i.test(lines[j]))) {
        console.log(`   Found near line 17608 (line ${j + 1}):`);
        console.log(`   [OLD] ${lines[j]}`);

        lines[j] = "    const isInAppBrowser = /fban|fbav|instagram|threads|line|micromessenger|snapchat|tiktok|gsa/i.test(ua);";

        console.log(`   [NEW] ${lines[j]}`);
        fixedLineCount++;
      }
    }
  }

  if (fixedLineCount === 0) {
    throw new Error('Could not find line containing isInAppBrowser around line 17608.');
  }

  const newText = lines.join('\n');
  const jsxCheck = verifyJsxSyntax(newText);
  if (!jsxCheck.ok && !jsxCheck.skipped) {
    throw new Error(`JSX syntax check failed at line ${jsxCheck.line}:${jsxCheck.column}: ${jsxCheck.message}`);
  }

  const backupPath = `${appPath}.inapp_fix_${Date.now()}.bak`;
  fs.copyFileSync(appPath, backupPath);
  const output = eol === '\r\n' ? newText.replace(/\n/g, '\r\n') : newText;
  fs.writeFileSync(appPath, output, 'utf8');

  console.log(`\n✅ Successfully repaired ${fixedLineCount} line(s) in ${appPath}!`);
  console.log(`   Backup saved to: ${path.basename(backupPath)}`);
  console.log('\nRun verification locally:\n   cd client && npm run build');
} catch (err) {
  console.error('\n❌ In-app browser regex repair failed:', err.message);
  process.exit(1);
}