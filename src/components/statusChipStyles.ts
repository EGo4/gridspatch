// src/components/statusChipStyles.ts
//
// Status chip colours shared by the admin sites page (transition panel,
// create-form quick select, import panels) and the company settings page,
// so every status chip in the app looks identical.

import type { ProjectStatus } from "~/types";

export const STATUS_CHIP_BG: Record<ProjectStatus, string> = {
  planned:  "bg-[var(--color-status-planned-bg)]",
  active:   "bg-[var(--color-status-active-bg)]",
  on_hold:  "bg-[var(--color-status-hold-bg)]",
  done:     "bg-[var(--color-status-done-bg)]",
  inactive: "bg-[var(--color-status-inactive-bg)]",
};

export const STATUS_CHIP_TEXT: Record<ProjectStatus, string> = {
  planned:  "text-[var(--color-status-planned-txt)]",
  active:   "text-[var(--color-status-active-txt)]",
  on_hold:  "text-[var(--color-status-hold-txt)]",
  done:     "text-[var(--color-status-done-txt)]",
  inactive: "text-[var(--color-status-inactive-txt)]",
};

/** Classes for one chip in a status choice row, selected or not. */
export const statusChipClass = (status: ProjectStatus, selected: boolean) =>
  `rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
    selected
      ? `${STATUS_CHIP_BG[status]} ${STATUS_CHIP_TEXT[status]} ring-1 ring-white/30`
      : "bg-[var(--color-bg-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)]"
  }`;
