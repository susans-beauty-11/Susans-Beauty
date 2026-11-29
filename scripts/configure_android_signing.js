#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const root = process.cwd();
const gradlePath = path.join(root, "client", "android", "app", "build.gradle");

if (!fs.existsSync(gradlePath)) {
  console.log("  [skip] client/android/app/build.gradle not found yet.");
  process.exit(0);
}

const raw = fs.readFileSync(gradlePath, "utf8");
const eol = raw.includes("\r\n") ? "\r\n" : "\n";
let content = raw.replace(/\r\n/g, "\n");

const SIGNING_START = "// SBC-ANDROID-RELEASE-SIGNING";
const SIGNING_END = "// SBC-ANDROID-RELEASE-SIGNING-END";

const signingBlock = [
  "    " + SIGNING_START,
  "    signingConfigs {",
  "        release {",
  "            def propsFile = rootProject.file(\"release-signing.properties\")",
  "            def props = new Properties()",
  "            if (propsFile.exists()) {",
  "                props.load(new FileInputStream(propsFile))",
  "            }",
  "            def ksPath = (System.getenv(\"ANDROID_KEYSTORE_PATH\") ?: props.getProperty(\"storeFile\") ?: \"\").trim()",
  "            def ksPass = (System.getenv(\"ANDROID_KEYSTORE_PASSWORD\") ?: props.getProperty(\"storePassword\") ?: \"\").trim()",
  "            def kAlias = (System.getenv(\"ANDROID_KEY_ALIAS\") ?: props.getProperty(\"keyAlias\") ?: \"\").trim()",
  "            def kPass  = (System.getenv(\"ANDROID_KEY_PASSWORD\") ?: props.getProperty(\"keyPassword\") ?: \"\").trim()",
  "            if (ksPath && ksPass && kAlias && kPass) {",
  "                storeFile file(ksPath)",
  "                storePassword ksPass",
  "                keyAlias kAlias",
  "                keyPassword kPass",
  "            }",
  "        }",
  "    }",
  "    " + SIGNING_END,
  ""
].join("\n");

if (content.includes(SIGNING_START) && content.includes(SIGNING_END)) {
  const sIdx = content.indexOf(SIGNING_START);
  const lineStart = content.lastIndexOf("\n", sIdx) + 1;
  const eIdx = content.indexOf(SIGNING_END) + SIGNING_END.length;
  const nextNl = content[eIdx] === "\n" ? eIdx + 1 : eIdx;
  content = content.slice(0, lineStart) + signingBlock + content.slice(nextNl);
  console.log("  [ok]   Refreshed signingConfigs.release block in client/android/app/build.gradle");
} else if (content.includes(SIGNING_START)) {
  const sIdx = content.indexOf(SIGNING_START);
  const lineStart = content.lastIndexOf("\n", sIdx) + 1;
  const btMatch = content.slice(lineStart).match(/[ \t]*buildTypes\s*\{/);
  if (!btMatch) throw new Error("Could not locate buildTypes { after signing marker");
  content = content.slice(0, lineStart) + signingBlock + content.slice(lineStart + btMatch.index);
  console.log("  [ok]   Upgraded signingConfigs.release block in client/android/app/build.gradle");
} else {
  const btMatch = content.match(/[ \t]*buildTypes\s*\{/);
  if (!btMatch) throw new Error("Could not find buildTypes { block inside client/android/app/build.gradle");
  content = content.slice(0, btMatch.index) + signingBlock + content.slice(btMatch.index);
  console.log("  [ok]   Added signingConfigs.release block to client/android/app/build.gradle");
}

if (!content.includes("signingConfig signingConfigs.release")) {
  content = content.replace(/(buildTypes\s*\{[\s\S]*?release\s*\{)/, "$1\n            signingConfig signingConfigs.release");
  console.log("  [ok]   Attached signingConfig signingConfigs.release to buildTypes.release");
}

if (!content.includes("SBC-VERSION-OVERRIDE")) {
  content = content.replace(/versionName\s+["'][^"']+["']/, 'versionName (System.getenv("ANDROID_VERSION_NAME") ?: "1.0.0") // SBC-VERSION-OVERRIDE');
  content = content.replace(/versionCode\s+\d+/, 'versionCode (System.getenv("ANDROID_VERSION_CODE") ? System.getenv("ANDROID_VERSION_CODE").toInteger() : 1)');
}

const out = eol === "\r\n" ? content.replace(/\n/g, "\r\n") : content;
if (out !== raw) {
  fs.writeFileSync(gradlePath, out, "utf8");
  console.log("  [done] Updated client/android/app/build.gradle");
}
