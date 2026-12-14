// src/components/board/layout/PeopleGrid.tsx
//
// People view: one row per person, one column per day — the same plan as the
// Sites view, pivoted. Each day is a small timeline of the person's parts
// (up to four: sites, absences, free gaps), each as wide as its share of the
// day. Clicking a part opens the matching menu; the name opens the
// whole-week absence menu.

import { useTranslations } from "next-intl";
import { DAYS, type DayName } from "~/lib/constants";
import { spanLength, type Segment, type Span } from "~/lib/daySegments";
import type { Employee } from "~/types";
import { useBoard, isApprentice, type BoardApi, type PeopleFilter } from "./boardApi";
import { DayHeader } from "./DayHeader";
import { Avatar, NoteBadge, siteStyle, whatStyle } from "./parts";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10));

export function keepPerson(b: BoardApi, employee: Employee, filter: PeopleFilter) {
  if (filter === "free") return DAYS.some((d) => b.gapsOf(employee.id, d).length > 0);
  if (filter === "absent") return DAYS.some((d) => b.dayOf(employee.id, d).some((s) => s.kind !== "site"));
  return true;
}

/** A person's day as parts in time order: every segment, plus every free gap (segment null). */
export type DayPartView = { span: Span; segment: Segment | null };
export function partsOf(b: BoardApi, employeeId: string, day: DayName): DayPartView[] {
  return [
    ...b.dayOf(employeeId, day).map((segment) => ({ span: { startMin: segment.startMin, endMin: segment.endMin }, segment })),
    ...b.gapsOf(employeeId, day).map((span) => ({ span, segment: null })),
  ].sort((x, y) => x.span.startMin - y.span.startMin);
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
  let minutes = 0;
  for (const d of DAYS) for (const s of b.dayOf(employee.id, d)) if (s.kind === "site") minutes += spanLength(s);
  const planned = minutes / b.dayLen;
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
      {DAYS.map((day) => (
        <div key={day} className={`gb-slot ${day === b.selectedDay ? "col-sel" : ""}`} role="gridcell">
          <DayStrip employee={employee} day={day} />
        </div>
      ))}
    </div>
  );
}

/** One person's day as a row of part buttons, each as wide as its share of the day. */
export function DayStrip({ employee, day }: { employee: Employee; day: DayName }) {
  const b = useBoard();
  const parts = partsOf(b, employee.id, day);
  return (
    <div className="gb-strip">
      {parts.map((p) => (
        <SlotButton key={p.span.startMin} employee={employee} day={day} span={p.span} value={p.segment} share={spanLength(p.span) / b.dayLen} />
      ))}
    </div>
  );
}

export function SlotButton({ employee, day, span, value, share = 1 }: {
  employee: Employee; day: DayName; span: Span; value: Segment | null; share?: number;
}) {
  const t = useTranslations("Board");
  const b = useBoard();
  const holiday = b.holidayOf(day) === "public_holiday";
  const whole = share >= 1;
  const time = whole ? "" : b.spanLabel(span);
  const notes = <NoteBadge count={b.noteCount(employee.id, day, span)} />;
  const style = { flexGrow: spanLength(span), flexBasis: 0 };
  const ref = { employeeId: employee.id, day, ...span };
  // Narrow parts keep only their colour; the name and time are in the tooltip.
  const narrow = share < 0.3;

  if (value === null) {
    return (
      <button
        type="button"
        className={`gb-schip free ${narrow ? "narrow" : ""}`}
        style={style}
        disabled={holiday}
        title={holiday ? t("publicHoliday") : [t("freePlan"), time].filter(Boolean).join(" · ")}
        aria-label={`${employee.name}, ${b.dayLong(day)}${time ? `, ${time}` : ""}: ${t("freePlan")}`}
        onClick={(e) => b.openPop({ kind: "free", ref }, e.currentTarget)}
      >
        <span>+</span>{notes}
      </button>
    );
  }
  if (value.kind !== "site") {
    const label = t(`absence_${value.kind}`);
    return (
      <button
        type="button"
        className={`gb-schip abs gb-abs-${value.kind} ${narrow ? "narrow" : ""}`}
        style={{ ...style, ...whatStyle(value) }}
        title={[label, time].filter(Boolean).join(" · ")}
        aria-label={`${employee.name}, ${b.dayLong(day)}${time ? `, ${time}` : ""}: ${label}`}
        onClick={(e) => b.openPop({ kind: "absent", ref, status: value.kind }, e.currentTarget)}
      >
        <span>{label}</span>{notes}
      </button>
    );
  }
  const site = b.projectById.get(value.projectId);
  return (
    <button
      type="button"
      className={`gb-schip site ${narrow ? "narrow" : ""}`}
      style={{ ...style, ...siteStyle(value.projectId) }}
      title={[site?.name, time].filter(Boolean).join(" · ")}
      aria-label={`${employee.name}, ${b.dayLong(day)}${time ? `, ${time}` : ""}: ${site?.name ?? "—"}`}
      onClick={(e) => b.openPop({ kind: "chip", ref: { ...ref, projectId: value.projectId } }, e.currentTarget)}
    >
      <span>{site?.name ?? "—"}</span>{notes}
    </button>
  );
}
