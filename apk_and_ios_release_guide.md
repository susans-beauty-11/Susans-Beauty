# Susan's Beauty Consulting — Android APK (GitHub Actions) & iOS Release Guide

## Part A: Automated Android APK via GitHub Actions + GitHub Releases (5-Minute Setup)

You do **not** need Android Studio on your PC to build or update your Android `.apk`. GitHub's cloud runners compile, sign, and publish `Susans-Beauty-Sanctuary.apk` directly to **GitHub Releases**, and your live site automatically serves it from `https://susansbeautyconsulting.com/download/android`.

### Step A1 — Create Your Signing Keystore (One Time Only)
Run from `C:\Users\sueda\Downloads\beauty-app`:
```powershell
node create_android_keystore_for_github.js
```
- Creates your permanent signing key **outside** Git (`C:\Users\sueda\.sbc-android-keys\`) and saves `GITHUB_SECRETS_COPY_PASTE.txt`.
- Open it with `notepad "%USERPROFILE%\.sbc-android-keys\GITHUB_SECRETS_COPY_PASTE.txt"` and back up the `.keystore` file safely.

### Step A2 — Paste the 4 Secrets into GitHub (One Time Only)
1. Open your GitHub repository → **Settings → Secrets and variables → Actions**.
2. Click **New repository secret** and add all 4 values from `GITHUB_SECRETS_COPY_PASTE.txt`:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`

### Step A3 — Commit & Push Your Steps 1–4 Changes to GitHub
```powershell
git add .
git commit -m "Add Susan logo PWA icons, app download popup/card, and GitHub APK release pipeline"
git push
```

### Step A4 — Click "Run workflow" in GitHub to Build & Publish Your APK
1. Open your GitHub repo → **Actions** tab → **Build & Release Susan's Android APK**.
2. Click **Run workflow** (keep `v1.0.0`) → click the green **Run workflow** button.
3. In ~3–4 minutes, GitHub publishes `Susans-Beauty-Sanctuary.apk` automatically under **Releases → Latest**.

> **Important Note on Public vs. Private Repos:** Customers can download directly from GitHub Releases only if the release repository is **Public**. If your code repo is Private, create a separate empty **Public** repo (for example `your-username/susans-beauty-app-releases`), attach the APK from the Actions artifact to a Release there, and set `GITHUB_APK_REPO=your-username/susans-beauty-app-releases` on Render.

### Step A5 — Connect Render to Your GitHub Release (One Time Only)
In **Render Dashboard → Environment**:
1. Add `GITHUB_APK_REPO` = `your-github-username/your-repo-name`
2. Optionally add `ANDROID_APP_VERSION` = `1.0.0`
3. Save Changes (do **not** alter your Render Build Command).

---

## Part B: iOS App Plan (Immediate iPhone Experience + Native `.ipa` via TestFlight & App Store)

### Live Today on iPhones (After Pushing Steps 1–3)
- iOS blocks direct browser sideloading of `.ipa` files for all websites.
- Your site now serves Susan's exact `180x180` `apple-touch-icon.png?v=4` and shows iPhone visitors a 2-step **Safari → Share → Add to Home Screen** guide in both the Landing Page popup and Member Dashboard card.

### Building & Publishing the Native iOS App (`.ipa` → TestFlight → Apple App Store)

#### Requirements
1. **Apple Developer Program Membership** ($99/year at [developer.apple.com](https://developer.apple.com)).
2. **macOS with Xcode 15+** (a Mac or short-term cloud Mac like MacStadium / MacinCloud).

#### Exact Build & Submission Steps on macOS
1. Clone your repo on macOS and build the frontend:
   ```bash
   cd beauty-app/client
   npm install --legacy-peer-deps
   npm run build
   ```
2. Add Capacitor iOS, stamp Susan's `1024x1024` icon, and open Xcode:
   ```bash
   npm install --no-save @capacitor/ios
   npx cap add ios
   npx @capacitor/assets generate --ios --iconBackgroundColor '#FFF9F9' --splashBackgroundColor '#FFF9F9'
   npx cap sync ios
   npx cap open ios
   ```
3. Inside **Xcode**:
   - Select the **App** target → **Signing & Capabilities** → enable **Automatically manage signing**, select your Apple Developer Team, and confirm Bundle ID `com.susansbeautyconsulting.app`.
   - Select **Any iOS Device (arm64)** → **Product → Archive** → **Distribute App → App Store Connect → Upload** (this creates and uploads the signed `.ipa`).
4. **Fast Launch via Public TestFlight (~24h review)**:
   - Open [appstoreconnect.apple.com](https://appstoreconnect.apple.com) → **TestFlight → External Testing** → enable **Public Link** (`https://testflight.apple.com/join/...`).
5. **Turn On 1-Tap iPhone Installs on Your Website (Zero Code Changes)**:
   - Add `IOS_APP_DOWNLOAD_URL` = your `https://testflight.apple.com/...` or `https://apps.apple.com/...` link in **Render Dashboard → Environment**.
   - Both the Landing Page popup and Member Dashboard card automatically upgrade iPhone visitors to a 1-tap **Get the iPhone App** button!
