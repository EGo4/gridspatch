// src/server/services/exportFiles.ts
//
// XLSX and PDF renderers over the shared export table model (export.ts).
// Neither has its own data path: both take the exact ExportWeekTable[] the
// CSV renderer takes, so all three formats carry the same numbers for the
// same parameters. Relative imports so the tests can load this under
// `node --experimental-strip-types`.

import type { ExportCell, ExportLabels, ExportLayout, ExportWeekTable } from "./export.ts";
import { buildXlsx, type XlsxCell, type XlsxSheet } from "./xlsx.ts";
import { buildPdf, type PdfCell, type PdfSection } from "./pdf.ts";

export type ExportFileLabels = ExportLabels & {
  /** "Hours per full day: 8h" — PDF footer. */
  hoursNote: string;
  /** "Page 1 of 3". */
  pageLabel: (page: number, total: number) => string;
  /** Suffix for headings repeated on a continuation page. */
  continued: string;
  /** Placeholder row for a table with no entries. */
  emptyRow: string;
  /** PDF document title (metadata). */
  documentTitle: string;
};

const nameColWidth = (values: string[], min: number) =>
  Math.min(Math.max(min, ...values.map((v) => v.length + 2)), 50);

// ── XLSX ──────────────────────────────────────────────────────────────────────

/**
 * One worksheet per week, a single frozen bold header row, numbers as typed
 * numeric cells. The site-driven layout's blocks are flattened into one table
 * with a leading section column (site name / Sick / Vacation / School), so a
 * sheet has one header row to freeze and every hour column stays summable.
 */
export const renderXlsx = (tables: ExportWeekTable[], layout: ExportLayout, labels: ExportLabels): Buffer => {
  const sheets: XlsxSheet[] = tables.map((week) => {
    let rows: XlsxCell[][];
    let colWidths: number[];
    if (layout === "employee") {
      const block = week.blocks[0];
      const header = block?.header ?? [labels.employee];
      const data = block?.rows ?? [];
      rows = [header, ...data];
      colWidths = [
        nameColWidth(data.map((r) => String(r[0] ?? "")), 18),
        ...header.slice(1).map((h) => Math.min(Math.max(h.length + 2, 10), 40)),
      ];
    } else {
      const header = [labels.sitePrefix, ...(week.blocks[0]?.header ?? [labels.employee, ...labels.days, labels.total])];
      const data = week.blocks.flatMap((b) => b.rows.map((r): ExportCell[] => [b.section ?? "", ...r]));
      rows = [header, ...data];
      colWidths = [
        nameColWidth(data.map((r) => String(r[0] ?? "")), 16),
        nameColWidth(data.map((r) => String(r[1] ?? "")), 18),
        ...header.slice(2).map((h) => Math.max(h.length + 2, 8)),
      ];
    }
    return { name: week.weekLabel, rows, frozenRows: 1, boldRows: [0], colWidths };
  });
  return buildXlsx(sheets);
};

// ── PDF ───────────────────────────────────────────────────────────────────────

/** Landscape A4, one table section per week (new page each), hours-per-day note in every footer. */
export const renderPdf = (tables: ExportWeekTable[], labels: ExportFileLabels, locale: string): Buffer => {
  const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const cell = (value: ExportCell, col: number): PdfCell => {
    if (col === 0 || typeof value === "string") return String(value);
    const text = fmt.format(value);
    return value === 0 ? { text, muted: true } : text;
  };

  const sections: PdfSection[] = tables.map((week) => ({
    heading: `${labels.weekPrefix}: ${week.weekLabel}`,
    tables: week.blocks.map((block) => ({
      title: block.title,
      header: block.header,
      rows: block.rows.map((row) => row.map((v, c) => cell(v, c))),
    })),
  }));

  return buildPdf(sections, {
    footer: labels.hoursNote,
    pageLabel: labels.pageLabel,
    continued: labels.continued,
    emptyRow: labels.emptyRow,
    title: labels.documentTitle,
  });
};
