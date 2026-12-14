import assert from "node:assert/strict";

import {
  buildExportData,
  resolveWeeksForRange,
  renderEmployeeDrivenCsv,
  renderSiteDrivenCsv,
  type ExportDb,
  type WeekOption,
  type CsvLabels,
} from "../src/server/services/export.ts";

// The fixtures below still read like the old tables (full_day / pre_lunch /
// after_lunch); legacy() turns them into DaySegment rows of an 8-hour day,
// exactly as the day_segments migration did.
type LegacyAssignment = { employeeId: string; projectId: string | null; weekId: string; date: Date; dayPart: string };
type LegacyAbsence = { employeeId: string; weekId: string; date: Date; dayPart: string; status: string };
const SPAN: Record<string, [number, number]> = { full_day: [0, 480], pre_lunch: [0, 240], after_lunch: [240, 480] };
const legacy = (assignments: LegacyAssignment[], absences: LegacyAbsence[]) => ({
  findMany: async () => [
    ...assignments.map((a) => ({ employeeId: a.employeeId, projectId: a.projectId, weekId: a.weekId, date: a.date, startMin: SPAN[a.dayPart]![0], endMin: SPAN[a.dayPart]![1], kind: "site" })),
    ...absences.map((a) => ({ employeeId: a.employeeId, projectId: null, weekId: a.weekId, date: a.date, startMin: SPAN[a.dayPart]![0], endMin: SPAN[a.dayPart]![1], kind: a.status })),
  ],
});

const run = async (name: string, fn: () => void | Promise<void>) => {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
};

const LABELS: CsvLabels = {
  weekPrefix: "Week",
  sitePrefix: "Site",
  employee: "Employee",
  sick: "Sick",
  vacation: "Vacation",
  school: "School",
  total: "Total",
  days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
};

const week1: WeekOption = {
  id: "week-1",
  param: "2026-04-13",
  startDateIso: "2026-04-13T00:00:00.000Z",
  label: "13 - 17 Apr 26",
  year: 2026,
  month: 4,
};

await run("resolveWeeksForRange filters by mode", () => {
  const weeks: WeekOption[] = [
    week1,
    { ...week1, id: "week-2", param: "2026-04-20", label: "20 - 24 Apr 26" },
    { ...week1, id: "week-3", param: "2026-05-04", label: "4 - 8 May 26", month: 5 },
  ];

  assert.deepEqual(resolveWeeksForRange(weeks, { mode: "week", week: "2026-04-20" }).map((w) => w.id), ["week-2"]);
  assert.deepEqual(
    resolveWeeksForRange(weeks, { mode: "weeks", from: "2026-04-13", to: "2026-04-20" }).map((w) => w.id),
    ["week-1", "week-2"],
  );
  assert.deepEqual(resolveWeeksForRange(weeks, { mode: "month", year: 2026, month: 4 }).map((w) => w.id), ["week-1", "week-2"]);
  assert.deepEqual(resolveWeeksForRange(weeks, { mode: "year", year: 2026 }).map((w) => w.id), ["week-1", "week-2", "week-3"]);
});

await run("buildExportData aggregates hours per site and absences per day", async () => {
  const db: ExportDb = {
    week: { findMany: async () => [{ id: "week-1", startDate: new Date("2026-04-13T00:00:00.000Z") }] },
    daySegment: legacy([
        { employeeId: "alice", projectId: "site-a", weekId: "week-1", date: new Date("2026-04-13T00:00:00.000Z"), dayPart: "full_day" }, // Mon
        { employeeId: "alice", projectId: "site-a", weekId: "week-1", date: new Date("2026-04-14T00:00:00.000Z"), dayPart: "full_day" }, // Tue
        { employeeId: "alice", projectId: "site-a", weekId: "week-1", date: new Date("2026-04-15T00:00:00.000Z"), dayPart: "pre_lunch" }, // Wed AM
        { employeeId: "alice", projectId: "site-b", weekId: "week-1", date: new Date("2026-04-15T00:00:00.000Z"), dayPart: "after_lunch" }, // Wed PM
        { employeeId: "bob", projectId: "site-b", weekId: "week-1", date: new Date("2026-04-16T00:00:00.000Z"), dayPart: "full_day" }, // Thu
        { employeeId: "bob", projectId: "site-b", weekId: "week-1", date: new Date("2026-04-17T00:00:00.000Z"), dayPart: "full_day" }, // Fri
      ], [
        { employeeId: "alice", weekId: "week-1", date: new Date("2026-04-17T00:00:00.000Z"), dayPart: "full_day", status: "sick" }, // Fri
        { employeeId: "bob", weekId: "week-1", date: new Date("2026-04-13T00:00:00.000Z"), dayPart: "full_day", status: "vacation" }, // Mon
      ]),
    employee: { findMany: async () => [{ id: "alice", name: "Alice" }, { id: "bob", name: "Bob" }] },
    project: { findMany: async () => [{ id: "site-a", name: "Site A" }, { id: "site-b", name: "Site B" }] },
  };

  const sheets = await buildExportData(db, [week1], 8);
  assert.equal(sheets.length, 1);
  const sheet = sheets[0]!;

  assert.deepEqual(sheet.employeeDriven.siteNames, ["Site A", "Site B"]);
  assert.deepEqual(sheet.employeeDriven.rows, [
    { employeeName: "Alice", hoursPerSite: [20, 4], sick: 1, vacation: 0, school: 0 },
    { employeeName: "Bob", hoursPerSite: [0, 16], sick: 0, vacation: 1, school: 0 },
  ]);

  assert.equal(sheet.siteDriven.sites.length, 2);
  const siteA = sheet.siteDriven.sites[0]!;
  const siteB = sheet.siteDriven.sites[1]!;
  assert.equal(siteA.siteName, "Site A");
  assert.deepEqual(siteA.rows, [{ employeeName: "Alice", days: [8, 8, 4, 0, 0], total: 20 }]);
  assert.equal(siteB.siteName, "Site B");
  assert.deepEqual(siteB.rows, [
    { employeeName: "Alice", days: [0, 0, 4, 0, 0], total: 4 },
    { employeeName: "Bob", days: [0, 0, 0, 8, 8], total: 16 },
  ]);

  assert.deepEqual(sheet.siteDriven.sickRows, [{ employeeName: "Alice", days: [0, 0, 0, 0, 1], total: 1 }]);
  assert.deepEqual(sheet.siteDriven.vacationRows, [{ employeeName: "Bob", days: [1, 0, 0, 0, 0], total: 1 }]);
  assert.deepEqual(sheet.siteDriven.schoolRows, []);
});

await run("buildExportData weights a half-day absence as 0.5 day, not 1", async () => {
  const db: ExportDb = {
    week: { findMany: async () => [{ id: "week-1", startDate: new Date("2026-04-13T00:00:00.000Z") }] },
    daySegment: legacy([], [
        { employeeId: "alice", weekId: "week-1", date: new Date("2026-04-13T00:00:00.000Z"), dayPart: "pre_lunch", status: "sick" }, // Mon AM
      ]),
    employee: { findMany: async () => [{ id: "alice", name: "Alice" }] },
    project: { findMany: async () => [] },
  };

  const sheets = await buildExportData(db, [week1], 8);
  const sheet = sheets[0]!;

  assert.deepEqual(sheet.employeeDriven.rows, [{ employeeName: "Alice", hoursPerSite: [], sick: 0.5, vacation: 0, school: 0 }]);
  assert.deepEqual(sheet.siteDriven.sickRows, [{ employeeName: "Alice", days: [0.5, 0, 0, 0, 0], total: 0.5 }]);
});

await run("buildExportData weights a half-day school absence as 0.5 day, not 1", async () => {
  const db: ExportDb = {
    week: { findMany: async () => [{ id: "week-1", startDate: new Date("2026-04-13T00:00:00.000Z") }] },
    daySegment: legacy([], [
        { employeeId: "alice", weekId: "week-1", date: new Date("2026-04-13T00:00:00.000Z"), dayPart: "pre_lunch", status: "school" }, // Mon AM
      ]),
    employee: { findMany: async () => [{ id: "alice", name: "Alice" }] },
    project: { findMany: async () => [] },
  };

  const sheets = await buildExportData(db, [week1], 8);
  const sheet = sheets[0]!;

  assert.deepEqual(sheet.employeeDriven.rows, [{ employeeName: "Alice", hoursPerSite: [], sick: 0, vacation: 0, school: 0.5 }]);
  assert.deepEqual(sheet.siteDriven.schoolRows, [{ employeeName: "Alice", days: [0.5, 0, 0, 0, 0], total: 0.5 }]);
});

await run("renderEmployeeDrivenCsv produces one section per week and escapes special characters", () => {
  const sheets = [
    {
      weekLabel: "13 - 17 Apr 26",
      employeeDriven: {
        siteNames: ["Site A"],
        rows: [
          { employeeName: "Alice", hoursPerSite: [20], sick: 1, vacation: 0, school: 0 },
          { employeeName: 'Doe, "Jane"', hoursPerSite: [0], sick: 0, vacation: 0, school: 0 },
        ],
      },
      siteDriven: { sites: [], sickRows: [], vacationRows: [], schoolRows: [] },
    },
  ];

  const csv = renderEmployeeDrivenCsv(sheets, LABELS);
  const lines = csv.split("\n");
  assert.equal(lines[0], "Week: 13 - 17 Apr 26");
  assert.equal(lines[1], "Employee,Site A,Sick,Vacation,School");
  assert.equal(lines[2], "Alice,20,1,0,0");
  assert.equal(lines[3], '"Doe, ""Jane""",0,0,0,0');
});

await run("renderSiteDrivenCsv sections sites then Sick/Vacation/School blocks per week", () => {
  const sheets = [
    {
      weekLabel: "13 - 17 Apr 26",
      employeeDriven: { siteNames: [], rows: [] },
      siteDriven: {
        sites: [{ siteName: "Site A", rows: [{ employeeName: "Alice", days: [8, 8, 4, 0, 0], total: 20 }] }],
        sickRows: [{ employeeName: "Alice", days: [0, 0, 0, 0, 1], total: 1 }],
        vacationRows: [],
        schoolRows: [{ employeeName: "Bob", days: [0, 0.5, 0, 0, 0], total: 0.5 }],
      },
    },
  ];

  const csv = renderSiteDrivenCsv(sheets, LABELS);
  assert.ok(csv.includes("Site: Site A"));
  assert.ok(csv.includes("Alice,8,8,4,0,0,20"));
  assert.ok(csv.includes("Sick\nEmployee,Mon,Tue,Wed,Thu,Fri,Total\nAlice,0,0,0,0,1,1"));
  assert.ok(csv.includes("Vacation\nEmployee,Mon,Tue,Wed,Thu,Fri,Total"));
  assert.ok(csv.includes("School\nEmployee,Mon,Tue,Wed,Thu,Fri,Total\nBob,0,0.5,0,0,0,0.5"));
});

await run("buildExportData counts free-length segments exactly: site hours from minutes, absences as a share of the day", async () => {
  const mon = new Date("2026-04-13T00:00:00.000Z");
  const db: ExportDb = {
    week: { findMany: async () => [{ id: "week-1", startDate: mon }] },
    daySegment: {
      findMany: async () => [
        { employeeId: "alice", projectId: "site-a", weekId: "week-1", date: mon, startMin: 0, endMin: 180, kind: "site" },
        { employeeId: "alice", projectId: "site-b", weekId: "week-1", date: mon, startMin: 180, endMin: 270, kind: "site" },
        { employeeId: "alice", projectId: null, weekId: "week-1", date: mon, startMin: 360, endMin: 480, kind: "sick" },
      ],
    },
    employee: { findMany: async () => [{ id: "alice", name: "Alice" }] },
    project: { findMany: async () => [{ id: "site-a", name: "Site A" }, { id: "site-b", name: "Site B" }] },
  };
  const [sheet] = await buildExportData(db, [week1], 8);
  assert.deepEqual(sheet!.employeeDriven.rows, [{ employeeName: "Alice", hoursPerSite: [3, 1.5], sick: 0.25, vacation: 0, school: 0 }]);
  assert.deepEqual(sheet!.siteDriven.sickRows, [{ employeeName: "Alice", days: [0.25, 0, 0, 0, 0], total: 0.25 }]);
});
