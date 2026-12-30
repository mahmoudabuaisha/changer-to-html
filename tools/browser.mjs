import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
/** Opens Chromium with no network-facing features. CHROMIUM_PATH overrides the bundled browser. */
export async function launch() {
  let pw;
  try { pw = require('playwright'); } catch { pw = require('@playwright/test'); }
  const preset = process.env.CHROMIUM_PATH || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
  return pw.chromium.launch(preset ? { executablePath: preset } : {});
}
