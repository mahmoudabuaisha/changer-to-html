import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fontFaceCss } from '../resources/js/render/fonts.ts';
const modules = path.join(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/@fontsource');
/** Font rules with the files embedded, so exported pages load nothing. */
export const embeddedFontCss = (only) => fontFaceCss((pkg, subset, weight) =>
  `data:font/woff2;base64,${fs.readFileSync(path.join(modules, pkg, 'files', `${pkg}-${subset}-${weight}-normal.woff2`)).toString('base64')}`, only);
