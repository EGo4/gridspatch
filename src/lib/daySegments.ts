// src/lib/daySegments.ts
//
// One person's working day as up to four time spans ("segments"), shared by
// the server (validation, copy rules) and the board (every edit). A segment
// is a site or an absence; free time is never stored, it is the gaps between
// segments. Times are minutes from the start of the working day, so 0–480 is
// a whole 8-hour day — independent of any clock time (see workdayStart in
// CompanySettings, which only changes how a span is *shown*).
//
// Rules every stored day keeps (normalizeDay / validateDay):
// - spans sorted, non-overlapping, startMin < endMin, on the 15-minute raster;
// - two touching segments with the same content are one segment;
// - at most MAX_PARTS parts, counting free gaps too (partCount), so the day
//   editor never needs more than four rows.
//
// Relative imports only, so `node --experimental-strip-types` tests can load it.

export type AbsenceKind = "sick" | "vacation" | "school";
export type SegmentKind = "site" | AbsenceKind;
export const ABSENCE_KINDS: readonly AbsenceKind[] = ["sick", "vacation", "school"];

/** What fills a span: a site, or an absence. */
export type SegmentWhat = { kind: "site"; projectId: string } | { kind: AbsenceKind; projectId: null };
export type Segment = { startMin: number; endMin: number } & SegmentWhat;
export type Span = { startMin: number; endMin: number };

/** Most parts a day may have, free gaps included. */
export const MAX_PARTS = 4;
/** Step of the day editor and the arrow keys. The server accepts any multiple of RASTER_MIN. */
export const GRID_MIN = 30;
export const RASTER_MIN = 15;
/** Upper bound for any stored minute value (a whole calendar day). */
export const MAX_MINUTES = 24 * 60;
export const DEFAULT_DAY_MINUTES = 8 * 60;

export const siteWhat = (projectId: string): SegmentWhat => ({ kind: "site", projectId });
export const absenceWhat = (kind: AbsenceKind): SegmentWhat => ({ kind, projectId: null });

export const sameWhat = (a: SegmentWhat, b: SegmentWhat) => a.kind === b.kind && a.projectId === b.projectId;
export const overlaps = (a: Span, b: Span) => a.startMin < b.endMin && b.startMin < a.endMin;
export const spanLength = (s: Span) => s.endMin - s.startMin;

const seg = (startMin: number, endMin: number, what: SegmentWhat): Segment =>
  what.kind === "site"
    ? { startMin, endMin, kind: "site", projectId: what.projectId }
    : { startMin, endMin, kind: what.kind, projectId: null };

/**
 * Sorted, clipped to [0, dayLen], empty spans dropped, touching same-content
 * neighbours merged. Assumes no overlaps (every edit goes through overwrite()).
 */
export function normalizeDay(segments: readonly Segment[], dayLen: number): Segment[] {
  const out: Segment[] = [];
  const sorted = segments
    .map((s) => seg(Math.max(0, s.startMin), Math.min(dayLen, s.endMin), s))
    .filter((s) => s.endMin > s.startMin)
    .sort((a, b) => a.startMin - b.startMin);
  for (const s of sorted) {
    const prev = out[out.length - 1];
    if (prev?.endMin === s.startMin && sameWhat(prev, s)) prev.endMin = s.endMin;
    else out.push({ ...s });
  }
  return out;
}

/** The free spans of a (normalized) day. */
export function freeGaps(segments: readonly Segment[], dayLen: number): Span[] {
  const gaps: Span[] = [];
  let cursor = 0;
  for (const s of segments) {
    if (s.startMin > cursor) gaps.push({ startMin: cursor, endMin: s.startMin });
    cursor = Math.max(cursor, s.endMin);
  }
  if (cursor < dayLen) gaps.push({ startMin: cursor, endMin: dayLen });
  return gaps;
}

/** Segments plus free gaps — what the day editor shows as rows. */
export function partCount(segments: readonly Segment[], dayLen: number): number {
  return segments.length + freeGaps(segments, dayLen).length;
}

/**
 * Put `what` on [startMin, endMin) — or free that span when `what` is null.
 * Whatever was there before is cut back around it, never shifted.
 */
export function overwrite(segments: readonly Segment[], span: Span, what: SegmentWhat | null, dayLen: number): Segment[] {
  const kept: Segment[] = [];
  for (const s of segments) {
    if (!overlaps(s, span)) { kept.push(s); continue; }
    if (s.startMin < span.startMin) kept.push(seg(s.startMin, span.startMin, s));
    if (s.endMin > span.endMin) kept.push(seg(span.endMin, s.endMin, s));
  }
  if (what) kept.push(seg(span.startMin, span.endMin, what));
  return normalizeDay(kept, dayLen);
}

/** Every free gap of the day filled with `what`. */
export function fillGaps(segments: readonly Segment[], what: SegmentWhat, dayLen: number): Segment[] {
  return normalizeDay([...segments, ...freeGaps(segments, dayLen).map((g) => seg(g.startMin, g.endMin, what))], dayLen);
}

export type DayPreset = "full" | "am" | "pm";
/** The three one-click spans: the whole day and its two halves. */
export function presetSpan(preset: DayPreset, dayLen: number): Span {
  const half = Math.round(dayLen / 2 / RASTER_MIN) * RASTER_MIN;
  if (preset === "am") return { startMin: 0, endMin: half };
  if (preset === "pm") return { startMin: half, endMin: dayLen };
  return { startMin: 0, endMin: dayLen };
}
export function presetOf(span: Span, dayLen: number): DayPreset | null {
  for (const p of ["full", "am", "pm"] as const) {
    const s = presetSpan(p, dayLen);
    if (s.startMin === span.startMin && s.endMin === span.endMin) return p;
  }
  return null;
}

export const sameDay = (a: readonly Segment[], b: readonly Segment[]) =>
  a.length === b.length && a.every((s, i) => {
    const t = b[i]!;
    return s.startMin === t.startMin && s.endMin === t.endMin && sameWhat(s, t);
  });

/**
 * Why a day can't be stored as-is, or null. The server's last line of
 * defence; the board never sends a day that fails this.
 */
export function validateDay(segments: readonly Segment[]): string | null {
  if (segments.length > MAX_PARTS) return `more than ${MAX_PARTS} segments`;
  let cursor = 0;
  for (const s of segments) {
    if (!Number.isInteger(s.startMin) || !Number.isInteger(s.endMin)) return "minutes must be whole numbers";
    if (s.startMin % RASTER_MIN || s.endMin % RASTER_MIN) return `minutes must be multiples of ${RASTER_MIN}`;
    if (s.startMin < cursor) return "segments overlap or are unsorted";
    if (s.endMin <= s.startMin) return "empty segment";
    if (s.endMin > MAX_MINUTES) return "segment ends after midnight";
    if ((s.kind === "site") !== (s.projectId !== null)) return "a site segment needs a site, an absence none";
    cursor = s.endMin;
  }
  return null;
}

/**
 * Copy rule, per person and day: each incoming segment lands only where the
 * target day is still free (nothing already there is overwritten — absences
 * and other sites win). If the result would exceed MAX_PARTS, none of the
 * person's incoming segments are added. `skipped` counts incoming segments
 * that did not land.
 */
export function mergeIncoming(target: readonly Segment[], incoming: readonly Segment[], dayLen: number): { day: Segment[]; skipped: number } {
  let day = normalizeDay(target, dayLen);
  let skipped = 0;
  for (const s of incoming) {
    if (day.some((t) => overlaps(t, s))) { skipped++; continue; }
    day = normalizeDay([...day, s], dayLen);
  }
  if (partCount(day, dayLen) > MAX_PARTS) {
    return { day: normalizeDay(target, dayLen), skipped: incoming.length };
  }
  return { day, skipped };
}

// ── Display ───────────────────────────────────────────────────────────────────

/** "4 h", "1,5 h", "30 min". */
export function formatDuration(minutes: number, locale: string): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(minutes / 60);
  return `${hours} h`;
}

/** "07:30" for minute `m` of a day that starts at `workdayStart` (minutes after midnight). */
export function formatClock(m: number, workdayStart: number): string {
  const total = (workdayStart + m) % MAX_MINUTES;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** "7–11", "7:30–11:15" — short enough for a chip. */
export function formatClockShort(span: Span, workdayStart: number): string {
  const one = (m: number) => {
    const total = (workdayStart + m) % MAX_MINUTES;
    const h = Math.floor(total / 60), min = total % 60;
    return min ? `${h}:${String(min).padStart(2, "0")}` : String(h);
  };
  return `${one(span.startMin)}–${one(span.endMin)}`;
}

/** "07:00–11:00" with a workday start, otherwise "4 h". */
export function formatSpan(span: Span, workdayStart: number | null, locale: string): string {
  if (workdayStart === null) return formatDuration(spanLength(span), locale);
  return `${formatClock(span.startMin, workdayStart)}–${formatClock(span.endMin, workdayStart)}`;
}
