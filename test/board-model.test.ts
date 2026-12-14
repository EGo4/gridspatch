import assert from "node:assert/strict";

import { buildPlan, changedDays, dayOf, dayStats, indexSiteCells, planKey, type Plan } from "../src/components/board/boardModel.ts";
import type { Segment } from "../src/lib/daySegments.ts";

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
const WEEK = "2026-04-13T00:00:00.000Z";
const site = (projectId: string, startMin: number, endMin: number): Segment => ({ startMin, endMin, kind: "site", projectId });
const row = (employeeId: string, date: string, startMin: number, endMin: number, kind: string, projectId: string | null = null) =>
  ({ employeeId, date: new Date(date), startMin, endMin, kind, projectId });

run("buildPlan groups rows per person and weekday and normalizes each day", () => {
  const plan = buildPlan([
    row("alice", "2026-04-13", 240, 480, "site", "a"),
    row("alice", "2026-04-13", 0, 240, "site", "a"),
    row("bob", "2026-04-14", 0, 240, "sick"),
  ], WEEK, DAY);
  assert.deepEqual(dayOf(plan, "alice", "Monday"), [site("a", 0, 480)]);
  assert.deepEqual(dayOf(plan, "bob", "Tuesday"), [{ startMin: 0, endMin: 240, kind: "sick", projectId: null }]);
});

run("buildPlan ignores rows outside the week, unknown kinds and sites without a project", () => {
  const plan = buildPlan([
    row("alice", "2026-04-20", 0, 480, "site", "a"),
    row("alice", "2026-04-13", 0, 480, "bogus"),
    row("alice", "2026-04-14", 0, 480, "site", null),
  ], WEEK, DAY);
  assert.deepEqual(plan, {});
});

run("indexSiteCells lists every site segment under its site and day", () => {
  const plan: Plan = {
    [planKey("alice", "Monday")]: [site("a", 0, 240), site("b", 240, 480)],
    [planKey("bob", "Monday")]: [site("a", 0, 480)],
  };
  const cells = indexSiteCells(plan);
  assert.deepEqual(cells.get("a|Monday")?.map((c) => c.employeeId), ["alice", "bob"]);
  assert.deepEqual(cells.get("b|Monday"), [{ employeeId: "alice", segment: site("b", 240, 480) }]);
});

run("dayStats counts person-days by minutes, including free gaps", () => {
  const plan: Plan = {
    [planKey("alice", "Monday")]: [site("a", 0, 120), { startMin: 120, endMin: 240, kind: "sick", projectId: null }],
  };
  assert.deepEqual(dayStats(plan, ["alice", "bob"], "Monday", DAY), { planned: 0.25, free: 1.5, sick: 0.25, vacation: 0, school: 0 });
});

run("changedDays reports differing days with their segments from before", () => {
  const before: Plan = { [planKey("alice", "Monday")]: [site("a", 0, 480)], [planKey("bob", "Monday")]: [site("a", 0, 480)] };
  const after: Plan = { [planKey("alice", "Monday")]: [site("b", 0, 480)], [planKey("bob", "Monday")]: [site("a", 0, 480)], [planKey("carl", "Friday")]: [site("a", 0, 240)] };
  assert.deepEqual(changedDays(before, after), [
    { employeeId: "alice", day: "Monday", segments: [site("a", 0, 480)] },
    { employeeId: "carl", day: "Friday", segments: [] },
  ]);
});
