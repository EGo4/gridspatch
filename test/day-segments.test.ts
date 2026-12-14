import assert from "node:assert/strict";

import {
  absenceWhat,
  fillGaps,
  formatClockShort,
  formatDuration,
  formatSpan,
  freeGaps,
  mergeIncoming,
  normalizeDay,
  overwrite,
  partCount,
  presetOf,
  presetSpan,
  sameDay,
  siteWhat,
  validateDay,
  type Segment,
} from "../src/lib/daySegments.ts";

const run = (name: string, fn: () => void) => {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
};

const DAY = 480;
const site = (projectId: string, startMin: number, endMin: number): Segment => ({ startMin, endMin, kind: "site", projectId });
const sick = (startMin: number, endMin: number): Segment => ({ startMin, endMin, kind: "sick", projectId: null });

run("normalizeDay sorts, merges touching same-content segments and clips to the day", () => {
  const day = normalizeDay([site("a", 240, 600), site("a", 0, 240), sick(-30, 0)], DAY);
  assert.deepEqual(day, [site("a", 0, 480)]);
});

run("normalizeDay keeps touching segments of different content apart", () => {
  assert.deepEqual(normalizeDay([site("b", 240, 480), site("a", 0, 240)], DAY), [site("a", 0, 240), site("b", 240, 480)]);
});

run("freeGaps returns the uncovered spans, and partCount counts them as parts", () => {
  const segs = [site("a", 60, 180), sick(300, 360)];
  assert.deepEqual(freeGaps(segs, DAY), [
    { startMin: 0, endMin: 60 },
    { startMin: 180, endMin: 300 },
    { startMin: 360, endMin: 480 },
  ]);
  assert.equal(partCount(segs, DAY), 5);
  assert.equal(partCount([], DAY), 1);
});

run("overwrite replaces only the given span and splits what it cuts through", () => {
  const day = overwrite([site("a", 0, 480)], { startMin: 120, endMin: 240 }, siteWhat("b"), DAY);
  assert.deepEqual(day, [site("a", 0, 120), site("b", 120, 240), site("a", 240, 480)]);
});

run("overwrite with null frees the span", () => {
  const day = overwrite([site("a", 0, 480)], { startMin: 240, endMin: 480 }, null, DAY);
  assert.deepEqual(day, [site("a", 0, 240)]);
});

run("fillGaps puts content into every free span and merges with touching equal content", () => {
  const day = fillGaps([sick(0, 240)], siteWhat("a"), DAY);
  assert.deepEqual(day, [sick(0, 240), site("a", 240, 480)]);
  assert.deepEqual(fillGaps([site("a", 0, 120)], siteWhat("a"), DAY), [site("a", 0, 480)]);
});

run("presets map to the full day and its halves, and back", () => {
  assert.deepEqual(presetSpan("full", DAY), { startMin: 0, endMin: 480 });
  assert.deepEqual(presetSpan("am", DAY), { startMin: 0, endMin: 240 });
  assert.deepEqual(presetSpan("pm", DAY), { startMin: 240, endMin: 480 });
  assert.equal(presetOf({ startMin: 240, endMin: 480 }, DAY), "pm");
  assert.equal(presetOf({ startMin: 60, endMin: 240 }, DAY), null);
});

run("validateDay rejects overlaps, empty spans and site segments without a project", () => {
  assert.equal(validateDay([site("a", 0, 240), sick(240, 480)]), null);
  assert.notEqual(validateDay([site("a", 0, 300), sick(240, 480)]), null);
  assert.notEqual(validateDay([site("a", 120, 120)]), null);
});

run("mergeIncoming lands a copied span that fits into free time", () => {
  const { day, skipped } = mergeIncoming([sick(0, 240)], [site("a", 240, 480)], DAY);
  assert.deepEqual(day, [sick(0, 240), site("a", 240, 480)]);
  assert.equal(skipped, 0);
});

run("mergeIncoming skips a copied span that overlaps anything (whole span, not clipped)", () => {
  const { day, skipped } = mergeIncoming([sick(0, 240)], [site("a", 0, 480)], DAY);
  assert.deepEqual(day, [sick(0, 240)]);
  assert.equal(skipped, 1);
});

run("mergeIncoming counts a segment that finds no free time as skipped", () => {
  const { day, skipped } = mergeIncoming([sick(0, 480)], [site("a", 0, 240)], DAY);
  assert.deepEqual(day, [sick(0, 480)]);
  assert.equal(skipped, 1);
});

run("mergeIncoming skips a person entirely when the result would exceed four parts", () => {
  const target = [site("x", 60, 120), site("y", 240, 300)];
  const incoming = [site("a", 0, 30), site("b", 150, 180), site("c", 400, 420)];
  const { day, skipped } = mergeIncoming(target, incoming, DAY);
  assert.deepEqual(day, target);
  assert.equal(skipped, 3);
});

run("sameDay compares content, not identity", () => {
  assert.ok(sameDay([site("a", 0, 240)], [site("a", 0, 240)]));
  assert.ok(!sameDay([site("a", 0, 240)], [site("b", 0, 240)]));
  assert.ok(!sameDay([site("a", 0, 240)], [{ ...sick(0, 240), ...absenceWhat("sick") }]));
});

run("formatting: durations, short clock spans and full spans", () => {
  assert.equal(formatDuration(240, "de"), "4 h");
  assert.equal(formatDuration(30, "de"), "30 min");
  assert.equal(formatClockShort({ startMin: 0, endMin: 240 }, 420), "7–11");
  assert.match(formatSpan({ startMin: 0, endMin: 240 }, 420, "de"), /07:00/);
  assert.equal(formatSpan({ startMin: 0, endMin: 240 }, null, "de"), "4 h");
});
