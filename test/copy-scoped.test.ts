import assert from "node:assert/strict";

import { planKey, type Plan } from "../src/components/board/boardModel.ts";
import { applyScopedDayCopy } from "../src/components/board/copyScoped.ts";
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
const site = (projectId: string, startMin: number, endMin: number): Segment => ({ startMin, endMin, kind: "site", projectId });
const vacation = (startMin: number, endMin: number): Segment => ({ startMin, endMin, kind: "vacation", projectId: null });

run("copies the scoped sites' segments onto a free target day", () => {
  const prev: Plan = { [planKey("alice", "Monday")]: [site("a", 0, 240), site("b", 240, 480)] };
  const { plan, skipped } = applyScopedDayCopy(prev, ["alice"], ["a"], "Monday", "Tuesday", DAY);
  assert.deepEqual(plan[planKey("alice", "Tuesday")], [site("a", 0, 240)]);
  assert.equal(skipped, 0);
  assert.deepEqual(plan[planKey("alice", "Monday")], prev[planKey("alice", "Monday")]);
});

run("clears the target's segments on the copied sites first, leaves other sites alone", () => {
  const prev: Plan = {
    [planKey("alice", "Monday")]: [site("a", 240, 480)],
    [planKey("alice", "Tuesday")]: [site("a", 0, 240), site("c", 240, 480)],
  };
  const { plan, skipped } = applyScopedDayCopy(prev, ["alice"], ["a"], "Monday", "Tuesday", DAY);
  assert.deepEqual(plan[planKey("alice", "Tuesday")], [site("c", 240, 480)]);
  assert.equal(skipped, 1);
});

run("an absence on the target wins; the overlapping span is skipped", () => {
  const prev: Plan = {
    [planKey("alice", "Monday")]: [site("a", 0, 480)],
    [planKey("alice", "Tuesday")]: [vacation(0, 240)],
  };
  const { plan, skipped } = applyScopedDayCopy(prev, ["alice"], ["a"], "Monday", "Tuesday", DAY);
  assert.deepEqual(plan[planKey("alice", "Tuesday")], [vacation(0, 240)]);
  assert.equal(skipped, 1);
});

run("a target day left empty is removed from the plan", () => {
  const prev: Plan = { [planKey("alice", "Tuesday")]: [site("a", 0, 480)] };
  const { plan } = applyScopedDayCopy(prev, ["alice"], ["a"], "Monday", "Tuesday", DAY);
  assert.equal(planKey("alice", "Tuesday") in plan, false);
});
