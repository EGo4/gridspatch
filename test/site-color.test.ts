import assert from "node:assert/strict";

import { SITE_COLOR_COUNT, siteColor, siteColorIndex } from "../src/components/board/siteColor.ts";

// Same id, same colour, every time.
assert.equal(siteColorIndex("cmabc123"), siteColorIndex("cmabc123"));
assert.equal(siteColor("cmabc123"), `var(--site-${siteColorIndex("cmabc123")})`);

// Always a valid palette slot.
for (let i = 0; i < 500; i++) {
  const n = siteColorIndex(`site-${i}-${(i * 7919).toString(36)}`);
  assert.ok(Number.isInteger(n) && n >= 0 && n < SITE_COLOR_COUNT, `slot ${n} out of range`);
}

// Spread: 48 sites (the demo data size) should use every colour.
const used = new Set(Array.from({ length: 48 }, (_, i) => siteColorIndex(`c${i.toString(36)}x${i * 31}`)));
assert.equal(used.size, SITE_COLOR_COUNT);

console.log("site-color tests passed");
