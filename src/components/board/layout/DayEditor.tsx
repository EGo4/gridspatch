// src/components/board/layout/DayEditor.tsx
//
// The day editor ("Split day…"): one person's day as up to four parts that
// together cover the whole working day — sites, absences and free gaps.
//
//   bar     the day as a timeline; the handles between parts move a
//           boundary (drag, or arrow keys on the focused handle), snapping
//           to GRID_MIN
//   rows    per part: what it is (site / absence / free), its length,
//           −/+ to move its end, ✕ to give its time to the neighbour
//   + part  splits the longest part in the middle (disabled at four parts)
//   presets whole day / morning + afternoon / all free
//
// Nothing is written until Save, which is one board edit (ops.saveDay →
// edit()): one undo step, one past-week question, one toast. On phones the
// same dialog is a bottom sheet.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  GRID_MIN,
  MAX_PARTS,
  absenceWhat,
  formatClock,
  presetSpan,
  sameWhat,
  siteWhat,
  spanLength,
  type AbsenceKind,
  type Segment,
  type SegmentWhat,
} from "~/lib/daySegments";
import { isApprentice, useBoard, type EditorState } from "./boardApi";
import { partsOf } from "./PeopleGrid";
import { siteStyle, whatStyle } from "./parts";

type Part = { startMin: number; endMin: number; what: SegmentWhat | null };

const snap = (m: number) => Math.round(m / GRID_MIN) * GRID_MIN;
const sameOrFree = (a: SegmentWhat | null, b: SegmentWhat | null) => (a === null || b === null ? a === b : sameWhat(a, b));

export function DayEditor({ state }: { state: EditorState }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const employee = b.employeeById.get(state.employeeId);
  const dayLen = b.dayLen;
  const [parts, setParts] = useState<Part[]>(() =>
    // `what` holds only the content: a stored segment's own span must not ride along.
    partsOf(b, state.employeeId, state.day).map((p) => ({
      ...p.span,
      what: p.segment ? ({ kind: p.segment.kind, projectId: p.segment.projectId } as SegmentWhat) : null,
    })),
  );
  const [picker, setPicker] = useState<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<string | null>(null);

  // Focus the part the editor was opened from (or the first one).
  useEffect(() => {
    const i = Math.max(0, parts.findIndex((p) => p.startMin === state.focusStart));
    dialogRef.current?.querySelectorAll<HTMLElement>(".gb-ed-pick")[i]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open
  }, []);
  // After a row action re-renders, put focus back where the user was.
  useLayoutEffect(() => {
    if (!focusAfter.current) return;
    dialogRef.current?.querySelector<HTMLElement>(focusAfter.current)?.focus();
    focusAfter.current = null;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (picker !== null) setPicker(null);
      else b.closeEditor();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [picker, b]);

  if (!employee) return null;

  const label = (what: SegmentWhat | null) =>
    what === null ? t("free") : what.kind === "site" ? (b.projectById.get(what.projectId)?.name ?? "—") : t(`absence_${what.kind}`);
  const tick = (m: number) => (b.workdayStart === null ? b.duration(m) : formatClock(m, b.workdayStart));
  const planned = parts.reduce((n, p) => n + (p.what ? spanLength(p) : 0), 0);

  /** Move the boundary after part i to minute m (each side keeps at least one grid step). */
  const moveBoundary = (i: number, m: number) => {
    setParts((prev) => {
      const a = prev[i], c = prev[i + 1];
      if (!a || !c) return prev;
      const lo = a.startMin + GRID_MIN, hi = c.endMin - GRID_MIN;
      if (lo > hi) return prev;
      const at = Math.max(lo, Math.min(hi, m));
      if (at === a.endMin) return prev;
      const next = [...prev];
      next[i] = { ...a, endMin: at };
      next[i + 1] = { ...c, startMin: at };
      return next;
    });
  };
  /** −/+ on a row: move its end (the last row moves its start instead). */
  const resize = (i: number, delta: number) => {
    if (i < parts.length - 1) moveBoundary(i, snap(parts[i]!.endMin + delta));
    else moveBoundary(i - 1, snap(parts[i]!.startMin - delta));
  };
  /** ✕: the part's time goes to its left neighbour (the first one's to the right). */
  const remove = (i: number) => {
    setParts((prev) => {
      if (prev.length === 1) return [{ ...prev[0]!, what: null }];
      const next = [...prev];
      if (i > 0) next[i - 1] = { ...next[i - 1]!, endMin: next[i]!.endMin };
      else next[1] = { ...next[1]!, startMin: next[0]!.startMin };
      next.splice(i, 1);
      return next;
    });
    focusAfter.current = `.gb-ed-pick[data-i="${Math.max(0, i - 1)}"]`;
  };
  const longest = () => {
    if (parts.length >= MAX_PARTS) return -1;
    let best = -1;
    parts.forEach((p, i) => { if (spanLength(p) >= 2 * GRID_MIN && (best < 0 || spanLength(p) > spanLength(parts[best]!))) best = i; });
    return best;
  };
  const add = () => {
    const i = longest();
    if (i < 0) return;
    const p = parts[i]!;
    const mid = p.startMin + snap(spanLength(p) / 2);
    const next = [...parts];
    next.splice(i, 1, { ...p, endMin: mid }, { startMin: mid, endMin: p.endMin, what: null });
    setParts(next);
    focusAfter.current = `.gb-ed-pick[data-i="${i + 1}"]`;
  };
  const preset = (kind: "full" | "halves" | "free") => {
    const used = parts.filter((p) => p.what).map((p) => p.what!);
    if (kind === "free") setParts([{ startMin: 0, endMin: dayLen, what: null }]);
    if (kind === "full") setParts([{ startMin: 0, endMin: dayLen, what: used[0] ?? null }]);
    if (kind === "halves") {
      const am = presetSpan("am", dayLen), pm = presetSpan("pm", dayLen);
      setParts([{ ...am, what: used[0] ?? null }, { ...pm, what: used.length > 1 ? used[used.length - 1]! : null }]);
    }
  };
  const pick = (i: number, what: SegmentWhat | null) => {
    setParts((prev) => prev.map((p, j) => (j === i ? { ...p, what } : p)));
    setPicker(null);
    focusAfter.current = `.gb-ed-pick[data-i="${i}"]`;
  };
  const save = () => {
    const segments = parts.filter((p) => p.what).map((p) => ({ ...p.what!, startMin: p.startMin, endMin: p.endMin })) as Segment[];
    b.ops.saveDay(state.employeeId, state.day, segments);
  };

  const minuteAt = (clientX: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return snap(((clientX - r.left) / r.width) * dayLen);
  };
  const pct = (m: number) => `${(m / dayLen) * 100}%`;
  const left = MAX_PARTS - parts.length;
  const merges = parts.some((p, i) => i > 0 && p.what !== null && sameOrFree(parts[i - 1]!.what, p.what));
  const canAdd = longest() >= 0;
  const ticks: number[] = [];
  for (let m = 0; m <= dayLen; m += 60) ticks.push(m);

  return (
    <>
      <div className="gb-ed-scrim" onClick={b.closeEditor} />
      <div ref={dialogRef} className={`gb-ed ${b.isPhone ? "sheet" : ""}`} role="dialog" aria-modal="true" aria-labelledby="gb-ed-title">
        <div className="gb-ed-head">
          <h2 id="gb-ed-title">{employee.name} · {b.dayLong(state.day)} {b.dayDate(state.day)}</h2>
          <span>{t("editorSummary", { planned: b.duration(planned), free: b.duration(dayLen - planned) })}</span>
        </div>

        <div className="gb-ed-scale" aria-hidden="true">
          {ticks.map((m) => <span key={m} style={{ left: pct(m) }}>{tick(m)}</span>)}
        </div>
        <div
          ref={barRef}
          className="gb-ed-bar"
          onPointerMove={(e) => { if (dragging !== null) moveBoundary(dragging, minuteAt(e.clientX)); }}
          onPointerUp={() => setDragging(null)}
          onPointerCancel={() => setDragging(null)}
        >
          {parts.map((p, i) => {
            const w = spanLength(p) / dayLen;
            return (
              <div
                key={`${i}-${p.startMin}`}
                className={`gb-ed-pc ${p.what ? "" : "free"}`}
                style={{ left: pct(p.startMin), width: pct(spanLength(p)), ...whatStyle(p.what) }}
                onClick={() => dialogRef.current?.querySelector<HTMLElement>(`.gb-ed-pick[data-i="${i}"]`)?.focus()}
              >
                {w >= 0.12 && <><span>{label(p.what)}</span><small>{b.duration(spanLength(p))}</small></>}
              </div>
            );
          })}
          {parts.slice(0, -1).map((p, i) => (
            <div
              key={`h${i}`}
              className={`gb-ed-hd ${dragging === i ? "act" : ""}`}
              style={{ left: pct(p.endMin) }}
              tabIndex={0}
              role="slider"
              aria-label={t("editorBoundary", { n: i + 1 })}
              aria-valuemin={0}
              aria-valuemax={dayLen}
              aria-valuenow={p.endMin}
              aria-valuetext={tick(p.endMin)}
              onPointerDown={(e) => {
                e.preventDefault();
                (e.currentTarget.parentElement!).setPointerCapture?.(e.pointerId);
                setDragging(i);
              }}
              onKeyDown={(e) => {
                const d = e.key === "ArrowLeft" ? -GRID_MIN : e.key === "ArrowRight" ? GRID_MIN : 0;
                if (!d) return;
                e.preventDefault();
                moveBoundary(i, snap(p.endMin + d));
              }}
            >
              <em>{tick(p.endMin)}</em>
            </div>
          ))}
        </div>
        <p className="gb-ed-hint">{t("editorHint", { step: b.duration(GRID_MIN) })}</p>

        <ol className="gb-ed-rows">
          {parts.map((p, i) => {
            const n = parts.length;
            const nb = i < n - 1 ? parts[i + 1]! : parts[i - 1];
            const canLonger = n > 1 && !!nb && spanLength(nb) > GRID_MIN;
            const canShorter = n > 1 && spanLength(p) > GRID_MIN;
            return (
              <li key={`${i}-${p.startMin}`}>
                <span className="n">{i + 1}</span>
                <span className="gb-ed-pickwrap">
                  <button
                    type="button"
                    className="gb-ed-pick"
                    data-i={i}
                    aria-haspopup="listbox"
                    aria-expanded={picker === i}
                    aria-label={t("editorPartKind", { n: i + 1, kind: label(p.what) })}
                    onClick={() => setPicker(picker === i ? null : i)}
                  >
                    <i className={`gb-ed-sw ${p.what ? "" : "free"}`} style={whatStyle(p.what)} />
                    <span>{label(p.what)}</span>
                  </button>
                  {picker === i && (
                    <KindList
                      current={p.what}
                      apprentice={isApprentice(employee)}
                      onPick={(what) => pick(i, what)}
                      onClose={() => { setPicker(null); focusAfter.current = `.gb-ed-pick[data-i="${i}"]`; }}
                    />
                  )}
                </span>
                <span className="d">{b.duration(spanLength(p))}</span>
                <span className="rg">{b.workdayStart === null ? "" : b.spanLabel(p)}</span>
                <span className="st">
                  <button type="button" data-act="dec" aria-label={t("editorShorter", { n: i + 1 })} disabled={!canShorter} onClick={() => { resize(i, -GRID_MIN); focusAfter.current = `[data-act="dec"][data-row="${i}"]`; }} data-row={i}>−</button>
                  <button type="button" data-act="inc" aria-label={t("editorLonger", { n: i + 1 })} disabled={!canLonger} onClick={() => { resize(i, GRID_MIN); focusAfter.current = `[data-act="inc"][data-row="${i}"]`; }} data-row={i}>+</button>
                </span>
                <button type="button" className="x" aria-label={t("editorRemove", { n: i + 1 })} title={t("editorRemoveTitle")} onClick={() => remove(i)}>✕</button>
              </li>
            );
          })}
        </ol>
        <div className="gb-ed-add">
          <button type="button" className="gb-btn" disabled={!canAdd} onClick={add}>{t("editorAdd")}</button>
          <span>{left > 0 ? t("editorLeft", { count: left }) : t("editorFull", { max: MAX_PARTS })}</span>
        </div>

        <div className="gb-ed-pre">
          <span>{t("editorPresets")}</span>
          <button type="button" onClick={() => preset("full")}>{t("fullDay")}</button>
          <button type="button" onClick={() => preset("halves")}>{t("presetHalves")}</button>
          <button type="button" onClick={() => preset("free")}>{t("presetFree")}</button>
        </div>
        {merges && <p className="gb-ed-note">{t("editorMergeNote")}</p>}

        <div className="gb-ed-foot">
          <button type="button" className="gb-btn" onClick={b.closeEditor}>{t("cancel")}</button>
          <button type="button" className="gb-btn primary" onClick={save}>{t("save")}</button>
        </div>
      </div>
    </>
  );
}

/** The kind picker of one row: sites (pinned first), absences, free. */
function KindList({ current, apprentice, onPick, onClose }: {
  current: SegmentWhat | null;
  apprentice: boolean;
  onPick: (what: SegmentWhat | null) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Board");
  const b = useBoard();
  const ref = useRef<HTMLUListElement>(null);
  const sites = b.projects
    .filter((p) => b.statusOf(p.id) !== "on_hold" || (current?.kind === "site" && current.projectId === p.id))
    .sort((x, y) => Number(b.pinned.has(y.id)) - Number(b.pinned.has(x.id)) || x.name.localeCompare(y.name));
  if (current?.kind === "site" && !sites.some((p) => p.id === current.projectId)) {
    const p = b.projectById.get(current.projectId);
    if (p) sites.unshift(p);
  }
  const absences: AbsenceKind[] = apprentice ? ["sick", "vacation", "school"] : ["sick", "vacation"];
  const isCurrent = (what: SegmentWhat | null) => sameOrFree(current, what);

  useEffect(() => {
    const list = ref.current;
    (list?.querySelector<HTMLElement>("[aria-selected='true']") ?? list?.querySelector<HTMLElement>("[role='option']"))?.focus();
    const onDown = (e: PointerEvent) => {
      if (!list?.contains(e.target as Node) && !(e.target as Element).closest?.(".gb-ed-pick")) onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const options = [...(ref.current?.querySelectorAll<HTMLElement>("[role='option']") ?? [])];
    const i = options.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      options[(i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      options[i]?.click();
    } else if (e.key === "Tab") {
      e.preventDefault();
      onClose();
    }
  };

  const option = (key: string, what: SegmentWhat | null, text: string, style: React.CSSProperties) => (
    <li key={key} role="option" tabIndex={-1} aria-selected={isCurrent(what)} onClick={() => onPick(what)}>
      <i className={`gb-ed-sw ${what ? "" : "free"}`} style={style} />
      <span>{text}</span>
    </li>
  );

  return (
    <ul ref={ref} className="gb-ed-list" role="listbox" aria-label={t("editorKind")} onKeyDown={onKeyDown}>
      <li className="gh" role="presentation">{t("editorKindSites")}</li>
      {sites.map((p) => option(p.id, siteWhat(p.id), p.name, siteStyle(p.id)))}
      <li className="gh" role="presentation">{t("absent")}</li>
      {absences.map((k) => option(k, absenceWhat(k), t(`absence_${k}`), whatStyle(absenceWhat(k))))}
      <li className="gh" role="presentation" />
      {option("free", null, t("free"), {})}
    </ul>
  );
}
