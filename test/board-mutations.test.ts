import assert from "node:assert/strict";

import {
  clearHoliday,
  clearProjectAssignmentsForWeek,
  copyDayAssignments,
  copySiteDayAssignments,
  copyWeekAssignments,
  setEmployeeDay,
  setHoliday,
  type BoardMutationDb,
  type SegmentRow,
} from "../src/server/services/boardMutations.ts";

const run = async (name: string, fn: () => Promise<void>) => {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
};

const DAY = 480;
const MON = "2026-04-13T00:00:00.000Z";
const TUE = "2026-04-14T00:00:00.000Z";
const NEXT_MON = "2026-04-20T00:00:00.000Z";

const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

const matches = (where: Record<string, unknown>) => (row: SegmentRow) =>
  Object.entries(where).every(([key, value]) => {
    const field = (row as Record<string, unknown>)[key];
    if (value && typeof value === "object" && !(value instanceof Date) && "in" in value) {
      return (value as { in: unknown[] }).in.some((v) => same(field, v));
    }
    return same(field, value);
  });

/**
 * In-memory stand-in for Prisma with the database's own guarantees: createMany
 * rejects a row that overlaps another of the same person and date (the
 * EXCLUDE constraint) or collides on [employeeId, date, startMin].
 */
class FakeDb implements BoardMutationDb {
  rows: SegmentRow[] = [];
  holidays = new Map<number, string>();

  daySegment = {
    findMany: async ({ where }: { where: Record<string, unknown> }) => this.rows.filter(matches(where)).map((r) => ({ ...r })),
    deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
      const before = this.rows.length;
      this.rows = this.rows.filter((r) => !matches(where)(r));
      return { count: before - this.rows.length };
    },
    createMany: async ({ data }: { data: SegmentRow[] }) => {
      for (const r of data) {
        const clash = this.rows.some((o) => o.employeeId === r.employeeId && same(o.date, r.date) && o.startMin < r.endMin && r.startMin < o.endMin);
        if (clash) throw new Error(`overlap for ${r.employeeId} at ${r.startMin}`);
        this.rows.push({ ...r });
      }
      return { count: data.length };
    },
  };

  holiday = {
    upsert: async ({ create }: { where: { date: Date }; update: { type: "public_holiday" | "company_holiday" }; create: { date: Date; type: string } }) => {
      this.holidays.set(create.date.getTime(), create.type);
      return create;
    },
    delete: async ({ where }: { where: { date: Date } }) => {
      const type = this.holidays.get(where.date.getTime()) ?? "";
      this.holidays.delete(where.date.getTime());
      return { date: where.date, type };
    },
  };

  add(employeeId: string, dateIso: string, weekId: string, startMin: number, endMin: number, kind: string, projectId: string | null = null) {
    this.rows.push({ employeeId, date: new Date(dateIso), weekId, startMin, endMin, kind, projectId });
  }

  day(employeeId: string, dateIso: string) {
    return this.rows
      .filter((r) => r.employeeId === employeeId && same(r.date, new Date(dateIso)))
      .sort((a, b) => a.startMin - b.startMin)
      .map((r) => `${r.startMin}-${r.endMin} ${r.kind}${r.projectId ? `:${r.projectId}` : ""}`);
  }
}

await run("setEmployeeDay replaces the person's whole day", async () => {
  const db = new FakeDb();
  db.add("alice", MON, "w1", 0, 480, "site", "a");
  db.add("bob", MON, "w1", 0, 480, "site", "a");
  await setEmployeeDay(db, "alice", MON, "w1", [
    { startMin: 0, endMin: 120, kind: "site", projectId: "b" },
    { startMin: 120, endMin: 480, kind: "sick", projectId: null },
  ]);
  assert.deepEqual(db.day("alice", MON), ["0-120 site:b", "120-480 sick"]);
  assert.deepEqual(db.day("bob", MON), ["0-480 site:a"]);
});

await run("setEmployeeDay with no segments frees the day", async () => {
  const db = new FakeDb();
  db.add("alice", MON, "w1", 0, 480, "site", "a");
  await setEmployeeDay(db, "alice", MON, "w1", []);
  assert.deepEqual(db.day("alice", MON), []);
});

await run("copyDayAssignments copies sites into free time, keeps absences, counts skipped spans", async () => {
  const db = new FakeDb();
  db.add("alice", MON, "w1", 0, 240, "site", "a");
  db.add("alice", MON, "w1", 240, 480, "site", "b");
  db.add("alice", TUE, "w1", 0, 240, "vacation");
  db.add("bob", MON, "w1", 0, 480, "sick");
  const result = await copyDayAssignments(db, MON, TUE, "w1", DAY);
  assert.deepEqual(result, { success: true, skipped: 1 });
  assert.deepEqual(db.day("alice", TUE), ["0-240 vacation", "240-480 site:b"]);
  assert.deepEqual(db.day("bob", TUE), [], "absences are never copied");
});

await run("copyDayAssignments clears the target's site segments first", async () => {
  const db = new FakeDb();
  db.add("alice", MON, "w1", 0, 480, "site", "a");
  db.add("bob", TUE, "w1", 0, 480, "site", "c");
  await copyDayAssignments(db, MON, TUE, "w1", DAY);
  assert.deepEqual(db.day("alice", TUE), ["0-480 site:a"]);
  assert.deepEqual(db.day("bob", TUE), []);
});

await run("copySiteDayAssignments copies one site and leaves other sites on the target alone", async () => {
  const db = new FakeDb();
  db.add("alice", MON, "w1", 0, 240, "site", "a");
  db.add("alice", MON, "w1", 240, 480, "site", "b");
  db.add("bob", TUE, "w1", 0, 480, "site", "b");
  const result = await copySiteDayAssignments(db, "a", MON, TUE, "w1", DAY);
  assert.deepEqual(result, { success: true, skipped: 0 });
  assert.deepEqual(db.day("alice", TUE), ["0-240 site:a"]);
  assert.deepEqual(db.day("bob", TUE), ["0-480 site:b"]);
});

await run("copyDayAssignments skips a person whose day would exceed four parts", async () => {
  const db = new FakeDb();
  db.add("alice", MON, "w1", 0, 30, "site", "a");
  db.add("alice", MON, "w1", 150, 180, "site", "a");
  db.add("alice", TUE, "w1", 60, 120, "sick");
  db.add("alice", TUE, "w1", 240, 300, "school");
  const result = await copyDayAssignments(db, MON, TUE, "w1", DAY);
  assert.equal(result.skipped, 2);
  assert.deepEqual(db.day("alice", TUE), ["60-120 sick", "240-300 school"]);
});

await run("copyWeekAssignments shifts site segments by the week offset into the target week", async () => {
  const db = new FakeDb();
  db.add("alice", MON, "w1", 0, 240, "site", "a");
  db.add("alice", MON, "w1", 240, 480, "sick");
  db.add("bob", NEXT_MON, "w2", 0, 480, "site", "z");
  db.add("carl", NEXT_MON, "w2", 0, 480, "vacation");
  const result = await copyWeekAssignments(db, "w1", "w2", MON, NEXT_MON, DAY);
  assert.deepEqual(result, { success: true, skipped: 0 });
  assert.deepEqual(db.day("alice", NEXT_MON), ["0-240 site:a"]);
  assert.equal(db.rows.find((r) => r.employeeId === "alice" && same(r.date, new Date(NEXT_MON)))?.weekId, "w2");
  assert.deepEqual(db.day("bob", NEXT_MON), [], "the target week's site segments are cleared");
  assert.deepEqual(db.day("carl", NEXT_MON), ["0-480 vacation"], "absences in the target week stay");
});

await run("clearProjectAssignmentsForWeek removes only that site in that week", async () => {
  const db = new FakeDb();
  db.add("alice", MON, "w1", 0, 240, "site", "a");
  db.add("alice", MON, "w1", 240, 480, "site", "b");
  db.add("alice", NEXT_MON, "w2", 0, 480, "site", "a");
  await clearProjectAssignmentsForWeek(db, "a", "w1");
  assert.deepEqual(db.day("alice", MON), ["240-480 site:b"]);
  assert.deepEqual(db.day("alice", NEXT_MON), ["0-480 site:a"]);
});

await run("a public holiday clears the date; a company holiday also books everyone on vacation", async () => {
  const db = new FakeDb();
  db.add("alice", MON, "w1", 0, 480, "site", "a");
  await setHoliday(db, MON, "w1", "public_holiday", ["alice", "bob"], DAY);
  assert.deepEqual(db.day("alice", MON), []);
  await setHoliday(db, MON, "w1", "company_holiday", ["alice", "bob"], DAY);
  assert.deepEqual(db.day("alice", MON), ["0-480 vacation"]);
  assert.deepEqual(db.day("bob", MON), ["0-480 vacation"]);
  await clearHoliday(db, MON, "company_holiday");
  assert.deepEqual(db.day("alice", MON), []);
  assert.equal(db.holidays.size, 0);
});
