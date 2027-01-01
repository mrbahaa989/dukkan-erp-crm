// Adds permissions + TrackingForegroundService to AndroidManifest.xml, the scanner dependency,
// and the build version. MainActivity.java is copied from android-plugin/.
// Safe to run multiple times (idempotent).
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const manifestPath = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

const PERMISSIONS = [
  '<uses-permission android:name="android.permission.INTERNET" />',
  '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
  '<uses-permission android:name="android.permission.CAMERA" />',
  '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_SCAN" />',
];

const SERVICE_TAG = `        <service
            android:name="com.dukkan.rep.TrackingForegroundService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="location" />`;

if (!fs.existsSync(manifestPath)) {
  throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');
const missingPerms = PERMISSIONS.filter((tag) => {
  const nameMatch = tag.match(/android:name="([^"]+)"/);
  return nameMatch && !manifest.includes(`android:name="${nameMatch[1]}"`);
});
if (missingPerms.length) {
  manifest = manifest.replace('</manifest>', `${missingPerms.map((p) => `    ${p}`).join('\n')}\n</manifest>`);
}
if (!manifest.includes('com.dukkan.rep.TrackingForegroundService')) {
  manifest = manifest.replace('</application>', `${SERVICE_TAG}\n    </application>`);
}
// The shop server is plain HTTP on the local Wi-Fi.
if (!manifest.includes('usesCleartextTraffic')) {
  manifest = manifest.replace('<application', '<application android:usesCleartextTraffic="true"');
}
fs.writeFileSync(manifestPath, manifest, 'utf8');

// Camera scanner library (WebView has no BarcodeDetector). Its default zxing core needs API 24+.
function edit(file, pattern, replacement, marker) {
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes(marker)) return;
  if (!pattern.test(text)) throw new Error(`[patch-android] expected text not found in ${file}`);
  fs.writeFileSync(file, text.replace(pattern, replacement), 'utf8');
}

const appGradle = path.join(root, 'android', 'app', 'build.gradle');
edit(appGradle, /^dependencies \{/m, "dependencies {\n    implementation 'com.journeyapps:zxing-android-embedded:4.3.0'", 'zxing-android-embedded');
edit(path.join(root, 'android', 'variables.gradle'), /minSdkVersion = \d+/, 'minSdkVersion = 24', 'minSdkVersion = 24');

// A higher versionCode on every build lets the new APK install over the old one.
const versionCode = Number(process.env.APP_VERSION_CODE) || 1;
let gradle = fs.readFileSync(appGradle, 'utf8');
gradle = gradle
  .replace(/versionCode \d+/, `versionCode ${versionCode}`)
  .replace(/versionName "[^"]*"/, `versionName "1.0.${versionCode}"`);
fs.writeFileSync(appGradle, gradle, 'utf8');
console.log('[patch-android] AndroidManifest.xml and Gradle files patched successfully.');
