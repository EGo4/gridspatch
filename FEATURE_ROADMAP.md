# Feature Roadmap

This file is meant to be a working checklist for the next product steps.
Order is based on practical relevance: core planning workflow first, security/admin next, and reporting/polish last.

## Completed

- **Year filters for construction sites and employees** — year dropdown in board filter panel, admin sites table, admin employees table; hides sites/employees with no assignment in the selected year.
- **Half-day sickness and vacation** — `Availability.dayPart`, half-day sick/vacation fly-outs, absence swimlane half-day chips, export weights half-day absences as 0.5 day.
- **"Back to pool" in the employee site picker** — divider + entry in `SitePickerPopover` when the card sits on a project cell; `sendToPool` in [useBoardState.ts](src/components/board/hooks/useBoardState.ts) mirrors `assignToSite`.
- **Apprentice role and school days** — role key list in [roles.ts](src/lib/roles.ts), intentionally limited to `apprentice` and `staff` for now; admin role select; one-off free-text migration ([normalize-employee-roles.ts](scripts/normalize-employee-roles.ts), already run against the local dev DB); `Availability.status` widened to include `school`; apprentice-only school fly-out button (graduation-cap icon); swimlane/statistics/export school bucket.
- **Site-selective day copy, both variants** — shipped together as planned, sharing one server implementation. Variant 1: picking a source day from the day-header popover opens [SiteCopyDialog](src/components/board/modals/SiteCopyDialog.tsx) (all sites checked by default, per-site source/target counts, replaces the old unconditional overwrite-confirm modal) instead of copying immediately. Variant 2: a small copy control on each site's own day cell opens [SiteDayCopyPopover](src/components/board/modals/SiteDayCopyPopover.tsx) listing the week's other days with per-day counts for that one site. Both call `copyDayAssignments`/`copySiteDayAssignments` ([board.ts](src/server/actions/board.ts)), which now takes an optional `projectIds` scope and skips (and counts) employees already booked on an unselected site or absent on the target day rather than silently dropping or stealing them — see [copyScoped.ts](src/components/board/copyScoped.ts) for the shared optimistic-state/conflict logic used by both variants' UI.
- **Remove start and end date from construction sites** — dropped from the `Project` schema (migration `remove_project_start_end_date`), the type, the create/edit form, table columns/sort keys, and JSON import/export in [SitesClient.tsx](src/app/admin/sites/SitesClient.tsx); pass-through mapping removed from [sites.ts](src/server/actions/sites.ts) and [board.ts](src/server/services/board.ts). Import stays tolerant of old exports carrying the extra fields — they're just not read. Employee `startDate`/`endDate` and `Week.startDate`/`endDate` were unrelated and untouched.
- **Fix all npm vulnerabilities** — `npm audit` at 0 (was 28: 2 critical, 14 high by the time work started, up from the 9 originally listed). In-range bumps: next 15.5.29, better-auth 1.7.25, next-intl 4.15, vitest 4.1.12, typescript-eslint 8.72, postcss 8.5.33; one major: zod 3→4 with @t3-oss/env-nextjs 0.13 (no code changes needed — no zod-3-only APIs in use). `overrides` in package.json for three upstream exact pins with no in-range fix: next→postcss 8.4.31, @prisma/config→deepmerge-ts 7.1.5, typescript-estree→minimatch ^10. better-auth 1.7 now validates the DB schema at startup and fails every auth request on a mismatch, so `Session.impersonatedBy` (admin plugin) was added — migration `add_session_impersonated_by`. `npm run check` now ends with `npm audit --audit-level=high` (`audit:deps` script). Smoke-tested against a prod build: login/bad password/forged cookie/sign-out, a real `setHoliday`/`clearHoliday` server-action round trip incl. zod rejection, and CSV export in both layouts.
- **Board: cell content no longer paints above the sticky day header** — the sticky day-header row and the various in-flow board elements were tied or inverted on `z-index` inside one shared stacking context, so the per-cell copy button, an open card's fly-outs, and the status-transition popover all painted over the header while scrolling. Re-ordered to a documented ladder (comment above `// ── Theme toggle` in [BoardClient.tsx](src/components/board/BoardClient.tsx)): header now `z-[35]`, open-card wrapper `z-[25]` ([EmployeeCard.tsx](src/components/board/EmployeeCard.tsx)), status popover and copy button unchanged (`z-30`/`z-20`) — all still below every modal/popover/drag-clone layer. Deliberately not solved with `isolation`/`contain` on `main` or a row, which would trap `@hello-pangea/dnd`'s dragged clone behind later rows mid-drag.
- **Board: site picker stays inside the viewport and scrolls** — [SitePickerPopover.tsx](src/components/board/modals/SitePickerPopover.tsx) sets `--picker-max-h` (`max(120, anchorTop − 8 − 16)` px, via exported `pickerMaxHeight`) next to its existing anchor variables; `.site-picker` in [globals.css](src/styles/globals.css) reads it as `max-height` (unset → `none`, so `SiteDayCopyPopover` is unaffected). Root is `flex flex-col`; the heading and the "Back to pool" block are `flex-shrink-0`, the site list is a `min-h-0 flex-1 overflow-y-auto` container. UI scale only changes the root font size, so the viewport-pixel math needs no adjustment. Optional downward flip not done. Covered by [SitePickerPopover.test.tsx](test/components/SitePickerPopover.test.tsx). Note: the roadmap's suggested test value `top = 100` falls under the 120px floor (100 − 8 − 16 = 76), so the test uses `top = 400` for the clamp case and checks the floor separately.
- **Default initial status for new sites + create-form quick select** — shipped together. Company setting `CompanySettings.defaultSiteStatus` (`planned | active | on_hold`, default `planned`; migration `company_settings_default_site_status`) edited on `/admin/settings` next to hours per day; `updateCompanySettings` now takes one object `{ hoursPerDay, defaultSiteStatus }` and stays admin-gated, `getCompanySettings` stays open and falls back to `planned` for a missing row or an out-of-range stored value. `zInitialSiteStatus` / `INITIAL_SITE_STATUSES` exclude the end states. Creation logic moved to [services/sites.ts](src/server/services/sites.ts) `createSiteRecord` (tested in [site-create.test.ts](test/site-create.test.ts)): a non-planned status writes `Project.status` plus one `ProjectStatusTransition` at the current week start in the same nested write; `planned` writes no transition. `createSite`/`bulkCreateSites` take an optional status and fall back to the company default server-side. [SitesClient.tsx](src/app/admin/sites/SitesClient.tsx): "Initial status" chip row on the create form (hidden in edit mode) and in both import panels' footers, preselected from the setting. Chip colours moved to [statusChipStyles.ts](src/components/statusChipStyles.ts), shared chip row is [StatusChoice.tsx](src/components/StatusChoice.tsx). Verified the nested write against the real dev DB (throwaway site → `active` + one transition at 2026-11-23, then deleted).

## Audit: collapse guard for occupied site rows (commit `693d461`)

Type: audit of shipped work + follow-ups. The question was whether "rows with people can't be collapsed" and "a collapsed row opens on its first assignment" are actually realised. Short answer: **yes, both work** — and for a better reason than an event hook. Three gaps, one of them a real hiding-employees bug of the same kind the commit fixed.

What is implemented and correct:

- `projectHasAssignments` ([BoardClient.tsx:370](src/components/board/BoardClient.tsx#L370)) scans all 15 cells (5 days × full/AM/PM) of the row on every render; `canCollapse = !projectHasAssignments(id)` and `isCollapsed = canCollapse && stored` ([BoardClient.tsx:1106](src/components/board/BoardClient.tsx#L1106)). Because `isCollapsed` is *derived* from live `assignmentsState` rather than flipped by an event, a collapsed row opens the moment any path adds a person — site picker, copy day, copy previous week, per-site day copy, split — including optimistic state before the server confirms. Drag can't target a collapsed row (no droppables rendered), so it needs no handling.
- The chevron button is `disabled` with the `cannotCollapse` tooltip; the stored localStorage flag is left in place but ignored while occupied. `cannotCollapse` exists in both `en.json` and `de.json`.
- `assignToSite` ([useBoardState.ts:118–126](src/components/board/hooks/useBoardState.ts#L118)) additionally deletes the stored flag so the row does not snap shut when it empties again.

Gaps to fix:

1. **Stored flag is only dropped on the picker path.** Copy day / copy week / site-day copy ([useCopy.ts](src/components/board/hooks/useCopy.ts) never touches `setCollapsedRows`) and split leave the flag in localStorage: the row opens while occupied, but the moment it empties (someone sent back to pool) it snaps shut — the exact behaviour the commit message says it prevents. Fix: replace the special case in `assignToSite` with one effect in BoardClient — `useEffect`: for every `id` in `collapsedRows`, if `projectHasAssignments(id)` then delete it (keyed on `assignmentsState`). One place, every path.
2. **On-hold rows can hide people.** The on-hold section ([BoardClient.tsx:1164–1200](src/components/board/BoardClient.tsx#L1164)) renders no cells, ever, and the guard does not apply to it. The board's own hold path clears assignments ([`handleConfirmHold`](src/components/board/BoardClient.tsx#L676)) — but only for the *selected* week — while `bulkUpdateSites` ([sites.ts:252](src/server/actions/sites.ts#L252)) and the admin `SiteStatusPanel` → `setSiteTransition` record `on_hold` without clearing anything. Employees assigned to such a site (that week, or any later week) are removed from the pool by the rebuild (they are assigned) and have no cell to appear in: invisible, same bug class. Fix on the board: render the on-hold row *with* cells (same `renderCell`, dimmed via the existing `opacity-50` treatment, drops disabled like a public holiday) whenever `projectHasAssignments(project.id)`; keep it as the bare collapsed header when empty. Add a count badge to the collapsed header ("3 assigned") as a minimum if the full row is out of scope. Do not "fix" it server-side by clearing future weeks on every hold transition — that destroys planning data silently.
3. **No test covers the guard.** Add to [BoardClient.test.tsx](test/components/BoardClient.test.tsx) (localStorage works in jsdom; the `projectCell()` helper returns `null` when a row is collapsed):
   - seed `localStorage["gridspatch:collapsed-rows"] = '["p1"]'`, render with an assignment for p1 → cells rendered, chevron `disabled`, title `cannotCollapse`;
   - seed collapsed, no assignments → `projectCell("p1", "Monday")` is null; assign Alice via the site picker → cells appear; send Alice back to pool → cells still present and the stored flag no longer contains `p1` (covers gap 1);
   - after gap 2: project with `weekStatusMap: { p1: "on_hold" }` and an assignment → the employee is rendered somewhere on the board.

Cosmetic, fold in while there:

- The site-name button ([BoardClient.tsx:1129](src/components/board/BoardClient.tsx#L1129)) is not `disabled` (only its `onClick` is guarded) and keeps its hover style, so it still looks clickable on occupied rows — mirror the chevron.
- The default-collapse seed in [useBoardState.ts:287](src/components/board/hooks/useBoardState.ts#L287) reads the stale `Project.status` column instead of `weekStatusMap`. Harmless today (on-hold rows don't use the toggle), but it becomes wrong once gap 2 gives on-hold rows a real collapse state — switch it to the effective status.
- `isPlanned` dimming ([BoardClient.tsx:1109](src/components/board/BoardClient.tsx#L1109)) is unreachable (see the default-status item); delete it or leave a comment saying why it stays.

Acceptance criteria:

- Collapse an empty row; copy a day onto it from the header popover; move the copied person back to the pool: the row stays open.
- Put a site on hold from the admin bulk bar while it has people on it for next week; open next week on the board: those people are visible, and not duplicated in the pool.
- The three component tests above pass; `npm run check` and `npm run test` pass.

## Fix all npm vulnerabilities

Goal:
`npm audit` reports zero vulnerabilities, and dependency drift is caught early from then on.

Current state (as of this writing): 9 vulnerabilities — 1 critical, 6 high, 1 moderate, 1 low.

| Package | Severity | Note |
| --- | --- | --- |
| better-auth ≤1.6.21 | critical | session/OAuth advisories, incl. stale sessions after user deletion |
| next | high | Server Actions DoS, middleware bypass, SSRF — this app uses Server Actions everywhere |
| postcss, sharp, js-yaml, kysely, brace-expansion | high | mostly transitive (next, better-auth toolchains) |
| next-intl ≤4.9.1 | moderate | prototype pollution via translation catalog keys |
| icu-minify | low | transitive of next-intl |

Requirements:

- `npm audit fix` resolves all of them without `--force` (confirmed by dry run), i.e. all fixes are inside the declared semver ranges — no major upgrade needed.
- After the fix: `npm run check`, `npx prisma generate`, then a manual smoke test of login, board drag/drop, and export.
- Pay attention to the `better-auth` jump (^1.3 → ≥1.6.22) — read its changelog for session/cookie behaviour changes before assuming the smoke test covers it.
- Add a recurring check: `npm audit --audit-level=high` as part of `npm run check` or a CI step, so this does not silently rot again.

Acceptance criteria:

- `npm audit` reports 0 vulnerabilities.
- Login, board mutations and export still work after the upgrade.

## Excel and PDF export

Goal:
The export page offers Excel (.xlsx) and PDF downloads next to the existing CSV, each as a real generated file — but only if the required libraries can be added without introducing new vulnerabilities.

Requirements:

- **Hard gate:** before adopting any library, install it in a scratch branch and run `npm audit`. Reject any candidate that brings an advisory of moderate severity or higher, including transitively. This gate is the point of the feature — no export is worth a new CVE.
- `/api/export` gains a `format` parameter (`csv` | `xlsx` | `pdf`); the export page gets a format selector and keeps the existing week/month/year range and layout (employee vs. site) options.
- Excel output: real workbook, header row frozen, one sheet per exported unit (or one sheet with a week column), numeric hour cells typed as numbers — not text — so planners can sum them.
- PDF output: landscape A4, one table per week, respects the layout toggle, includes the hours-per-day note in the footer.
- Both formats contain exactly the same data as the CSV for the same parameters.

Acceptance criteria:

- Exporting the same range as CSV, XLSX and PDF yields identical totals.
- `npm audit` is still clean after adding whichever libraries are chosen.
- Excel hour columns can be summed in Excel without re-typing the cells.

Technical notes — library evaluation:

- **Excel candidates:** `exceljs` (feature-rich, but has previously flagged in audit here — re-check current state before committing), `write-excel-file` (much smaller dependency surface), `xlsx-populate`. Avoid the npm-registry `xlsx` package (SheetJS): the registry copy is stale and carries known advisories, upstream distributes elsewhere.
- **Zero-dependency fallback for Excel:** an .xlsx is a zip of OOXML parts, and Node's built-in `node:zlib` can produce the deflate streams — a minimal writer for a plain table is a realistic afternoon of work and adds no dependency at all. Worth costing out if every library fails the audit gate.
- **PDF candidates:** `pdf-lib` (pure TS, no native and no runtime deps — evaluate first), `pdfkit`, `@react-pdf/renderer` (heaviest).
- **Zero-dependency fallback for PDF:** a dedicated print stylesheet plus a print-optimised route, and the user prints to PDF from the browser. No dependency, but no server-side file download.
- Reuse the existing aggregation in [export.ts](src/server/services/export.ts); the new formats are renderers over the same rows, not a second data path.
