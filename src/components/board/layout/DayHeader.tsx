// src/components/board/layout/DayHeader.tsx
//
// The sticky day-header row cell: day name (picks the day shown in the
// Available panel), holiday badge, a menu for copy-day and holidays, and the
// day's head counts as separate pills plus a thin proportion bar.

import { useTranslations } from "next-intl";
import type { DayName } from "~/lib/constants";
import { useBoard } from "./boardApi";
import { DotsIcon } from "./parts";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const ABSENCES = ["sick", "vacation", "school"] as const;

export function DayHeader({ day }: { day: DayName }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const st = b.statsOf(day);
  const holiday = b.holidayOf(day);
  const isMenuOpen = b.pop?.kind === "day" && b.pop.day === day;
  const dragOther = Boolean(b.draggingDay && b.draggingDay !== day);

  return (
    <div
      className={`gb-hcell ${b.selectedDay === day ? "sel" : ""} ${holiday ? "holiday" : ""} ${dragOther ? "drag-other" : ""}`}
      role="columnheader"
    >
      <div className="gb-hrow">
        <button
          type="button"
          className="gb-dayname"
          onClick={() => b.setSelectedDay(day)}
          title={t("showAvailableOn", { day: b.dayLong(day) })}
        >
          <b>{b.dayShort(day)}</b>
          <span>{b.dayDate(day)}</span>
        </button>
        {holiday && (
          <span className={`gb-holiday ${holiday === "public_holiday" ? "public" : "company"}`}>
            {holiday === "public_holiday" ? t("publicHoliday") : t("companyHoliday")}
          </span>
        )}
        <button
          type="button"
          className="gb-daymenu"
          aria-expanded={isMenuOpen}
          aria-label={t("dayMenu", { day: b.dayLong(day) })}
          title={t("dayMenu", { day: b.dayLong(day) })}
          onClick={(e) => (isMenuOpen ? b.closePop() : b.openPop({ kind: "day", day }, e.currentTarget))}
        >
          <DotsIcon size={13} />
        </button>
      </div>
      <div
        className="gb-dstats"
        title={t("dayStatsTitle", { planned: fmt(st.planned), free: fmt(st.free), sick: fmt(st.sick), vacation: fmt(st.vacation), school: fmt(st.school) })}
      >
        <span className="gb-st free"><b>{fmt(st.free)}</b>{t("statFree")}</span>
        {ABSENCES.filter((k) => st[k] > 0).map((k) => (
          <span key={k} className={`gb-st gb-abs-${k}`}><b>{fmt(st[k])}</b>{t(`stat_${k}`)}</span>
        ))}
      </div>
      <div className="gb-dbar" aria-hidden="true">
        <i className="planned" style={{ flex: st.planned }} />
        <i className="free" style={{ flex: st.free }} />
        {ABSENCES.map((k) => <i key={k} className={k} style={{ flex: st[k] }} />)}
      </div>
    </div>
  );
}
