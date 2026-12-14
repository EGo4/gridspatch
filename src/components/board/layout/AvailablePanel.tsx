// src/components/board/layout/AvailablePanel.tsx
//
// The docked "Available" panel (a drawer below 1024px): who is free on the
// selected day, and who is absent. Free people can be dragged onto a site
// cell of that day, or clicked to select several and then placed with one
// click on a cell. Dropping a chip here sends it back to the pool.
//
// Someone free for only part of the day shows up with that free time; every
// free gap of their day is its own card (draggable on its own).

import { useState } from "react";
import { Draggable, Droppable } from "@hello-pangea/dnd";
import { useTranslations } from "next-intl";
import { DAYS, type DayName } from "~/lib/constants";
import type { Employee } from "~/types";
import { spanLength, type Span } from "~/lib/daySegments";
import { getDraggableId, poolDroppableId } from "../boardIds";
import { AssignSiteIcon, GraduationCapIcon, PalmTreeIcon, SyringeIcon } from "~/components/icons";
import { isApprentice, normalize, useBoard, type BoardApi } from "./boardApi";
import { Avatar, MiniTimeline, NoteBadge, SearchIcon } from "./parts";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10));

/** One-click absences on a free person's card (the same icons the old cards had). */
const QUICK_ABSENCES = [
  ["sick", SyringeIcon],
  ["vacation", PalmTreeIcon],
  ["school", GraduationCapIcon],
] as const;

export type FreeEntry = { employee: Employee; span: Span; whole: boolean };

/** Free time on a day, one entry per free gap: whole free days first, then by name. */
export function freeEntries(b: BoardApi, day: DayName): FreeEntry[] {
  const list: FreeEntry[] = [];
  for (const employee of b.employees) {
    for (const span of b.gapsOf(employee.id, day)) {
      list.push({ employee, span, whole: span.startMin === 0 && span.endMin >= b.dayLen });
    }
  }
  return list.sort((x, y) => Number(y.whole) - Number(x.whole) || x.employee.name.localeCompare(y.employee.name) || x.span.startMin - y.span.startMin);
}

/** Every absence on a day, with its span and status. */
export function absentEntries(b: BoardApi, day: DayName) {
  const list: Array<{ employee: Employee; span: Span; whole: boolean; status: "sick" | "vacation" | "school" }> = [];
  for (const employee of b.employees) {
    for (const s of b.dayOf(employee.id, day)) {
      if (s.kind !== "site") list.push({ employee, span: s, whole: s.startMin === 0 && s.endMin >= b.dayLen, status: s.kind });
    }
  }
  return list.sort((x, y) => x.employee.name.localeCompare(y.employee.name) || x.span.startMin - y.span.startMin);
}

/** "frei 07:00–11:00 · 4 h" / "free 4 h" under a partly free person's name. */
export function freeLabel(b: BoardApi, span: Span, t: ReturnType<typeof useTranslations>) {
  return b.workdayStart === null
    ? t("freeFor", { duration: b.duration(spanLength(span)) })
    : t("freeSpan", { span: b.spanLabel(span), duration: b.duration(spanLength(span)) });
}

export function WeekStrip({ employeeId, current }: { employeeId: string; current: DayName }) {
  const b = useBoard();
  return (
    <span className="gb-wstrip" aria-hidden="true">
      {DAYS.map((d) => {
        const segs = b.dayOf(employeeId, d);
        let cls = "";
        if (segs.length === 0) cls = "free";
        else if (segs.some((s) => s.kind !== "site")) cls = "off";
        else if (b.gapsOf(employeeId, d).length > 0) cls = "half";
        return <i key={d} className={`${cls} ${d === current ? "cur" : ""}`} />;
      })}
    </span>
  );
}

export function AvailablePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const [query, setQuery] = useState("");
  const day = b.selectedDay;
  const holiday = b.holidayOf(day) === "public_holiday";
  const q = normalize(query.trim());
  const match = (e: Employee) => !q || normalize(e.name).includes(q);
  const free = freeEntries(b, day).filter((e) => match(e.employee));
  const absent = absentEntries(b, day).filter((e) => match(e.employee));
  const freeCount = (d: DayName) => b.statsOf(d).free;

  return (
    <aside className={`gb-pool ${open ? "open" : ""}`} aria-label={t("available")}>
      <div className="gb-pool-head">
        <div className="gb-pool-title">
          <h2>{t("available")}</h2>
          <span>{t("freeOnDay", { count: fmt(freeCount(day)), day: b.dayShort(day) })}</span>
          {open && <button type="button" className="gb-iconbtn gb-poolbtn" onClick={onClose} aria-label={t("close")}>×</button>}
        </div>
        <div className="gb-daytabs" role="group" aria-label={t("day")}>
          {DAYS.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={d === day}
              className={b.holidayOf(d) === "public_holiday" ? "holiday" : ""}
              onClick={() => b.setSelectedDay(d)}
              title={b.dayLong(d)}
            >
              <b>{b.dayShort(d)}</b>
              <span>{fmt(freeCount(d))}</span>
            </button>
          ))}
        </div>
        <label className="gb-search">
          <SearchIcon />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("filterPeople")} aria-label={t("filterPeople")} autoComplete="off" />
        </label>
      </div>
      <Droppable droppableId={poolDroppableId(day)} type={day} isDropDisabled={holiday}>
        {(provided, snapshot) => (
          <div ref={provided.innerRef} {...provided.droppableProps} className={`gb-pool-list ${snapshot.isDraggingOver ? "over" : ""}`}>
            {holiday && <div className="gb-empty">{t("publicHoliday")}</div>}
            {!holiday && free.length > 0 && <div className="gb-sec"><span>{t("free")}</span><span>{free.length}</span></div>}
            {!holiday && free.map((entry, index) => {
              const selected = b.selection.has(entry.employee.id);
              const ref = { employeeId: entry.employee.id, day, ...entry.span };
              return (
                <Draggable key={`${entry.employee.id}-${entry.span.startMin}`} draggableId={getDraggableId(entry.employee.id, day, entry.span.startMin)} index={index} disableInteractiveElementBlocking>
                  {(drag, dragSnapshot) => (
                    <div
                      ref={drag.innerRef}
                      {...drag.draggableProps}
                      {...drag.dragHandleProps}
                      className={`gb-pitem ${entry.whole ? "" : "part"} ${dragSnapshot.isDragging ? "dragging" : ""}`}
                      role="option"
                      aria-selected={selected}
                      title={t("selectToPlace")}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest(".gb-more")) return;
                        b.toggleSelect(entry.employee.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") { e.preventDefault(); b.toggleSelect(entry.employee.id); }
                      }}
                    >
                      <Avatar employee={entry.employee} />
                      <span className="gb-pn">
                        <b>{entry.employee.name}</b>
                        {!entry.whole && <small className="part">{freeLabel(b, entry.span, t)}</small>}
                      </span>
                      <NoteBadge count={b.noteCount(entry.employee.id, day, entry.span)} />
                      <WeekStrip employeeId={entry.employee.id} current={day} />
                      <span className="gb-qa">
                        <button
                          type="button"
                          className="gb-more plan"
                          title={t("planPerson", { name: entry.employee.name })}
                          aria-label={t("planPerson", { name: entry.employee.name })}
                          onClick={(e) => b.openPop({ kind: "free", ref }, e.currentTarget)}
                        >
                          <AssignSiteIcon size={14} />
                        </button>
                        {QUICK_ABSENCES.filter(([status]) => status !== "school" || isApprentice(entry.employee)).map(([status, Icon]) => (
                          <button
                            key={status}
                            type="button"
                            className={`gb-more ${status}`}
                            title={t(`absence_${status}`)}
                            aria-label={`${entry.employee.name}: ${t(`absence_${status}`)}`}
                            onClick={() => b.ops.markAbsent(ref, status)}
                          >
                            <Icon size={14} />
                          </button>
                        ))}
                      </span>
                      {!entry.whole && <MiniTimeline segments={b.dayOf(entry.employee.id, day)} dayLen={b.dayLen} gap={entry.span} />}
                    </div>
                  )}
                </Draggable>
              );
            })}
            {provided.placeholder}
            {!holiday && free.length === 0 && <div className="gb-empty">{q ? t("noMatch") : t("nobodyFree")}</div>}
            {absent.length > 0 && <div className="gb-sec"><span>{t("absent")}</span><span>{absent.length}</span></div>}
            {absent.map((entry) => (
              <button
                key={`${entry.employee.id}-${entry.span.startMin}`}
                type="button"
                className="gb-pitem"
                onClick={(e) => b.openPop({ kind: "absent", ref: { employeeId: entry.employee.id, day, ...entry.span }, status: entry.status }, e.currentTarget)}
              >
                <Avatar employee={entry.employee} />
                <span className="gb-pn">
                  <b>{entry.employee.name}</b>
                  {!entry.whole && <small className="part">{b.spanLabel(entry.span)}</small>}
                </span>
                <NoteBadge count={b.noteCount(entry.employee.id, day, entry.span)} />
                <span className={`gb-absbadge gb-abs-${entry.status}`}>{t(`absence_${entry.status}`)}</span>
              </button>
            ))}
          </div>
        )}
      </Droppable>
      <div className="gb-pool-foot">{t("poolHint")}</div>
    </aside>
  );
}
