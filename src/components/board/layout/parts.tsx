// src/components/board/layout/parts.tsx
//
// Small presentational pieces shared by the board's views: avatar, note
// badge, absence label, and the line icons the board uses.

import type { CSSProperties, ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { Employee } from "~/types";
import type { Segment, SegmentWhat, Span } from "~/lib/daySegments";
import type { AvailabilityStatus } from "../boardModel";
import { initialsOf, isApprentice } from "./boardApi";
import { siteColor } from "../siteColor";

/** Inline style carrying a site's colour as `--rc`, for the CSS in board.css to mix. */
export function siteStyle(projectId: string): CSSProperties {
  return { "--rc": siteColor(projectId) } as CSSProperties;
}

/** The colour a part of a day is drawn in: its site's colour, or the absence colour. */
export function whatStyle(what: SegmentWhat | null): CSSProperties {
  if (what === null) return {};
  return { "--rc": what.kind === "site" ? siteColor(what.projectId) : `var(--color-${what.kind}-txt)` } as CSSProperties;
}

/**
 * A thin bar along the bottom of a chip or free card: the person's whole day,
 * with the part this element stands for highlighted (`focus`), or a free gap
 * marked (`gap`).
 */
export function MiniTimeline({ segments, dayLen, focus, gap }: { segments: Segment[]; dayLen: number; focus?: Span; gap?: Span }) {
  const pos = (s: Span) => ({ left: `${(s.startMin / dayLen) * 100}%`, width: `${((s.endMin - s.startMin) / dayLen) * 100}%` });
  return (
    <i className="gb-mt" aria-hidden="true">
      {segments.map((s) => (
        <b key={s.startMin} className={focus?.startMin === s.startMin ? "on" : "dim"} style={pos(s)} />
      ))}
      {gap && <b className="gp" style={pos(gap)} />}
    </i>
  );
}

export function Avatar({ employee }: { employee: Employee }) {
  return (
    <span className={`gb-av ${isApprentice(employee) ? "apprentice" : ""}`} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- avatars come from the authenticated /api/files route, not a static asset next/image could optimise */}
      {employee.img ? <img src={employee.img} alt="" /> : initialsOf(employee)}
    </span>
  );
}

export function NoteBadge({ count }: { count: number }) {
  const t = useTranslations("Board");
  if (!count) return null;
  return (
    <span className="gb-nb" title={t("notesCount", { count })}>
      <NoteIcon size={10} />
      {count}
    </span>
  );
}

export function AbsenceLabel({ status }: { status: AvailabilityStatus }) {
  const t = useTranslations("Board");
  return <>{t(`absence_${status}`)}</>;
}

type IconProps = { size?: number };
const Svg = ({ size = 14, children, fill = "none", width = 2.2 }: { size?: number; children: ReactNode; fill?: string; width?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke={fill === "none" ? "currentColor" : "none"} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const StarIcon = ({ size = 13 }: IconProps) => (
  <Svg size={size} fill="currentColor"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" /></Svg>
);
export const ChevronIcon = ({ size = 11 }: IconProps) => <Svg size={size} width={2.6}><path d="M6 9l6 6 6-6" /></Svg>;
export const SearchIcon = ({ size = 13 }: IconProps) => <Svg size={size}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></Svg>;
export const PlusIcon = ({ size = 11 }: IconProps) => <Svg size={size} width={2.6}><path d="M12 5v14M5 12h14" /></Svg>;
export const DotsIcon = ({ size = 14 }: IconProps) => (
  <Svg size={size} fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></Svg>
);
export const NoteIcon = ({ size = 12 }: IconProps) => <Svg size={size} width={2.6}><path d="M4 5h16v11H9l-5 4z" /></Svg>;
export const CopyIcon = ({ size = 11 }: IconProps) => (
  <Svg size={size}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></Svg>
);
export const PrevIcon = ({ size = 14 }: IconProps) => <Svg size={size} width={2.4}><path d="M15 18l-6-6 6-6" /></Svg>;
export const NextIcon = ({ size = 14 }: IconProps) => <Svg size={size} width={2.4}><path d="M9 18l6-6-6-6" /></Svg>;
export const SlidersIcon = ({ size = 16 }: IconProps) => (
  <Svg size={size} width={2}><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></Svg>
);
export const MenuIcon = ({ size = 16 }: IconProps) => <Svg size={size} width={2}><path d="M3 6h18M3 12h18M3 18h18" /></Svg>;
export const RoomyIcon = ({ size = 15 }: IconProps) => <Svg size={size} width={2}><rect x="3" y="4" width="18" height="7" rx="1.5" /><rect x="3" y="13" width="18" height="7" rx="1.5" /></Svg>;
export const CompactIcon = ({ size = 15 }: IconProps) => <Svg size={size} width={2}><path d="M3 5h18M3 10h18M3 15h18M3 20h18" /></Svg>;
export const CountsIcon = ({ size = 15 }: IconProps) => <Svg size={size}><path d="M5 20V11M10 20V5M15 20v-7M20 20V9" /></Svg>;
export const SitesIcon = ({ size = 18 }: IconProps) => <Svg size={size} width={2}><path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6" /></Svg>;
export const PeopleIcon = ({ size = 18 }: IconProps) => (
  <Svg size={size} width={2}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2.2.6 3.5 2.6 3.5 6" /></Svg>
);
export const AvailableIcon = ({ size = 18 }: IconProps) => (
  <Svg size={size} width={2}><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-7 8-7" /><path d="M16 18l2 2 4-4" /></Svg>
);
