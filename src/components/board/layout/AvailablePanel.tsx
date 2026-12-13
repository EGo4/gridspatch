// src/components/board/layout/AvailablePanel.tsx
//
// The docked "Available" panel (a drawer below 1024px): who is free on the
// selected day, and who is absent. Free people can be dragged onto a site
// cell of that day, or clicked to select several and then placed with one
// click on a cell. Dropping a chip here sends it back to the pool.

import { useState } from "react";
import { Draggable, Droppable } from "@hello-pangea/dnd";
import { useTranslations } from "next-intl";
import { DAYS, type DayName } from "~/lib/constants";
import type { DayPart, Employee } from "~/types";
import { getDraggableId, poolFullDayId, poolHalfDayId } from "../boardIds";
import { AssignSiteIcon, GraduationCapIcon, PalmTreeIcon, SyringeIcon } from "~/components/icons";
import { isApprentice, normalize, useBoard, type BoardApi } from "./boardApi";
import { Avatar, NoteBadge, SearchIcon } from "./parts";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** One-click absences on a free person's card (the same icons the old cards had). */
const QUICK_ABSENCES = [
  ["sick", SyringeIcon],
  ["vacation", PalmTreeIcon],
  ["school", GraduationCapIcon],
] as const;

export type FreeEntry = { employee: Employee; part: DayPart };

/** Free people on a day: whole-day pool cards first, then half-day ones. */
export function freeEntries(b: BoardApi, day: DayName): FreeEntry[] {
  return [
    ...(b.state[poolFullDayId(day)] ?? []).map((e) => ({ employee: e.employee, part: "full_day" as const })),
    ...(b.state[poolHalfDayId(day)] ?? []).map((e) => ({ employee: e.employee, part: e.dayPart })),
  ].sort((x, y) => x.employee.name.localeCompare(y.employee.name));
}

/** People with any absence on a day, with the stored part and status. */
export function absentEntries(b: BoardApi, day: DayName) {
  const list: Array<{ employee: Employee; part: DayPart; status: "sick" | "vacation" | "school" }> = [];
  for (const employee of b.employees) {
    const v = b.viewOf(employee.id, day);
    for (const [part, value] of [["full_day", v.full], ["pre_lunch", v.am], ["after_lunch", v.pm]] as const) {
      if (value?.kind === "absent") list.push({ employee, part, status: value.status });
    }
  }
  return list.sort((x, y) => x.employee.name.localeCompare(y.employee.name));
}

export function WeekStrip({ employeeId, current }: { employeeId: string; current: DayName }) {
  const b = useBoard();
  return (
    <span className="gb-wstrip" aria-hidden="true">
      {DAYS.map((d) => {
        const s = b.slots[employeeId]?.[d];
        let cls = "";
        if (!s || (s.am === null && s.pm === null)) cls = "free";
        else if (s.am?.kind === "absent" || s.pm?.kind === "absent") cls = "off";
        else if (s.am === null || s.pm === null) cls = "half";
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
      <Droppable droppableId={poolFullDayId(day)} type={day} isDropDisabled={holiday}>
        {(provided, snapshot) => (
          <div ref={provided.innerRef} {...provided.droppableProps} className={`gb-pool-list ${snapshot.isDraggingOver ? "over" : ""}`}>
            {holiday && <div className="gb-empty">{t("publicHoliday")}</div>}
            {!holiday && free.length > 0 && <div className="gb-sec"><span>{t("free")}</span><span>{free.length}</span></div>}
            {!holiday && free.map((entry, index) => {
              const selected = b.selection.has(entry.employee.id);
              return (
                <Draggable key={`${entry.employee.id}-${entry.part}`} draggableId={getDraggableId(entry.employee.id, day, entry.part)} index={index} disableInteractiveElementBlocking>
                  {(drag, dragSnapshot) => (
                    <div
                      ref={drag.innerRef}
                      {...drag.draggableProps}
                      {...drag.dragHandleProps}
                      className={`gb-pitem ${dragSnapshot.isDragging ? "dragging" : ""}`}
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
                        {entry.part === "pre_lunch" && <small className="am">{t("freeAm")}</small>}
                        {entry.part === "after_lunch" && <small className="pm">{t("freePm")}</small>}
                      </span>
                      <NoteBadge count={b.noteCount(entry.employee.id, day, entry.part)} />
                      <WeekStrip employeeId={entry.employee.id} current={day} />
                      <span className="gb-qa">
                        <button
                          type="button"
                          className="gb-more plan"
                          title={t("planPerson", { name: entry.employee.name })}
                          aria-label={t("planPerson", { name: entry.employee.name })}
                          onClick={(e) => b.openPop({ kind: "free", employeeId: entry.employee.id, day, part: entry.part }, e.currentTarget)}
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
                            onClick={() => b.ops.markAbsent(entry.employee.id, day, entry.part, status)}
                          >
                            <Icon size={14} />
                          </button>
                        ))}
                      </span>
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
                key={`${entry.employee.id}-${entry.part}`}
                type="button"
                className="gb-pitem"
                onClick={(e) => b.openPop({ kind: "absent", employeeId: entry.employee.id, day, part: entry.part, status: entry.status }, e.currentTarget)}
              >
                <Avatar employee={entry.employee} />
                <span className="gb-pn">
                  <b>{entry.employee.name}</b>
                  {entry.part !== "full_day" && <small className={entry.part === "pre_lunch" ? "am" : "pm"}>{entry.part === "pre_lunch" ? t("am") : t("pm")}</small>}
                </span>
                <NoteBadge count={b.noteCount(entry.employee.id, day, entry.part)} />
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
