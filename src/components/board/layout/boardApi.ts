// src/components/board/layout/boardApi.ts
//
// Everything the board's layout components read or call, provided once by
// BoardClient through React context instead of being threaded through every
// grid, row and cell as props. BoardClient owns the state and the mutation
// hooks; the layout components only render and call `ops`.

import { createContext, useContext } from "react";
import type { DayName } from "~/lib/constants";
import type { DayPart, Employee, HolidayType, Project, ProjectStatus } from "~/types";
import type { AssignmentsState, AvailabilityState, AvailabilityStatus, DayStats, EmployeeDayView, SlotMap } from "../boardModel";

export type Density = "roomy" | "compact" | "counts";
export type BoardView = "sites" | "people";
export type PeopleFilter = "all" | "free" | "absent";
/** Where a chip lives: a site, or null for the pool (free). */
export type ChipRef = { employeeId: string; day: DayName; part: DayPart; projectId: string | null };

export type PopState =
  | { kind: "chip"; ref: ChipRef; mode: "move" | "am" | "pm" }
  | { kind: "free"; employeeId: string; day: DayName; part: DayPart }
  | { kind: "absent"; employeeId: string; day: DayName; part: DayPart; status: AvailabilityStatus }
  | { kind: "person"; employeeId: string }
  | { kind: "site"; projectId: string }
  | { kind: "day"; day: DayName }
  | { kind: "notes"; employeeId: string; day: DayName; part: DayPart; back: PopState | null }
  // Phone only: pick a free person for a site, and one person's day.
  | { kind: "addPerson"; projectId: string; day: DayName }
  | { kind: "personDay"; employeeId: string; day: DayName };

export type BoardOps = {
  moveTo: (ref: ChipRef, toProjectId: string) => void;
  /** Full-day chip: send one half to another site, the other half stays. */
  halfElsewhere: (ref: ChipRef, toProjectId: string, half: "pre_lunch" | "after_lunch") => void;
  extendToFullDay: (ref: ChipRef) => void;
  unassign: (ref: ChipRef) => void;
  markAbsent: (employeeId: string, day: DayName, part: DayPart, status: AvailabilityStatus) => void;
  clearAbsent: (employeeId: string, day: DayName, part: DayPart) => void;
  weekAbsent: (employeeId: string, status: AvailabilityStatus | null) => void;
  placeOnDay: (employeeIds: string[], day: DayName, projectId: string) => void;
  placeWeek: (employeeIds: string[], projectId: string) => void;
  undo: () => void;
  transitionSite: (projectId: string, to: ProjectStatus) => void;
  requestCopyDay: (sourceDay: DayName, targetDay: DayName) => void;
  openSiteDayCopy: (projectId: string, day: DayName, anchor: DOMRect) => void;
  applyHoliday: (day: DayName, type: HolidayType) => void;
  removeHoliday: (day: DayName) => void;
  openCopyWeek: () => void;
  openFilter: () => void;
  clearFilter: () => void;
};

export type BoardApi = {
  employees: Employee[];
  employeeById: Map<string, Employee>;
  /** Board sites after the manager/year filter. */
  projects: Project[];
  /** Every board site, filtered or not — people can be on a filtered-out site. */
  projectById: Map<string, Project>;
  statusOf: (projectId: string) => ProjectStatus;
  state: AssignmentsState;
  availability: AvailabilityState;
  slots: SlotMap;
  viewOf: (employeeId: string, day: DayName) => EmployeeDayView;
  statsOf: (day: DayName) => DayStats;
  /** "Mon" / "Monday" / "14.12." for a board day. */
  dayShort: (day: DayName) => string;
  dayLong: (day: DayName) => string;
  dayDate: (day: DayName) => string;
  holidayOf: (day: DayName) => HolidayType | null;
  noteCount: (employeeId: string, day: DayName, part: DayPart) => number;
  /** Adjust the cached note count after an add/delete; scope "full_day" = whole-day note. */
  bumpNoteCount: (employeeId: string, day: DayName, scope: DayPart, delta: number) => void;
  dateIsoOf: (day: DayName) => string;
  isOccupied: (projectId: string) => boolean;
  selectedDay: DayName;
  setSelectedDay: (day: DayName) => void;
  view: BoardView;
  setView: (view: BoardView) => void;
  peopleFilter: PeopleFilter;
  setPeopleFilter: (filter: PeopleFilter) => void;
  density: Density;
  setDensity: (density: Density) => void;
  groupByManager: boolean;
  setGroupByManager: (on: boolean) => void;
  foldEmpty: boolean;
  setFoldEmpty: (on: boolean) => void;
  expandedGroups: Set<string>;
  toggleGroup: (key: string) => void;
  pinned: Set<string>;
  togglePin: (projectId: string) => void;
  selection: Set<string>;
  toggleSelect: (employeeId: string) => void;
  clearSelection: () => void;
  wholeWeek: boolean;
  setWholeWeek: (on: boolean) => void;
  draggingDay: string | null;
  pop: PopState | null;
  popAnchor: DOMRect | null;
  openPop: (pop: PopState, anchor: Element | DOMRect | null) => void;
  closePop: () => void;
  ops: BoardOps;
  filterLabel: string | null;
  isPhone: boolean;
};

export const BoardContext = createContext<BoardApi | null>(null);

export function useBoard(): BoardApi {
  const api = useContext(BoardContext);
  if (!api) throw new Error("useBoard() outside BoardContext");
  return api;
}

/** "Max Müller" → "Max M." */
export const shortName = (name: string) => {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return name;
  return `${parts[0]} ${parts[parts.length - 1]![0]}.`;
};

export const initialsOf = (employee: Employee) => {
  const parts = employee.name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]![0] : "")).toUpperCase();
};

/** Lower-case, accents stripped — "Müller" matches "muller". */
export const normalize = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export const isApprentice = (employee: Employee) => employee.role === "apprentice";
