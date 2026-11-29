# Susan's Beauty Consulting — App Store & Google Play Submission Kit

- **App Name:** Susan's Beauty
- **Bundle ID / Application ID:** `com.susansbeautyconsulting.app`
- **Production Domain:** `https://susansbeautyconsulting.com`
- **Support Email:** `susan.coke@susansbeautyconsulting.com`
- **Privacy Policy URL:** `https://susansbeautyconsulting.com/privacy`
- **Terms of Service URL:** `https://susansbeautyconsulting.com/terms`
- **In-App Account Deletion Path:** `Member Sanctuary → Account Info → Delete My Account` (two-step confirmation + `DELETE /api/users/me`)

---

## 1. Pre-Release Build & Sync Checklist (Run Before Every Store Upload)

Run from your project root (`C:\Users\sueda\Downloads\beauty-app`):

```bash
node --check server.js
cd client
npm run build
npx cap sync