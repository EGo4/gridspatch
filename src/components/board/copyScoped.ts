// src/components/board/copyScoped.ts
//
// The board's optimistic version of the server's day copy
// (copyDayAssignments in services/boardMutations.ts) — same rule through the
// same mergeIncoming(), so what the board shows is what gets stored:
//
// - target-day segments on the copied sites are cleared first;
// - per person, each copied span lands only where their target day is still
//   free (absences and other sites win), and a person whose day would end up
//   with more than MAX_PARTS parts is skipped entirely;
// - `skipped` counts the copied segments that did not land.
//
// Relative imports so `node --experimental-strip-types` tests can load it.

import { mergeIncoming, normalizeDay, type Segment } from "../../lib/daySegments.ts";
import { dayOf, planKey, type Plan } from "./boardModel.ts";

export type ScopedCopyResult = { plan: Plan; skipped: number };

export function applyScopedDayCopy(
  prev: Plan,
  employeeIds: readonly string[],
  projectIds: readonly string[],
  sourceDay: string,
  targetDay: string,
  dayLen: number,
): ScopedCopyResult {
  const next: Plan = { ...prev };
  const scoped = (s: Segment) => s.kind === "site" && projectIds.includes(s.projectId);
  let skipped = 0;
  for (const id of employeeIds) {
    const target = dayOf(prev, id, targetDay).filter((s) => !scoped(s));
    const incoming = dayOf(prev, id, sourceDay).filter(scoped);
    const merged = mergeIncoming(target, incoming, dayLen);
    skipped += merged.skipped;
    const day = normalizeDay(merged.day, dayLen);
    if (day.length) next[planKey(id, targetDay)] = day;
    else delete next[planKey(id, targetDay)];
  }
  return { plan: next, skipped };
}
