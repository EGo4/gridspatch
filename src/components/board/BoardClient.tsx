"use client";

// src/components/board/BoardClient.tsx
//
// The weekly board. Owns the board state and every mutation; the layout
// lives in ./layout and reads/calls everything through BoardContext.
//
// State is the same two maps as before — assignmentsState (keyed by droppable
// cell id, see boardIds.ts) and availability (see availabilityKey.ts) —
// mutated by the existing hooks (useBoardState, useAvailability, useHolidays,
// useCopy), so the optimistic-queue and rebuild guarantees are unchanged.
// What's new on top:
//
// - compound edits ("PM elsewhere", whole-week absence, place a selection on
//   a day or the whole week) run as one batch under a single past-week
//   confirmation (batchRef), and
// - every board edit is undoable: before each edit the two maps are
//   snapshotted; undo restores them locally and sends restoreEmployeeDay for
//   exactly the employee-days that differ (boardModel.changedEmployeeDays).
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
import { commentCountKey } from "~/lib/noteKeys";
import type { Assignment, Availability, BoardWeek, DayPart, Employee, Holiday, Project, ProjectStatus } from "~/types";
import { getSuperStatus } from "~/types";
import { clearProjectAssignmentsForWeek, restoreEmployeeDay } from "~/server/actions/board";
import { setSiteTransition } from "~/server/actions/sites";
import { reportClientError } from "~/server/actions/errors";

import {
  afterLunchDroppableId,
  fullDayDroppableId,
  getDayFromDroppableId,
  getProjectIdFromDroppableId,
  parseFromDraggableId,
  poolFullDayId,
  poolHalfDayId,
  preLunchDroppableId,
} from "./boardIds";
import {
  changedEmployeeDays,
  dayStats,
  deriveSlots,
  EMPTY_VIEW,
  indexDayViews,
  indexEmployeeDays,
  type AvailabilityState,
} from "./boardModel";
import { useMutationQueue } from "./mutationQueue";
import { useHolidays } from "./hooks/useHolidays";
import { useAvailability } from "./hooks/useAvailability";
import { useCopy } from "./hooks/useCopy";
import { useBoardState } from "./hooks/useBoardState";
import type { AvailabilityStatus, EmployeeEntry } from "./types";
import { CopyWeekModal } from "./modals/CopyWeekModal";
import { SiteCopyDialog } from "./modals/SiteCopyDialog";
import { SiteDayCopyPopover } from "./modals/SiteDayCopyPopover";
import { FilterModal } from "./modals/FilterModal";
import { HoldConfirmModal } from "./modals/HoldConfirmModal";
import { CompleteConfirmModal } from "./modals/CompleteConfirmModal";
import { PastWeekModal } from "./modals/PastWeekModal";
import {
  BoardContext,
  shortName,
  type BoardApi,
  type BoardOps,
  type BoardView,
  type ChipRef,
  type Density,
  type PeopleFilter,
  type PopState,
} from "./layout/boardApi";
import { Toolbar } from "./layout/Toolbar";
import { AvailablePanel, freeEntries } from "./layout/AvailablePanel";
import { SitesGrid } from "./layout/SitesGrid";
import { PeopleGrid } from "./layout/PeopleGrid";
import { BoardPopover } from "./layout/BoardPopover";
import { CommandPalette, type JumpTarget } from "./layout/CommandPalette";
import { PhoneBoard, type PhoneTab } from "./layout/PhoneBoard";

// ── Types ─────────────────────────────────────────────────────────────────────

interface BoardClientProps {
  dbProjects: Project[];
  dbEmployees: Employee[];
  dbAssignments: Assignment[];
  dbAvailability: Availability[];
  dbHolidays: Holiday[];
  /** Note counts keyed by commentCountKey — full text is fetched on demand. */
  dbCommentCounts: Record<string, number>;
  weekStatusMap: Record<string, string>;
  selectedWeek: BoardWeek;
  weeks: BoardWeek[];
  /** Years with at least one assignment anywhere, newest first. */
  years: number[];
  /** projectId -> years that project had at least one assignment in. */
  projectYears: Record<string, number[]>;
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

const cellOf = (projectId: string, day: string, part: DayPart) =>
  part === "pre_lunch" ? preLunchDroppableId(projectId, day)
  : part === "after_lunch" ? afterLunchDroppableId(projectId, day)
  : fullDayDroppableId(projectId, day);
const poolCellOf = (day: string, part: DayPart) => (part === "full_day" ? poolFullDayId(day) : poolHalfDayId(day));
const otherHalf = (part: DayPart): DayPart => (part === "pre_lunch" ? "after_lunch" : "pre_lunch");

const rowHasAssignments = (state: Record<string, EmployeeEntry[]>, projectId: string) =>
  DAYS.some(
    (day) =>
      (state[fullDayDroppableId(projectId, day)]?.length ?? 0) > 0 ||
      (state[preLunchDroppableId(projectId, day)]?.length ?? 0) > 0 ||
      (state[afterLunchDroppableId(projectId, day)]?.length ?? 0) > 0,
  );

type Snapshot = { state: Record<string, EmployeeEntry[]>; availability: AvailabilityState };
type Toast = { id: number; message: string; undo: boolean };

// ── Component ─────────────────────────────────────────────────────────────────

export function BoardClient({
  dbProjects,
  dbEmployees,
  dbAssignments,
  dbAvailability,
  dbHolidays,
  dbCommentCounts,
  weekStatusMap,
  selectedWeek,
  weeks,
  years,
  projectYears,
}: BoardClientProps) {
  const router = useRouter();
  const t = useTranslations("Board");
  const locale = useLocale();
  const isPhone = useIsPhone();

  const [navOpen, setNavOpen] = useState(false);
  const [assignmentsState, setAssignmentsState] = useState<Record<string, EmployeeEntry[]>>({});
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({});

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
  const { availability, setAvailability, markAvailability, clearAvailability } = useAvailability({
    dbEmployees,
    weekDates,
    weekId: selectedWeek.id,
    enqueue,
    confirmPastEdit,
    setAssignmentsState,
  });

  const {
    isLoaded,
    draggingDay,
    assignToSite,
    sendToPool,
    splitDay,
    mergeDay,
    onDragStart: onBoardDragStart,
    clearDragging,
  } = useBoardState({
    dbProjects,
    dbEmployees,
    dbAssignments,
    dbAvailability,
    dbCommentCounts,
    selectedWeek,
    weekDates,
    enqueue,
    confirmPastEdit,
    syncPendingRef,
    skippedRebuildRef,
    setAssignmentsState,
    setAvailability,
    setCommentCounts,
  });

  const { getHolidayType, isPublicHoliday, applyHoliday, removeHoliday } = useHolidays({
    dbHolidays,
    dbEmployees,
    weekDates,
    weekId: selectedWeek.id,
    enqueue,
    setAssignmentsState,
    setAvailability,
  });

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
    dbProjects,
    dbEmployees,
    dbAssignments,
    weeks,
    selectedWeek,
    weekDates,
    assignmentsState,
    setAssignmentsState,
    availability,
    enqueue,
    confirmPastEdit,
  });

  // ── Derived views ─────────────────────────────────────────────────────────
  const employeeIds = useMemo(() => dbEmployees.map((e) => e.id), [dbEmployees]);
  const employeeById = useMemo(() => new Map(dbEmployees.map((e) => [e.id, e])), [dbEmployees]);
  const projectById = useMemo(() => new Map(dbProjects.map((p) => [p.id, p])), [dbProjects]);
  const slots = useMemo(() => deriveSlots(assignmentsState, availability, employeeIds), [assignmentsState, availability, employeeIds]);
  const dayViews = useMemo(() => indexDayViews(assignmentsState, availability), [assignmentsState, availability]);
  const stats = useMemo(() => Object.fromEntries(DAYS.map((d) => [d, dayStats(slots, d)])) as Record<DayName, ReturnType<typeof dayStats>>, [slots]);
  const viewOf = (employeeId: string, day: DayName) => dayViews.get(`${employeeId}|${day}`) ?? EMPTY_VIEW;
  const statusOf = (projectId: string): ProjectStatus => ((weekStatusMap[projectId] ?? projectById.get(projectId)?.status ?? "active") as ProjectStatus);
  const nameOf = (employeeId: string) => shortName(employeeById.get(employeeId)?.name ?? "");
  const siteName = (projectId: string) => projectById.get(projectId)?.name ?? "";

  const dayFmt = (opts: Intl.DateTimeFormatOptions) => (day: DayName) =>
    new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" }).format(new Date(weekDates[day]));
  const dayShort = dayFmt({ weekday: "short" });
  const dayLong = dayFmt({ weekday: "long" });
  const dayDate = dayFmt({ day: "numeric", month: "numeric" });

  const noteCount = (employeeId: string, day: DayName, part: DayPart) => {
    const dateIso = weekDates[day];
    const n = (scope: DayPart) => commentCounts[commentCountKey(employeeId, dateIso, scope)] ?? 0;
    return part === "full_day" ? n("full_day") + n("pre_lunch") + n("after_lunch") : n("full_day") + n(part);
  };
  const bumpNoteCount = (employeeId: string, day: DayName, scope: DayPart, delta: number) => {
    const key = commentCountKey(employeeId, weekDates[day], scope);
    setCommentCounts((prev) => ({ ...prev, [key]: Math.max(0, (prev[key] ?? 0) + delta) }));
  };

  // ── Undo history ──────────────────────────────────────────────────────────
  const latestRef = useRef<Snapshot>({ state: assignmentsState, availability });
  latestRef.current = { state: assignmentsState, availability };
  const historyRef = useRef<Snapshot[]>([]);
  // Snapshots only make sense against the data they were taken from: a new
  // week or fresh server data (holiday, copy, status change) starts over.
  useEffect(() => { historyRef.current = []; }, [dbAssignments, dbAvailability, selectedWeek.id]);

  /** Run one board edit (possibly several mutations) as a single undoable step. */
  const edit = (run: () => string | null) => {
    closePop();
    confirmPastEdit(() => {
      const before = latestRef.current;
      batchRef.current = true;
      let message: string | null = null;
      try { message = run(); } finally { batchRef.current = false; }
      if (message === null) return;
      historyRef.current.push(before);
      if (historyRef.current.length > HISTORY_LIMIT) historyRef.current.shift();
      showToast(message, true);
    });
  };

  const undo = () => {
    const snap = historyRef.current.pop();
    if (!snap) { showToast(t("toastNothingToUndo"), false); return; }
    const current = latestRef.current;
    const changed = changedEmployeeDays(
      indexEmployeeDays(snap.state, snap.availability),
      indexEmployeeDays(current.state, current.availability),
    );
    setAssignmentsState(snap.state);
    setAvailability(snap.availability);
    const weekId = selectedWeek.id;
    for (const c of changed) {
      const dateIso = weekDates[c.day as DayName];
      if (dateIso) enqueue("restoreEmployeeDay", () => restoreEmployeeDay(c.employeeId, dateIso, weekId, c.state));
    }
    closePop();
    showToast(t("toastUndone"), false);
  };

  // ── Edits ─────────────────────────────────────────────────────────────────
  /**
   * Put one entry (a chip, or a free pool card when fromProjectId is null) on
   * a site. A half that lands next to its own other half on the same site
   * becomes one full day instead of two half chips.
   */
  const placeEntry = (employeeId: string, day: DayName, part: DayPart, fromProjectId: string | null, toProjectId: string) => {
    if (part !== "full_day") {
      const v = viewOf(employeeId, day);
      const other = part === "pre_lunch" ? v.pm : v.am;
      if (other?.kind === "site" && other.projectId === toProjectId) {
        mergeDay(employeeId, day, cellOf(toProjectId, day, otherHalf(part)));
        return;
      }
    }
    const source = fromProjectId ? cellOf(fromProjectId, day, part) : poolCellOf(day, part);
    assignToSite(employeeId, day, toProjectId, source, part);
  };

  /** Free pool entries of one person on one day (a whole day, or one free half). */
  const freeOf = (employeeId: string, day: DayName) =>
    freeEntries(apiBase(), day).filter((e) => e.employee.id === employeeId);

  const placeMany = (employeeIds: string[], days: readonly DayName[], projectId: string) => {
    let placedDays = 0;
    const placedPeople = new Set<string>();
    let skipped = 0;
    for (const id of employeeIds) {
      let any = false;
      for (const day of days) {
        if (isPublicHoliday(day)) continue;
        const entries = freeOf(id, day);
        for (const e of entries) placeEntry(id, day, e.part, null, projectId);
        if (entries.length) { placedDays++; any = true; }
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
      placeEntry(ref.employeeId, ref.day, ref.part, ref.projectId, toProjectId);
      return t("toastMoved", { name: nameOf(ref.employeeId), site: siteName(toProjectId), day: dayShort(ref.day) });
    }),
    halfElsewhere: (ref, toProjectId, half) => edit(() => {
      if (!ref.projectId || ref.projectId === toProjectId) return null;
      splitDay(ref.employeeId, ref.day, fullDayDroppableId(ref.projectId, ref.day));
      const from = half === "pre_lunch" ? preLunchDroppableId(ref.projectId, ref.day) : afterLunchDroppableId(ref.projectId, ref.day);
      assignToSite(ref.employeeId, ref.day, toProjectId, from, half);
      return t(half === "pre_lunch" ? "toastAmMoved" : "toastPmMoved", { name: nameOf(ref.employeeId), site: siteName(toProjectId), day: dayShort(ref.day) });
    }),
    extendToFullDay: (ref) => edit(() => {
      if (!ref.projectId) return null;
      mergeDay(ref.employeeId, ref.day, cellOf(ref.projectId, ref.day, ref.part));
      return t("toastFullDay", { name: nameOf(ref.employeeId), site: siteName(ref.projectId), day: dayShort(ref.day) });
    }),
    unassign: (ref) => edit(() => {
      if (!ref.projectId) return null;
      sendToPool(ref.employeeId, ref.day, cellOf(ref.projectId, ref.day, ref.part), ref.part);
      return t("toastUnassigned", { name: nameOf(ref.employeeId), day: dayShort(ref.day) });
    }),
    markAbsent: (employeeId, day, part, status) => edit(() => {
      markAvailability(employeeId, day, status, part);
      return t("toastAbsent", { name: nameOf(employeeId), status: absenceName(status), day: dayShort(day), half: part === "full_day" ? "" : part === "pre_lunch" ? t("am") : t("pm") });
    }),
    clearAbsent: (employeeId, day, part) => edit(() => {
      clearAvailability(employeeId, day, part);
      return t("toastAbsenceRemoved", { name: nameOf(employeeId), day: dayShort(day) });
    }),
    weekAbsent: (employeeId, status) => edit(() => {
      let touched = 0, replaced = 0;
      for (const day of DAYS) {
        if (isPublicHoliday(day)) continue;
        const v = viewOf(employeeId, day);
        if (status) {
          if ([v.full, v.am, v.pm].some((x) => x?.kind === "site")) replaced++;
          markAvailability(employeeId, day, status, "full_day");
          touched++;
        } else {
          for (const [part, x] of [["full_day", v.full], ["pre_lunch", v.am], ["after_lunch", v.pm]] as const) {
            if (x?.kind === "absent") { clearAvailability(employeeId, day, part); touched++; }
          }
        }
      }
      if (!touched) return null;
      return status
        ? t("toastWeekAbsent", { name: nameOf(employeeId), status: absenceName(status), replaced })
        : t("toastAbsencesCleared", { name: nameOf(employeeId) });
    }),
    placeOnDay: (employeeIds, day, projectId) => {
      setSelection(new Set());
      setPoolOpen(false);
      edit(() => {
        const r = placeMany(employeeIds, [day], projectId);
        if (!r.placedDays) { showToast(t("toastNonePlaced"), false); return null; }
        return t("toastPlaced", { who: who(employeeIds, r.placedPeople), site: siteName(projectId), day: dayShort(day), skipped: r.skipped });
      });
    },
    placeWeek: (employeeIds, projectId) => {
      setSelection(new Set());
      setPoolOpen(false);
      edit(() => {
        const r = placeMany(employeeIds, DAYS, projectId);
        if (!r.placedDays) { showToast(t("toastNoFreeDays"), false); return null; }
        return t("toastPlacedWeek", { who: who(employeeIds, r.placedPeople), site: siteName(projectId), days: r.placedDays });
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

  const countProjectAssignments = (projectId: string) => {
    let n = 0;
    for (const day of DAYS) {
      n += (assignmentsState[fullDayDroppableId(projectId, day)] ?? []).length;
      n += (assignmentsState[preLunchDroppableId(projectId, day)] ?? []).length;
      n += (assignmentsState[afterLunchDroppableId(projectId, day)] ?? []).length;
    }
    return n;
  };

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
      setAssignmentsState((prev) => {
        const next = { ...prev };
        for (const day of DAYS) {
          next[fullDayDroppableId(holdingTransition.projectId, day)] = [];
          next[preLunchDroppableId(holdingTransition.projectId, day)] = [];
          next[afterLunchDroppableId(holdingTransition.projectId, day)] = [];
        }
        return next;
      });
      setHoldingTransition(null);
      router.refresh();
    } finally {
      setApplyingStatusChange(false);
    }
  };

  // ── Drag and drop ─────────────────────────────────────────────────────────
  const onDragStart = (start: DragStart) => {
    onBoardDragStart(start);
    closePop();
  };
  const onDragEnd = (result: DropResult) => {
    clearDragging();
    const { destination, source, draggableId } = result;
    if (!destination) return;
    const { employeeId, day, dayPart } = parseFromDraggableId(draggableId);
    if (getDayFromDroppableId(destination.droppableId) !== day) return;
    const fromProjectId = getProjectIdFromDroppableId(source.droppableId);
    const toProjectId = getProjectIdFromDroppableId(destination.droppableId);
    const ref: ChipRef = { employeeId, day: day as DayName, part: dayPart, projectId: fromProjectId };
    if (!toProjectId) { if (fromProjectId) ops.unassign(ref); return; }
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
      if (!rowHasAssignments(assignmentsState, target.id) && !pinned.has(target.id)) {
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
      state: assignmentsState,
      availability,
      slots,
      viewOf,
      statsOf: (day) => stats[day],
      dayShort,
      dayLong,
      dayDate,
      dateIsoOf: (day) => weekDates[day],
      holidayOf: (day) => getHolidayType(day),
      noteCount,
      bumpNoteCount,
      isOccupied: (projectId) => rowHasAssignments(assignmentsState, projectId),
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
