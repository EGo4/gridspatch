import {
  formatWeekLabel,
  getCurrentWeekStart,
  getWeekEnd,
  normalizeWeekStart,
  parseWeekParam,
  toDateIso,
  toDateParam,
} from "../../lib/week.ts";
import type { DaySegmentRecord, Employee, NoteCount, Project, ProjectStatus } from "../../types/index.ts";
import { getSuperStatus } from "../../types/index.ts";

type WeekRecord = {
  id: string;
  startDate: Date;
  endDate: Date;
  isCurrent: boolean;
};

export type BoardDb = {
  daySegment: {
    findMany: (args: { where: { weekId: string } }) => Promise<DaySegmentRecord[]>;
  };
  employeeDayComment: {
    groupBy: (args: {
      by: ["employeeId", "date", "startMin", "endMin"];
      where: { date: { gte: Date; lte: Date } };
      _count: { _all: true };
    }) => Promise<Array<{ employeeId: string; date: Date; startMin: number | null; endMin: number | null; _count: { _all: number } }>>;
  };
  employee: {
    findMany: () => Promise<Array<Employee & { startDate: Date | null; endDate: Date | null }>>;
  };
  holiday: {
    findMany: (args: { where: { date: { gte: Date; lte: Date } } }) => Promise<Array<{ date: Date; type: string }>>;
  };
  project: {
    findMany: (args?: {
      orderBy?: { name: "asc" | "desc" };
      include?: { constructionManager?: { select?: { id?: boolean; name?: boolean } } };
    }) => Promise<Array<{
      id: string;
      name: string;
      description: string | null;
      status: string;
      constructionManagerId: string | null;
      constructionManager?: { id: string; name: string } | null;
    }>>;
  };
  projectStatusTransition: {
    findMany: (args: { orderBy: { weekStartDate: "asc" } }) => Promise<Array<{
      projectId: string;
      weekStartDate: Date;
      status: string;
    }>>;
  };
  week: {
    findMany: (args: { orderBy: { startDate: "asc" | "desc" } }) => Promise<WeekRecord[]>;
    upsert: (args: {
      where: { startDate: Date };
      update: { endDate: Date };
      create: { startDate: Date; endDate: Date; isCurrent: boolean };
    }) => Promise<WeekRecord>;
  };
};

export type BoardWeek = {
  id: string;
  startDateIso: string;
  endDateIso: string;
  param: string;
  label: string;
  isCurrent: boolean;
};

const toBoardWeek = (week: WeekRecord, locale: string): BoardWeek => ({
  id: week.id,
  startDateIso: toDateIso(week.startDate),
  endDateIso: toDateIso(week.endDate),
  param: toDateParam(week.startDate),
  label: formatWeekLabel(week.startDate, locale),
  isCurrent: week.isCurrent,
});

export const getBoardPageData = async (database: BoardDb, requestedWeekParam?: string, locale = "en-GB") => {
  const requestedWeek = parseWeekParam(requestedWeekParam) ?? getCurrentWeekStart();
  const weekStart = normalizeWeekStart(requestedWeek);
  const weekEnd = getWeekEnd(weekStart);
  const currentWeekStart = getCurrentWeekStart();

  const selectedWeek = await database.week.upsert({
    where: { startDate: weekStart },
    update: { endDate: weekEnd },
    create: {
      startDate: weekStart,
      endDate: weekEnd,
      isCurrent: toDateParam(weekStart) === toDateParam(currentWeekStart),
    },
  });

  const [weeks, rawProjects, rawEmployees, segments, allTransitions, rawHolidays, commentGroups] = await Promise.all([
    database.week.findMany({ orderBy: { startDate: "desc" } }),
    database.project.findMany({
      orderBy: { name: "asc" },
      include: { constructionManager: { select: { id: true, name: true } } },
    }),
    database.employee.findMany(),
    database.daySegment.findMany({ where: { weekId: selectedWeek.id } }),
    database.projectStatusTransition.findMany({ orderBy: { weekStartDate: "asc" } }),
    database.holiday.findMany({ where: { date: { gte: weekStart, lte: weekEnd } } }),
    database.employeeDayComment.groupBy({
      by: ["employeeId", "date", "startMin", "endMin"],
      where: { date: { gte: weekStart, lte: weekEnd } },
      _count: { _all: true },
    }),
  ]);

  // Cheap presence/count per person, date and span; the full text is only
  // fetched when a notes view opens.
  const noteCounts: NoteCount[] = commentGroups.map((g) => ({
    employeeId: g.employeeId,
    dateIso: toDateIso(g.date),
    startMin: g.startMin,
    endMin: g.endMin,
    count: g._count._all,
  }));

  const employees: Employee[] = rawEmployees.filter((emp) => {
    if (emp.startDate && emp.startDate > weekEnd) return false;
    if (emp.endDate && emp.endDate < weekStart) return false;
    return true;
  });

  const selectedWeekIso = toDateParam(selectedWeek.startDate);
  const weekStatusMap: Record<string, string> = {};
  const transitionsByProject = new Map<string, Array<{ weekStartDate: Date; status: string }>>();
  for (const t of allTransitions) {
    let arr = transitionsByProject.get(t.projectId);
    if (!arr) { arr = []; transitionsByProject.set(t.projectId, arr); }
    arr.push(t);
  }
  for (const [projectId, transitions] of transitionsByProject.entries()) {
    const applicable = transitions.filter((t) => toDateParam(t.weekStartDate) <= selectedWeekIso);
    if (applicable.length > 0) {
      weekStatusMap[projectId] = applicable[applicable.length - 1]!.status;
    }
  }

  const projects: Project[] = rawProjects
    .filter((p) => {
      const effectiveStatus = (weekStatusMap[p.id] ?? "planned") as ProjectStatus;
      const superStatus = getSuperStatus(effectiveStatus);
      return superStatus === "ongoing";
    })
    .map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      status: p.status as ProjectStatus,
      constructionManagerId: p.constructionManagerId,
      constructionManagerName: p.constructionManager?.name ?? null,
    }));

  const dbHolidays = rawHolidays.map((h) => ({
    dateIso: toDateIso(h.date),
    type: h.type as "public_holiday" | "company_holiday",
  }));

  return {
    dbSegments: segments,
    dbEmployees: employees,
    dbProjects: projects,
    dbHolidays,
    dbNoteCounts: noteCounts,
    weekStatusMap,
    selectedWeek: toBoardWeek(selectedWeek, locale),
    weeks: weeks.map((w) => toBoardWeek(w, locale)),
  };
};
