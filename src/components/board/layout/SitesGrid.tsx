// src/components/board/layout/SitesGrid.tsx
//
// Sites view: one row per site, one column per day, frozen header row and
// site column. Sites are grouped (pinned · active or per site manager ·
// empty this week · on hold); the last two fold away. A site that still
// holds people is never folded away — on hold or not — so nobody planned
// is hidden. Below the sites, three absence rows (school · sick · vacation)
// list who is away each day; dropping someone there marks that span absent.

import { Draggable, Droppable } from "@hello-pangea/dnd";
import type { CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { DAYS, type DayName } from "~/lib/constants";
import type { Project } from "~/types";
import { spanLength, type AbsenceKind } from "~/lib/daySegments";
import { absenceDroppableId, getDraggableId, siteDroppableId } from "../boardIds";
import { isApprentice, useBoard, shortName } from "./boardApi";
import { DayHeader } from "./DayHeader";
import { Avatar, ChevronIcon, CopyIcon, MiniTimeline, NoteBadge, PlusIcon, StarIcon, siteStyle } from "./parts";

type Group = { key: string; title: string; sites: Project[]; foldable?: boolean };

export function useSiteGroups(): Group[] {
  const t = useTranslations("Board");
  const b = useBoard();
  const byName = (x: Project, y: Project) => x.name.localeCompare(y.name);
  const all = [...b.projects].sort(byName);
  const pinned = all.filter((p) => b.pinned.has(p.id));
  const rest = all.filter((p) => !b.pinned.has(p.id));
  // Occupied on-hold sites stay in the main list (read-only) so their people stay visible.
  const main = rest.filter((p) => b.statusOf(p.id) !== "on_hold" || b.isOccupied(p.id));
  const holdEmpty = rest.filter((p) => b.statusOf(p.id) === "on_hold" && !b.isOccupied(p.id));
  const shown = b.foldEmpty ? main.filter((p) => b.isOccupied(p.id)) : main;
  const empty = b.foldEmpty ? main.filter((p) => !b.isOccupied(p.id)) : [];

  const groups: Group[] = [];
  if (pinned.length) groups.push({ key: "pinned", title: t("groupPinned"), sites: pinned });
  if (b.groupByManager) {
    const byManager = new Map<string, Project[]>();
    for (const p of shown) {
      const key = p.constructionManagerName ?? "";
      byManager.set(key, [...(byManager.get(key) ?? []), p]);
    }
    const names = [...byManager.keys()].sort((x, y) => (x === "" ? 1 : y === "" ? -1 : x.localeCompare(y)));
    for (const name of names) groups.push({ key: `m:${name}`, title: name || t("groupNoManager"), sites: byManager.get(name)! });
  } else if (shown.length) {
    groups.push({ key: "main", title: b.foldEmpty ? t("groupStaffed") : t("groupActive"), sites: shown });
  }
  if (empty.length) groups.push({ key: "empty", title: t("groupEmpty"), sites: empty, foldable: true });
  if (holdEmpty.length) groups.push({ key: "hold", title: t("groupOnHold"), sites: holdEmpty, foldable: true });
  return groups;
}

export function SitesGrid() {
  const t = useTranslations("Board");
  const b = useBoard();
  const groups = useSiteGroups();

  return (
    <div className={`gb-grid ${b.density}`} role="grid" aria-label={t("sitesGridLabel")}>
      <div className="gb-hcell corner" role="columnheader">{t("viewSites")}</div>
      {DAYS.map((day) => <DayHeader key={day} day={day} />)}
      {groups.map((g) => {
        const open = !g.foldable || b.expandedGroups.has(g.key);
        return (
          <GroupBlock key={g.key} group={g} open={open} />
        );
      })}
      {groups.length === 0 && (
        <div className="gb-grp"><div className="gb-grp-in"><span className="peek">{t("noSites")}</span></div></div>
      )}
      <AbsenceBlock />
    </div>
  );
}

function GroupBlock({ group, open }: { group: Group; open: boolean }) {
  const t = useTranslations("Board");
  const b = useBoard();
  return (
    <>
      <div className="gb-grp" role="row">
        <div className="gb-grp-in">
          <h3>{group.title}</h3>
          <span className="count">{group.sites.length}</span>
          {group.foldable && (
            <button type="button" onClick={() => b.toggleGroup(group.key)} aria-expanded={open}>
              <span style={{ display: "inline-flex", transform: open ? "none" : "rotate(-90deg)" }}><ChevronIcon /></span>
              {open ? t("hide") : t("show")}
            </button>
          )}
          {!open && <span className="peek">{group.sites.slice(0, 4).map((s) => s.name).join(" · ")}{group.sites.length > 4 ? " …" : ""}</span>}
        </div>
      </div>
      {open && group.sites.map((site) => <SiteRow key={site.id} site={site} />)}
    </>
  );
}

function SiteRow({ site }: { site: Project }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const status = b.statusOf(site.id);
  const readOnly = status === "on_hold";
  const pinned = b.pinned.has(site.id);
  const menuOpen = b.pop?.kind === "site" && b.pop.projectId === site.id;
  let minutes = 0;
  for (const day of DAYS) for (const p of b.cellPeople(site.id, day)) minutes += spanLength(p.segment);
  const personDays = Math.round((minutes / b.dayLen) * 10) / 10;

  return (
    <div className={`gb-row tinted ${readOnly ? "dim" : ""}`} data-row={site.id} role="row" style={siteStyle(site.id)}>
      <div
        className="gb-sitecell"
        onClick={(e) => {
          if (b.selection.size && !readOnly && !(e.target as HTMLElement).closest("button:not(.gb-sname)")) {
            b.ops.placeWeek([...b.selection], site.id);
          }
        }}
      >
        <button
          type="button"
          className={`gb-pin ${pinned ? "on" : ""}`}
          aria-pressed={pinned}
          title={pinned ? t("unpin") : t("pin")}
          aria-label={`${pinned ? t("unpin") : t("pin")}: ${site.name}`}
          onClick={() => b.togglePin(site.id)}
        >
          <StarIcon />
        </button>
        <div className="gb-sinfo">
          <button
            type="button"
            className="gb-sname"
            aria-expanded={menuOpen}
            title={`${site.name} · ${t(`statusName_${status}`)}`}
            onClick={(e) => {
              if (b.selection.size) return; // handled by the cell: plan for the whole week
              if (menuOpen) b.closePop(); else b.openPop({ kind: "site", projectId: site.id }, e.currentTarget);
            }}
          >
            <span className={`gb-sdot ${status}`} />
            <span className="nm">{site.name}</span>
          </button>
          <div className="gb-smeta">
            {readOnly
              ? <span className="warn">{t("onHoldStillAssigned")}</span>
              : <>
                  {site.constructionManagerName && <span className="mgr" title={t("siteManager", { name: site.constructionManagerName })}>{site.constructionManagerName}</span>}
                  {personDays > 0 && <span title={t("personDaysTitle", { count: personDays })}>{t("personDays", { count: personDays })}</span>}
                </>}
          </div>
        </div>
      </div>
      {DAYS.map((day) => <SiteCell key={day} site={site} day={day} readOnly={readOnly} />)}
    </div>
  );
}

function SiteCell({ site, day, readOnly }: { site: Project; day: DayName; readOnly: boolean }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const entries = b.cellPeople(site.id, day);
  const holiday = b.holidayOf(day) === "public_holiday";
  const blocked = holiday || readOnly;
  const selecting = b.selection.size > 0;
  const canPlace = selecting && !blocked;
  const dragOther = Boolean(b.draggingDay && b.draggingDay !== day);

  return (
    <Droppable droppableId={siteDroppableId(site.id, day)} type={day} isDropDisabled={blocked}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.droppableProps}
          role="gridcell"
          className={`gb-cell ${day === b.selectedDay ? "col-sel" : ""} ${blocked ? "blocked" : ""} ${snapshot.isDraggingOver ? "over" : ""} ${dragOther ? "drag-other" : ""} ${selecting ? (canPlace ? "can-place" : "no-place") : ""}`}
          onClick={(e) => {
            if (!canPlace || (e.target as HTMLElement).closest("button")) return;
            if (b.wholeWeek) b.ops.placeWeek([...b.selection], site.id);
            else b.ops.placeOnDay([...b.selection], day, site.id);
          }}
        >
          {b.density === "counts" ? (
            entries.length > 0 && (
              <div className="gb-ov" title={entries.map((e) => e.employee.name).join(", ")}>
                <b>{Math.round((entries.reduce((n, e) => n + spanLength(e.segment), 0) / b.dayLen) * 10) / 10}</b>
                <span className="bars">
                  {entries.map((e) => <i key={`${e.employee.id}-${e.segment.startMin}`} className={spanLength(e.segment) < b.dayLen ? "part" : ""} />)}
                </span>
              </div>
            )
          ) : (
            entries.map((entry, index) => {
              const seg = entry.segment;
              const whole = seg.startMin === 0 && seg.endMin >= b.dayLen;
              const ref = { employeeId: entry.employee.id, day, startMin: seg.startMin, endMin: seg.endMin, projectId: site.id };
              return (
                <Draggable
                  key={`${entry.employee.id}-${seg.startMin}`}
                  draggableId={getDraggableId(entry.employee.id, day, seg.startMin)}
                  index={index}
                  isDragDisabled={holiday || selecting}
                  // The chip is a <button> (click opens its menu); without this the
                  // library refuses to start a drag on an interactive element.
                  disableInteractiveElementBlocking
                >
                  {(drag, dragSnapshot) => (
                    <button
                      type="button"
                      ref={drag.innerRef}
                      {...drag.draggableProps}
                      {...drag.dragHandleProps}
                      className={`gb-chip ${whole ? "" : "part"} ${dragSnapshot.isDragging ? "dragging" : ""}`}
                      title={`${entry.employee.name}${whole ? "" : ` · ${b.spanLabel(seg)} · ${b.duration(spanLength(seg))}`}`}
                      onClick={(e) => {
                        if (selecting) return;
                        b.openPop({ kind: "chip", ref }, e.currentTarget);
                      }}
                    >
                      <Avatar employee={entry.employee} />
                      <span className="cn">{b.density === "roomy" ? entry.employee.name : shortName(entry.employee.name)}</span>
                      {!whole && <span className="pt">{b.spanShort(seg)}</span>}
                      <NoteBadge count={b.noteCount(entry.employee.id, day, seg)} />
                      {!whole && <MiniTimeline segments={b.dayOf(entry.employee.id, day)} dayLen={b.dayLen} focus={seg} />}
                    </button>
                  )}
                </Draggable>
              );
            })
          )}
          {provided.placeholder}
          {canPlace && (
            <span className="gb-place"><PlusIcon />{b.wholeWeek ? t("placeWeekHere") : t("placeHere")}</span>
          )}
          {!blocked && !selecting && (
            <button
              type="button"
              className="gb-copy"
              title={t("siteDayCopyControlTitle")}
              aria-label={`${t("siteDayCopyControlTitle")}: ${site.name}, ${b.dayLong(day)}`}
              onClick={(e) => b.ops.openSiteDayCopy(site.id, day, e.currentTarget.getBoundingClientRect())}
            >
              <CopyIcon />
            </button>
          )}
        </div>
      )}
    </Droppable>
  );
}

// ── Absence rows ────────────────────────────────────────────────────────────

const absenceStyle = (kind: AbsenceKind) => ({ "--rc": `var(--color-${kind}-txt)` }) as CSSProperties;

function AbsenceBlock() {
  const t = useTranslations("Board");
  const b = useBoard();
  // School only exists for apprentices; without any, the row is noise.
  const kinds: AbsenceKind[] = b.employees.some(isApprentice) ? ["school", "sick", "vacation"] : ["sick", "vacation"];
  return (
    <>
      <div className="gb-grp" role="row">
        <div className="gb-grp-in"><h3>{t("absent")}</h3></div>
      </div>
      {kinds.map((kind) => <AbsenceRow key={kind} kind={kind} />)}
    </>
  );
}

function absencePeople(b: ReturnType<typeof useBoard>, kind: AbsenceKind, day: DayName) {
  return b.employees
    .flatMap((employee) => b.dayOf(employee.id, day).filter((s) => s.kind === kind).map((segment) => ({ employee, segment })))
    .sort((x, y) => x.employee.name.localeCompare(y.employee.name) || x.segment.startMin - y.segment.startMin);
}

function AbsenceRow({ kind }: { kind: AbsenceKind }) {
  const t = useTranslations("Board");
  const b = useBoard();
  let minutes = 0;
  for (const day of DAYS) for (const p of absencePeople(b, kind, day)) minutes += spanLength(p.segment);
  const personDays = Math.round((minutes / b.dayLen) * 10) / 10;
  return (
    <div className="gb-row tinted gb-absrow" data-row={`absent:${kind}`} role="row" style={absenceStyle(kind)}>
      <div className="gb-sitecell">
        {/* Keeps the name aligned with the site names next to their pin. */}
        <span className="gb-pin" aria-hidden="true" style={{ visibility: "hidden" }}><StarIcon /></span>
        <div className="gb-sinfo">
          <span className="gb-sname static">
            <span className={`gb-sdot abs ${kind}`} />
            <span className="nm">{t(`absence_${kind}`)}</span>
          </span>
          <div className="gb-smeta">
            {personDays > 0 && <span title={t("personDaysTitle", { count: personDays })}>{t("personDays", { count: personDays })}</span>}
          </div>
        </div>
      </div>
      {DAYS.map((day) => <AbsenceCell key={day} kind={kind} day={day} />)}
    </div>
  );
}

function AbsenceCell({ kind, day }: { kind: AbsenceKind; day: DayName }) {
  const b = useBoard();
  const entries = absencePeople(b, kind, day);
  const blocked = b.holidayOf(day) === "public_holiday";
  const selecting = b.selection.size > 0;
  const dragOther = Boolean(b.draggingDay && b.draggingDay !== day);

  return (
    <Droppable droppableId={absenceDroppableId(kind, day)} type={day} isDropDisabled={blocked}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.droppableProps}
          role="gridcell"
          className={`gb-cell ${day === b.selectedDay ? "col-sel" : ""} ${blocked ? "blocked" : ""} ${snapshot.isDraggingOver ? "over" : ""} ${dragOther ? "drag-other" : ""} ${selecting ? "no-place" : ""}`}
        >
          {b.density === "counts" ? (
            entries.length > 0 && (
              <div className="gb-ov" title={entries.map((e) => e.employee.name).join(", ")}>
                <b>{Math.round((entries.reduce((n, e) => n + spanLength(e.segment), 0) / b.dayLen) * 10) / 10}</b>
                <span className="bars">
                  {entries.map((e) => <i key={`${e.employee.id}-${e.segment.startMin}`} className={spanLength(e.segment) < b.dayLen ? "part" : ""} />)}
                </span>
              </div>
            )
          ) : (
            entries.map((entry, index) => {
              const seg = entry.segment;
              const whole = seg.startMin === 0 && seg.endMin >= b.dayLen;
              const ref = { employeeId: entry.employee.id, day, startMin: seg.startMin, endMin: seg.endMin };
              return (
                <Draggable
                  key={`${entry.employee.id}-${seg.startMin}`}
                  draggableId={getDraggableId(entry.employee.id, day, seg.startMin)}
                  index={index}
                  isDragDisabled={blocked || selecting}
                  disableInteractiveElementBlocking
                >
                  {(drag, dragSnapshot) => (
                    <button
                      type="button"
                      ref={drag.innerRef}
                      {...drag.draggableProps}
                      {...drag.dragHandleProps}
                      className={`gb-chip ${whole ? "" : "part"} ${dragSnapshot.isDragging ? "dragging" : ""}`}
                      title={`${entry.employee.name}${whole ? "" : ` · ${b.spanLabel(seg)} · ${b.duration(spanLength(seg))}`}`}
                      onClick={(e) => {
                        if (selecting) return;
                        b.openPop({ kind: "absent", ref, status: kind }, e.currentTarget);
                      }}
                    >
                      <Avatar employee={entry.employee} />
                      <span className="cn">{b.density === "roomy" ? entry.employee.name : shortName(entry.employee.name)}</span>
                      {!whole && <span className="pt">{b.spanShort(seg)}</span>}
                      <NoteBadge count={b.noteCount(entry.employee.id, day, seg)} />
                      {!whole && <MiniTimeline segments={b.dayOf(entry.employee.id, day)} dayLen={b.dayLen} focus={seg} />}
                    </button>
                  )}
                </Draggable>
              );
            })
          )}
          {provided.placeholder}
        </div>
      )}
    </Droppable>
  );
}
