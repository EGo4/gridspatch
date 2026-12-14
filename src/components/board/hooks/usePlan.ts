// src/components/board/hooks/usePlan.ts
//
// The board's one state map (Plan, see boardModel.ts): the rebuild from
// server props, and writeDay — the single primitive every board edit uses.
// writeDay normalizes the new day, refuses one with more than MAX_PARTS
// parts, updates the plan optimistically and queues setEmployeeDay, which
// replaces that person's whole day on the server.
//
// planRef always holds the latest plan, so several writeDay calls inside one
// compound edit (a whole-week absence, placing a selection) each build on the
// previous one even before React re-renders.

import { useEffect, useRef, useState } from "react";
import { normalizeDay, partCount, sameDay, validateDay, MAX_PARTS, type Segment } from "~/lib/daySegments";
import type { DayName } from "~/lib/constants";
import type { BoardWeek, DaySegmentRecord, NoteCount } from "~/types";
import { setEmployeeDay } from "~/server/actions/board";
import { buildPlan, dayOf, planKey, type Plan } from "../boardModel";

type UsePlanArgs = {
  dbSegments: DaySegmentRecord[];
  dbNoteCounts: NoteCount[];
  selectedWeek: BoardWeek;
  weekDates: Record<DayName, string>;
  dayLen: number;
  enqueue: (label: string, run: () => Promise<unknown>) => void;
  syncPendingRef: React.MutableRefObject<number>;
  skippedRebuildRef: React.MutableRefObject<boolean>;
};

export function usePlan({
  dbSegments,
  dbNoteCounts,
  selectedWeek,
  weekDates,
  dayLen,
  enqueue,
  syncPendingRef,
  skippedRebuildRef,
}: UsePlanArgs) {
  const [plan, setPlanState] = useState<Plan>({});
  const [noteCounts, setNoteCounts] = useState<NoteCount[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const planRef = useRef<Plan>(plan);

  const setPlan = (next: Plan) => {
    planRef.current = next;
    setPlanState(next);
  };

  // Server props are stale while edits are still queued — rebuilding now
  // would silently discard optimistic state that hasn't reached the DB yet.
  // Remember the skip; BoardClient refreshes once the queue has drained.
  useEffect(() => {
    if (syncPendingRef.current > 0) {
      skippedRebuildRef.current = true;
      return;
    }
    setPlan(buildPlan(dbSegments, selectedWeek.startDateIso, dayLen));
    setNoteCounts(dbNoteCounts);
    setIsLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- syncPending is read via ref on purpose: the queue draining must not trigger a rebuild from stale server props
  }, [dbSegments, dbNoteCounts, selectedWeek.startDateIso, dayLen]);

  /**
   * Set one person's day. Returns false (and changes nothing) when the day
   * would have more than MAX_PARTS parts; true otherwise, also when nothing
   * changed.
   */
  const writeDay = (employeeId: string, day: DayName, segments: readonly Segment[]): boolean => {
    const next = normalizeDay(segments, dayLen);
    if (partCount(next, dayLen) > MAX_PARTS) return false;
    // The server rejects such a day anyway; don't show what can't be stored.
    if (validateDay(next) !== null) {
      console.error("[usePlan:writeDay] refused invalid day", { employeeId, day, segments: next, reason: validateDay(next) });
      return false;
    }
    const current = planRef.current;
    if (sameDay(dayOf(current, employeeId, day), next)) return true;
    const updated = { ...current };
    if (next.length) updated[planKey(employeeId, day)] = next;
    else delete updated[planKey(employeeId, day)];
    setPlan(updated);
    const dateIso = weekDates[day];
    const weekId = selectedWeek.id;
    if (dateIso) enqueue("setEmployeeDay", () => setEmployeeDay(employeeId, dateIso, weekId, next));
    return true;
  };

  return { plan, planRef, setPlan, writeDay, noteCounts, setNoteCounts, isLoaded };
}
