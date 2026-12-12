// src/components/board/layout/PhoneBoard.tsx
//
// The phone layout (< 640px). One fixed arrangement, no layout options:
//
//   header   menu · week · search
//   days     Mon–Fri, with each day's free count
//   body     the current tab for the selected day
//   tabs     Sites · People · Available
//
// No drag and drop: everything is tap → bottom sheet. Sites with people on
// the selected day come first; empty ones sit behind one "show" button.

import { useState } from "react";
import { useTranslations } from "next-intl";
import { DAYS } from "~/lib/constants";
import type { BoardWeek, Employee, Project } from "~/types";
import { afterLunchDroppableId, fullDayDroppableId, preLunchDroppableId } from "../boardIds";
import { useBoard, type BoardApi } from "./boardApi";
import { WeekNav } from "./Toolbar";
import { absentEntries, freeEntries } from "./AvailablePanel";
import { AvailableIcon, Avatar, MenuIcon, NoteBadge, PeopleIcon, PlusIcon, SearchIcon, SitesIcon } from "./parts";

export type PhoneTab = "sites" | "people" | "available";
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

type PhoneBoardProps = {
  selectedWeek: BoardWeek;
  weeks: BoardWeek[];
  tab: PhoneTab;
  setTab: (tab: PhoneTab) => void;
  onOpenNav: () => void;
  onOpenPalette: () => void;
};

export function PhoneBoard({ selectedWeek, weeks, tab, setTab, onOpenNav, onOpenPalette }: PhoneBoardProps) {
  const t = useTranslations("Board");
  const b = useBoard();
  const day = b.selectedDay;
  const holiday = b.holidayOf(day);

  return (
    <div className="gb-phone">
      <div className="gb-ph-head">
        <button type="button" className="gb-iconbtn" onClick={onOpenNav} aria-label={t("openMenu")}><MenuIcon /></button>
        <WeekNav selectedWeek={selectedWeek} weeks={weeks} />
        <button type="button" className="gb-iconbtn" onClick={onOpenPalette} aria-label={t("search")}><SearchIcon size={15} /></button>
      </div>
      <div className="gb-ph-days" role="group" aria-label={t("day")}>
        {DAYS.map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={d === day}
            className={b.holidayOf(d) === "public_holiday" ? "holiday" : ""}
            onClick={() => b.setSelectedDay(d)}
            aria-label={b.dayLong(d)}
          >
            <b>{b.dayShort(d)}</b>
            <span>{b.dayDate(d)}</span>
            <em>{t("freeShort", { count: fmt(b.statsOf(d).free) })}</em>
          </button>
        ))}
      </div>
      <div className="gb-ph-body">
        {holiday && (
          <div className="gb-ph-banner">
            {holiday === "public_holiday" ? t("publicHoliday") : t("companyHoliday")}
          </div>
        )}
        {tab === "sites" && <PhoneSites />}
        {tab === "people" && <PhonePeople />}
        {tab === "available" && <PhoneAvailable />}
      </div>
      <nav className="gb-ph-tabs" aria-label={t("view")}>
        <button type="button" aria-pressed={tab === "sites"} onClick={() => setTab("sites")}><SitesIcon />{t("viewSites")}</button>
        <button type="button" aria-pressed={tab === "people"} onClick={() => setTab("people")}><PeopleIcon />{t("viewPeople")}</button>
        <button type="button" aria-pressed={tab === "available"} onClick={() => setTab("available")}>
          <AvailableIcon />
          <span>{t("available")} <span className="badge">{fmt(b.statsOf(day).free)}</span></span>
        </button>
      </nav>
    </div>
  );
}

const entriesOf = (b: BoardApi, projectId: string, day: (typeof DAYS)[number]) => [
  ...(b.state[fullDayDroppableId(projectId, day)] ?? []).map((e) => ({ employee: e.employee, part: "full_day" as const })),
  ...(b.state[preLunchDroppableId(projectId, day)] ?? []).map((e) => ({ employee: e.employee, part: "pre_lunch" as const })),
  ...(b.state[afterLunchDroppableId(projectId, day)] ?? []).map((e) => ({ employee: e.employee, part: "after_lunch" as const })),
];

function PhoneSites() {
  const t = useTranslations("Board");
  const b = useBoard();
  const [showEmpty, setShowEmpty] = useState(false);
  const day = b.selectedDay;
  const sorted = [...b.projects].sort((x, y) => Number(b.pinned.has(y.id)) - Number(b.pinned.has(x.id)) || x.name.localeCompare(y.name));
  const withPeople = sorted.filter((p) => entriesOf(b, p.id, day).length > 0 || b.pinned.has(p.id));
  const empty = sorted.filter((p) => !withPeople.includes(p) && b.statusOf(p.id) !== "on_hold");

  return (
    <>
      {withPeople.map((p) => <PhoneSiteCard key={p.id} site={p} />)}
      {withPeople.length === 0 && <div className="gb-empty">{t("nobodyPlannedToday")}</div>}
      {empty.length > 0 && (
        showEmpty
          ? empty.map((p) => <PhoneSiteCard key={p.id} site={p} />)
          : <button type="button" className="gb-ph-more" onClick={() => setShowEmpty(true)}>{t("showEmptySites", { count: empty.length })}</button>
      )}
    </>
  );
}

function PhoneSiteCard({ site }: { site: Project }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const day = b.selectedDay;
  const status = b.statusOf(site.id);
  const readOnly = status === "on_hold";
  const blocked = readOnly || b.holidayOf(day) === "public_holiday";
  const entries = entriesOf(b, site.id, day);
  return (
    <div className={`gb-ph-card ${readOnly ? "dim" : ""}`} data-row={site.id}>
      <div className="gb-ph-card-head">
        <button type="button" className="gb-sname" onClick={(e) => b.openPop({ kind: "site", projectId: site.id }, e.currentTarget)}>
          <span className={`gb-sdot ${status}`} />
          <span className="nm">{site.name}</span>
        </button>
        <span className="n">{entries.length || ""}</span>
      </div>
      {readOnly && entries.length > 0 && <div className="gb-smeta"><span className="warn">{t("onHoldStillAssigned")}</span></div>}
      <div className="gb-ph-chips">
        {entries.map((e) => (
          <button
            key={`${e.employee.id}-${e.part}`}
            type="button"
            className={`gb-chip ${e.part === "pre_lunch" ? "am" : e.part === "after_lunch" ? "pm" : ""}`}
            onClick={(ev) => b.openPop({ kind: "chip", ref: { employeeId: e.employee.id, day, part: e.part, projectId: site.id }, mode: "move" }, ev.currentTarget)}
          >
            <Avatar employee={e.employee} />
            {e.part !== "full_day" && <span className="pt">{e.part === "pre_lunch" ? t("am") : t("pm")}</span>}
            <span className="cn">{e.employee.name}</span>
            <NoteBadge count={b.noteCount(e.employee.id, day, e.part)} />
          </button>
        ))}
        {!blocked && (
          <button type="button" className="gb-ph-add" onClick={(ev) => b.openPop({ kind: "addPerson", projectId: site.id, day }, ev.currentTarget)} aria-label={t("addPersonTo", { site: site.name })}>
            <PlusIcon />
          </button>
        )}
      </div>
    </div>
  );
}

/** What a person does on a day, as one or two short lines. */
export function dayLines(b: BoardApi, employee: Employee, day: (typeof DAYS)[number], t: ReturnType<typeof useTranslations>) {
  const v = b.viewOf(employee.id, day);
  const label = (x: typeof v.full) =>
    x === null ? null : x.kind === "site" ? (b.projectById.get(x.projectId)?.name ?? "—") : t(`absence_${x.status}`);
  if (v.full) return [{ text: label(v.full)!, free: false }];
  if (!v.am && !v.pm) return [{ text: t("free"), free: true }];
  return [
    { text: `${t("am")} · ${label(v.am) ?? t("free")}`, free: !v.am },
    { text: `${t("pm")} · ${label(v.pm) ?? t("free")}`, free: !v.pm },
  ];
}

function PhonePeople() {
  const t = useTranslations("Board");
  const b = useBoard();
  const day = b.selectedDay;
  const people = [...b.employees].sort((x, y) => x.name.localeCompare(y.name));
  return (
    <>
      {people.map((e) => (
        <button key={e.id} type="button" className="gb-ph-row" data-row={e.id} onClick={(ev) => b.openPop({ kind: "personDay", employeeId: e.id, day }, ev.currentTarget)}>
          <Avatar employee={e} />
          <span className="gb-pn"><b>{e.name}</b></span>
          <NoteBadge count={b.noteCount(e.id, day, "full_day")} />
          <span className="what">
            {dayLines(b, e, day, t).map((l, i) => <span key={i} className={l.free ? "free" : ""}>{l.text}</span>)}
          </span>
        </button>
      ))}
    </>
  );
}

function PhoneAvailable() {
  const t = useTranslations("Board");
  const b = useBoard();
  const day = b.selectedDay;
  const free = freeEntries(b, day);
  const absent = absentEntries(b, day);
  return (
    <>
      <div className="gb-sec"><span>{t("free")}</span><span>{free.length}</span></div>
      {free.map((e) => (
        <button key={`${e.employee.id}-${e.part}`} type="button" className="gb-ph-row" onClick={(ev) => b.openPop({ kind: "free", employeeId: e.employee.id, day, part: e.part }, ev.currentTarget)}>
          <Avatar employee={e.employee} />
          <span className="gb-pn">
            <b>{e.employee.name}</b>
            {e.part === "pre_lunch" && <small className="am">{t("freeAm")}</small>}
            {e.part === "after_lunch" && <small className="pm">{t("freePm")}</small>}
          </span>
          <NoteBadge count={b.noteCount(e.employee.id, day, e.part)} />
        </button>
      ))}
      {free.length === 0 && <div className="gb-empty">{t("nobodyFree")}</div>}
      {absent.length > 0 && <div className="gb-sec"><span>{t("absent")}</span><span>{absent.length}</span></div>}
      {absent.map((e) => (
        <button key={`${e.employee.id}-${e.part}`} type="button" className="gb-ph-row" onClick={(ev) => b.openPop({ kind: "absent", employeeId: e.employee.id, day, part: e.part, status: e.status }, ev.currentTarget)}>
          <Avatar employee={e.employee} />
          <span className="gb-pn">
            <b>{e.employee.name}</b>
            {e.part !== "full_day" && <small className={e.part === "pre_lunch" ? "am" : "pm"}>{e.part === "pre_lunch" ? t("am") : t("pm")}</small>}
          </span>
          <span className={`gb-absbadge gb-abs-${e.status}`}>{t(`absence_${e.status}`)}</span>
        </button>
      ))}
    </>
  );
}
