// src/lib/noteKeys.ts
//
// Key for the board's per-employee/day note counts, shared by the server
// (services/board.ts builds the counts) and the board client (reads them).
// scope "full_day" = a whole-day note; pre_lunch / after_lunch = that half.
//
// Relative import so `node --experimental-strip-types` tests can load it.

import type { DayPart } from "../types/index.ts";

export const commentCountKey = (employeeId: string, dateIso: string, scope: DayPart) =>
  `${employeeId}::${dateIso}::${scope}`;
