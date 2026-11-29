#!/usr/bin/env node
/**
 * Idempotently configures Android release signing in client/android/app/build.gradle
 * using GitHub Actions environment variables or local client/android/release-signing.properties.
 * Never hardcodes credentials in source control.
 */
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const gradlePath = path.join(root, 'client', 'android', 'app', 'build.gradle');

if (!fs.existsSync(gradlePath)) {
  console.log('  [skip] client/android/app/build.gradle not found yet (GitHub Actions will run this right after npx cap add android).');
  process.exit(0);
}

const raw = fs.readFileSync(gradlePath, 'utf8');
const eol = raw.includes('\r\n') ? '\r\n' : '\n';
let content = raw.replace(/\r\n/g, '\n');

const SIGNING_MARKER = '// SBC-ANDROID-RELEASE-SIGNING';

if (!content.includes(SIGNING_MARKER)) {
  const signingBlock = [
    '    ' + SIGNING_MARKER,
    '    signingConfigs {',
    '        release {',
    '            def propsFile = rootProject.file("release-signing.properties")',
    '            def props = new Properties()',
    '            if (propsFile.exists()) {',
    '                props.load(new FileInputStream(propsFile))',
    '            }',
    '            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH") ?: props.getProperty("storeFile")',
    '            def ksPass = System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: props.getProperty("storePassword")',
    '            def kAlias = System.getenv("ANDROID_KEY_ALIAS") ?: props.getProperty("keyAlias")',
    '            def kPass  = System.getenv("ANDROID_KEY_PASSWORD") ?: props.getProperty("keyPassword")',
    '            if (ksPath && ksPass && kAlias && kPass) {',
    '                storeFile file(ksPath)',
    '                storePassword ksPass',
    '                keyAlias kAlias',
    '                keyPassword kPass',
    '            }',
    '        }',
    '    }',
    ''
  ].join('\n');

  if (!/buildTypes\s*\{/.test(content)) {
    throw new Error('Could not find buildTypes { block inside client/android/app/build.gradle');
  }
  content = content.replace(/([ \t]*buildTypes\s*\{)/, signingBlock + '$1');
  console.log('  [ok]   Added signingConfigs.release block to client/android/app/build.gradle');
} else {
  console.log('  [skip] signingConfigs.release block already present in client/android/app/build.gradle');
}

if (!content.includes('signingConfig signingConfigs.release')) {
  const releaseMatch = content.match(/(buildTypes\s*\{[\s\S]*?release\s*\{)/);
  if (releaseMatch) {
    content = content.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
      '$1\n            signingConfig signingConfigs.release'
    );
    console.log('  [ok]   Attached signingConfig signingConfigs.release to buildTypes.release');
  } else {
    throw new Error('Could not find buildTypes.release { block inside client/android/app/build.gradle');
  }
} else {
  console.log('  [skip] signingConfig signingConfigs.release already attached');
}

if (!content.includes('SBC-VERSION-OVERRIDE')) {
  content = content.replace(
    /versionName\s+["'][^"']+["']/,
    'versionName (System.getenv("ANDROID_VERSION_NAME") ?: "1.0.0") // SBC-VERSION-OVERRIDE'
  );
  content = content.replace(
    /versionCode\s+\d+/,
    'versionCode (System.getenv("ANDROID_VERSION_CODE") ? System.getenv("ANDROID_VERSION_CODE").toInteger() : 1)'
  );
}

const out = eol === '\r\n' ? content.replace(/\n/g, '\r\n') : content;
if (out !== raw) {
  fs.writeFileSync(gradlePath, out, 'utf8');
  console.log('  [done] Updated client/android/app/build.gradle');
}
