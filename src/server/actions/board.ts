"use server";

import { z } from "zod";
import { db } from "~/server/db";
import * as mutations from "~/server/services/boardMutations";
import { getCompanySettings } from "~/server/actions/settings";
import { requireSession } from "~/server/better-auth/roles";
import { zDateIso, zHolidayType, zId } from "~/server/validation";
import { MAX_MINUTES, MAX_PARTS, validateDay, type Segment } from "~/lib/daySegments";

// requireSession() on every export, unlike most action files. See the
// board.ts note in CLAUDE.md: middleware now only checks cookie presence
// (spoofable), so this is the actual authentication for board mutations —
// not defense-in-depth on top of a real middleware check like elsewhere.

const zMinute = z.number().int().min(0).max(MAX_MINUTES);
const zSegment = z.discriminatedUnion("kind", [
  z.object({ startMin: zMinute, endMin: zMinute, kind: z.literal("site"), projectId: zId }),
  z.object({ startMin: zMinute, endMin: zMinute, kind: z.enum(["sick", "vacation", "school"]), projectId: z.null() }),
]);
/** A whole day: sorted, non-overlapping, on the raster, at most MAX_PARTS (validateDay). */
const zDay = z
  .array(zSegment)
  .max(MAX_PARTS)
  .superRefine((day, ctx) => {
    const problem = validateDay(day);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
  });

const dayLength = async () => (await getCompanySettings()).hoursPerDay * 60;

/** Replace one person's whole day — every board edit and every undo. */
export async function setEmployeeDay(employeeId: string, dateIso: string, weekId: string, segments: Segment[]) {
  await requireSession();
  employeeId = zId.parse(employeeId);
  dateIso = zDateIso.parse(dateIso);
  weekId = zId.parse(weekId);
  segments = zDay.parse(segments);
  return mutations.setEmployeeDay(db, employeeId, dateIso, weekId, segments);
}

export async function copyWeekAssignments(
  sourceWeekId: string,
  targetWeekId: string,
  sourceWeekStartIso: string,
  targetWeekStartIso: string,
) {
  await requireSession();
  sourceWeekId = zId.parse(sourceWeekId);
  targetWeekId = zId.parse(targetWeekId);
  sourceWeekStartIso = zDateIso.parse(sourceWeekStartIso);
  targetWeekStartIso = zDateIso.parse(targetWeekStartIso);
  return mutations.copyWeekAssignments(db, sourceWeekId, targetWeekId, sourceWeekStartIso, targetWeekStartIso, await dayLength());
}

export async function clearProjectAssignmentsForWeek(projectId: string, weekId: string) {
  await requireSession();
  projectId = zId.parse(projectId);
  weekId = zId.parse(weekId);
  return mutations.clearProjectAssignmentsForWeek(db, projectId, weekId);
}

export async function setHoliday(
  dateIso: string,
  weekId: string,
  type: "public_holiday" | "company_holiday",
  employeeIds: string[],
) {
  await requireSession();
  dateIso = zDateIso.parse(dateIso);
  weekId = zId.parse(weekId);
  type = zHolidayType.parse(type);
  employeeIds = z.array(zId).parse(employeeIds);
  return mutations.setHoliday(db, dateIso, weekId, type, employeeIds, await dayLength());
}

export async function clearHoliday(
  dateIso: string,
  previousType: "public_holiday" | "company_holiday",
) {
  await requireSession();
  dateIso = zDateIso.parse(dateIso);
  previousType = zHolidayType.parse(previousType);
  return mutations.clearHoliday(db, dateIso, previousType);
}

export async function copyDayAssignments(
  sourceDateIso: string,
  targetDateIso: string,
  weekId: string,
  projectIds?: string[],
) {
  await requireSession();
  sourceDateIso = zDateIso.parse(sourceDateIso);
  targetDateIso = zDateIso.parse(targetDateIso);
  weekId = zId.parse(weekId);
  projectIds = projectIds === undefined ? undefined : z.array(zId).parse(projectIds);
  return mutations.copyDayAssignments(db, sourceDateIso, targetDateIso, weekId, await dayLength(), projectIds);
}

export async function copySiteDayAssignments(
  projectId: string,
  sourceDateIso: string,
  targetDateIso: string,
  weekId: string,
) {
  await requireSession();
  projectId = zId.parse(projectId);
  sourceDateIso = zDateIso.parse(sourceDateIso);
  targetDateIso = zDateIso.parse(targetDateIso);
  weekId = zId.parse(weekId);
  return mutations.copySiteDayAssignments(db, projectId, sourceDateIso, targetDateIso, weekId, await dayLength());
}
