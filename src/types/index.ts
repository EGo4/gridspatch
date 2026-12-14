// src/types/index.ts

export type Employee = {
  id: string;
  name: string;
  img: string | null;
  role: string | null;
};

export type ProjectStatus = "planned" | "active" | "on_hold" | "done" | "inactive";

/**
 * Statuses a site may be *created* with (company default + create-form quick
 * select). `done`/`inactive` are end states and deliberately excluded.
 */
export const INITIAL_SITE_STATUSES = ["planned", "active", "on_hold"] as const;
export type InitialSiteStatus = (typeof INITIAL_SITE_STATUSES)[number];

export type ProjectSuperStatus = "preparation" | "ongoing" | "completed";

export const getSuperStatus = (status: ProjectStatus): ProjectSuperStatus => {
  if (status === "planned") return "preparation";
  if (status === "active" || status === "on_hold") return "ongoing";
  return "completed"; // done | inactive
};

// Valid transitions per status (encodes all lifecycle rules)
export const ALLOWED_TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  planned:  ["active", "on_hold", "inactive"],
  active:   ["on_hold", "done", "inactive"],
  on_hold:  ["active", "done", "inactive"],
  done:     ["active", "on_hold"],
  inactive: ["active", "on_hold"],
};

export type Project = {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  constructionManagerId: string | null;
  constructionManagerName: string | null;
};

/** One stored DaySegment row as the board receives it (see src/lib/daySegments.ts). */
export type DaySegmentRecord = {
  employeeId: string;
  date: Date;
  startMin: number;
  endMin: number;
  kind: string;
  projectId: string | null;
};

/** How many notes one person has on one date for one span (null = whole-day notes). */
export type NoteCount = {
  employeeId: string;
  dateIso: string;
  startMin: number | null;
  endMin: number | null;
  count: number;
};

export type HolidayType = "public_holiday" | "company_holiday";

export type Holiday = {
  dateIso: string;
  type: HolidayType;
};

export type BoardWeek = {
  id: string;
  startDateIso: string;
  endDateIso: string;
  param: string;
  label: string;
  isCurrent: boolean;
};
