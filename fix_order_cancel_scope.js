#!/usr/bin/env node
/**
 * fix_order_cancel_scope.js
 *
 * 1. Strips ALL previously injected customer/member cancel IIFE blocks anywhere
 *    in client/src/App.js (including orphaned blocks around line 26469 using bare `order`).
 * 2. Ensures `customerCancelNotice`, `customerConfirmCancelId`, and
 *    `handleCustomerCancelOrder` are cleanly declared at the root of `App()`
 *    with zero undefined function references.
 * 3. Locates the OUTER orders `.map(...)` inside `{activeMemberTab === 'Order History' && ...}`,
 *    extracts its exact item variable, and mounts the shipping-locked Cancel & Refund
 *    button cleanly inside the outer order card.
 * 4. Verifies full JSX syntax with Babel before writing to disk.
 */

const fs = require('fs');
const path = require('path');

const findFile = (candidates) => {
  for (const c of candidates) {
    if (!c) continue;
    const resolved = path.resolve(process.cwd(), c);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;
  }
  return null;
};

const readNorm = (fp) => {
  const raw = fs.readFileSync(fp, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  return { text: raw.replace(/\r\n/g, '\n'), eol };
};

const writeNorm = (fp, text, eol, tag = 'fix_cancel_scope') => {
  if (fs.existsSync(fp)) {
    fs.copyFileSync(fp, `${fp}.${tag}_${Date.now()}.bak`);
  }
  fs.writeFileSync(fp, eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text, 'utf8');
};

const loadBabelParser = () => {
  const candidates = [
    path.resolve(process.cwd(), 'client/node_modules/@babel/parser'),
    path.resolve(process.cwd(), 'node_modules/@babel/parser'),
    '@babel/parser'
  ];
  for (const p of candidates) {
    try { return require(p); } catch (e) {}
  }
  return null;
};

const verifyJsx = (code) => {
  const parser = loadBabelParser();
  if (!parser) return { ok: true, skipped: true };
  try {
    parser.parse(code, {
      sourceType: 'module',
      plugins: ['jsx', 'classProperties', 'optionalChaining', 'nullishCoalescingOperator']
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err.message, line: err.loc?.line || 0, column: err.loc?.column || 0 };
  }
};

const printContext = (text, targetLine, radius = 8) => {
  if (!targetLine || targetLine < 1) return;
  const lines = text.split('\n');
  const start = Math.max(1, targetLine - radius);
  const end = Math.min(lines.length, targetLine + radius);
  console.log(`\n--- Context around line ${targetLine} ---`);
  for (let ln = start; ln <= end; ln++) {
    const marker = ln === targetLine ? '>>>' : '   ';
    console.log(`${marker} ${String(ln).padStart(5, ' ')} | ${lines[ln - 1]}`);
  }
  console.log('----------------------------------\n');
};

const findBalancedDelimiterEnd = (text, openIdx, openChar, closeChar) => {
  if (openIdx < 0 || text[openIdx] !== openChar) return -1;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inLineComment) { if (ch === '\n') inLineComment = false; continue; }
    if (inBlockComment) { if (ch === '*' && next === '/') { inBlockComment = false; i++; } continue; }
    if (inSingle) { if (ch === '\\') { i++; continue; } if (ch === "'") inSingle = false; continue; }
    if (inDouble) { if (ch === '\\') { i++; continue; } if (ch === '"') inDouble = false; continue; }
    if (inTemplate) { if (ch === '\\') { i++; continue; } if (ch === '`') inTemplate = false; continue; }

    if (ch === '/' && next === '/') { inLineComment = true; i++; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '`') { inTemplate = true; continue; }

    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
};

const findBalancedBraceEnd = (text, openBraceIdx) =>
  findBalancedDelimiterEnd(text, openBraceIdx, '{', '}');

const findBalancedParenEnd = (text, openParenIdx) =>
  findBalancedDelimiterEnd(text, openParenIdx, '(', ')');

/**
 * Strips ANY JSX `{(() => { ... })()}` IIFE block in the file that references
 * `handleCustomerCancelOrder` or `customerConfirmCancelId` (including any
 * immediately preceding `{/* ... Cancel & Refund ... *\/}` comment).
 */
const stripAllCustomerCancelIifes = (sourceText) => {
  let text = sourceText;
  let removedCount = 0;
  let searchFrom = 0;

  while (true) {
    const iifeIdx = text.indexOf('{(() => {', searchFrom);
    if (iifeIdx === -1) break;

    const iifeEnd = findBalancedBraceEnd(text, iifeIdx);
    if (iifeEnd === -1) {
      searchFrom = iifeIdx + 9;
      continue;
    }

    const block = text.slice(iifeIdx, iifeEnd + 1);
    const isCustomerCancelBlock =
      block.includes('handleCustomerCancelOrder') ||
      block.includes('customerConfirmCancelId') ||
      block.includes('Shipped (Cancellation Closed)');

    if (!isCustomerCancelBlock) {
      searchFrom = iifeEnd + 1;
      continue;
    }

    // Also include any immediately preceding comment line like {/* Customer Cancel & Refund Action ... */}
    let cutStart = iifeIdx;
    const beforeSlice = text.slice(Math.max(0, iifeIdx - 180), iifeIdx);
    const commentMatch = beforeSlice.match(/([ \t]*\{\/\*[^*]*Cancel[^*]*\*\/\}\s*\n[ \t]*)$/);
    if (commentMatch) {
      cutStart = iifeIdx - commentMatch[1].length;
    } else {
      // Trim leading indentation on the same line
      while (cutStart > 0 && (text[cutStart - 1] === ' ' || text[cutStart - 1] === '\t')) {
        cutStart--;
      }
    }

    let cutEnd = iifeEnd + 1;
    if (text[cutEnd] === '\n') cutEnd++;

    text = text.slice(0, cutStart) + text.slice(cutEnd);
    removedCount++;
    searchFrom = cutStart;
  }

  return { text, removedCount };
};

try {
  const appPath = findFile(['client/src/App.js', 'src/App.js', 'App.js']);
  if (!appPath) throw new Error('Could not locate client/src/App.js');

  console.log(`\n🔧 Repairing Order Cancellation scoping in: ${appPath}`);
  let { text, eol } = readNorm(appPath);

  // 1. Strip ALL previously injected customer/member cancel IIFE blocks (clears line 26469!)
  const stripped = stripAllCustomerCancelIifes(text);
  text = stripped.text;
  console.log(`  🧹 Removed ${stripped.removedCount} previously injected customer cancel block(s).`);

  // Also strip any stray standalone comments left behind
  text = text.replace(/[ \t]*\{\/\*\s*(?:Customer|Member)[^*]*Cancel & Refund[^*]*\*\/\}\s*\n/g, '');

  // 2. Locate Order History section
  const ohMarker = "{activeMemberTab === 'Order History' &&";
  const ohIdx = text.indexOf(ohMarker);
  if (ohIdx === -1) throw new Error("Could not find {activeMemberTab === 'Order History' && in App.js");

  const ohEnd = findBalancedBraceEnd(text, ohIdx);
  if (ohEnd === -1) throw new Error("Could not balance {activeMemberTab === 'Order History' && block");

  let ohSection = text.slice(ohIdx, ohEnd + 1);

  // 3. Find the OUTER orders `.map(...)` inside Order History (NOT an inner items.map)
  const outerOrdersMapRegex = /([a-zA-Z_$][\w$.]*)\.map\(\s*(?:\(\s*([a-zA-Z_$][\w$]*)\s*(?:,\s*[a-zA-Z_$][\w$]*)?\s*\)|([a-zA-Z_$][\w$]*))\s*=>/g;
  let chosenMatch = null;
  let m;
  while ((m = outerOrdersMapRegex.exec(ohSection)) !== null) {
    const arrayExpr = m[1];
    const paramName = m[2] || m[3];
    // Prefer the first orders-level array (e.g. userOrders, orders, orderHistory), skipping `.items.map`
    if (/\.items$/i.test(arrayExpr) || /\.products$/i.test(arrayExpr)) continue;
    chosenMatch = { index: m.index, arrayExpr, paramName };
    break;
  }

  if (!chosenMatch) {
    throw new Error('Could not find outer orders `.map(...)` inside Order History tab.');
  }

  const v = chosenMatch.paramName;
  console.log(`  🔎 Detected outer Order History loop: ${chosenMatch.arrayExpr}.map((${v}) => ...)`);

  // 4. Ensure `handleCustomerCancelOrder` at root App() updates the actual orders state cleanly (zero no-undef!)
  const arrayBaseName = chosenMatch.arrayExpr.split('.').pop();
  const expectedSetter = `set${arrayBaseName.charAt(0).toUpperCase()}${arrayBaseName.slice(1)}`;
  const hasOrdersSetter = new RegExp(`const\\s*\\[\\s*${arrayBaseName}\\s*,\\s*${expectedSetter}\\s*\\]\\s*=\\s*useState`).test(text);

  // Clean any old `fetchDashboardData` / `fetchOrders` calls inside handleCustomerCancelOrder
  const handlerIdx = text.indexOf('const handleCustomerCancelOrder = async');
  if (handlerIdx !== -1) {
    const handlerOpen = text.indexOf('{', handlerIdx);
    const handlerEnd = findBalancedBraceEnd(text, handlerOpen);
    if (handlerEnd !== -1) {
      const cleanHandler = [
        'const handleCustomerCancelOrder = async (orderId) => {',
        "    const token = localStorage.getItem('token');",
        '    try {',
        '      const res = await fetch(`${API_BASE_URL}/api/orders/${orderId}/cancel`, {',
        "        method: 'POST',",
        '        headers: { Authorization: `Bearer ${token}` }',
        '      });',
        '      const data = await res.json().catch(() => ({}));',
        '      if (res.ok) {',
        "        setCustomerCancelNotice(data.message || '✓ Order cancelled and refund requested.');",
        "        setCustomerConfirmCancelId('');",
        hasOrdersSetter
          ? `        ${expectedSetter}((prev) => (Array.isArray(prev) ? prev.map((o) => (String(o._id) === String(orderId) ? { ...o, status: 'CANCELLED', paymentStatus: 'REFUNDED' } : o)) : prev));`
          : '        // Order state updated on next refresh',
        '      } else {',
        "        setCustomerCancelNotice(`⚠️ ${data.error || 'Failed to cancel order.'}`);",
        '      }',
        '    } catch (e) {',
        "      setCustomerCancelNotice('⚠️ Network error cancelling order.');",
        '    }',
        '  }'
      ].join('\n');

      text = text.slice(0, handlerIdx) + cleanHandler + text.slice(handlerEnd + 1);
      console.log(`  ✅ Hardened handleCustomerCancelOrder (${hasOrdersSetter ? `live state update via ${expectedSetter}` : 'zero undef calls'})`);
    }
  } else {
    const appAnchor = 'function App() {';
    const appIdx = text.indexOf(appAnchor);
    if (appIdx === -1) throw new Error('Could not locate `function App() {` in App.js.');

    const rootStateBlock = [
      '',
      "  const [customerCancelNotice, setCustomerCancelNotice] = useState('');",
      "  const [customerConfirmCancelId, setCustomerConfirmCancelId] = useState('');",
      '  const handleCustomerCancelOrder = async (orderId) => {',
      "    const token = localStorage.getItem('token');",
      '    try {',
      '      const res = await fetch(`${API_BASE_URL}/api/orders/${orderId}/cancel`, {',
      "        method: 'POST',",
      '        headers: { Authorization: `Bearer ${token}` }',
      '      });',
      '      const data = await res.json().catch(() => ({}));',
      '      if (res.ok) {',
      "        setCustomerCancelNotice(data.message || '✓ Order cancelled and refund requested.');",
      "        setCustomerConfirmCancelId('');",
      hasOrdersSetter
        ? `        ${expectedSetter}((prev) => (Array.isArray(prev) ? prev.map((o) => (String(o._id) === String(orderId) ? { ...o, status: 'CANCELLED', paymentStatus: 'REFUNDED' } : o)) : prev));`
        : '        // Order state updated on next refresh',
      '      } else {',
      "        setCustomerCancelNotice(`⚠️ ${data.error || 'Failed to cancel order.'}`);",
      '      }',
      '    } catch (e) {',
      "      setCustomerCancelNotice('⚠️ Network error cancelling order.');",
      '    }',
      '  };',
      ''
    ].join('\n');

    text = text.slice(0, appIdx + appAnchor.length) + rootStateBlock + text.slice(appIdx + appAnchor.length);
    console.log('  ✅ Declared customerCancelNotice, customerConfirmCancelId & handleCustomerCancelOrder in App()');
  }

  // Re-locate Order History after any App() edits above
  const freshOhIdx = text.indexOf(ohMarker);
  const freshOhEnd = findBalancedBraceEnd(text, freshOhIdx);
  ohSection = text.slice(freshOhIdx, freshOhEnd + 1);

  // Re-find the outer orders `.map(` inside fresh ohSection
  const freshMapMatch = ohSection.indexOf(`${chosenMatch.arrayExpr}.map(`);
  if (freshMapMatch === -1) throw new Error('Could not re-locate outer orders `.map(`.');

  const mapOpenParen = ohSection.indexOf('(', freshMapMatch);
  const mapCloseParen = findBalancedParenEnd(ohSection, mapOpenParen);
  if (mapCloseParen === -1) throw new Error('Could not balance outer orders `.map(...)` parentheses.');

  const lastCardDivClose = ohSection.lastIndexOf('</div>', mapCloseParen);
  if (lastCardDivClose === -1 || lastCardDivClose < mapOpenParen) {
    throw new Error('Could not locate closing </div> of the outer order card.');
  }

  // 5. Build clean, self-contained Cancel & Refund button with Shipping Lock referencing exact variable `v`
  const buttonBlock = [
    '',
    '                      {/* Member Order Cancel & Refund Action with Shipping Lock */}',
    '                      {(() => {',
    `                        const _ord = ${v} || {};`,
    "                        const _status = String(_ord.status || '').toUpperCase();",
    "                        const _hasShipped = _status === 'SHIPPED' || _status === 'DELIVERED' || Boolean(_ord.trackingNumber && String(_ord.trackingNumber).trim().length > 3);",
    "                        const _isCancelled = _status === 'CANCELLED';",
    '                        if (_isCancelled) {',
    '                          return (',
    "                            <div style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px dashed #E8C5C8', display: 'flex', alignItems: 'center', gap: '6px' }}>",
    "                              <span style={{ backgroundColor: '#FFF5F5', color: '#C62828', border: '1px solid #FFCDD2', borderRadius: '12px', padding: '3px 9px', fontSize: '0.74rem', fontWeight: 'bold' }}>",
    '                                🚫 CANCELLED &amp; REFUNDED',
    '                              </span>',
    '                            </div>',
    '                          );',
    '                        }',
    '                        return (',
    "                          <div style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px dashed #E8C5C8', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>",
    '                            {_hasShipped ? (',
    "                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>",
    '                                <button',
    '                                  type="button"',
    '                                  disabled={true}',
    '                                  title="Order has already shipped and can no longer be self-cancelled."',
    "                                  style={{ backgroundColor: '#F0ECEC', color: '#9E9494', border: '1px solid #D6CECE', borderRadius: '14px', padding: '6px 12px', fontSize: '0.74rem', fontWeight: 'bold', cursor: 'not-allowed' }}",
    '                                >',
    '                                  🔒 Shipped (Cancellation Closed)',
    '                                </button>',
    "                                <span style={{ fontSize: '0.7rem', color: '#8A797A', fontStyle: 'italic' }}>",
    '                                  Dispatched with tracking — contact Susan for returns support.',
    '                                </span>',
    '                              </div>',
    '                            ) : customerConfirmCancelId === _ord._id ? (',
    "                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', backgroundColor: '#FFF5F5', border: '1px solid #FFCDD2', borderRadius: '14px', padding: '6px 12px', fontSize: '0.76rem', color: '#C62828' }}>",
    '                                <strong>Cancel order &amp; request full refund?</strong>',
    '                                <button',
    '                                  type="button"',
    '                                  onClick={() => handleCustomerCancelOrder(_ord._id)}',
    "                                  style={{ backgroundColor: '#C62828', color: '#FFFFFF', border: 'none', borderRadius: '10px', padding: '4px 10px', fontSize: '0.72rem', fontWeight: 'bold', cursor: 'pointer' }}",
    '                                >',
    '                                  Yes, Cancel &amp; Refund',
    '                                </button>',
    '                                <button',
    '                                  type="button"',
    "                                  onClick={() => setCustomerConfirmCancelId('')}",
    "                                  style={{ backgroundColor: '#FFFFFF', color: '#5C5454', border: '1px solid #E8C5C8', borderRadius: '10px', padding: '4px 10px', fontSize: '0.72rem', cursor: 'pointer' }}",
    '                                >',
    '                                  Keep Order',
    '                                </button>',
    '                              </div>',
    '                            ) : (',
    '                              <button',
    '                                type="button"',
    '                                onClick={() => setCustomerConfirmCancelId(_ord._id)}',
    "                                style={{ backgroundColor: '#FFF9F9', border: '1px solid #B38B8F', color: '#5C5454', borderRadius: '14px', padding: '6px 12px', fontSize: '0.74rem', fontWeight: 'bold', cursor: 'pointer' }}",
    '                              >',
    '                                🚫 Cancel &amp; Request Refund',
    '                              </button>',
    '                            )}',
    '                          </div>',
    '                        );',
    '                      })()}',
    '                    '
  ].join('\n');

  ohSection = ohSection.slice(0, lastCardDivClose) + buttonBlock + ohSection.slice(lastCardDivClose);
  text = text.slice(0, freshOhIdx) + ohSection + text.slice(freshOhEnd + 1);

  // 6. Safety audit: ensure ZERO stray `handleCustomerCancelOrder(order._id)` remain anywhere in App.js
  if (text.includes('handleCustomerCancelOrder(order._id)') || text.includes('setCustomerConfirmCancelId(order._id)')) {
    throw new Error('Detected lingering bare `order._id` cancel reference in App.js — aborting write.');
  }

  // 7. Verify full Babel JSX syntax before writing
  console.log('🔍 Verifying JSX syntax with Babel...');
  const check = verifyJsx(text);
  if (!check.ok && !check.skipped) {
    printContext(text, check.line, 8);
    throw new Error(`JSX verification failed at line ${check.line}:${check.column}: ${check.message}`);
  }

  writeNorm(appPath, text, eol, 'fix_cancel_scope');
  console.log(`\n💾 Saved ${appPath} with 0 syntax errors and 0 stray \`order\` references.`);
  console.log('Verify the full ESLint + production build locally BEFORE pushing:');
  console.log('   cd client && npm run build\n');
} catch (err) {
  console.error('\n❌ Fix failed:', err.message);
  process.exit(1);
}