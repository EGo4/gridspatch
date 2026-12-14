// src/components/board/layout/boardApi.ts
//
// Everything the board's layout components read or call, provided once by
// BoardClient through React context instead of being threaded through every
// grid, row and cell as props. BoardClient owns the state and the mutation
// hooks; the layout components only render and call `ops`.

import { createContext, useContext } from "react";
import type { DayName } from "~/lib/constants";
import type { DayPreset, Segment, Span } from "~/lib/daySegments";
import type { Employee, HolidayType, Project, ProjectStatus } from "~/types";
import type { AvailabilityStatus, DayStats, Plan } from "../boardModel";

export type Density = "roomy" | "compact" | "counts";
export type BoardView = "sites" | "people";
export type PeopleFilter = "all" | "free" | "absent";
/** One part of one person's day: a segment, or a free gap. */
export type SpanRef = { employeeId: string; day: DayName; startMin: number; endMin: number };
/** A part on a site, or a free gap (projectId null). */
export type ChipRef = SpanRef & { projectId: string | null };

export type PopState =
  | { kind: "chip"; ref: ChipRef }
  | { kind: "free"; ref: SpanRef }
  | { kind: "absent"; ref: SpanRef; status: AvailabilityStatus }
  | { kind: "person"; employeeId: string }
  | { kind: "site"; projectId: string }
  | { kind: "day"; day: DayName }
  /** span null = notes about the whole day. */
  | { kind: "notes"; employeeId: string; day: DayName; span: Span | null; back: PopState | null }
  // Phone only: pick a free person for a site, and one person's day.
  | { kind: "addPerson"; projectId: string; day: DayName }
  | { kind: "personDay"; employeeId: string; day: DayName };

/** The day editor ("Tag aufteilen…"): one person's day, opened with one part focused. */
export type EditorState = { employeeId: string; day: DayName; focusStart: number | null };

export type BoardOps = {
  /** Put a part (a site chip or a free gap) on a site, keeping its time span. */
  moveTo: (ref: ChipRef, toProjectId: string) => void;
  /** Whole-day chip: send one half to another site, the other half stays. */
  /** Give a chip one of the preset spans (whole day, morning, afternoon). */
  setSpan: (ref: ChipRef, preset: DayPreset) => void;
  unassign: (ref: ChipRef) => void;
  markAbsent: (ref: SpanRef, status: AvailabilityStatus) => void;
  clearAbsent: (ref: SpanRef) => void;
  weekAbsent: (employeeId: string, status: AvailabilityStatus | null) => void;
  placeOnDay: (employeeIds: string[], day: DayName, projectId: string) => void;
  placeWeek: (employeeIds: string[], projectId: string) => void;
  /** The day editor's save: the person's whole day at once. */
  saveDay: (employeeId: string, day: DayName, segments: Segment[]) => void;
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

export type CellPerson = { employee: Employee; segment: Segment };

export type BoardApi = {
  employees: Employee[];
  employeeById: Map<string, Employee>;
  /** Board sites after the manager/year filter. */
  projects: Project[];
  /** Every board site, filtered or not — people can be on a filtered-out site. */
  projectById: Map<string, Project>;
  statusOf: (projectId: string) => ProjectStatus;
  plan: Plan;
  /** Length of a full working day in minutes (hoursPerDay × 60). */
  dayLen: number;
  /** Clock time the day starts (minutes after midnight), or null to show durations. */
  workdayStart: number | null;
  /** One person's segments on a day (sorted, normalized). */
  dayOf: (employeeId: string, day: DayName) => Segment[];
  /** One person's free gaps on a day. */
  gapsOf: (employeeId: string, day: DayName) => Span[];
  /** Who is on a site on a day, by name. */
  cellPeople: (projectId: string, day: DayName) => CellPerson[];
  statsOf: (day: DayName) => DayStats;
  /** "07:00–11:00", or "4 h" without a workday start. */
  spanLabel: (span: Span) => string;
  /** Short form for chips: "7–11", or "4 h". */
  spanShort: (span: Span) => string;
  /** "4 h", "1,5 h", "30 min". */
  duration: (minutes: number) => string;
  /** "Mon" / "Monday" / "14.12." for a board day. */
  dayShort: (day: DayName) => string;
  dayLong: (day: DayName) => string;
  dayDate: (day: DayName) => string;
  holidayOf: (day: DayName) => HolidayType | null;
  /** Notes about this span (plus whole-day notes); span null = every note of the day. */
  noteCount: (employeeId: string, day: DayName, span: Span | null) => number;
  /** Adjust the cached note count after an add/delete; span null = whole-day note. */
  bumpNoteCount: (employeeId: string, day: DayName, span: Span | null, delta: number) => void;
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
  editor: EditorState | null;
  openEditor: (state: EditorState) => void;
  closeEditor: () => void;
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
