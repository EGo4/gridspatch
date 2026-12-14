import assert from "node:assert/strict";

import {
  absenceDroppableId,
  getAbsenceFromDroppableId,
  getDayFromDroppableId,
  getDraggableId,
  getProjectIdFromDroppableId,
  parseFromDraggableId,
  poolDroppableId,
  siteDroppableId,
} from "../src/components/board/boardIds.ts";

const run = (name: string, fn: () => void) => {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
};

run("draggable ids round-trip employee, day and start minute", () => {
  const id = getDraggableId("emp-1", "Tuesday", 240);
  assert.deepEqual(parseFromDraggableId(id), { employeeId: "emp-1", day: "Tuesday", startMin: 240 });
});

run("draggable ids keep dashes inside the employee id", () => {
  const id = getDraggableId("a-b-c", "Monday", 0);
  assert.deepEqual(parseFromDraggableId(id), { employeeId: "a-b-c", day: "Monday", startMin: 0 });
});

run("site droppables round-trip project id (with dashes) and day", () => {
  const id = siteDroppableId("site-with-dashes", "Wednesday");
  assert.equal(getProjectIdFromDroppableId(id), "site-with-dashes");
  assert.equal(getDayFromDroppableId(id), "Wednesday");
});

run("pool droppables have no project and carry their day", () => {
  const id = poolDroppableId("Friday");
  assert.equal(getProjectIdFromDroppableId(id), null);
  assert.equal(getDayFromDroppableId(id), "Friday");
});

run("an id without a known day yields no project and no day", () => {
  assert.equal(getProjectIdFromDroppableId("garbage"), null);
  assert.equal(getDayFromDroppableId("garbage"), "");
});

run("absence droppables carry their kind and day, and are neither a site nor the pool", () => {
  const id = absenceDroppableId("vacation", "Thursday");
  assert.equal(getAbsenceFromDroppableId(id), "vacation");
  assert.equal(getDayFromDroppableId(id), "Thursday");
  assert.equal(getProjectIdFromDroppableId(id), null);
  assert.equal(getAbsenceFromDroppableId(siteDroppableId("p1", "Thursday")), null);
  assert.equal(getAbsenceFromDroppableId(poolDroppableId("Thursday")), null);
});
