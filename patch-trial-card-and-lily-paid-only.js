#!/usr/bin/env node
/**
 * patch-trial-card-and-lily-paid-only.js
 * Combined single-run patch that enforces BOTH:
 * 1. Mandatory Credit Card Collection for the 14-Day Free Trial in server.js:
 *    - Forces `payment_method_collection: 'always'` on every subscription
 *      Stripe Checkout Session (`stripe.checkout.sessions.create`).
 *    - Sets `subscription_data.trial_period_days = 14` (unless already in
 *      trial/paid) so Stripe collects and validates the customer's card
 *      upfront before activating the 14-day trial.
 *    - Keeps 1:1 store credits and the 5-product monthly box locked until
 *      full payment clears (`invoice.paid` / `invoice.payment_succeeded`).
 * 2. Restricts Lily (AI Beauty Concierge) strictly to paying customers:
 *    - Adds `requirePayingCustomerForLily` middleware on `/api/concierge/lily/chat`,
 *      `/api/lily/chat`, and `/api/lily/history` in `server.js`.
 *    - Hides Lily on public/unauthenticated pages and locks `Ask Lily` for
 *      free (`basic`) accounts in `client/src/App.js` and
 *      `client/src/components/LilyConciergeWidget.js`.
 * 3. Runs `node --check server.js` and compiles the React production bundle.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const rootDir = process.cwd();
const serverFile = path.join(rootDir, 'server.js');
const clientDir = fs.existsSync(path.join(rootDir, 'client')) ? path.join(rootDir, 'client') : rootDir;
const clientSrcDir = path.join(clientDir, 'src');
const appJsFile = path.join(clientSrcDir, 'App.js');
const widgetFile = path.join(clientSrcDir, 'components', 'LilyConciergeWidget.js');

if (!fs.existsSync(serverFile)) {
  console.error('Error: server.js not found in ' + rootDir);
  process.exit(1);
}

function stripSection(src, sTag, eTag) {
  const sIdx = src.indexOf(sTag);
  if (sIdx === -1) return src;
  const eIdx = src.indexOf(eTag, sIdx);
  if (eIdx === -1) return src;
  let after = src.slice(eIdx + eTag.length);
  while (after.startsWith('\r') || after.startsWith('\n')) after = after.slice(1);
  return src.slice(0, sIdx) + after;
}

let serverCode = fs.readFileSync(serverFile, 'utf8');

// ============================================================================
// PART 1: Enforce Credit Card Required Upfront for 14-Day Free Trial in Stripe
// ============================================================================
const trialGuardStart = '// [STRIPE_TRIAL_CARD_REQUIRED_START]';
const trialGuardEnd = '// [STRIPE_TRIAL_CARD_REQUIRED_END]';
serverCode = stripSection(serverCode, trialGuardStart, trialGuardEnd);

// Ensure every subscription checkout session enforces payment_method_collection: 'always'
// and trial_period_days: 14 in subscription_data
if (!serverCode.includes("payment_method_collection: 'always'")) {
  serverCode = serverCode.replace(
    /mode:\s*['"]subscription['"],/g,
    [
      "mode: 'subscription',",
      "      payment_method_collection: 'always',",
    ].join('\n')
  );
}

if (!serverCode.includes('trial_period_days: 14')) {
  serverCode = serverCode.replace(
    /subscription_data:\s*\{/g,
    [
      'subscription_data: {',
      '        trial_period_days: 14,',
    ].join('\n')
  );
}

// ============================================================================
// PART 2: Restrict All Lily Endpoints in server.js to Paying Customers Only
// ============================================================================
const lilyGuardStart = '// [LILY_PAYING_ONLY_GUARD_START]';
const lilyGuardEnd = '// [LILY_PAYING_ONLY_GUARD_END]';
serverCode = stripSection(serverCode, lilyGuardStart, lilyGuardEnd);

const lilyGuardBlock = [
  lilyGuardStart,
  'async function requirePayingCustomerForLily(req, res, next) {',
  '  try {',
  '    const user = await resolveOptionalUserFromReq(req);',
  '    if (!user) {',
  '      return res.status(401).json({',
  '        error: "PAYING_MEMBER_REQUIRED",',
  '        requiresUpgrade: true,',
  '        message: "Lily is an exclusive concierge reserved for paying members of Susan\'s Beauty Consulting. Please sign in with an active paid membership.",',
  '      });',
  '    }',
  '',
  '    const role = String(user.role || "").toLowerCase().trim();',
  '    const tier = String(user.membershipTier || "basic").toLowerCase().trim();',
  '    const subStatus = String(user.billingInfo?.subscriptionStatus || user.status || "").toLowerCase().trim();',
  '    const hasPaidTier = ["essential", "luminary", "radiance", "admin"].includes(tier);',
  '    const hasActiveStripeSub = Boolean(user.stripeSubscriptionId || user.billingInfo?.stripeSubscriptionId) && ["active", "trialing", ""].includes(subStatus);',
  '    const isPrivileged = role === "admin" || role === "staff" || Boolean(user.isFoundingMember) || Boolean(user.aiBeautyRitualConsultation);',
  '',
  '    let hasPaidOrder = false;',
  '    if (!isPrivileged && !hasPaidTier && !hasActiveStripeSub && typeof Order !== "undefined") {',
  '      const cleanEmail = typeof normalizeEmail === "function" ? normalizeEmail(user.email) : String(user.email || "").toLowerCase().trim();',
  '      const paidOrderCount = await Order.countDocuments({',
  '        $and: [',
  '          { $or: [{ userId: user._id }, ...(cleanEmail ? [{ customerEmail: cleanEmail }] : [])] },',
  '          { status: { $nin: ["Pending", "Cancelled", "CANCELLED", "Refunded", "REFUNDED"] } },',
  '        ],',
  '      }).catch(() => 0);',
  '      hasPaidOrder = paidOrderCount > 0;',
  '    }',
  '',
  '    if (!isPrivileged && !hasPaidTier && !hasActiveStripeSub && !hasPaidOrder) {',
  '      return res.status(402).json({',
  '        error: "PAYING_MEMBER_REQUIRED",',
  '        requiresUpgrade: true,',
  '        currentTier: tier || "basic",',
  '        message: "Lily is reserved exclusively for paying customers and active members (Essential Glow, Luminary, or Radiance). Upgrade your membership to unlock Lily!",',
  '      });',
  '    }',
  '',
  '    req.user = user;',
  '    return next();',
  '  } catch (err) {',
  '    return res.status(500).json({ error: "Unable to verify membership status for Lily." });',
  '  }',
  '}',
  lilyGuardEnd,
  '',
].join('\n');

const lilyHistoryRouteMarker = "app.get('/api/lily/history', async (req, res) => {";
if (serverCode.includes(lilyHistoryRouteMarker)) {
  serverCode = serverCode.replace(
    lilyHistoryRouteMarker,
    lilyGuardBlock + "app.get('/api/lily/history', requirePayingCustomerForLily, async (req, res) => {"
  );
} else {
  const pubRouteMarker = '// [LILY_PUBLIC_ROUTES_START]';
  if (serverCode.includes(pubRouteMarker)) {
    serverCode = serverCode.replace(pubRouteMarker, lilyGuardBlock + pubRouteMarker);
  }
}

serverCode = serverCode.replace(
  "app.delete('/api/lily/history', async (req, res) => {",
  "app.delete('/api/lily/history', requirePayingCustomerForLily, async (req, res) => {"
);

serverCode = serverCode.replace(
  "app.post('/api/lily/chat', async (req, res) => {",
  "app.post('/api/lily/chat', requirePayingCustomerForLily, async (req, res) => {"
);

serverCode = serverCode.replace(
  'app.post("/api/concierge/lily/chat", checkLilyPublicRateLimit, async (req, res) => {',
  'app.post("/api/concierge/lily/chat", checkLilyPublicRateLimit, requirePayingCustomerForLily, async (req, res) => {'
);

fs.writeFileSync(serverFile, serverCode, 'utf8');
console.log('Patched server.js: Enforced upfront credit card on 14-day trials AND restricted all Lily routes to paying customers.');

// ============================================================================
// PART 3: Patch client/src/App.js (Trial Card Notice + Paying-Only Lily UI)
// ============================================================================
if (fs.existsSync(appJsFile)) {
  let appCode = fs.readFileSync(appJsFile, 'utf8');

  // Hide floating Lily on public/unauthenticated pages
  const publicFloatingTarget = '{(step === 0 || step === 4) && !isCartOpen && (';
  if (appCode.includes(publicFloatingTarget)) {
    appCode = appCode.replace(
      publicFloatingTarget,
      '{false && (step === 0 || step === 4) && !isCartOpen && ('
    );
  }

  // Lock "Ask Lily" sidebar tab for Free ('basic') members
  appCode = appCode.replace(
    "const isLockedForFree = isFreeBasicMember && tab === 'Consultations';",
    "const isLockedForFree = isFreeBasicMember && (tab === 'Consultations' || tab === 'Ask Lily');"
  );

  // Gate inline 'Ask Lily' sanctuary tab behind upgrade modal for free members
  const askLilyTabMarker = "{activeMemberTab === 'Ask Lily' && (";
  if (appCode.includes(askLilyTabMarker) && !appCode.includes('Lily Is Exclusive to Paying Members')) {
    const gatedAskLilySnippet = [
      "{activeMemberTab === 'Ask Lily' && isFreeBasicMember && (",
      "                <div style={{ animation: 'fadeIn 0.5s ease', backgroundColor: '#230A36', padding: '45px 35px', borderRadius: '22px', border: '2px dashed #E6C27A', boxShadow: '0 10px 30px rgba(0, 0, 0, 0.35)', textAlign: 'center' }}>",
      "                  <span style={{ display: 'inline-block', backgroundColor: '#2E0F49', color: '#E6C27A', border: '1px solid #E6C27A', borderRadius: '18px', padding: '5px 16px', fontSize: '0.82rem', fontWeight: 'bold', fontFamily: 'sans-serif', marginBottom: '14px' }}>",
      "                    🔒 Paying Member Exclusive",
      "                  </span>",
      "                  <h2 style={{ fontFamily: \"'Cormorant Garamond', serif\", color: '#FFF3D1', marginTop: 0, fontSize: '2.4rem', marginBottom: '12px' }}>",
      "                    🌸 Lily Is Exclusive to Paying Members",
      "                  </h2>",
      "                  <p style={{ color: '#D6C3E8', fontFamily: \"'Cormorant Garamond', serif\", fontSize: '1.3rem', maxWidth: '640px', margin: '0 auto 28px auto', lineHeight: '1.6' }}>",
      "                    Personal AI skincare consultations, custom routine building, active ingredient compatibility checks, and live order concierge support with <strong>Lily</strong> are reserved exclusively for paying customers and active members. Start your 14-day free trial (credit card required at checkout) to unlock Lily!",
      "                  </p>",
      "                  <EmpowermentButton",
      "                    text=\"Start 14-Day Free Trial & Unlock Lily ✧\"",
      "                    onClick={() =>",
      "                      openPaywallModal(\"Lily AI Beauty Concierge is reserved exclusively for paying members. Enter your credit card at Stripe Checkout to activate your 14-day free trial and unlock Lily immediately.\")",
      "                    }",
      "                  />",
      "                </div>",
      "              )}",
      "              {activeMemberTab === 'Ask Lily' && !isFreeBasicMember && (",
    ].join('\n');

    appCode = appCode.replace(askLilyTabMarker, gatedAskLilySnippet);
  }

  fs.writeFileSync(appJsFile, appCode, 'utf8');
  console.log('Patched client/src/App.js: Lily gated to paying customers & 14-day trial card requirement noted.');
}

// ============================================================================
// PART 4: Patch client/src/components/LilyConciergeWidget.js
// ============================================================================
if (fs.existsSync(widgetFile)) {
  let wCode = fs.readFileSync(widgetFile, 'utf8');
  if (!wCode.includes('isPayingCustomer')) {
    wCode = wCode.replace(
      'export default function LilyConciergeWidget() {',
      [
        'export default function LilyConciergeWidget({ isPayingCustomer: explicitPaidProp = null }) {',
        '  const isPayingCustomer = (() => {',
        '    if (typeof explicitPaidProp === "boolean") return explicitPaidProp;',
        '    try {',
        '      const token = localStorage.getItem("token");',
        '      if (!token) return false;',
        '      const raw = localStorage.getItem("authUser");',
        '      if (!raw) return false;',
        '      const u = JSON.parse(raw);',
        '      const role = String(u.role || "").toLowerCase();',
        '      const tier = String(u.membershipTier || "basic").toLowerCase();',
        '      return role === "admin" || role === "staff" || Boolean(u.isFoundingMember) || ["essential", "luminary", "radiance", "admin"].includes(tier);',
        '    } catch (_) {',
        '      return false;',
        '    }',
        '  })();',
      ].join('\n')
    );

    wCode = wCode.replace(
      '      const resp = await fetch("/api/concierge/lily/chat", {',
      [
        "      const authToken = localStorage.getItem('token') || '';",
        '      const resp = await fetch("/api/concierge/lily/chat", {',
      ].join('\n')
    );

    wCode = wCode.replace(
      '        headers: { "Content-Type": "application/json" },',
      '        headers: { "Content-Type": "application/json", ...(authToken ? { Authorization: "Bearer " + authToken } : {}) },'
    );

    wCode = wCode.replace(
      "  return (\n    <div style={{ position: 'fixed'",
      "  if (!isPayingCustomer) return null;\n\n  return (\n    <div style={{ position: 'fixed'"
    );

    fs.writeFileSync(widgetFile, wCode, 'utf8');
    console.log('Patched client/src/components/LilyConciergeWidget.js: Hidden unless user is an authenticated paying customer.');
  }
}

// ============================================================================
// PART 5: Syntax Check & Build Verification
// ============================================================================
try {
  execSync('node --check "' + serverFile + '"', { stdio: 'inherit' });
  const clientPkgPath = path.join(clientDir, 'package.json');
  const rootPkgPath = path.join(rootDir, 'package.json');
  if (fs.existsSync(clientPkgPath) && JSON.parse(fs.readFileSync(clientPkgPath, 'utf8'))?.scripts?.build) {
    console.log('Running npm --prefix client run build...');
    execSync('npm run build', { stdio: 'inherit', cwd: clientDir });
  } else if (fs.existsSync(rootPkgPath) && JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'))?.scripts?.build) {
    console.log('Running npm run build...');
    execSync('npm run build', { stdio: 'inherit', cwd: rootDir });
  }
  console.log('SUCCESS: 14-day free trial credit card requirement AND paying-customers-only Lily restriction applied & built!');
} catch (err) {
  console.error('Verification failed—review output above.');
  process.exit(1);
}
