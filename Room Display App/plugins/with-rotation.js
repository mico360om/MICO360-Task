// Expo config plugin (5 Dec 2026): the door screen follows the tablet's rotation — landscape and portrait, both ways
// up — unless rotation is locked in Android's quick settings, which then fixes it (Android's "fullUser"). app.json's
// "orientation" can only say portrait, landscape or default, so this sets MainActivity's android:screenOrientation.
const { withAndroidManifest } = require('expo/config-plugins');

const ORIENTATION = 'fullUser';

/** Set android:screenOrientation on the app's main activity in a parsed AndroidManifest (kept pure for the test). */
function applyRotation(androidManifest) {
  const application = androidManifest.manifest.application && androidManifest.manifest.application[0];
  if (!application) throw new Error('AndroidManifest.xml has no <application> element');
  const activity = (application.activity || []).find((a) => a.$ && a.$['android:name'] === '.MainActivity');
  if (!activity) throw new Error('AndroidManifest.xml has no .MainActivity');
  activity.$['android:screenOrientation'] = ORIENTATION;
  // Turning the tablet never restarts the screen (the page and its state stay).
  const changes = new Set(String(activity.$['android:configChanges'] || '').split('|').filter(Boolean));
  for (const c of ['orientation', 'screenSize', 'screenLayout', 'smallestScreenSize']) changes.add(c);
  activity.$['android:configChanges'] = [...changes].join('|');
  return androidManifest;
}

function withRotation(config) {
  return withAndroidManifest(config, (cfg) => {
    cfg.modResults = applyRotation(cfg.modResults);
    return cfg;
  });
}

module.exports = withRotation;
module.exports.applyRotation = applyRotation;
module.exports.ORIENTATION = ORIENTATION;
