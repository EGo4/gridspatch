// src/components/board/siteColor.ts
//
// Every site gets one colour that stays the same everywhere: its row in the
// Sites view, its slots in the People view, its swatch in the site picker.
// The colour is picked from a fixed palette (--site-0 … --site-N in
// globals.css, defined for both themes) by hashing the site id, so it never
// changes when other sites are added, renamed or archived.
//
// Imported by relative path from tests, so no `~/` alias here.

export const SITE_COLOR_COUNT = 10;

/** Palette slot for a site id: FNV-1a, stable across sessions and devices. */
export function siteColorIndex(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % SITE_COLOR_COUNT;
}

/** CSS value for a site's colour, e.g. `var(--site-3)`. */
export function siteColor(id: string): string {
  return `var(--site-${siteColorIndex(id)})`;
}
