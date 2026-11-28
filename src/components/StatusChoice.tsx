// src/components/StatusChoice.tsx
//
// Single-select row of status chips (segmented control) for a site's initial
// status: the company-wide default on the settings page and the per-site
// quick select on the create form and both import panels.

"use client";

import { useTranslations } from "next-intl";
import { INITIAL_SITE_STATUSES, type InitialSiteStatus } from "~/types";
import { statusChipClass } from "./statusChipStyles";

export function StatusChoice({
  value,
  onChange,
  label,
}: {
  value: InitialSiteStatus;
  onChange: (status: InitialSiteStatus) => void;
  /** Accessible name for the group; the visible label is rendered by the caller. */
  label: string;
}) {
  const tStatus = useTranslations("Status");
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {INITIAL_SITE_STATUSES.map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={value === s}
          onClick={() => onChange(s)}
          className={statusChipClass(s, value === s)}
        >
          {tStatus(s)}
        </button>
      ))}
    </div>
  );
}
