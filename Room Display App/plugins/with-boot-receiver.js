// Expo config plugin: start MICO360 Room Display when the tablet switches on. Adds a small BroadcastReceiver for
// BOOT_COMPLETED (and the "quick boot" some tablets send) that opens MainActivity. Android 10+ lets an app open a
// screen from the background only when it is the device owner (kiosk setup) or may "Display over other apps"
// (SYSTEM_ALERT_WINDOW, granted once in Settings) — see SETUP.md.
const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod, AndroidConfig } = require('expo/config-plugins');

const RECEIVER = '.BootReceiver';
const ACTIONS = ['android.intent.action.BOOT_COMPLETED', 'android.intent.action.QUICKBOOT_POWERON', 'android.intent.action.LOCKED_BOOT_COMPLETED'];

function receiverJava(pkg) {
  return `package ${pkg};

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** MICO360 Room Display: open the door screen when the tablet has started (written by plugins/with-boot-receiver.js). */
public class BootReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    if (intent == null || intent.getAction() == null) return;
    Intent open = new Intent(context, MainActivity.class);
    open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    try {
      context.startActivity(open);
    } catch (Exception ignored) {
      // Not allowed from the background on this tablet (see SETUP.md): the screen opens when someone taps it.
    }
  }
}
`;
}

/** Add the permission and the receiver to a parsed AndroidManifest (kept pure for the test). */
function applyBootReceiver(androidManifest) {
  const manifest = androidManifest.manifest;
  manifest['uses-permission'] = manifest['uses-permission'] || [];
  if (!manifest['uses-permission'].some((p) => p.$['android:name'] === 'android.permission.RECEIVE_BOOT_COMPLETED')) {
    manifest['uses-permission'].push({ $: { 'android:name': 'android.permission.RECEIVE_BOOT_COMPLETED' } });
  }
  const application = manifest.application && manifest.application[0];
  if (!application) throw new Error('AndroidManifest.xml has no <application> element');
  application.receiver = (application.receiver || []).filter((r) => r.$['android:name'] !== RECEIVER);
  application.receiver.push({
    $: { 'android:name': RECEIVER, 'android:enabled': 'true', 'android:exported': 'true', 'android:directBootAware': 'false' },
    'intent-filter': [{ action: ACTIONS.map((a) => ({ $: { 'android:name': a } })), category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }] }],
  });
  return androidManifest;
}

function withBootReceiver(config) {
  config = withAndroidManifest(config, (cfg) => {
    cfg.modResults = applyBootReceiver(cfg.modResults);
    return cfg;
  });
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const pkg = AndroidConfig.Package.getPackage(cfg);
      if (!pkg) throw new Error('with-boot-receiver: android.package is missing');
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'java', ...pkg.split('.'));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'BootReceiver.java'), receiverJava(pkg));
      return cfg;
    },
  ]);
}

module.exports = withBootReceiver;
module.exports.applyBootReceiver = applyBootReceiver;
module.exports.receiverJava = receiverJava;
