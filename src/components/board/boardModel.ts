// src/components/board/boardModel.ts
//
// Read-only views over the board's two state maps (assignmentsState, keyed by
// droppable cell id, and availability, keyed by availabilityKey). The board's
// mutation hooks keep working on those maps; the layout reads them through
// these helpers instead:
//
// - deriveSlots: what each person does in each half of each day — the shape
//   the People view, the day-header counts and the chip menus need.
// - indexEmployeeDays / changedEmployeeDays: the exact per-person-per-day
//   record the server holds, used by undo to find what an edit touched and
//   restore it with restoreEmployeeDay.
//
// Relative imports (not the "~/..." alias) so this module can be loaded
// directly by `node --experimental-strip-types` in tests, matching boardIds.ts.

import { DAYS } from "../../lib/constants.ts";
import type { DayPart, Employee } from "../../types/index.ts";
import { getDayFromDroppableId, getDayPartFromDroppableId, getProjectIdFromDroppableId } from "./boardIds.ts";
import { parseAvailabilityKey } from "./availabilityKey.ts";

export type AvailabilityStatus = "sick" | "vacation" | "school";
type EmployeeEntry = { employee: Employee; dayPart: DayPart };
export type AssignmentsState = Record<string, EmployeeEntry[]>;
export type AvailabilityState = Record<string, AvailabilityStatus>;

export type HalfSlot =
  | { kind: "site"; projectId: string }
  | { kind: "absent"; status: AvailabilityStatus }
  | null;
export type DaySlots = { am: HalfSlot; pm: HalfSlot };
export type SlotMap = Record<string, Record<string, DaySlots>>;

const emptyDay = (): DaySlots => ({ am: null, pm: null });

/** Per employee and day: which site or absence fills the morning and afternoon (null = free). */
export function deriveSlots(state: AssignmentsState, availability: AvailabilityState, employeeIds: string[]): SlotMap {
  const map: SlotMap = {};
  for (const id of employeeIds) {
    map[id] = {};
    for (const day of DAYS) map[id][day] = emptyDay();
  }
  for (const [cellId, entries] of Object.entries(state)) {
    const projectId = getProjectIdFromDroppableId(cellId);
    if (!projectId) continue; // pool cells hold free people
    const day = getDayFromDroppableId(cellId);
    const part = getDayPartFromDroppableId(cellId);
    for (const entry of entries) {
      const slots = map[entry.employee.id]?.[day];
      if (!slots) continue;
      const value: HalfSlot = { kind: "site", projectId };
      if (part === "full_day" || part === "pre_lunch") slots.am = value;
      if (part === "full_day" || part === "after_lunch") slots.pm = value;
    }
  }
  for (const [key, status] of Object.entries(availability)) {
    const parsed = parseAvailabilityKey(key);
    if (!parsed) continue;
    const slots = map[parsed.employeeId]?.[parsed.day];
    if (!slots) continue;
    const value: HalfSlot = { kind: "absent", status };
    if (parsed.dayPart === "full_day" || parsed.dayPart === "pre_lunch") slots.am = value;
    if (parsed.dayPart === "full_day" || parsed.dayPart === "after_lunch") slots.pm = value;
  }
  return map;
}

export const sameHalf = (a: HalfSlot, b: HalfSlot): boolean => {
  if (a === null || b === null) return a === b;
  if (a.kind === "site" && b.kind === "site") return a.projectId === b.projectId;
  if (a.kind === "absent" && b.kind === "absent") return a.status === b.status;
  return false;
};

export type DayStats = { planned: number; free: number; sick: number; vacation: number; school: number };

/** Head counts for one day, in person-days (each half counts 0.5). */
export function dayStats(slots: SlotMap, day: string): DayStats {
  const stats: DayStats = { planned: 0, free: 0, sick: 0, vacation: 0, school: 0 };
  for (const days of Object.values(slots)) {
    const d = days[day];
    if (!d) continue;
    for (const half of [d.am, d.pm]) {
      if (half === null) stats.free += 0.5;
      else if (half.kind === "site") stats.planned += 0.5;
      else stats[half.status] += 0.5;
    }
  }
  return stats;
}

export type EmployeeDayState = {
  assignments: Array<{ dayPart: DayPart; projectId: string }>;
  absences: Array<{ dayPart: DayPart; status: AvailabilityStatus }>;
};

const PART_ORDER: Record<DayPart, number> = { full_day: 0, pre_lunch: 1, after_lunch: 2 };

/**
 * The exact rows the server keeps per `${employeeId}|${day}` (only days with
 * at least one row appear). Free pool cards have no row, so they're skipped.
 */
export function indexEmployeeDays(state: AssignmentsState, availability: AvailabilityState): Map<string, EmployeeDayState> {
  const index = new Map<string, EmployeeDayState>();
  const get = (employeeId: string, day: string) => {
    const key = `${employeeId}|${day}`;
    let entry = index.get(key);
    if (!entry) { entry = { assignments: [], absences: [] }; index.set(key, entry); }
    return entry;
  };
  for (const [cellId, entries] of Object.entries(state)) {
    const projectId = getProjectIdFromDroppableId(cellId);
    if (!projectId) continue;
    const day = getDayFromDroppableId(cellId);
    const dayPart = getDayPartFromDroppableId(cellId);
    for (const entry of entries) get(entry.employee.id, day).assignments.push({ dayPart, projectId });
  }
  for (const [key, status] of Object.entries(availability)) {
    const parsed = parseAvailabilityKey(key);
    if (parsed) get(parsed.employeeId, parsed.day).absences.push({ dayPart: parsed.dayPart, status });
  }
  for (const entry of index.values()) {
    entry.assignments.sort((a, b) => PART_ORDER[a.dayPart] - PART_ORDER[b.dayPart]);
    entry.absences.sort((a, b) => PART_ORDER[a.dayPart] - PART_ORDER[b.dayPart]);
  }
  return index;
}

const EMPTY_DAY: EmployeeDayState = { assignments: [], absences: [] };

/** Every employee-day whose rows differ between two board states, with the rows of `before`. */
export function changedEmployeeDays(
  before: Map<string, EmployeeDayState>,
  after: Map<string, EmployeeDayState>,
): Array<{ employeeId: string; day: string; state: EmployeeDayState }> {
  const keys = new Set([...before.keys(), ...after.keys()]);
  const changed: Array<{ employeeId: string; day: string; state: EmployeeDayState }> = [];
  for (const key of keys) {
    const a = before.get(key) ?? EMPTY_DAY;
    const b = after.get(key) ?? EMPTY_DAY;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    const sep = key.lastIndexOf("|");
    changed.push({ employeeId: key.slice(0, sep), day: key.slice(sep + 1), state: a });
  }
  return changed;
}

export type Placement = { kind: "site"; projectId: string } | { kind: "absent"; status: AvailabilityStatus };
/**
 * One person's day as stored: `full` when a full_day assignment/absence
 * exists, otherwise `am` / `pm` per half (null = free). Unlike deriveSlots,
 * this keeps a full day and two same-site halves apart, so actions can
 * address the exact cell the entry lives in.
 */
export type EmployeeDayView = { full: Placement | null; am: Placement | null; pm: Placement | null };

export function indexDayViews(state: AssignmentsState, availability: AvailabilityState): Map<string, EmployeeDayView> {
  const index = new Map<string, EmployeeDayView>();
  const get = (employeeId: string, day: string) => {
    const key = `${employeeId}|${day}`;
    let view = index.get(key);
    if (!view) { view = { full: null, am: null, pm: null }; index.set(key, view); }
    return view;
  };
  const put = (view: EmployeeDayView, dayPart: DayPart, value: Placement) => {
    if (dayPart === "full_day") view.full = value;
    else if (dayPart === "pre_lunch") view.am = value;
    else view.pm = value;
  };
  for (const [cellId, entries] of Object.entries(state)) {
    const projectId = getProjectIdFromDroppableId(cellId);
    if (!projectId) continue;
    const day = getDayFromDroppableId(cellId);
    const dayPart = getDayPartFromDroppableId(cellId);
    for (const entry of entries) put(get(entry.employee.id, day), dayPart, { kind: "site", projectId });
  }
  for (const [key, status] of Object.entries(availability)) {
    const parsed = parseAvailabilityKey(key);
    if (parsed) put(get(parsed.employeeId, parsed.day), parsed.dayPart, { kind: "absent", status });
  }
  return index;
}

export const EMPTY_VIEW: EmployeeDayView = { full: null, am: null, pm: null };
