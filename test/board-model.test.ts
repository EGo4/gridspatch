import assert from "node:assert/strict";

import {
  deriveSlots,
  dayStats,
  indexEmployeeDays,
  changedEmployeeDays,
  sameHalf,
} from "../src/components/board/boardModel.ts";
import {
  fullDayDroppableId,
  preLunchDroppableId,
  afterLunchDroppableId,
  poolFullDayId,
} from "../src/components/board/boardIds.ts";
import { availabilityKey } from "../src/components/board/availabilityKey.ts";
import type { Employee } from "../src/types/index.ts";

const run = async (name: string, fn: () => void | Promise<void>) => {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
};

const emp = (id: string): Employee => ({ id, name: id, img: null, role: null });
const alice = emp("alice");
const bob = emp("bob");
const cara = emp("cara");

await run("deriveSlots reads full days, halves, absences and leaves free people empty", () => {
  const state = {
    [fullDayDroppableId("p1", "Monday")]: [{ employee: alice, dayPart: "full_day" as const }],
    [preLunchDroppableId("p2", "Monday")]: [{ employee: bob, dayPart: "pre_lunch" as const }],
    [poolFullDayId("Monday")]: [{ employee: cara, dayPart: "full_day" as const }],
  };
  const availability = { [availabilityKey("bob", "Monday", "after_lunch")]: "sick" as const };
  const slots = deriveSlots(state, availability, ["alice", "bob", "cara"]);

  assert.deepEqual(slots.alice!.Monday, { am: { kind: "site", projectId: "p1" }, pm: { kind: "site", projectId: "p1" } });
  assert.deepEqual(slots.bob!.Monday, { am: { kind: "site", projectId: "p2" }, pm: { kind: "absent", status: "sick" } });
  assert.deepEqual(slots.cara!.Monday, { am: null, pm: null });
  assert.deepEqual(slots.alice!.Tuesday, { am: null, pm: null });
});

await run("dayStats counts each half as half a person-day", () => {
  const state = { [afterLunchDroppableId("p1", "Monday")]: [{ employee: alice, dayPart: "after_lunch" as const }] };
  const availability = { [availabilityKey("bob", "Monday", "full_day")]: "vacation" as const };
  const stats = dayStats(deriveSlots(state, availability, ["alice", "bob", "cara"]), "Monday");
  assert.deepEqual(stats, { planned: 0.5, free: 1.5, sick: 0, vacation: 1, school: 0 });
});

await run("changedEmployeeDays finds exactly the touched days and returns their earlier rows", () => {
  const before = indexEmployeeDays(
    { [fullDayDroppableId("p1", "Monday")]: [{ employee: alice, dayPart: "full_day" }] },
    {},
  );
  const after = indexEmployeeDays(
    {
      [preLunchDroppableId("p1", "Monday")]: [{ employee: alice, dayPart: "pre_lunch" }],
      [afterLunchDroppableId("p2", "Monday")]: [{ employee: alice, dayPart: "after_lunch" }],
    },
    { [availabilityKey("bob", "Tuesday", "full_day")]: "sick" },
  );
  const changed = changedEmployeeDays(before, after).sort((a, b) => a.employeeId.localeCompare(b.employeeId));
  assert.deepEqual(changed, [
    { employeeId: "alice", day: "Monday", state: { assignments: [{ dayPart: "full_day", projectId: "p1" }], absences: [] } },
    { employeeId: "bob", day: "Tuesday", state: { assignments: [], absences: [] } },
  ]);
  assert.deepEqual(changedEmployeeDays(after, after), []);
});

await run("sameHalf compares sites by id and absences by status", () => {
  assert.equal(sameHalf({ kind: "site", projectId: "a" }, { kind: "site", projectId: "a" }), true);
  assert.equal(sameHalf({ kind: "site", projectId: "a" }, { kind: "site", projectId: "b" }), false);
  assert.equal(sameHalf({ kind: "absent", status: "sick" }, { kind: "site", projectId: "a" }), false);
  assert.equal(sameHalf(null, null), true);
});
