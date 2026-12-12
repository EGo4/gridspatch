// src/server/services/pdf.ts
//
// Minimal, dependency-free PDF writer for paginated tables (landscape A4).
// Uses Helvetica / Helvetica-Bold — two of the 14 standard fonts every PDF
// viewer must provide — so no font file is embedded; text is WinAnsi-encoded,
// which covers German umlauts, ß and €. Written by hand for the same reason
// as xlsx.ts: the export feature must not add npm audit advisories, and a
// table document needs nothing beyond node:zlib.

import { deflateSync } from "node:zlib";

// ── Font metrics (Adobe AFM widths, 1/1000 em, chars 32..126) ─────────────────

const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
  334, 260, 334, 584,
];

const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  333, 333, 584, 584, 584, 611, 975,
  722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  333, 278, 333, 584, 556, 333,
  556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500,
  389, 280, 389, 584,
];

/** Non-ASCII glyphs whose width isn't simply their unaccented base letter's. */
const SPECIAL_WIDTHS: Record<string, number> = {
  "ß": 611, "€": 556, "–": 556, "—": 1000, "…": 1000, "•": 350, "°": 400, "·": 278, "×": 584,
  "„": 500, "“": 500, "”": 500, "‚": 278, "‘": 278, "’": 278, "Æ": 1000, "æ": 889, "Œ": 1000, "œ": 944,
  "Ø": 778, "ø": 611, " ": 278,
};

const charWidth = (ch: string, bold: boolean): number => {
  const table = bold ? HELVETICA_BOLD : HELVETICA;
  const code = ch.charCodeAt(0);
  if (code >= 32 && code <= 126) return table[code - 32]!;
  const special = SPECIAL_WIDTHS[ch];
  if (special !== undefined) return special;
  const base = ch.normalize("NFD").charCodeAt(0); // "ä" → "a"
  if (base >= 32 && base <= 126) return table[base - 32]!;
  return 556;
};

/** Rendered width in points of `text` at `size` pt. */
export const textWidth = (text: string, size: number, bold = false): number => {
  let total = 0;
  for (const ch of text) total += charWidth(ch, bold);
  return (total * size) / 1000;
};

/** Cuts `text` with a trailing "…" so it fits `maxWidth` points. */
export const fitText = (text: string, maxWidth: number, size: number, bold = false): string => {
  if (textWidth(text, size, bold) <= maxWidth + 0.01) return text;
  const chars = [...text];
  while (chars.length > 0 && textWidth(`${chars.join("")}…`, size, bold) > maxWidth) chars.pop();
  return chars.length > 0 ? `${chars.join("").trimEnd()}…` : "";
};

// ── WinAnsi encoding ──────────────────────────────────────────────────────────

const WIN_ANSI_HIGH: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89,
  "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95,
  "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

/** Text → WinAnsi bytes; anything outside the code page becomes "?". */
export const encodeWinAnsi = (text: string): number[] => {
  const bytes: number[] = [];
  for (const ch of text.normalize("NFC")) {
    const code = ch.codePointAt(0)!;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) bytes.push(code);
    else bytes.push(WIN_ANSI_HIGH[ch] ?? 0x3f);
  }
  return bytes;
};

/** A PDF literal string, kept 7-bit: ( ) \ escaped, everything else outside ASCII as octal. */
const pdfString = (text: string): string => {
  let out = "(";
  for (const b of encodeWinAnsi(text)) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += `\\${String.fromCharCode(b)}`;
    else if (b < 0x20 || b > 0x7e) out += `\\${b.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(b);
  }
  return `${out})`;
};

// ── Document model ────────────────────────────────────────────────────────────

/** A cell: plain text, or text drawn in a muted grey (e.g. zero values). */
export type PdfCell = string | { text: string; muted: true };

export type PdfTable = {
  title: string | null;
  /** Column 0 is left-aligned (names); every other column is right-aligned (numbers). */
  header: string[];
  rows: PdfCell[][];
};

/** One section starts on a fresh page — one per exported week. */
export type PdfSection = { heading: string; tables: PdfTable[] };

export type PdfOptions = {
  /** Small print at the bottom left of every page. */
  footer: string;
  /** Bottom-right page label, e.g. (1, 3) → "Page 1 of 3". */
  pageLabel: (page: number, total: number) => string;
  /** Appended to a heading/title repeated on a continuation page, e.g. "cont.". */
  continued: string;
  /** Document title for the PDF metadata. */
  title: string;
  /** Text shown for a table with no rows. */
  emptyRow: string;
};

// ── Layout ────────────────────────────────────────────────────────────────────

const PAGE_W = 842; // A4 landscape, points
const PAGE_H = 595;
const MARGIN = 36;
const FOOTER_SPACE = 26;
const CONTENT_W = PAGE_W - 2 * MARGIN;
const FS_HEADING = 13;
const FS_TITLE = 10;
const FS_CELL = 8.5;
const FS_FOOTER = 7.5;
const ROW_H = 14;
const PAD = 5;
const NAME_COL = { min: 90, max: 200 };
const NUM_COL = { min: 36, max: 110 };

const num = (v: number) => (Math.round(v * 100) / 100).toString();
const cellText = (c: PdfCell) => (typeof c === "string" ? c : c.text);

type Chunk = { cols: number[]; widths: number[] };

/** Splits a table wider than the page into column groups, repeating the name column in each. */
const chunkColumns = (table: PdfTable): Chunk[] => {
  const colCount = table.header.length;
  const widths: number[] = [];
  for (let c = 0; c < colCount; c++) {
    const limits = c === 0 ? NAME_COL : NUM_COL;
    let w = textWidth(table.header[c] ?? "", FS_CELL, true);
    for (const row of table.rows) w = Math.max(w, textWidth(cellText(row[c] ?? ""), FS_CELL));
    // Rounded up so the text measured here still fits after "width − 2·PAD"
    // is recomputed at draw time (float drift would otherwise ellipsize it).
    widths.push(Math.min(Math.max(Math.ceil(w) + 2 * PAD, limits.min), limits.max));
  }
  const chunks: Chunk[] = [];
  let current: Chunk = { cols: [0], widths: [widths[0]!] };
  let used = widths[0]!;
  for (let c = 1; c < colCount; c++) {
    if (used + widths[c]! > CONTENT_W && current.cols.length > 1) {
      chunks.push(current);
      current = { cols: [0], widths: [widths[0]!] };
      used = widths[0]!;
    }
    current.cols.push(c);
    current.widths.push(widths[c]!);
    used += widths[c]!;
  }
  chunks.push(current);
  return chunks;
};

class PageWriter {
  pages: string[][] = [];
  ops: string[] = [];
  y = PAGE_H - MARGIN;
  /** Redraws the running heading/table header after a page break. */
  onBreak: (() => void) | null = null;

  constructor() {
    this.pages.push(this.ops);
  }

  newPage() {
    this.ops = [];
    this.pages.push(this.ops);
    this.y = PAGE_H - MARGIN;
  }

  /** Breaks the page unless `height` more points fit above the footer. */
  ensure(height: number) {
    if (this.y - height >= MARGIN + FOOTER_SPACE) return;
    this.newPage();
    this.onBreak?.();
  }

  text(x: number, baseline: number, text: string, size: number, opts: { bold?: boolean; grey?: number } = {}) {
    if (!text) return;
    this.ops.push(`${num(opts.grey ?? 0)} g BT /${opts.bold ? "F2" : "F1"} ${num(size)} Tf ${num(x)} ${num(baseline)} Td ${pdfString(text)} Tj ET`);
  }

  rect(x: number, y: number, w: number, h: number, grey: number) {
    this.ops.push(`${num(grey)} g ${num(x)} ${num(y)} ${num(w)} ${num(h)} re f`);
  }

  line(x1: number, y1: number, x2: number, y2: number, grey: number) {
    this.ops.push(`${num(grey)} G 0.5 w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S`);
  }
}

const drawRow = (w: PageWriter, chunk: Chunk, cells: PdfCell[], opts: { bold: boolean; fill: number | null }) => {
  const top = w.y;
  const totalW = chunk.widths.reduce((a, b) => a + b, 0);
  if (opts.fill !== null) w.rect(MARGIN, top - ROW_H, totalW, ROW_H, opts.fill);
  let x = MARGIN;
  chunk.cols.forEach((col, i) => {
    const width = chunk.widths[i]!;
    const cell = cells[col] ?? "";
    const text = fitText(cellText(cell), width - 2 * PAD, FS_CELL, opts.bold);
    const grey = typeof cell === "string" ? 0 : 0.6;
    const tx = col === 0 ? x + PAD : x + width - PAD - textWidth(text, FS_CELL, opts.bold);
    w.text(tx, top - ROW_H + 4, text, FS_CELL, { bold: opts.bold, grey });
    x += width;
  });
  w.y -= ROW_H;
};

const layout = (sections: PdfSection[], options: PdfOptions): string[][] => {
  const w = new PageWriter();
  const cont = (s: string) => `${s} (${options.continued})`;

  sections.forEach((section, sIdx) => {
    if (sIdx > 0) w.newPage();
    const drawHeading = (text: string) => {
      w.text(MARGIN, w.y - FS_HEADING, text, FS_HEADING, { bold: true });
      w.y -= FS_HEADING + 10;
    };
    drawHeading(section.heading);
    w.onBreak = () => drawHeading(cont(section.heading));

    for (const table of section.tables) {
      const chunks = chunkColumns(table);
      chunks.forEach((chunk, cIdx) => {
        const title = table.title !== null && chunks.length > 1
          ? `${table.title} (${cIdx + 1}/${chunks.length})`
          : table.title;
        const drawTitle = (text: string | null) => {
          if (text === null) return;
          w.text(MARGIN, w.y - FS_TITLE, text, FS_TITLE, { bold: true });
          w.y -= FS_TITLE + 6;
        };
        const drawHeader = () => drawRow(w, chunk, table.header, { bold: true, fill: 0.9 });

        // Keep title + header + first row together.
        w.ensure((title !== null ? FS_TITLE + 6 : 0) + 2 * ROW_H);
        drawTitle(title);
        drawHeader();
        w.onBreak = () => {
          drawHeading(cont(section.heading));
          drawTitle(title !== null ? cont(title) : null);
          drawHeader();
        };

        const rows: PdfCell[][] = table.rows.length > 0 ? table.rows : [[{ text: options.emptyRow, muted: true }]];
        rows.forEach((row, rIdx) => {
          w.ensure(ROW_H);
          drawRow(w, chunk, row, { bold: false, fill: rIdx % 2 === 1 ? 0.965 : null });
        });
        const totalW = chunk.widths.reduce((a, b) => a + b, 0);
        w.line(MARGIN, w.y, MARGIN + totalW, w.y, 0.75);
        w.y -= 16;
        w.onBreak = () => drawHeading(cont(section.heading));
      });
    }
  });

  // Footer once the page count is known.
  const total = w.pages.length;
  w.pages.forEach((ops, i) => {
    const baseline = MARGIN - 12;
    const label = options.pageLabel(i + 1, total);
    const footer = fitText(options.footer, CONTENT_W - textWidth(label, FS_FOOTER) - 24, FS_FOOTER);
    ops.push(`0.45 g BT /F1 ${FS_FOOTER} Tf ${MARGIN} ${baseline} Td ${pdfString(footer)} Tj ET`);
    ops.push(`0.45 g BT /F1 ${FS_FOOTER} Tf ${num(PAGE_W - MARGIN - textWidth(label, FS_FOOTER))} ${baseline} Td ${pdfString(label)} Tj ET`);
  });
  return w.pages;
};

// ── Serialisation ─────────────────────────────────────────────────────────────

const pdfDate = (d: Date) =>
  `D:${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`
  + `${String(d.getUTCHours()).padStart(2, "0")}${String(d.getUTCMinutes()).padStart(2, "0")}${String(d.getUTCSeconds()).padStart(2, "0")}Z`;

/** Builds a complete PDF: one section per page run, tables paginated with repeated headers. */
export const buildPdf = (sections: PdfSection[], options: PdfOptions, created = new Date()): Buffer => {
  const pages = layout(sections, options);

  // Object numbers: 1 catalog, 2 page tree, 3/4 fonts, 5 info, then page + content pairs.
  const objects: Buffer[] = [];
  const pageObjNums = pages.map((_, i) => 6 + i * 2);
  const ascii = (s: string) => Buffer.from(s, "latin1");

  objects[1] = ascii("<< /Type /Catalog /Pages 2 0 R >>");
  objects[2] = ascii(`<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  objects[3] = ascii("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objects[4] = ascii("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  objects[5] = ascii(`<< /Producer (gridspatch) /Title ${pdfString(options.title)} /CreationDate (${pdfDate(created)}) >>`);
  pages.forEach((ops, i) => {
    const pageNum = pageObjNums[i]!;
    const stream = deflateSync(Buffer.from(ops.join("\n"), "latin1"));
    objects[pageNum] = ascii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] `
      + `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageNum + 1} 0 R >>`,
    );
    objects[pageNum + 1] = Buffer.concat([
      ascii(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`),
      stream,
      ascii("\nendstream"),
    ]);
  });

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let offset = chunks[0]!.length;
  const offsets: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    const body = Buffer.concat([ascii(`${n} 0 obj\n`), objects[n]!, ascii("\nendobj\n")]);
    offsets[n] = offset;
    chunks.push(body);
    offset += body.length;
  }

  const size = objects.length;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) xref += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  chunks.push(ascii(`${xref}trailer\n<< /Size ${size} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(chunks);
};
