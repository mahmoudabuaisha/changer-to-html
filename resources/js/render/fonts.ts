/**
 * Bundled families. A family is listed only if Arabic text copied out of an exported PDF
 * comes back unchanged (tests/pdf/copy.test.mjs). Noto Naskh Arabic failed that test.
 */
export const FAMILIES = {
  Cairo: 'cairo',
  'IBM Plex Sans Arabic': 'ibm-plex-sans-arabic',
  Amiri: 'amiri',
} as const;
export type Family = keyof typeof FAMILIES;
export const WEIGHTS = [400, 700] as const;
export const SUBSETS = {
  arabic: 'U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFC,U+200C-200E,U+2010-2011',
  latin: 'U+0000-024F,U+02BB-02DC,U+2000-200B,U+2012-206F,U+20A0-20CF,U+2122,U+2191-2215',
} as const;
export type Subset = keyof typeof SUBSETS;

export const isFamily = (v: string): v is Family => Object.hasOwn(FAMILIES, v);
/** Only known names reach CSS; anything else falls back to the default. */
export const fontStack = (family: string): string => `'${isFamily(family) ? family : 'Cairo'}','Cairo','Amiri',sans-serif`;

export function fontFaceCss(url: (pkg: string, subset: Subset, weight: number) => string, only: readonly string[] = Object.keys(FAMILIES)): string {
  const out: string[] = [];
  for (const [family, pkg] of Object.entries(FAMILIES).filter(([f]) => only.includes(f))) {
    for (const weight of WEIGHTS) {
      for (const [subset, range] of Object.entries(SUBSETS) as [Subset, string][]) {
        out.push(`@font-face{font-family:'${family}';font-weight:${weight};font-display:block;unicode-range:${range};src:url(${url(pkg, subset, weight)}) format('woff2')}`);
      }
    }
  }
  return out.join('\n');
}
