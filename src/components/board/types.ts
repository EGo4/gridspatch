// src/components/board/types.ts
//
// UI-only types shared across BoardClient and its extracted hooks. Domain
// types that mirror the DB shape live in ~/types instead.

export type { AbsenceKind as AvailabilityStatus } from "~/lib/daySegments";

/** Anchors the per-site day-cell "copy from" popover (site-selective day copy, variant 2). */
export type SiteDayCopyTarget = {
  projectId: string;
  day: string;
  left: number;
  top: number;
};
