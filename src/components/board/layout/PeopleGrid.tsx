// src/components/board/layout/PeopleGrid.tsx
//
// People view: one row per person, one column per day — the same plan as the
// Sites view, pivoted. Each day shows one slot for a full day, or AM and PM
// slots when the day is split. Clicking a slot opens the matching menu; the
// name opens the whole-week absence menu.

import { useTranslations } from "next-intl";
import { DAYS, type DayName } from "~/lib/constants";
import type { DayPart, Employee } from "~/types";
import type { Placement } from "../boardModel";
import { useBoard, isApprentice, type BoardApi, type PeopleFilter } from "./boardApi";
import { DayHeader } from "./DayHeader";
import { Avatar, NoteBadge } from "./parts";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function keepPerson(b: BoardApi, employee: Employee, filter: PeopleFilter) {
  if (filter === "free") return DAYS.some((d) => { const s = b.slots[employee.id]?.[d]; return s && (s.am === null || s.pm === null); });
  if (filter === "absent") return DAYS.some((d) => { const s = b.slots[employee.id]?.[d]; return s && (s.am?.kind === "absent" || s.pm?.kind === "absent"); });
  return true;
}

export function PeopleGrid() {
  const t = useTranslations("Board");
  const b = useBoard();
  const byName = (x: Employee, y: Employee) => x.name.localeCompare(y.name);
  const keep = (e: Employee) => keepPerson(b, e, b.peopleFilter);
  const groups = [
    { key: "staff", title: t("groupStaff"), people: b.employees.filter((e) => !isApprentice(e) && keep(e)).sort(byName) },
    { key: "apprentices", title: t("groupApprentices"), people: b.employees.filter((e) => isApprentice(e) && keep(e)).sort(byName) },
  ];

  return (
    <div className={`gb-grid ${b.density === "roomy" ? "roomy" : ""}`} role="grid" aria-label={t("peopleGridLabel")}>
      <div className="gb-hcell corner" role="columnheader">{t("viewPeople")}</div>
      {DAYS.map((day) => <DayHeader key={day} day={day} />)}
      {groups.filter((g) => g.people.length).map((g) => (
        <PeopleGroup key={g.key} title={g.title} people={g.people} />
      ))}
      {groups.every((g) => !g.people.length) && (
        <div className="gb-grp"><div className="gb-grp-in"><span className="peek">{t("noPeople")}</span></div></div>
      )}
    </div>
  );
}

function PeopleGroup({ title, people }: { title: string; people: Employee[] }) {
  return (
    <>
      <div className="gb-grp" role="row">
        <div className="gb-grp-in"><h3>{title}</h3><span className="count">{people.length}</span></div>
      </div>
      {people.map((p) => <PersonRow key={p.id} employee={p} />)}
    </>
  );
}

function PersonRow({ employee }: { employee: Employee }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const menuOpen = b.pop?.kind === "person" && b.pop.employeeId === employee.id;
  let planned = 0;
  for (const d of DAYS) {
    const s = b.slots[employee.id]?.[d];
    if (s?.am?.kind === "site") planned += 0.5;
    if (s?.pm?.kind === "site") planned += 0.5;
  }
  return (
    <div className="gb-row" data-row={employee.id} role="row">
      <div className="gb-pcell">
        <button
          type="button"
          className="gb-pbtn"
          aria-expanded={menuOpen}
          title={t("personMenuTitle")}
          onClick={(e) => (menuOpen ? b.closePop() : b.openPop({ kind: "person", employeeId: employee.id }, e.currentTarget))}
        >
          <Avatar employee={employee} />
          <span className="gb-pinfo">
            <b>{employee.name}</b>
            <small title={t("daysPlannedTitle")}>{t("daysPlanned", { days: fmt(planned) })}</small>
          </span>
        </button>
      </div>
      {DAYS.map((day) => {
        const view = b.viewOf(employee.id, day);
        return (
          <div key={day} className={`gb-slot ${day === b.selectedDay ? "col-sel" : ""}`} role="gridcell">
            {view.full || (!view.am && !view.pm)
              ? <SlotButton employee={employee} day={day} part="full_day" value={view.full} />
              : <>
                  <div className="gb-half"><span className="hl am">{t("am")}</span><SlotButton employee={employee} day={day} part="pre_lunch" value={view.am} /></div>
                  <div className="gb-half"><span className="hl pm">{t("pm")}</span><SlotButton employee={employee} day={day} part="after_lunch" value={view.pm} /></div>
                </>}
          </div>
        );
      })}
    </div>
  );
}

export function SlotButton({ employee, day, part, value }: { employee: Employee; day: DayName; part: DayPart; value: Placement | null }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const holiday = b.holidayOf(day) === "public_holiday";
  const notes = <NoteBadge count={b.noteCount(employee.id, day, part)} />;

  if (value === null) {
    return (
      <button
        type="button"
        className="gb-schip free"
        disabled={holiday}
        title={holiday ? t("publicHoliday") : t("freePlan")}
        aria-label={`${employee.name}, ${b.dayLong(day)}: ${t("freePlan")}`}
        onClick={(e) => b.openPop({ kind: "free", employeeId: employee.id, day, part }, e.currentTarget)}
      >
        <span>+</span>{notes}
      </button>
    );
  }
  if (value.kind === "absent") {
    return (
      <button
        type="button"
        className={`gb-schip abs gb-abs-${value.status}`}
        onClick={(e) => b.openPop({ kind: "absent", employeeId: employee.id, day, part, status: value.status }, e.currentTarget)}
      >
        <span>{t(`absence_${value.status}`)}</span>{notes}
      </button>
    );
  }
  const site = b.projectById.get(value.projectId);
  return (
    <button
      type="button"
      className="gb-schip"
      title={site?.name}
      onClick={(e) => b.openPop({ kind: "chip", ref: { employeeId: employee.id, day, part, projectId: value.projectId }, mode: "move" }, e.currentTarget)}
    >
      <span>{site?.name ?? "—"}</span>{notes}
    </button>
  );
}
