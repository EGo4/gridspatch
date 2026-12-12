// src/components/board/layout/Toolbar.tsx
//
// One toolbar row: week · Sites/People · search · density · view options.
// Less-used actions (filter, copy previous week, grouping) live in the view
// options menu instead of taking toolbar space.

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { getNextWeekParam, getPreviousWeekParam } from "~/lib/week";
import { saveThemePreference } from "~/server/actions/preferences";
import type { BoardWeek } from "~/types";
import { useBoard, type PeopleFilter } from "./boardApi";
import {
  AvailableIcon, CompactIcon, CountsIcon, MenuIcon, NextIcon, PrevIcon, RoomyIcon, SearchIcon, SlidersIcon,
} from "./parts";

/** Closes a toolbar dropdown on outside press or Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open, close]);
  return ref;
}

export function WeekNav({ selectedWeek, weeks }: { selectedWeek: BoardWeek; weeks: BoardWeek[] }) {
  const t = useTranslations("Board");
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <div className="gb-week" ref={ref}>
      <Link href={`/board?week=${getPreviousWeekParam(selectedWeek.startDateIso)}`} aria-label={t("previousWeek")} title={t("previousWeek")}>
        <PrevIcon />
      </Link>
      <button type="button" className="gb-wk" aria-expanded={open} aria-haspopup="listbox" onClick={() => setOpen((o) => !o)}>
        {selectedWeek.label}
      </button>
      <Link href={`/board?week=${getNextWeekParam(selectedWeek.startDateIso)}`} aria-label={t("nextWeek")} title={t("nextWeek")}>
        <NextIcon />
      </Link>
      {open && (
        <div className="gb-menu-pop left">
          <div className="gb-scroll">
            {weeks.map((w) => (
              <Link key={w.id} href={`/board?week=${w.param}`} aria-current={w.id === selectedWeek.id} onClick={() => setOpen(false)}>
                {w.label}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ThemeToggle() {
  const t = useTranslations("Board");
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    setTheme((document.documentElement.getAttribute("data-theme") ?? "dark") as "dark" | "light");
  }, []);
  const toggle = async () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    await saveThemePreference(next);
    startTransition(() => router.refresh());
  };
  return (
    <button type="button" className="gb-iconbtn" onClick={() => void toggle()} title={theme === "dark" ? t("switchToLight") : t("switchToDark")} aria-label={theme === "dark" ? t("switchToLight") : t("switchToDark")}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        {theme === "dark"
          ? <><circle cx="12" cy="12" r="4.5" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>
          : <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />}
      </svg>
    </button>
  );
}

type ToolbarProps = {
  selectedWeek: BoardWeek;
  weeks: BoardWeek[];
  canCopyPreviousWeek: boolean;
  onOpenNav: () => void;
  onTogglePool: () => void;
  onOpenPalette: () => void;
};

export function Toolbar({ selectedWeek, weeks, canCopyPreviousWeek, onOpenNav, onTogglePool, onOpenPalette }: ToolbarProps) {
  const t = useTranslations("Board");
  const b = useBoard();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useDismiss(menuOpen, () => setMenuOpen(false));
  const sites = b.view === "sites";

  return (
    <div className="gb-toolbar">
      <button type="button" className="gb-iconbtn gb-navbtn" onClick={onOpenNav} aria-label={t("openMenu")} title={t("openMenu")}>
        <MenuIcon />
      </button>
      {sites && (
        <button type="button" className="gb-btn gb-poolbtn" onClick={onTogglePool}>
          <AvailableIcon size={14} />{t("available")}
        </button>
      )}
      <WeekNav selectedWeek={selectedWeek} weeks={weeks} />
      <div className="gb-seg" role="group" aria-label={t("view")}>
        <button type="button" aria-pressed={sites} onClick={() => b.setView("sites")}>{t("viewSites")}</button>
        <button type="button" aria-pressed={!sites} onClick={() => b.setView("people")}>{t("viewPeople")}</button>
      </div>
      <div className="gb-spacer" />
      {b.filterLabel && (
        <span className="gb-filterchip">
          {b.filterLabel}
          <button type="button" onClick={b.ops.clearFilter} aria-label={t("clearFilter")} title={t("clearFilter")}>×</button>
        </span>
      )}
      <button type="button" className="gb-find" onClick={onOpenPalette}>
        <SearchIcon size={14} />
        <span>{t("search")}</span>
        <kbd>Ctrl K</kbd>
      </button>
      {sites ? (
        <div className="gb-seg icons" role="group" aria-label={t("density")}>
          {([["roomy", RoomyIcon, t("densityRoomy")], ["compact", CompactIcon, t("densityCompact")], ["counts", CountsIcon, t("densityCounts")]] as const).map(([key, Icon, label]) => (
            <button key={key} type="button" aria-pressed={b.density === key} onClick={() => b.setDensity(key)} title={label} aria-label={label}>
              <Icon />
            </button>
          ))}
        </div>
      ) : (
        <select className="gb-select" value={b.peopleFilter} onChange={(e) => b.setPeopleFilter(e.target.value as PeopleFilter)} aria-label={t("showPeople")}>
          <option value="all">{t("peopleAll")}</option>
          <option value="free">{t("peopleFree")}</option>
          <option value="absent">{t("peopleAbsent")}</option>
        </select>
      )}
      <div className="gb-menu" ref={menuRef}>
        <button
          type="button"
          className={`gb-iconbtn ${b.filterLabel ? "on" : ""}`}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}
          aria-label={t("viewOptions")}
          title={t("viewOptions")}
        >
          <SlidersIcon />
        </button>
        {menuOpen && (
          <div className="gb-menu-pop">
            {sites && (
              <>
                <label><input type="checkbox" checked={b.groupByManager} onChange={(e) => b.setGroupByManager(e.target.checked)} />{t("groupByManager")}</label>
                <label><input type="checkbox" checked={b.foldEmpty} onChange={(e) => b.setFoldEmpty(e.target.checked)} />{t("foldEmpty")}</label>
                <hr />
              </>
            )}
            <button type="button" onClick={() => { setMenuOpen(false); b.ops.openFilter(); }}>{t("filterEllipsis")}</button>
            {canCopyPreviousWeek && (
              <button type="button" onClick={() => { setMenuOpen(false); b.ops.openCopyWeek(); }}>{t("copyPrevWeek")}</button>
            )}
          </div>
        )}
      </div>
      <ThemeToggle />
    </div>
  );
}
