// src/components/board/layout/CommandPalette.tsx
//
// Ctrl/Cmd+K: jump to any site or person on the board.

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { normalize, useBoard } from "./boardApi";
import { Avatar, SearchIcon } from "./parts";

export type JumpTarget = { type: "site" | "person"; id: string };

export function CommandPalette({ onClose, onJump }: { onClose: () => void; onJump: (target: JumpTarget) => void }) {
  const t = useTranslations("Board");
  const b = useBoard();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo(() => {
    const q = normalize(query.trim());
    const sites = b.projects
      .filter((p) => !q || normalize(p.name).includes(q) || normalize(p.constructionManagerName ?? "").includes(q))
      .sort((x, y) => x.name.localeCompare(y.name))
      .slice(0, q ? 8 : 5)
      .map((p) => ({ type: "site" as const, id: p.id, label: p.name, meta: p.constructionManagerName ?? "", status: b.statusOf(p.id) }));
    const people = b.employees
      .filter((e) => !q || normalize(e.name).includes(q))
      .sort((x, y) => x.name.localeCompare(y.name))
      .slice(0, q ? 8 : 5)
      .map((e) => ({ type: "person" as const, id: e.id, label: e.name, meta: "", status: null }));
    return [...sites, ...people];
  }, [b, query]);
  const safeActive = Math.min(active, Math.max(0, items.length - 1));

  useEffect(() => {
    listRef.current?.querySelector(".gb-opt.active")?.scrollIntoView?.({ block: "nearest" });
  }, [safeActive]);

  return (
    <div className="gb-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="gb-palette" role="dialog" aria-label={t("searchTitle")}>
        <label className="gb-search">
          <SearchIcon size={16} />
          <input
            autoFocus
            value={query}
            placeholder={t("searchPlaceholder")}
            aria-label={t("searchPlaceholder")}
            autoComplete="off"
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === "Enter" && items[safeActive]) { e.preventDefault(); onJump(items[safeActive]); }
            }}
          />
        </label>
        <div className="gb-pop-list" ref={listRef} role="listbox">
          {items.map((it, i) => (
            <div key={`${it.type}-${it.id}`}>
              {(i === 0 || items[i - 1]!.type !== it.type) && (
                <div className="gb-pop-sec">{it.type === "site" ? t("viewSites") : t("viewPeople")}</div>
              )}
              <button
                type="button"
                role="option"
                aria-selected={i === safeActive}
                className={`gb-opt ${i === safeActive ? "active" : ""}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => onJump(it)}
              >
                {it.type === "site"
                  ? <span className={`gb-sdot ${it.status}`} />
                  : <Avatar employee={b.employeeById.get(it.id)!} />}
                <span className="on">{it.label}</span>
                {it.meta && <span className="om">{it.meta}</span>}
              </button>
            </div>
          ))}
          {items.length === 0 && <div className="gb-pop-empty">{t("noMatch")}</div>}
        </div>
        <div className="foot">
          <span><kbd>↑</kbd> <kbd>↓</kbd> {t("paletteChoose")}</span>
          <span><kbd>Enter</kbd> {t("paletteJump")}</span>
          <span><kbd>Esc</kbd> {t("close")}</span>
        </div>
      </div>
    </div>
  );
}
