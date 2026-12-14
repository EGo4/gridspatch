// src/components/board/boardModel.ts
//
// The board's state is one map, Plan: per `${employeeId}|${day}` the person's
// normalized day (src/lib/daySegments.ts). Everything the layout shows is
// read from it through these helpers: who sits in which site cell, free gaps,
// day head counts, and — for undo — which days differ between two plans.
//
// Relative imports (not the "~/..." alias) so this module can be loaded
// directly by `node --experimental-strip-types` in tests.

import { DAYS, type DayName } from "../../lib/constants.ts";
import { getDayNameFromDate } from "../../lib/week.ts";
import { freeGaps, normalizeDay, sameDay, spanLength, type AbsenceKind, type Segment } from "../../lib/daySegments.ts";

export type Plan = Record<string, Segment[]>;
export type { AbsenceKind as AvailabilityStatus };

export const planKey = (employeeId: string, day: string) => `${employeeId}|${day}`;
export const dayOf = (plan: Plan, employeeId: string, day: string): Segment[] => plan[planKey(employeeId, day)] ?? [];

type SegmentRecord = { employeeId: string; date: Date | string; startMin: number; endMin: number; kind: string; projectId: string | null };

/** Stored rows of one week → Plan. Rows with an unknown kind or outside the week are ignored. */
export function buildPlan(records: readonly SegmentRecord[], weekStartIso: string, dayLen: number): Plan {
  const raw: Record<string, Segment[]> = {};
  for (const r of records) {
    const day = getDayNameFromDate(new Date(r.date), weekStartIso);
    if (!day) continue;
    let s: Segment | null = null;
    if (r.kind === "site" && r.projectId) s = { startMin: r.startMin, endMin: r.endMin, kind: "site", projectId: r.projectId };
    else if (r.kind === "sick" || r.kind === "vacation" || r.kind === "school") s = { startMin: r.startMin, endMin: r.endMin, kind: r.kind, projectId: null };
    if (s) (raw[planKey(r.employeeId, day)] ??= []).push(s);
  }
  const plan: Plan = {};
  for (const [key, segs] of Object.entries(raw)) {
    const day = normalizeDay(segs, dayLen);
    if (day.length) plan[key] = day;
  }
  return plan;
}

export type CellEntry = { employeeId: string; segment: Segment };

/** Site cells: `${projectId}|${day}` → the segments placed there, in plan order. */
export function indexSiteCells(plan: Plan): Map<string, CellEntry[]> {
  const cells = new Map<string, CellEntry[]>();
  for (const [key, segs] of Object.entries(plan)) {
    const sep = key.lastIndexOf("|");
    const employeeId = key.slice(0, sep), day = key.slice(sep + 1);
    for (const segment of segs) {
      if (segment.kind !== "site") continue;
      const cellKey = `${segment.projectId}|${day}`;
      cells.set(cellKey, [...(cells.get(cellKey) ?? []), { employeeId, segment }]);
    }
  }
  return cells;
}

export type DayStats = { planned: number; free: number; sick: number; vacation: number; school: number };

/** Head counts for one day in person-days (a 2-hour segment of an 8-hour day counts 0.25). */
export function dayStats(plan: Plan, employeeIds: readonly string[], day: string, dayLen: number): DayStats {
  const minutes: DayStats = { planned: 0, free: 0, sick: 0, vacation: 0, school: 0 };
  for (const id of employeeIds) {
    const segs = dayOf(plan, id, day);
    for (const s of segs) {
      if (s.kind === "site") minutes.planned += spanLength(s);
      else minutes[s.kind] += spanLength(s);
    }
    for (const g of freeGaps(segs, dayLen)) minutes.free += spanLength(g);
  }
  const days = (m: number) => Math.round((m / dayLen) * 100) / 100;
  return { planned: days(minutes.planned), free: days(minutes.free), sick: days(minutes.sick), vacation: days(minutes.vacation), school: days(minutes.school) };
}

/** Every employee-day that differs between two plans, with its segments in `before`. */
export function changedDays(before: Plan, after: Plan): Array<{ employeeId: string; day: DayName; segments: Segment[] }> {
  const changed: Array<{ employeeId: string; day: DayName; segments: Segment[] }> = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[key] ?? [], b = after[key] ?? [];
    if (sameDay(a, b)) continue;
    const sep = key.lastIndexOf("|");
    const day = key.slice(sep + 1) as DayName;
    if (!DAYS.includes(day)) continue;
    changed.push({ employeeId: key.slice(0, sep), day, segments: a });
  }
  return changed;
}
