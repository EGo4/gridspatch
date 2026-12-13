// src/components/board/layout/BoardPopover.tsx
//
// The one floating menu the board uses for every click target: a chip, a
// free or absent slot, a person (whole-week absence), a site (status), a day
// header (copy, holidays) and the notes view. Actions sit at the top, the
// site search below them. On phones it renders as a bottom sheet.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { DAYS, type DayName } from "~/lib/constants";
import { ALLOWED_TRANSITIONS, getSuperStatus, type DayPart } from "~/types";
import { listComments, addComment, deleteComment, type EmployeeDayCommentDto } from "~/server/actions/comments";
import { fullDayDroppableId, preLunchDroppableId, afterLunchDroppableId } from "../boardIds";
import { normalize, useBoard, isApprentice, type BoardApi, type PopState } from "./boardApi";
import { Avatar, NoteIcon, SearchIcon } from "./parts";
import { freeEntries } from "./AvailablePanel";
import { SlotButton } from "./PeopleGrid";

export function BoardPopover() {
  const b = useBoard();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: "hidden" });
  const pop = b.pop;

  // Close on Escape, and on a press anywhere outside the menu (a press on the
  // toggle that opened it is left to that toggle).
  useEffect(() => {
    if (!pop) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target || ref.current?.contains(target) || target.closest("[aria-expanded='true']")) return;
      b.closePop();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") b.closePop(); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [pop, b]);

  useLayoutEffect(() => {
    if (!pop || b.isPhone) return;
    const r = b.popAnchor;
    const vw = window.innerWidth, vh = window.innerHeight;
    const width = Math.min(304, vw - 24);
    if (!r) { setPos({ left: (vw - width) / 2, top: vh * 0.15, width, maxHeight: vh * 0.7 }); return; }
    const below = vh - r.bottom - 12, above = r.top - 12;
    const openBelow = below >= 300 || below >= above;
    const maxHeight = Math.max(180, Math.min(460, (openBelow ? below : above) - 6));
    const left = Math.max(12, Math.min(r.left, vw - width - 12));
    setPos(openBelow ? { left, top: r.bottom + 6, width, maxHeight } : { left, bottom: vh - r.top + 6, width, maxHeight });
  }, [pop, b.popAnchor, b.isPhone]);

  if (!pop) return null;
  return (
    <>
      {b.isPhone && <div className="gb-sheet-scrim" onClick={b.closePop} />}
      <div ref={ref} className={`gb-pop ${b.isPhone ? "sheet" : ""}`} style={b.isPhone ? undefined : pos} role="dialog">
        <PopContent pop={pop} />
      </div>
    </>
  );
}

function PopContent({ pop }: { pop: PopState }) {
  switch (pop.kind) {
    case "chip": return <ChipMenu pop={pop} />;
    case "free": return <FreeMenu pop={pop} />;
    case "absent": return <AbsentMenu pop={pop} />;
    case "person": return <PersonMenu employeeId={pop.employeeId} />;
    case "site": return <SiteMenu projectId={pop.projectId} />;
    case "day": return <DayMenu day={pop.day} />;
    case "notes": return <NotesView pop={pop} />;
    case "addPerson": return <AddPersonMenu projectId={pop.projectId} day={pop.day} />;
    case "personDay": return <PersonDayMenu employeeId={pop.employeeId} day={pop.day} />;
  }
}

function NotesButton({ employeeId, day, part, back }: { employeeId: string; day: DayName; part: DayPart; back: PopState }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const n = b.noteCount(employeeId, day, part);
  return (
    <button type="button" className="gb-btn" onClick={() => b.openPop({ kind: "notes", employeeId, day, part, back }, b.popAnchor)}>
      <NoteIcon size={11} />{t("notes")}{n ? ` · ${n}` : ""}
    </button>
  );
}

function AbsenceButtons({ employeeId, onPick }: { employeeId: string; onPick: (status: "sick" | "vacation" | "school") => void }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const employee = b.employeeById.get(employeeId);
  return (
    <>
      <button type="button" className="gb-btn sick" onClick={() => onPick("sick")}>{t("absence_sick")}</button>
      <button type="button" className="gb-btn vacation" onClick={() => onPick("vacation")}>{t("absence_vacation")}</button>
      {employee && isApprentice(employee) && (
        <button type="button" className="gb-btn school" onClick={() => onPick("school")}>{t("absence_school")}</button>
      )}
    </>
  );
}

const cellCount = (b: BoardApi, projectId: string, day: DayName) =>
  (b.state[fullDayDroppableId(projectId, day)]?.length ?? 0) +
  (b.state[preLunchDroppableId(projectId, day)]?.length ?? 0) +
  (b.state[afterLunchDroppableId(projectId, day)]?.length ?? 0);

function SitePicker({ day, exclude, label, placeholder, onPick }: {
  day: DayName; exclude: string | null; label: string; placeholder: string; onPick: (projectId: string) => void;
}) {
  const t = useTranslations("Board");
  const b = useBoard();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const options = useMemo(() => {
    const q = normalize(query.trim());
    return b.projects
      .filter((p) => p.id !== exclude && b.statusOf(p.id) !== "on_hold")
      .filter((p) => !q || normalize(p.name).includes(q) || normalize(p.constructionManagerName ?? "").includes(q))
      .map((p) => ({ p, n: cellCount(b, p.id, day) }))
      .sort((x, y) => Number(b.pinned.has(y.p.id)) - Number(b.pinned.has(x.p.id)) || Number(y.n > 0) - Number(x.n > 0) || x.p.name.localeCompare(y.p.name))
      .slice(0, 60);
  }, [b, query, exclude, day]);
  const safeActive = Math.min(active, Math.max(0, options.length - 1));

  useEffect(() => {
    listRef.current?.querySelector(".gb-opt.active")?.scrollIntoView?.({ block: "nearest" });
  }, [safeActive]);

  return (
    <>
      <label className="gb-search">
        <SearchIcon />
        <input
          autoFocus={!b.isPhone}
          value={query}
          placeholder={placeholder}
          aria-label={placeholder}
          autoComplete="off"
          onChange={(e) => { setQuery(e.target.value); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter" && options[safeActive]) { e.preventDefault(); onPick(options[safeActive].p.id); }
          }}
        />
      </label>
      <div className="gb-pop-list" ref={listRef} role="listbox">
        {options.length > 0 && <div className="gb-pop-sec">{label}</div>}
        {options.map((o, i) => (
          <button
            key={o.p.id}
            type="button"
            role="option"
            aria-selected={i === safeActive}
            className={`gb-opt ${i === safeActive ? "active" : ""} ${o.n ? "current" : ""}`}
            onClick={() => onPick(o.p.id)}
          >
            <span className={`gb-sdot ${b.statusOf(o.p.id)}`} />
            <span className="on"><Highlight text={o.p.name} query={query} /></span>
            <span className="om" title={t("plannedThere", { count: o.n })}>{b.pinned.has(o.p.id) ? "★ " : ""}{o.n || ""}</span>
          </button>
        ))}
        {options.length === 0 && <div className="gb-pop-empty">{t("noSiteMatch")}</div>}
      </div>
    </>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = normalize(query.trim());
  const i = q ? normalize(text).indexOf(q) : -1;
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

function ChipMenu({ pop }: { pop: Extract<PopState, { kind: "chip" }> }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const { ref } = pop;
  const view = b.viewOf(ref.employeeId, ref.day);
  const other = ref.part === "pre_lunch" ? view.pm : ref.part === "after_lunch" ? view.am : undefined;
  // The other half free, or on another site: either way this site can take the whole day.
  // (Not when the other half is an absence — that stays.)
  const canMerge = other === null || (other?.kind === "site" && other.projectId !== ref.projectId);
  const otherSite = other?.kind === "site" ? (b.projectById.get(other.projectId)?.name ?? "") : null;
  const holiday = b.holidayOf(ref.day) === "public_holiday";

  return (
    <>
      <div className="gb-pop-actions top">
        <NotesButton employeeId={ref.employeeId} day={ref.day} part={ref.part} back={pop} />
        {canMerge && (
          <button
            type="button"
            className="gb-btn"
            title={otherSite ? t("mergeHereTitle", { site: otherSite }) : undefined}
            onClick={() => b.ops.extendToFullDay(ref)}
          >
            {t("fullDay")}
          </button>
        )}
        <button type="button" className="gb-btn" onClick={() => b.ops.unassign(ref)}>{t("unassign")}</button>
        <AbsenceButtons employeeId={ref.employeeId} onPick={(s) => b.ops.markAbsent(ref.employeeId, ref.day, ref.part, s)} />
      </div>
      {ref.part === "full_day" && !holiday && (
        // Which part of the day the site pick below moves; the rest stays here.
        <div className="gb-movepart">
          <span>{t("movePart")}</span>
          <div className="gb-seg mini" role="group" aria-label={t("movePart")}>
            {(["move", "am", "pm"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={pop.mode === m}
                title={m === "move" ? undefined : t(m === "am" ? "amElsewhereTitle" : "pmElsewhereTitle")}
                onClick={() => b.openPop({ ...pop, mode: m }, b.popAnchor)}
              >
                {m === "move" ? t("fullDay") : t(m)}
              </button>
            ))}
          </div>
        </div>
      )}
      {!holiday && (
        <SitePicker
          key={pop.mode}
          day={ref.day}
          exclude={ref.projectId}
          label={pop.mode === "am" ? t("amAt") : pop.mode === "pm" ? t("pmAt") : t("moveTo")}
          placeholder={pop.mode === "am" ? t("amAtPlaceholder") : pop.mode === "pm" ? t("pmAtPlaceholder") : t("moveToPlaceholder")}
          onPick={(id) => (pop.mode === "move" ? b.ops.moveTo(ref, id) : b.ops.halfElsewhere(ref, id, pop.mode === "am" ? "pre_lunch" : "after_lunch"))}
        />
      )}
    </>
  );
}

function FreeMenu({ pop }: { pop: Extract<PopState, { kind: "free" }> }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const ref = { employeeId: pop.employeeId, day: pop.day, part: pop.part, projectId: null };
  return (
    <>
      <div className="gb-pop-actions top">
        <NotesButton employeeId={pop.employeeId} day={pop.day} part={pop.part} back={pop} />
        <AbsenceButtons employeeId={pop.employeeId} onPick={(s) => b.ops.markAbsent(pop.employeeId, pop.day, pop.part, s)} />
      </div>
      <SitePicker day={pop.day} exclude={null} label={t("planAt")} placeholder={t("planAtPlaceholder")} onPick={(id) => b.ops.moveTo(ref, id)} />
    </>
  );
}

function AbsentMenu({ pop }: { pop: Extract<PopState, { kind: "absent" }> }) {
  const t = useTranslations("Board");
  const b = useBoard();
  return (
    <div className="gb-pop-actions">
      <NotesButton employeeId={pop.employeeId} day={pop.day} part={pop.part} back={pop} />
      <button type="button" className="gb-btn primary" onClick={() => b.ops.clearAbsent(pop.employeeId, pop.day, pop.part)}>
        {t("removeAbsence")}
      </button>
    </div>
  );
}

function PersonMenu({ employeeId }: { employeeId: string }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const employee = b.employeeById.get(employeeId);
  const hasAbsence = DAYS.some((d) => {
    const v = b.viewOf(employeeId, d);
    return [v.full, v.am, v.pm].some((x) => x?.kind === "absent");
  });
  return (
    <div className="gb-pop-actions">
      <button type="button" className="gb-btn sick" onClick={() => b.ops.weekAbsent(employeeId, "sick")}>{t("sickAllWeek")}</button>
      <button type="button" className="gb-btn vacation" onClick={() => b.ops.weekAbsent(employeeId, "vacation")}>{t("vacationAllWeek")}</button>
      {employee && isApprentice(employee) && (
        <button type="button" className="gb-btn school" onClick={() => b.ops.weekAbsent(employeeId, "school")}>{t("schoolAllWeek")}</button>
      )}
      {hasAbsence && <button type="button" className="gb-btn" onClick={() => b.ops.weekAbsent(employeeId, null)}>{t("clearAbsences")}</button>}
    </div>
  );
}

function SiteMenu({ projectId }: { projectId: string }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const status = b.statusOf(projectId);
  return (
    <div className="gb-pop-list">
      <button type="button" className="gb-opt current" aria-current="true" disabled>
        <span className={`gb-sdot ${status}`} />
        <span className="on">{t(`statusName_${status}`)}</span>
        <span className="om">✓</span>
      </button>
      {ALLOWED_TRANSITIONS[status].map((to) => (
        <button key={to} type="button" className="gb-opt" onClick={() => b.ops.transitionSite(projectId, to)}>
          <span className={`gb-sdot ${to}`} />
          <span className="on">{t(`statusName_${to}`)}</span>
          {getSuperStatus(to) === "completed" && <span className="warn" title={t("leavesBoard")}>⚠</span>}
        </button>
      ))}
    </div>
  );
}

function DayMenu({ day }: { day: DayName }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const holiday = b.holidayOf(day);
  return (
    <div className="gb-pop-list">
      {holiday !== "public_holiday" && (
        <>
          <div className="gb-pop-sec">{t("copyFrom")}</div>
          {DAYS.filter((d) => d !== day).map((d) => (
            <button key={d} type="button" className="gb-opt" onClick={() => b.ops.requestCopyDay(d, day)}>
              <span className="on">{b.dayLong(d)}</span>
            </button>
          ))}
        </>
      )}
      <div className="gb-pop-sec">{t("holidaySettings")}</div>
      {holiday ? (
        <button type="button" className="gb-opt" onClick={() => b.ops.removeHoliday(day)}>
          <span className="on">{t(holiday === "company_holiday" ? "clearCompanyHoliday" : "clearPublicHoliday")}</span>
        </button>
      ) : (
        <>
          <button type="button" className="gb-opt" onClick={() => b.ops.applyHoliday(day, "public_holiday")}>
            <span className="on">{t("setPublicHoliday")}</span>
          </button>
          <button type="button" className="gb-opt" onClick={() => b.ops.applyHoliday(day, "company_holiday")}>
            <span className="on">{t("setCompanyHoliday")}</span>
          </button>
        </>
      )}
    </div>
  );
}

function AddPersonMenu({ projectId, day }: { projectId: string; day: DayName }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const [query, setQuery] = useState("");
  const q = normalize(query.trim());
  const free = freeEntries(b, day).filter((e) => !q || normalize(e.employee.name).includes(q));
  return (
    <>
      <div className="gb-pop-head">
        <b>{b.projectById.get(projectId)?.name}</b>
        <span>{b.dayLong(day)}</span>
      </div>
      <label className="gb-search">
        <SearchIcon />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("filterPeople")} aria-label={t("filterPeople")} autoComplete="off" />
      </label>
      <div className="gb-pop-list" role="listbox">
        {free.map((e) => (
          <button key={`${e.employee.id}-${e.part}`} type="button" className="gb-opt" onClick={() => b.ops.placeOnDay([e.employee.id], day, projectId)}>
            <Avatar employee={e.employee} />
            <span className="on">{e.employee.name}</span>
            {e.part !== "full_day" && <span className="om">{e.part === "pre_lunch" ? t("freeAm") : t("freePm")}</span>}
          </button>
        ))}
        {free.length === 0 && <div className="gb-pop-empty">{q ? t("noMatch") : t("nobodyFree")}</div>}
      </div>
    </>
  );
}

function PersonDayMenu({ employeeId, day }: { employeeId: string; day: DayName }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const employee = b.employeeById.get(employeeId);
  if (!employee) return null;
  const v = b.viewOf(employeeId, day);
  return (
    <>
      <div className="gb-pop-head">
        <b>{employee.name}</b>
        <span>{b.dayLong(day)}</span>
      </div>
      <div className="gb-pop-actions" style={{ flexDirection: "column", alignItems: "stretch" }}>
        {v.full || (!v.am && !v.pm)
          ? <SlotButton employee={employee} day={day} part="full_day" value={v.full} />
          : <>
              <div className="gb-half"><span className="hl am">{t("am")}</span><SlotButton employee={employee} day={day} part="pre_lunch" value={v.am} /></div>
              <div className="gb-half"><span className="hl pm">{t("pm")}</span><SlotButton employee={employee} day={day} part="after_lunch" value={v.pm} /></div>
            </>}
      </div>
      <div className="gb-pop-sec">{t("wholeWeek")}</div>
      <PersonMenu employeeId={employeeId} />
    </>
  );
}

type Scope = "day" | "pre_lunch" | "after_lunch";

function NotesView({ pop }: { pop: Extract<PopState, { kind: "notes" }> }) {
  const t = useTranslations("Board");
  const locale = useLocale();
  const b = useBoard();
  const employee = b.employeeById.get(pop.employeeId);
  const [list, setList] = useState<EmployeeDayCommentDto[] | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const scopes: Scope[] = pop.part === "full_day" ? ["day", "pre_lunch", "after_lunch"] : [pop.part, "day"];
  const [scope, setScope] = useState<Scope>(scopes[0]!);
  const dateIso = b.dateIsoOf(pop.day);

  useEffect(() => {
    let cancelled = false;
    setList(null);
    setError(false);
    listComments(pop.employeeId, dateIso)
      .then((rows) => { if (!cancelled) setList(rows); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [pop.employeeId, dateIso]);

  // A full-day chip shows every note of the day; a half shows whole-day notes plus its own half.
  const shown = (list ?? []).filter((n) => pop.part === "full_day" || n.dayPart === null || n.dayPart === pop.part);
  const scopeLabel = (s: Scope) => (s === "day" ? t("scopeDay") : s === "pre_lunch" ? t("am") : t("pm"));
  const fmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  const submit = () => {
    const text = draft.trim();
    if (!text || saving) return;
    const half = scope === "day" ? null : scope;
    setSaving(true);
    setError(false);
    addComment(pop.employeeId, dateIso, text, half)
      .then((created) => {
        setList((prev) => [...(prev ?? []), created]);
        b.bumpNoteCount(pop.employeeId, pop.day, half ?? "full_day", 1);
        setDraft("");
      })
      .catch(() => setError(true))
      .finally(() => setSaving(false));
  };

  const remove = (note: EmployeeDayCommentDto) => {
    setList((prev) => (prev ?? []).filter((n) => n.id !== note.id));
    b.bumpNoteCount(pop.employeeId, pop.day, note.dayPart ?? "full_day", -1);
    deleteComment(note.id).catch(() => setError(true));
  };

  return (
    <>
      <div className="gb-pop-head">
        <b>{employee?.name}</b>
        <span>{b.dayLong(pop.day)}{pop.part !== "full_day" ? ` · ${pop.part === "pre_lunch" ? t("am") : t("pm")}` : ""}</span>
      </div>
      <div className="gb-notes">
        {list === null && !error && <div className="gb-pop-empty">{t("loadingNotes")}</div>}
        {list !== null && shown.length === 0 && <div className="gb-pop-empty">{t("noNotes")}</div>}
        {shown.map((n) => (
          <div key={n.id} className="gb-note">
            <div className="meta">
              <span className={`gb-scope ${n.dayPart === "pre_lunch" ? "am" : n.dayPart === "after_lunch" ? "pm" : ""}`}>
                {n.dayPart === null ? t("scopeDay") : n.dayPart === "pre_lunch" ? t("am") : t("pm")}
              </span>
              <b>{n.authorName}</b>
              <span>{fmt.format(new Date(n.createdAtIso))}</span>
              {n.canDelete && (
                <button type="button" className="x" aria-label={t("deleteComment")} title={t("deleteComment")} onClick={() => remove(n)}>×</button>
              )}
            </div>
            <p>{n.text}</p>
          </div>
        ))}
      </div>
      <form className="gb-note-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <textarea
          rows={2}
          value={draft}
          placeholder={t("notePlaceholder")}
          aria-label={t("notePlaceholder")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
        />
        {error && <div className="gb-error">{t("commentError")}</div>}
        <div className="gb-note-row">
          <div className="gb-seg mini" role="group" aria-label={t("noteScope")}>
            {scopes.map((s) => (
              <button key={s} type="button" aria-pressed={scope === s} onClick={() => setScope(s)}>{scopeLabel(s)}</button>
            ))}
          </div>
          <span style={{ display: "flex", gap: "0.375rem" }}>
            {pop.back && <button type="button" className="gb-btn" onClick={() => b.openPop(pop.back!, b.popAnchor)}>{t("back")}</button>}
            <button type="submit" className="gb-btn primary" disabled={!draft.trim() || saving}>{t("addComment")}</button>
          </span>
        </div>
      </form>
    </>
  );
}

