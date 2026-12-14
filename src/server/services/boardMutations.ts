// src/server/services/boardMutations.ts
//
// Every board write, on DaySegment (see src/lib/daySegments.ts). Kept out of
// the "use server" file so it can take an injectable client and be tested
// with a fake one (test/board-mutations.test.ts); actions/board.ts only
// validates input and forwards here with the real `db`.
//
// The central write is setEmployeeDay: the board computes one person's new
// day and the server replaces that whole day with it. Undo is the same call
// with an earlier day, so it needs no inverse per action type.

import {
  ABSENCE_KINDS,
  mergeIncoming,
  normalizeDay,
  sameDay,
  type AbsenceKind,
  type Segment,
} from "../../lib/daySegments.ts";

export type SegmentRow = {
  employeeId: string;
  date: Date;
  weekId: string;
  startMin: number;
  endMin: number;
  kind: string;
  projectId: string | null;
};

type HolidayRow = { date: Date; type: string };

export type BoardMutationDb = {
  daySegment: {
    findMany: (args: { where: Record<string, unknown> }) => Promise<SegmentRow[]>;
    deleteMany: (args: { where: Record<string, unknown> }) => Promise<{ count: number }>;
    createMany: (args: { data: SegmentRow[] }) => Promise<{ count: number }>;
  };
  holiday: {
    upsert: (args: {
      where: { date: Date };
      update: { type: "public_holiday" | "company_holiday" };
      create: HolidayRow;
    }) => Promise<HolidayRow>;
    delete: (args: { where: { date: Date } }) => Promise<HolidayRow>;
  };
};

/** A stored row as a Segment (rows with an unknown kind are dropped). */
export const toSegment = (row: Pick<SegmentRow, "startMin" | "endMin" | "kind" | "projectId">): Segment | null => {
  if (row.kind === "site") return row.projectId ? { startMin: row.startMin, endMin: row.endMin, kind: "site", projectId: row.projectId } : null;
  if ((ABSENCE_KINDS as readonly string[]).includes(row.kind)) {
    return { startMin: row.startMin, endMin: row.endMin, kind: row.kind as AbsenceKind, projectId: null };
  }
  return null;
};

const toRow = (employeeId: string, date: Date, weekId: string, s: Segment): SegmentRow => ({
  employeeId, date, weekId, startMin: s.startMin, endMin: s.endMin, kind: s.kind, projectId: s.projectId,
});

const groupByEmployee = <T extends { employeeId: string }>(rows: T[]) => {
  const map = new Map<string, T[]>();
  for (const r of rows) map.set(r.employeeId, [...(map.get(r.employeeId) ?? []), r]);
  return map;
};

const segmentsOf = (rows: SegmentRow[]) => rows.map(toSegment).filter((s): s is Segment => s !== null);

/**
 * Replace one person's whole day with `segments` (already validated). An
 * empty list makes the day free. Used for every board edit and for undo.
 */
export async function setEmployeeDay(
  database: BoardMutationDb,
  employeeId: string,
  dateIso: string,
  weekId: string,
  segments: Segment[],
) {
  const date = new Date(dateIso);
  try {
    await database.daySegment.deleteMany({ where: { employeeId, date } });
    if (segments.length > 0) {
      await database.daySegment.createMany({ data: segments.map((s) => toRow(employeeId, date, weekId, s)) });
    }
    return { success: true };
  } catch (err) {
    console.error("[boardMutations:setEmployeeDay]", { employeeId, dateIso, weekId }, err);
    throw err;
  }
}

/**
 * Copy site segments from one date onto another, per person through
 * mergeIncoming: a copied span only lands where the target day is still free
 * (absences and sites outside the copy are never overwritten), and a person
 * whose day would exceed four parts is skipped. Target segments on the copied
 * sites are cleared first. Absences are never copied.
 */
async function copyDate(
  database: BoardMutationDb,
  sourceDate: Date,
  targetDate: Date,
  sourceWhere: Record<string, unknown>,
  targetWeekId: string,
  projectIds: string[] | undefined,
  dayLen: number,
): Promise<number> {
  const siteScope = projectIds ? { projectId: { in: projectIds } } : { kind: "site" };
  const source = await database.daySegment.findMany({ where: { date: sourceDate, ...sourceWhere, ...siteScope } });
  await database.daySegment.deleteMany({ where: { date: targetDate, weekId: targetWeekId, ...siteScope } });
  if (source.length === 0) return 0;

  const remaining = groupByEmployee(await database.daySegment.findMany({ where: { date: targetDate } }));
  let skipped = 0;
  for (const [employeeId, rows] of groupByEmployee(source)) {
    const target = segmentsOf(remaining.get(employeeId) ?? []);
    const incoming = normalizeDay(segmentsOf(rows), dayLen);
    const merged = mergeIncoming(target, incoming, dayLen);
    skipped += merged.skipped;
    if (sameDay(merged.day, normalizeDay(target, dayLen))) continue;
    // Replace the person's day as a whole: mergeIncoming may have joined a
    // copied span onto an existing touching one.
    await database.daySegment.deleteMany({ where: { employeeId, date: targetDate } });
    await database.daySegment.createMany({ data: merged.day.map((s) => toRow(employeeId, targetDate, targetWeekId, s)) });
  }
  return skipped;
}

/**
 * Copy one day's site segments onto another day of the same week.
 * `projectIds` scopes both the read and the clear to those sites; omitted,
 * every site is copied. Returns how many segments could not be placed.
 */
export async function copyDayAssignments(
  database: BoardMutationDb,
  sourceDateIso: string,
  targetDateIso: string,
  weekId: string,
  dayLen: number,
  projectIds?: string[],
) {
  try {
    const skipped = await copyDate(database, new Date(sourceDateIso), new Date(targetDateIso), { weekId }, weekId, projectIds, dayLen);
    return { success: true, skipped };
  } catch (err) {
    console.error("[boardMutations:copyDayAssignments]", { sourceDateIso, targetDateIso, weekId, projectIds }, err);
    throw err;
  }
}

/** Single-site special case of copyDayAssignments. */
export async function copySiteDayAssignments(
  database: BoardMutationDb,
  projectId: string,
  sourceDateIso: string,
  targetDateIso: string,
  weekId: string,
  dayLen: number,
) {
  return copyDayAssignments(database, sourceDateIso, targetDateIso, weekId, dayLen, [projectId]);
}

/**
 * Copy every site segment of one week into another, date by date (Monday →
 * Monday, …). The target week's site segments are cleared first; absences
 * there stay and win over copied spans.
 */
export async function copyWeekAssignments(
  database: BoardMutationDb,
  sourceWeekId: string,
  targetWeekId: string,
  sourceWeekStartIso: string,
  targetWeekStartIso: string,
  dayLen: number,
) {
  const offsetMs = new Date(targetWeekStartIso).getTime() - new Date(sourceWeekStartIso).getTime();
  try {
    await database.daySegment.deleteMany({ where: { weekId: targetWeekId, kind: "site" } });
    const source = await database.daySegment.findMany({ where: { weekId: sourceWeekId, kind: "site" } });
    const dates = [...new Set(source.map((r) => r.date.getTime()))];
    let skipped = 0;
    for (const time of dates) {
      skipped += await copyDate(database, new Date(time), new Date(time + offsetMs), { weekId: sourceWeekId }, targetWeekId, undefined, dayLen);
    }
    return { success: true, skipped };
  } catch (err) {
    console.error("[boardMutations:copyWeekAssignments]", { sourceWeekId, targetWeekId }, err);
    throw err;
  }
}

export async function clearProjectAssignmentsForWeek(database: BoardMutationDb, projectId: string, weekId: string) {
  try {
    await database.daySegment.deleteMany({ where: { projectId, weekId } });
    return { success: true };
  } catch (err) {
    console.error("[boardMutations:clearProjectAssignmentsForWeek]", { projectId, weekId }, err);
    throw err;
  }
}

/**
 * A holiday clears the whole date. A company holiday additionally marks
 * every given employee on vacation for the whole day.
 */
export async function setHoliday(
  database: BoardMutationDb,
  dateIso: string,
  weekId: string,
  type: "public_holiday" | "company_holiday",
  employeeIds: string[],
  dayLen: number,
) {
  const date = new Date(dateIso);
  try {
    await database.holiday.upsert({ where: { date }, update: { type }, create: { date, type } });
    await database.daySegment.deleteMany({ where: { date } });
    if (type === "company_holiday" && employeeIds.length > 0) {
      await database.daySegment.createMany({
        data: employeeIds.map((employeeId) => ({ employeeId, date, weekId, startMin: 0, endMin: dayLen, kind: "vacation", projectId: null })),
      });
    }
    return { success: true };
  } catch (err) {
    console.error("[boardMutations:setHoliday]", { dateIso, weekId, type }, err);
    throw err;
  }
}

export async function clearHoliday(
  database: BoardMutationDb,
  dateIso: string,
  previousType: "public_holiday" | "company_holiday",
) {
  const date = new Date(dateIso);
  try {
    await database.holiday.delete({ where: { date } });
    if (previousType === "company_holiday") {
      await database.daySegment.deleteMany({ where: { date } });
    }
    return { success: true };
  } catch (err) {
    console.error("[boardMutations:clearHoliday]", { dateIso, previousType }, err);
    throw err;
  }
}
