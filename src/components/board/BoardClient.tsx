"use client";

// src/components/board/BoardClient.tsx
//
// The weekly board. Owns the board state and every mutation; the layout
// lives in ./layout and reads/calls everything through BoardContext.
//
// State is one map, the Plan (boardModel.ts): per person and day up to four
// time segments (src/lib/daySegments.ts), free time being the gaps. Every
// edit computes the affected people's new days and hands them to writeDay
// (hooks/usePlan.ts), which updates the plan optimistically and queues
// setEmployeeDay — the server replaces that person's whole day.
//
// - compound edits (whole-week absence, place a selection on a day or the
//   whole week) run as one batch under a single past-week confirmation
//   (batchRef), and
// - every board edit is undoable: before each edit the plan is snapshotted;
//   undo restores it locally and sends setEmployeeDay with the old day for
//   exactly the employee-days that differ (boardModel.changedDays).
//
// Layouts: ≥ 640px the grid (Sites / People view + Available panel), below
// that the fixed phone layout (layout/PhoneBoard.tsx).

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { DragDropContext, type DragStart, type DropResult } from "@hello-pangea/dnd";

import { Sidebar } from "~/components/Sidebar";
import { DAYS, type DayName } from "~/lib/constants";
import { getCurrentWeekStart, getWeekDateMap, toDateParam } from "~/lib/week";
import {
  absenceWhat,
  formatClockShort,
  formatDuration,
  formatSpan,
  freeGaps,
  overlaps,
  overwrite,
  fillGaps,
  presetSpan,
  presetOf,
  siteWhat,
  spanLength,
  type Segment,
  type Span,
} from "~/lib/daySegments";
import type { BoardWeek, DaySegmentRecord, Employee, Holiday, NoteCount, Project, ProjectStatus } from "~/types";
import { getSuperStatus } from "~/types";
import { clearProjectAssignmentsForWeek, setEmployeeDay } from "~/server/actions/board";
import { setSiteTransition } from "~/server/actions/sites";
import { reportClientError } from "~/server/actions/errors";

import { getAbsenceFromDroppableId, getDayFromDroppableId, getProjectIdFromDroppableId, parseFromDraggableId } from "./boardIds";
import { changedDays, dayOf, dayStats, indexSiteCells, type Plan } from "./boardModel";
import { useMutationQueue } from "./mutationQueue";
import { useHolidays } from "./hooks/useHolidays";
import { useCopy } from "./hooks/useCopy";
import { usePlan } from "./hooks/usePlan";
import type { AvailabilityStatus } from "./types";
import { CopyWeekModal } from "./modals/CopyWeekModal";
import { SiteCopyDialog } from "./modals/SiteCopyDialog";
import { SiteDayCopyPopover } from "./modals/SiteDayCopyPopover";
import { FilterModal } from "./modals/FilterModal";
import { HoldConfirmModal } from "./modals/HoldConfirmModal";
import { CompleteConfirmModal } from "./modals/CompleteConfirmModal";
import { PastWeekModal } from "./modals/PastWeekModal";
import {
  BoardContext,
  isApprentice,
  shortName,
  type BoardApi,
  type BoardOps,
  type BoardView,
  type ChipRef,
  type Density,
  type EditorState,
  type PeopleFilter,
  type PopState,
} from "./layout/boardApi";
import { Toolbar } from "./layout/Toolbar";
import { AvailablePanel } from "./layout/AvailablePanel";
import { SitesGrid } from "./layout/SitesGrid";
import { PeopleGrid } from "./layout/PeopleGrid";
import { BoardPopover } from "./layout/BoardPopover";
import { CommandPalette, type JumpTarget } from "./layout/CommandPalette";
import { PhoneBoard, type PhoneTab } from "./layout/PhoneBoard";
import { DayEditor } from "./layout/DayEditor";

// ── Types ─────────────────────────────────────────────────────────────────────

interface BoardClientProps {
  dbProjects: Project[];
  dbEmployees: Employee[];
  /** Every stored segment of the selected week. */
  dbSegments: DaySegmentRecord[];
  dbHolidays: Holiday[];
  /** Note counts per person, date and span — full text is fetched on demand. */
  dbNoteCounts: NoteCount[];
  weekStatusMap: Record<string, string>;
  selectedWeek: BoardWeek;
  weeks: BoardWeek[];
  /** Years with at least one assignment anywhere, newest first. */
  years: number[];
  /** projectId -> years that project had at least one assignment in. */
  projectYears: Record<string, number[]>;
  /** Length of a full working day in minutes (CompanySettings.hoursPerDay × 60). */
  dayMinutes: number;
  /** Clock time the working day starts (minutes after midnight), or null to show durations. */
  workdayStart: number | null;
}

// ── Persistence keys (per device) ────────────────────────────────────────────

const FILTER_MANAGER_KEY = "gridspatch:filter-manager";
const FILTER_YEAR_KEY = "gridspatch:filter-year";
const PAST_WEEK_MUTE_KEY = "gridspatch:past-week-mute-until";
const PINNED_KEY = "gridspatch:pinned-sites";
const DENSITY_KEY = "gridspatch:board-density";
const GROUP_KEY = "gridspatch:board-group-by-manager";
const FOLD_KEY = "gridspatch:board-fold-empty";
const VIEW_KEY = "gridspatch:board-view";
const HISTORY_LIMIT = 50;

function readStored<T>(key: string, fallback: T, parse: (raw: string) => T | undefined): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return parse(raw) ?? fallback;
  } catch {
    return fallback;
  }
}
function writeStored(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch { /* storage full or blocked — these are conveniences only */ }
}

const PHONE_QUERY = "(max-width: 639px)";
function useIsPhone() {
  // matchMedia is missing in some non-browser environments (jsdom) — treat that as "not a phone".
  const hasMq = () => typeof window !== "undefined" && typeof window.matchMedia === "function";
  return useSyncExternalStore(
    (cb) => {
      if (!hasMq()) return () => undefined;
      const mq = window.matchMedia(PHONE_QUERY);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => hasMq() && window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}

const byName = (a: { employee: Employee }, b: { employee: Employee }) => a.employee.name.localeCompare(b.employee.name);
type Toast = { id: number; message: string; undo: boolean };

// ── Component ─────────────────────────────────────────────────────────────────

export function BoardClient({
  dbProjects,
  dbEmployees,
  dbSegments,
  dbHolidays,
  dbNoteCounts,
  weekStatusMap,
  selectedWeek,
  weeks,
  years,
  projectYears,
  dayMinutes,
  workdayStart,
}: BoardClientProps) {
  const router = useRouter();
  const t = useTranslations("Board");
  const locale = useLocale();
  const isPhone = useIsPhone();

  const [navOpen, setNavOpen] = useState(false);
  const dayLen = dayMinutes;

  const weekDates = getWeekDateMap(selectedWeek.startDateIso);
  const todayInWeek = (): DayName => {
    const today = toDateParam(new Date());
    return DAYS.find((d) => toDateParam(weekDates[d]) === today) ?? "Monday";
  };
  const [selectedDay, setSelectedDay] = useState<DayName>(todayInWeek);
  useEffect(() => { setSelectedDay(todayInWeek()); }, [selectedWeek.startDateIso]); // eslint-disable-line react-hooks/exhaustive-deps -- reset the day only when the week changes

  // View preferences, per device.
  const [view, setViewState] = useState<BoardView>(() => readStored(VIEW_KEY, "sites", (r) => (r === "people" ? "people" : r === "sites" ? "sites" : undefined)));
  const [density, setDensityState] = useState<Density>(() => readStored(DENSITY_KEY, "compact", (r) => (["roomy", "compact", "counts"].includes(r) ? (r as Density) : undefined)));
  const [groupByManager, setGroupByManagerState] = useState(() => readStored(GROUP_KEY, false, (r) => r === "1"));
  const [foldEmpty, setFoldEmptyState] = useState(() => readStored(FOLD_KEY, true, (r) => r === "1"));
  const [pinned, setPinned] = useState<Set<string>>(() => readStored(PINNED_KEY, new Set<string>(), (r) => {
    try { return new Set(JSON.parse(r) as string[]); } catch { return undefined; }
  }));
  const setView = (v: BoardView) => { setViewState(v); writeStored(VIEW_KEY, v); setSelection(new Set()); };
  const setDensity = (d: Density) => { setDensityState(d); writeStored(DENSITY_KEY, d); };
  const setGroupByManager = (on: boolean) => { setGroupByManagerState(on); writeStored(GROUP_KEY, on ? "1" : "0"); };
  const setFoldEmpty = (on: boolean) => { setFoldEmptyState(on); writeStored(FOLD_KEY, on ? "1" : "0"); };
  const togglePin = (id: string) => setPinned((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    writeStored(PINNED_KEY, JSON.stringify([...next]));
    return next;
  });

  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const toggleGroup = (key: string) => setExpandedGroups((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const [peopleFilter, setPeopleFilter] = useState<PeopleFilter>("all");
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [wholeWeek, setWholeWeek] = useState(false);
  const [poolOpen, setPoolOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [phoneTab, setPhoneTab] = useState<PhoneTab>("sites");
  const [pop, setPop] = useState<PopState | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [draggingDay, setDraggingDay] = useState<string | null>(null);
  const [popAnchor, setPopAnchor] = useState<DOMRect | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  const openPop = useCallback((next: PopState, anchor: Element | DOMRect | null) => {
    setPop(next);
    setPopAnchor(anchor instanceof Element ? anchor.getBoundingClientRect() : anchor);
  }, []);
  const closePop = useCallback(() => setPop(null), []);

  const toastSeq = useRef(0);
  const showToast = (message: string, undo: boolean) => setToast({ id: ++toastSeq.current, message, undo });
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5200);
    return () => clearTimeout(timer);
  }, [toast]);

  // ── Filter (site manager / year) ─────────────────────────────────────────
  const [filterManagerId, setFilterManagerId] = useState<string | null>(null);
  const [filterYear, setFilterYear] = useState<number | null>(null);
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [pendingManagerId, setPendingManagerId] = useState<string | null>(null);
  const [pendingYear, setPendingYear] = useState<number | null>(null);
  useEffect(() => {
    const m = readStored<string | null>(FILTER_MANAGER_KEY, null, (r) => r);
    const y = readStored<number | null>(FILTER_YEAR_KEY, null, (r) => (Number.isNaN(Number(r)) ? undefined : Number(r)));
    setFilterManagerId(m);
    setFilterYear(y);
  }, []);
  const applyFilter = (managerId: string | null, year: number | null) => {
    setFilterManagerId(managerId);
    setFilterYear(year);
    writeStored(FILTER_MANAGER_KEY, managerId);
    writeStored(FILTER_YEAR_KEY, year === null ? null : String(year));
  };
  useEffect(() => {
    if (!filterModalOpen) return;
    setPendingManagerId(filterManagerId);
    setPendingYear(filterYear);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFilterModalOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [filterModalOpen]); // eslint-disable-line react-hooks/exhaustive-deps -- seed the pending selection once per open

  const managersWithSites = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of dbProjects) {
      if (p.constructionManagerId && p.constructionManagerName && !seen.has(p.constructionManagerId)) {
        seen.set(p.constructionManagerId, p.constructionManagerName);
      }
    }
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  }, [dbProjects]);
  const activeManagerName = filterManagerId ? (managersWithSites.find((m) => m.id === filterManagerId)?.name ?? null) : null;
  const filterLabel = activeManagerName && filterYear !== null
    ? `${activeManagerName} · ${filterYear}`
    : (activeManagerName ?? (filterYear !== null ? String(filterYear) : null));
  const visibleProjects = dbProjects.filter((p) => {
    if (filterManagerId && p.constructionManagerId !== filterManagerId) return false;
    if (filterYear !== null && !(projectYears[p.id] ?? []).includes(filterYear)) return false;
    return true;
  });

  // ── Mutation queue — serial, retrying, never blocks or resets the UI ──────
  const reportQueueError = (label: string, err: unknown, attempt: number) => {
    console.error(`[board] ${label} failed (attempt ${attempt})`, err);
    const message = err instanceof Error ? err.message : String(err);
    void reportClientError(label, message, attempt).catch((e) => console.error("[board] reportClientError failed", e));
  };
  const { enqueue, status: syncStatus, pending: syncPending, attempt: syncAttempt } = useMutationQueue(reportQueueError);

  useEffect(() => {
    if (syncPending === 0) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [syncPending]);

  // The rebuild effect must not re-run when the queue drains — server props are
  // unchanged then and rebuilding would snap optimistic edits back. It reads
  // pending state through this ref instead of depending on syncPending.
  const syncPendingRef = useRef(0);
  syncPendingRef.current = syncPending;
  const skippedRebuildRef = useRef(false);

  const [justSaved, setJustSaved] = useState(false);
  const wasPendingRef = useRef(false);
  useEffect(() => {
    const wasPending = wasPendingRef.current;
    wasPendingRef.current = syncPending > 0;
    if (wasPending && syncPending === 0) {
      if (skippedRebuildRef.current) {
        skippedRebuildRef.current = false;
        router.refresh();
      }
      setJustSaved(true);
      const timer = setTimeout(() => setJustSaved(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [syncPending, router]);

  // ── Past-week confirmation ────────────────────────────────────────────────
  const isPastWeek = selectedWeek.startDateIso < toDateParam(getCurrentWeekStart());
  const [mutedUntil, setMutedUntil] = useState<number>(() => readStored(PAST_WEEK_MUTE_KEY, 0, (r) => Number(r) || 0));
  const isMuted = mutedUntil > Date.now();
  useEffect(() => {
    if (!isMuted) return;
    const timer = setTimeout(() => setMutedUntil(0), mutedUntil - Date.now());
    return () => clearTimeout(timer);
  }, [isMuted, mutedUntil]);
  const [pendingAction, setPendingAction] = useState<(() => void | Promise<void>) | null>(null);
  const [showPastWeekModal, setShowPastWeekModal] = useState(false);

  // Inside a batch (one compound edit) the hooks' own confirmPastEdit calls
  // pass straight through — the batch was already confirmed once as a whole.
  const batchRef = useRef(false);
  const confirmPastEdit = (action: () => void | Promise<void>) => {
    if (batchRef.current || !isPastWeek || isMuted) { void action(); return; }
    setPendingAction(() => action);
    setShowPastWeekModal(true);
  };
  const executePending = (andMute: boolean) => {
    if (andMute) {
      const until = Date.now() + 5 * 60 * 1000;
      writeStored(PAST_WEEK_MUTE_KEY, String(until));
      setMutedUntil(until);
    }
    setShowPastWeekModal(false);
    if (pendingAction) void pendingAction();
    setPendingAction(null);
  };

  // ── State hooks ───────────────────────────────────────────────────────────
  const { plan, planRef, setPlan, writeDay, noteCounts, setNoteCounts, isLoaded } = usePlan({
    dbSegments,
    dbNoteCounts,
    selectedWeek,
    weekDates,
    dayLen,
    enqueue,
    syncPendingRef,
    skippedRebuildRef,
  });

  const { getHolidayType, isPublicHoliday, applyHoliday, removeHoliday } = useHolidays({
    dbHolidays,
    dbEmployees,
    weekDates,
    weekId: selectedWeek.id,
    dayLen,
    enqueue,
    planRef,
    setPlan,
  });

  const siteCells = useMemo(() => indexSiteCells(plan), [plan]);

  const {
    siteCopyDialog,
    siteCopyResult,
    projectDayCount,
    requestCopyDay,
    confirmSiteCopy,
    closeSiteCopyDialog,
    siteDayCopyFor,
    setSiteDayCopyFor,
    siteDayCopyConfirm,
    setSiteDayCopyConfirm,
    siteDayCopyResult,
    closeSiteDayCopy,
    requestSiteDayCopy,
    copySiteDay,
    copyWeekModalOpen,
    setCopyWeekModalOpen,
    previousWeek,
    targetWeekHasAssignments,
    copyPreviousWeek,
  } = useCopy({
    dbEmployees,
    dbSegments,
    weeks,
    selectedWeek,
    weekDates,
    dayLen,
    planRef,
    setPlan,
    siteCells,
    enqueue,
    confirmPastEdit,
  });

  // ── Derived views ─────────────────────────────────────────────────────────
  const employeeIds = useMemo(() => dbEmployees.map((e) => e.id), [dbEmployees]);
  const employeeById = useMemo(() => new Map(dbEmployees.map((e) => [e.id, e])), [dbEmployees]);
  const projectById = useMemo(() => new Map(dbProjects.map((p) => [p.id, p])), [dbProjects]);
  const stats = useMemo(
    () => Object.fromEntries(DAYS.map((d) => [d, dayStats(plan, employeeIds, d, dayLen)])) as Record<DayName, ReturnType<typeof dayStats>>,
    [plan, employeeIds, dayLen],
  );
  const statusOf = (projectId: string): ProjectStatus => ((weekStatusMap[projectId] ?? projectById.get(projectId)?.status ?? "active") as ProjectStatus);
  const nameOf = (employeeId: string) => shortName(employeeById.get(employeeId)?.name ?? "");
  const siteName = (projectId: string) => projectById.get(projectId)?.name ?? "";
  const rowHasAssignments = (projectId: string) => DAYS.some((day) => (siteCells.get(`${projectId}|${day}`)?.length ?? 0) > 0);

  const dayFmt = (opts: Intl.DateTimeFormatOptions) => (day: DayName) =>
    new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" }).format(new Date(weekDates[day]));
  const dayShort = dayFmt({ weekday: "short" });
  const dayLong = dayFmt({ weekday: "long" });
  const dayDate = dayFmt({ day: "numeric", month: "numeric" });
  const spanLabel = (span: Span) => formatSpan(span, workdayStart, locale);
  const spanShort = (span: Span) => (workdayStart === null ? formatDuration(spanLength(span), locale) : formatClockShort(span, workdayStart));
  /** " · 07:00–11:00" for a part of the day, "" for the whole day — for toasts. */
  const partSuffix = (span: Span) => (presetOf(span, dayLen) === "full" ? "" : spanLabel(span));

  // Notes: a whole-day note counts everywhere; a span note counts for every part it overlaps.
  const notesByDay = useMemo(() => {
    const map = new Map<string, NoteCount[]>();
    for (const n of noteCounts) map.set(`${n.employeeId}|${n.dateIso}`, [...(map.get(`${n.employeeId}|${n.dateIso}`) ?? []), n]);
    return map;
  }, [noteCounts]);
  const noteCount = (employeeId: string, day: DayName, span: Span | null) => {
    let n = 0;
    for (const c of notesByDay.get(`${employeeId}|${weekDates[day]}`) ?? []) {
      if (span === null || c.startMin === null || c.endMin === null || overlaps(span, { startMin: c.startMin, endMin: c.endMin })) n += c.count;
    }
    return n;
  };
  const bumpNoteCount = (employeeId: string, day: DayName, span: Span | null, delta: number) => {
    const dateIso = weekDates[day];
    setNoteCounts((prev) => [...prev, { employeeId, dateIso, startMin: span?.startMin ?? null, endMin: span?.endMin ?? null, count: delta }]);
  };

  // ── Undo history ──────────────────────────────────────────────────────────
  const historyRef = useRef<Plan[]>([]);
  // Snapshots only make sense against the data they were taken from: a new
  // week or fresh server data (holiday, copy, status change) starts over.
  useEffect(() => { historyRef.current = []; }, [dbSegments, selectedWeek.id]);

  const refusedRef = useRef(false);
  /** Run one board edit (possibly several day writes) as a single undoable step. */
  const edit = (run: () => string | null) => {
    closePop();
    confirmPastEdit(() => {
      const before = planRef.current;
      batchRef.current = true;
      refusedRef.current = false;
      let message: string | null = null;
      try { message = run(); } finally { batchRef.current = false; }
      if (message === null) {
        if (refusedRef.current) showToast(t("toastTooManyParts"), false);
        return;
      }
      historyRef.current.push(before);
      if (historyRef.current.length > HISTORY_LIMIT) historyRef.current.shift();
      showToast(message, true);
    });
  };

  const undo = () => {
    const snap = historyRef.current.pop();
    if (!snap) { showToast(t("toastNothingToUndo"), false); return; }
    const changed = changedDays(snap, planRef.current);
    setPlan(snap);
    const weekId = selectedWeek.id;
    for (const c of changed) {
      const dateIso = weekDates[c.day];
      if (dateIso) enqueue("setEmployeeDay", () => setEmployeeDay(c.employeeId, dateIso, weekId, c.segments));
    }
    closePop();
    showToast(t("toastUndone"), false);
  };

  // ── Edits ─────────────────────────────────────────────────────────────────
  const current = (employeeId: string, day: DayName) => dayOf(planRef.current, employeeId, day);
  /** Write one day; a refused write (more than four parts) is remembered for the toast. */
  const write = (employeeId: string, day: DayName, segments: Segment[]) => {
    const ok = writeDay(employeeId, day, segments);
    if (!ok) refusedRef.current = true;
    return ok;
  };

  /** Fill every free gap of these people on these days with a site. */
  const placeMany = (ids: string[], days: readonly DayName[], projectId: string) => {
    let placedDays = 0;
    const placedPeople = new Set<string>();
    let skipped = 0;
    for (const id of ids) {
      let any = false;
      for (const day of days) {
        if (isPublicHoliday(day)) continue;
        const segs = current(id, day);
        if (freeGaps(segs, dayLen).length === 0) continue;
        if (write(id, day, fillGaps(segs, siteWhat(projectId), dayLen))) { placedDays++; any = true; }
      }
      if (any) placedPeople.add(id); else skipped++;
    }
    return { placedDays, placedPeople: placedPeople.size, skipped };
  };

  const who = (ids: string[], count: number) => (count === 1 && ids.length === 1 ? nameOf(ids[0]!) : t("peopleCount", { count }));
  const absenceName = (status: AvailabilityStatus) => t(`absence_${status}`);

  const ops: BoardOps = {
    moveTo: (ref, toProjectId) => edit(() => {
      if (ref.projectId === toProjectId) return null;
      if (!write(ref.employeeId, ref.day, overwrite(current(ref.employeeId, ref.day), ref, siteWhat(toProjectId), dayLen))) return null;
      return t("toastMoved", { name: nameOf(ref.employeeId), site: siteName(toProjectId), day: dayShort(ref.day) });
    }),
    setSpan: (ref, preset) => edit(() => {
      if (!ref.projectId) return null;
      const span = presetSpan(preset, dayLen);
      const cleared = overwrite(current(ref.employeeId, ref.day), ref, null, dayLen);
      if (!write(ref.employeeId, ref.day, overwrite(cleared, span, siteWhat(ref.projectId), dayLen))) return null;
      return preset === "full"
        ? t("toastFullDay", { name: nameOf(ref.employeeId), site: siteName(ref.projectId), day: dayShort(ref.day) })
        : t("toastSpanSet", { name: nameOf(ref.employeeId), site: siteName(ref.projectId), span: spanLabel(span), day: dayShort(ref.day) });
    }),
    unassign: (ref) => edit(() => {
      if (!ref.projectId) return null;
      write(ref.employeeId, ref.day, overwrite(current(ref.employeeId, ref.day), ref, null, dayLen));
      return t("toastUnassigned", { name: nameOf(ref.employeeId), day: dayShort(ref.day) });
    }),
    markAbsent: (ref, status) => edit(() => {
      if (!write(ref.employeeId, ref.day, overwrite(current(ref.employeeId, ref.day), ref, absenceWhat(status), dayLen))) return null;
      return t("toastAbsent", { name: nameOf(ref.employeeId), status: absenceName(status), day: dayShort(ref.day), half: partSuffix(ref) });
    }),
    clearAbsent: (ref) => edit(() => {
      write(ref.employeeId, ref.day, overwrite(current(ref.employeeId, ref.day), ref, null, dayLen));
      return t("toastAbsenceRemoved", { name: nameOf(ref.employeeId), day: dayShort(ref.day) });
    }),
    weekAbsent: (employeeId, status) => edit(() => {
      let touched = 0, replaced = 0;
      for (const day of DAYS) {
        if (isPublicHoliday(day)) continue;
        const segs = current(employeeId, day);
        if (status) {
          if (segs.some((s) => s.kind === "site")) replaced++;
          write(employeeId, day, [{ startMin: 0, endMin: dayLen, ...absenceWhat(status) }]);
          touched++;
        } else if (segs.some((s) => s.kind !== "site")) {
          write(employeeId, day, segs.filter((s) => s.kind === "site"));
          touched++;
        }
      }
      if (!touched) return null;
      return status
        ? t("toastWeekAbsent", { name: nameOf(employeeId), status: absenceName(status), replaced })
        : t("toastAbsencesCleared", { name: nameOf(employeeId) });
    }),
    placeOnDay: (ids, day, projectId) => {
      setSelection(new Set());
      setPoolOpen(false);
      edit(() => {
        const r = placeMany(ids, [day], projectId);
        if (!r.placedDays) { if (!refusedRef.current) showToast(t("toastNonePlaced"), false); return null; }
        return t("toastPlaced", { who: who(ids, r.placedPeople), site: siteName(projectId), day: dayShort(day), skipped: r.skipped });
      });
    },
    placeWeek: (ids, projectId) => {
      setSelection(new Set());
      setPoolOpen(false);
      edit(() => {
        const r = placeMany(ids, DAYS, projectId);
        if (!r.placedDays) { if (!refusedRef.current) showToast(t("toastNoFreeDays"), false); return null; }
        return t("toastPlacedWeek", { who: who(ids, r.placedPeople), site: siteName(projectId), days: r.placedDays });
      });
    },
    saveDay: (employeeId, day, segments) => {
      setEditor(null);
      edit(() => {
        if (!write(employeeId, day, segments)) return null;
        return t("toastDaySaved", { name: nameOf(employeeId), day: dayShort(day), count: segments.length });
      });
    },
    undo,
    transitionSite: (projectId, to) => { closePop(); handleStatusTransition(projectId, to); },
    requestCopyDay: (sourceDay, targetDay) => { closePop(); requestCopyDay(sourceDay, targetDay); },
    openSiteDayCopy: (projectId, day, anchor) => { closePop(); setSiteDayCopyFor({ projectId, day, left: anchor.left, top: anchor.bottom }); },
    applyHoliday: (day, type) => { closePop(); applyHoliday(day, type); },
    removeHoliday: (day) => { closePop(); removeHoliday(day); },
    openCopyWeek: () => setCopyWeekModalOpen(true),
    openFilter: () => setFilterModalOpen(true),
    clearFilter: () => applyFilter(null, null),
  };

  // ── Site status ───────────────────────────────────────────────────────────
  const [completingTransition, setCompletingTransition] = useState<{ projectId: string; status: ProjectStatus; assignmentCount: number } | null>(null);
  const [holdingTransition, setHoldingTransition] = useState<{ projectId: string; assignmentCount: number } | null>(null);
  const [applyingStatusChange, setApplyingStatusChange] = useState(false);

  const countProjectAssignments = (projectId: string) =>
    DAYS.reduce((n, day) => n + (siteCells.get(`${projectId}|${day}`)?.length ?? 0), 0);

  function handleStatusTransition(projectId: string, toStatus: ProjectStatus) {
    if (getSuperStatus(toStatus) === "completed") {
      setCompletingTransition({ projectId, status: toStatus, assignmentCount: countProjectAssignments(projectId) });
      return;
    }
    if (toStatus === "on_hold") {
      const count = countProjectAssignments(projectId);
      if (count > 0) { setHoldingTransition({ projectId, assignmentCount: count }); return; }
    }
    setApplyingStatusChange(true);
    void setSiteTransition(projectId, selectedWeek.param, toStatus)
      .then(() => { showToast(t("toastStatus", { site: siteName(projectId), status: t(`statusName_${toStatus}`) }), false); router.refresh(); })
      .finally(() => setApplyingStatusChange(false));
  }

  const handleConfirmComplete = async () => {
    if (!completingTransition) return;
    setApplyingStatusChange(true);
    try {
      await setSiteTransition(completingTransition.projectId, selectedWeek.param, completingTransition.status, true);
      setCompletingTransition(null);
      router.refresh();
    } finally {
      setApplyingStatusChange(false);
    }
  };

  const handleConfirmHold = async () => {
    if (!holdingTransition) return;
    setApplyingStatusChange(true);
    try {
      await setSiteTransition(holdingTransition.projectId, selectedWeek.param, "on_hold");
      await clearProjectAssignmentsForWeek(holdingTransition.projectId, selectedWeek.id);
      const next: Plan = {};
      for (const [key, segs] of Object.entries(planRef.current)) {
        const kept = segs.filter((x) => x.projectId !== holdingTransition.projectId);
        if (kept.length) next[key] = kept;
      }
      setPlan(next);
      setHoldingTransition(null);
      router.refresh();
    } finally {
      setApplyingStatusChange(false);
    }
  };

  // ── Drag and drop ─────────────────────────────────────────────────────────
  // A draggable is one part of a person's day (its start minute): a chip in a
  // site cell, or a free gap in the Available panel. Dropping on a site puts
  // that span there; dropping a chip on the panel frees its span.
  const onDragStart = (start: DragStart) => {
    setDraggingDay(getDayFromDroppableId(start.source.droppableId) || null);
    closePop();
  };
  const onDragEnd = (result: DropResult) => {
    setDraggingDay(null);
    const { destination, source, draggableId } = result;
    if (!destination) return;
    const { employeeId, day, startMin } = parseFromDraggableId(draggableId);
    if (getDayFromDroppableId(destination.droppableId) !== day) return;
    const dayName = day as DayName;
    const fromProjectId = getProjectIdFromDroppableId(source.droppableId);
    const fromAbsence = getAbsenceFromDroppableId(source.droppableId);
    const toProjectId = getProjectIdFromDroppableId(destination.droppableId);
    const toAbsence = getAbsenceFromDroppableId(destination.droppableId);
    const segs = current(employeeId, dayName);
    const span = fromProjectId || fromAbsence
      ? segs.find((x) => x.startMin === startMin)
      : freeGaps(segs, dayLen).find((g) => g.startMin === startMin);
    if (!span) return;
    const ref: ChipRef = { employeeId, day: dayName, startMin: span.startMin, endMin: span.endMin, projectId: fromProjectId };
    if (toAbsence) {
      const employee = employeeById.get(employeeId);
      if (toAbsence === fromAbsence) return;
      if (toAbsence === "school" && !(employee && isApprentice(employee))) { showToast(t("toastSchoolApprenticesOnly"), false); return; }
      ops.markAbsent(ref, toAbsence);
      return;
    }
    if (!toProjectId) {
      if (fromProjectId) ops.unassign(ref);
      else if (fromAbsence) ops.clearAbsent(ref);
      return;
    }
    if (toProjectId !== fromProjectId) ops.moveTo(ref, toProjectId);
  };

  // ── Search / jump ─────────────────────────────────────────────────────────
  const [flashId, setFlashId] = useState<string | null>(null);
  const jump = (target: JumpTarget) => {
    setPaletteOpen(false);
    closePop();
    if (isPhone) {
      if (target.type === "person") { openPop({ kind: "personDay", employeeId: target.id, day: selectedDay }, null); return; }
      setPhoneTab("sites");
      openPop({ kind: "site", projectId: target.id }, null);
      return;
    }
    if (target.type === "site") {
      setViewState("sites");
      // Make sure the row is rendered: open the folded group it sits in.
      if (!rowHasAssignments(target.id) && !pinned.has(target.id)) {
        setExpandedGroups((prev) => new Set([...prev, statusOf(target.id) === "on_hold" ? "hold" : "empty"]));
      }
    } else {
      setViewState("people");
      setPeopleFilter("all");
    }
    setFlashId(target.id);
  };
  useEffect(() => {
    if (!flashId) return;
    const row = document.querySelector(`[data-row="${CSS.escape(flashId)}"]`);
    row?.querySelector(".gb-sitecell, .gb-pcell")?.scrollIntoView?.({ block: "center", inline: "nearest" });
    row?.classList.add("flash");
    const timer = setTimeout(() => { row?.classList.remove("flash"); setFlashId(null); }, 1900);
    return () => clearTimeout(timer);
  }, [flashId]);

  // ── Keyboard ──────────────────────────────────────────────────────────────
  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable='true']");
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen((o) => !o); return; }
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey && !typing) { e.preventDefault(); undoRef.current(); return; }
      if (e.key === "Escape" && !typing) setSelection(new Set());
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // ── Context value ─────────────────────────────────────────────────────────
  function apiBase(): BoardApi {
    return {
      employees: dbEmployees,
      employeeById,
      projects: visibleProjects,
      projectById,
      statusOf,
      plan,
      dayLen,
      workdayStart,
      dayOf: (employeeId, day) => dayOf(plan, employeeId, day),
      gapsOf: (employeeId, day) => freeGaps(dayOf(plan, employeeId, day), dayLen),
      cellPeople: (projectId, day) =>
        (siteCells.get(`${projectId}|${day}`) ?? [])
          .flatMap((c) => {
            const employee = employeeById.get(c.employeeId);
            return employee ? [{ employee, segment: c.segment }] : [];
          })
          .sort((a, b) => a.segment.startMin - b.segment.startMin || byName(a, b)),
      statsOf: (day) => stats[day],
      spanLabel,
      spanShort,
      duration: (minutes) => formatDuration(minutes, locale),
      dayShort,
      dayLong,
      dayDate,
      dateIsoOf: (day) => weekDates[day],
      holidayOf: (day) => getHolidayType(day),
      noteCount,
      bumpNoteCount,
      isOccupied: rowHasAssignments,
      selectedDay,
      setSelectedDay: (day) => { setSelectedDay(day); setSelection(new Set()); },
      view,
      setView,
      peopleFilter,
      setPeopleFilter,
      density,
      setDensity,
      groupByManager,
      setGroupByManager,
      foldEmpty,
      setFoldEmpty,
      expandedGroups,
      toggleGroup,
      pinned,
      togglePin,
      selection,
      toggleSelect: (id) => setSelection((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
      }),
      clearSelection: () => setSelection(new Set()),
      wholeWeek,
      setWholeWeek,
      draggingDay,
      pop,
      popAnchor,
      openPop,
      closePop,
      editor,
      openEditor: (state) => { closePop(); setEditor(state); },
      closeEditor: () => setEditor(null),
      ops,
      filterLabel,
      isPhone,
    };
  }

  if (!isLoaded) return <div className="p-10 text-[var(--color-text-primary)] bg-[var(--color-bg-page)]">{t("loading")}</div>;

  const api = apiBase();

  return (
    <BoardContext.Provider value={api}>
      <div className="h-dvh bg-[var(--color-bg-page)] font-sans text-[var(--color-text-primary)] flex flex-col lg:flex-row">
        <Sidebar mobileOpen={navOpen} onMobileClose={() => setNavOpen(false)} />
        <div className="flex-1 flex flex-col min-h-0 min-w-0 lg:pl-14">
          {isPhone ? (
            <PhoneBoard
              selectedWeek={selectedWeek}
              weeks={weeks}
              tab={phoneTab}
              setTab={setPhoneTab}
              onOpenNav={() => setNavOpen(true)}
              onOpenPalette={() => setPaletteOpen(true)}
            />
          ) : (
            <DragDropContext onDragStart={onDragStart} onDragEnd={onDragEnd}>
              <div className={`gb ${selection.size ? "selecting" : ""}`}>
                <Toolbar
                  selectedWeek={selectedWeek}
                  weeks={weeks}
                  canCopyPreviousWeek={Boolean(previousWeek)}
                  onOpenNav={() => setNavOpen(true)}
                  onTogglePool={() => setPoolOpen((o) => !o)}
                  onOpenPalette={() => setPaletteOpen(true)}
                />
                <div className="gb-workspace">
                  {view === "sites" && <AvailablePanel open={poolOpen} onClose={() => setPoolOpen(false)} />}
                  <main className="gb-board" tabIndex={-1}>
                    {view === "sites" ? <SitesGrid /> : <PeopleGrid />}
                  </main>
                </div>
              </div>
            </DragDropContext>
          )}
        </div>
      </div>

      <div className={`gb-layer ${selection.size ? "selecting" : ""} ${isPhone ? "phone" : ""}`}>
        {selection.size > 0 && !isPhone && (
          <div className="gb-selbar" role="status">
            <b>{t("selectedCount", { count: selection.size })}</b>
            <span>{t("selectionHint")}</span>
            <label><input type="checkbox" checked={wholeWeek} onChange={(e) => setWholeWeek(e.target.checked)} />{t("wholeWeek")}</label>
            <button type="button" className="gb-btn" onClick={() => setSelection(new Set())}>{t("clearSelection")}</button>
          </div>
        )}
        {toast && (
          <div className="gb-toast" role="status" aria-live="polite" key={toast.id}>
            <span>{toast.message}</span>
            {toast.undo && <button type="button" onClick={undo}>{t("undo")}</button>}
          </div>
        )}
        {(syncPending > 0 || justSaved) && (
          <div className={`gb-sync ${syncPending > 0 && syncStatus === "retrying" ? "retrying" : ""}`}>
            {syncPending === 0
              ? t("syncSaved")
              : syncStatus === "retrying"
                ? t("syncRetrying", { count: syncPending, attempt: syncAttempt })
                : t("syncSaving", { count: syncPending })}
          </div>
        )}
        <BoardPopover />
        {editor && <DayEditor key={`${editor.employeeId}|${editor.day}`} state={editor} />}
        {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} onJump={jump} />}
      </div>

      <CopyWeekModal
        open={copyWeekModalOpen}
        previousWeek={previousWeek}
        selectedWeekLabel={selectedWeek.label}
        targetWeekHasAssignments={targetWeekHasAssignments}
        onClose={() => setCopyWeekModalOpen(false)}
        onConfirm={() => void copyPreviousWeek()}
      />
      <SiteCopyDialog
        dialog={siteCopyDialog}
        result={siteCopyResult}
        projects={visibleProjects}
        dayLabel={(day) => dayLong(day as DayName)}
        projectDayCount={projectDayCount}
        onConfirm={confirmSiteCopy}
        onClose={closeSiteCopyDialog}
      />
      <SiteDayCopyPopover
        target={siteDayCopyFor}
        confirm={siteDayCopyConfirm}
        result={siteDayCopyResult}
        dayLabel={(day) => dayLong(day as DayName)}
        projectDayCount={projectDayCount}
        onPickDay={requestSiteDayCopy}
        onConfirm={copySiteDay}
        onCancelConfirm={() => setSiteDayCopyConfirm(null)}
        onCloseResult={closeSiteDayCopy}
      />
      <FilterModal
        open={filterModalOpen}
        managersWithSites={managersWithSites}
        pendingManagerId={pendingManagerId}
        onSelectManager={setPendingManagerId}
        years={years}
        pendingYear={pendingYear}
        onSelectYear={setPendingYear}
        onApply={() => { applyFilter(pendingManagerId, pendingYear); setFilterModalOpen(false); }}
        onClearAll={() => { setPendingManagerId(null); setPendingYear(null); }}
        onClose={() => setFilterModalOpen(false)}
      />
      <HoldConfirmModal
        transition={holdingTransition}
        projectName={projectById.get(holdingTransition?.projectId ?? "")?.name}
        applying={applyingStatusChange}
        onCancel={() => setHoldingTransition(null)}
        onConfirm={() => void handleConfirmHold()}
      />
      <CompleteConfirmModal
        transition={completingTransition}
        projectName={projectById.get(completingTransition?.projectId ?? "")?.name}
        applying={applyingStatusChange}
        onCancel={() => setCompletingTransition(null)}
        onConfirm={() => void handleConfirmComplete()}
      />
      <PastWeekModal
        open={showPastWeekModal}
        onConfirm={() => executePending(false)}
        onMute={() => executePending(true)}
        onCancel={() => { setShowPastWeekModal(false); setPendingAction(null); }}
      />
    </BoardContext.Provider>
  );
}
