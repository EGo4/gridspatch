import assert from "node:assert/strict";
import { crc32 as zlibCrc32, inflateRawSync, inflateSync } from "node:zlib";

import { buildExportTables, renderCsv, type ExportLabels, type ExportSheet } from "../src/server/services/export.ts";
import { renderPdf, renderXlsx, type ExportFileLabels } from "../src/server/services/exportFiles.ts";
import { columnLetter, crc32, safeSheetNames, zip } from "../src/server/services/xlsx.ts";
import { buildPdf, encodeWinAnsi, fitText, textWidth } from "../src/server/services/pdf.ts";

const run = async (name: string, fn: () => void | Promise<void>) => {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
};

// ── Fixtures ──────────────────────────────────────────────────────────────────

const LABELS: ExportLabels = {
  weekPrefix: "Week", sitePrefix: "Site", employee: "Employee", sick: "Sick", vacation: "Vacation",
  school: "School", total: "Total", days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
};
const FILE_LABELS: ExportFileLabels = {
  ...LABELS,
  hoursNote: "Hours per full day: 8h",
  pageLabel: (p, t) => `Page ${p} of ${t}`,
  continued: "cont.",
  emptyRow: "No entries",
  documentTitle: "Hours worked",
};

const SHEETS: ExportSheet[] = [
  {
    weekLabel: "13 - 17 Apr 26",
    employeeDriven: {
      siteNames: ["Site A", "Süd-Brücke"],
      rows: [
        { employeeName: "Alice", hoursPerSite: [20, 4], sick: 1, vacation: 0, school: 0 },
        { employeeName: "Max Müller", hoursPerSite: [0, 12.5], sick: 0, vacation: 0.5, school: 1 },
      ],
    },
    siteDriven: {
      sites: [
        { siteName: "Site A", rows: [{ employeeName: "Alice", days: [8, 8, 4, 0, 0], total: 20 }] },
        { siteName: "Süd-Brücke", rows: [
          { employeeName: "Alice", days: [0, 0, 4, 0, 0], total: 4 },
          { employeeName: "Max Müller", days: [8, 4.5, 0, 0, 0], total: 12.5 },
        ] },
      ],
      sickRows: [{ employeeName: "Alice", days: [0, 0, 0, 0, 1], total: 1 }],
      vacationRows: [{ employeeName: "Max Müller", days: [0, 0, 0, 0.5, 0], total: 0.5 }],
      schoolRows: [{ employeeName: "Max Müller", days: [0, 0, 1, 0, 0], total: 1 }],
    },
  },
  {
    weekLabel: "20 - 24 Apr 26",
    employeeDriven: {
      siteNames: ["Site A"],
      rows: [{ employeeName: "Alice", hoursPerSite: [40], sick: 0, vacation: 0, school: 0 }],
    },
    siteDriven: {
      sites: [{ siteName: "Site A", rows: [{ employeeName: "Alice", days: [8, 8, 8, 8, 8], total: 40 }] }],
      sickRows: [], vacationRows: [], schoolRows: [],
    },
  },
];

// ── Readers used to inspect the produced bytes ───────────────────────────────

/** Minimal zip reader: walks the central directory, inflates each entry, checks its CRC. */
const unzip = (buf: Buffer): Map<string, string> => {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, "end of central directory present");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, "central directory header");
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    assert.equal(buf.readUInt32LE(local), 0x04034b50, `local header for ${name}`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = inflateRawSync(buf.subarray(start, start + csize));
    assert.equal(zlibCrc32(data), crc, `crc of ${name}`);
    files.set(name, data.toString("utf8"));
    p += 46 + nameLen;
  }
  return files;
};

/** Numeric cell values of one worksheet, in document order. */
const xlsxNumbers = (sheetXml: string) =>
  [...sheetXml.matchAll(/<c r="[A-Z]+\d+"(?: s="\d+")?><v>([^<]+)<\/v><\/c>/g)].map((m) => Number(m[1]));

/** Decodes a PDF literal string written by pdfString(). */
const decodePdfString = (s: string) =>
  s.replace(/\\([()\\])|\\(\d{3})/g, (_, ch: string | undefined, oct: string | undefined) =>
    ch ?? String.fromCharCode(parseInt(oct!, 8)));

type ParsedPdf = { pages: number; texts: string[][] };

/** Checks the xref table really points at every object, then extracts each page's text runs. */
const parsePdf = (buf: Buffer): ParsedPdf => {
  const raw = buf.toString("latin1");
  assert.ok(raw.startsWith("%PDF-1.4\n"), "PDF header");
  assert.ok(raw.trimEnd().endsWith("%%EOF"), "EOF marker");
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(raw)![1]);
  assert.equal(raw.slice(startxref, startxref + 4), "xref", "startxref points at the xref table");
  const [, , sizeStr] = /xref\n(\d+) (\d+)\n/.exec(raw.slice(startxref))!;
  const entries = raw.slice(startxref).split("\n").slice(3, 2 + Number(sizeStr));
  entries.forEach((line, i) => {
    const off = Number(line.slice(0, 10));
    assert.equal(raw.slice(off, off + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`, `xref offset of object ${i + 1}`);
  });
  const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(raw)![1]);
  const texts: string[][] = [];
  const streamRe = /\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(raw))) {
    const start = m.index + m[0].length;
    const content = inflateSync(buf.subarray(start, start + Number(m[1]))).toString("latin1");
    texts.push([...content.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((t) => decodePdfString(t[1]!)));
  }
  assert.equal(texts.length, pages, "one content stream per page");
  return { pages, texts };
};

const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

/** Sum of every number in the CSV (data rows only — header/title lines hold no numbers). */
const csvTotal = (csv: string) =>
  sum(csv.split("\n").flatMap((line) => line.split(",").slice(1)).map(Number).filter((n) => Number.isFinite(n)));

// ── Zip / XLSX ────────────────────────────────────────────────────────────────

await run("crc32 matches zlib's reference implementation", () => {
  for (const s of ["", "a", "hello world", "Süd-Brücke ✓", "x".repeat(10_000)]) {
    const b = Buffer.from(s, "utf8");
    assert.equal(crc32(b), zlibCrc32(b), JSON.stringify(s.slice(0, 20)));
  }
});

await run("zip round-trips entries with UTF-8 names through a central-directory reader", () => {
  const files = unzip(zip([
    { name: "a.txt", data: Buffer.from("alpha") },
    { name: "dir/ü.xml", data: Buffer.from("<x>ß</x>".repeat(500)) },
  ]));
  assert.equal(files.get("a.txt"), "alpha");
  assert.equal(files.get("dir/ü.xml"), "<x>ß</x>".repeat(500));
});

await run("columnLetter and safeSheetNames follow Excel's rules", () => {
  assert.deepEqual([0, 25, 26, 27, 701, 702].map(columnLetter), ["A", "Z", "AA", "AB", "ZZ", "AAA"]);
  const names = safeSheetNames(["a/b:c?", "Week", "week", "", "History", "x".repeat(40), "'quoted'"]);
  assert.deepEqual(names.slice(0, 5), ["a-b-c-", "Week", "week (2)", "Sheet 4", "Sheet 5"]);
  assert.equal(names[5]!.length, 31);
  assert.equal(names[6], "quoted");
});

await run("xlsx: one sheet per week, frozen bold header, numbers as typed numeric cells", () => {
  const files = unzip(renderXlsx(buildExportTables(SHEETS, "employee", LABELS), "employee", LABELS));
  for (const part of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml"]) {
    assert.ok(files.has(part), part);
  }
  const workbook = files.get("xl/workbook.xml")!;
  assert.ok(workbook.includes('<sheet name="13 - 17 Apr 26" sheetId="1" r:id="rId1"/>'));
  assert.ok(workbook.includes('<sheet name="20 - 24 Apr 26" sheetId="2" r:id="rId2"/>'));

  const sheet1 = files.get("xl/worksheets/sheet1.xml")!;
  assert.ok(sheet1.includes('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'));
  assert.ok(sheet1.includes('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Employee</t></is></c>'));
  assert.ok(sheet1.includes('<c r="C1" s="1" t="inlineStr"><is><t xml:space="preserve">Süd-Brücke</t></is></c>'));
  // Hours are <v> numbers, never strings — so Excel can SUM them.
  assert.ok(sheet1.includes('<c r="B2"><v>20</v></c>'));
  assert.ok(sheet1.includes('<c r="C3"><v>12.5</v></c>'));
  assert.ok(!/t="inlineStr"><is><t[^>]*>\d/.test(sheet1), "no number stored as text");
});

await run("xlsx site layout flattens blocks under a single header with a section column", () => {
  const files = unzip(renderXlsx(buildExportTables(SHEETS, "site", LABELS), "site", LABELS));
  const sheet1 = files.get("xl/worksheets/sheet1.xml")!;
  const headers = [...sheet1.matchAll(/<c r="([A-Z]+)1" s="1" t="inlineStr"><is><t xml:space="preserve">([^<]*)</g)].map((m) => m[2]);
  assert.deepEqual(headers, ["Site", "Employee", "Mon", "Tue", "Wed", "Thu", "Fri", "Total"]);
  assert.ok(sheet1.includes('<t xml:space="preserve">Sick</t></is></c><c r="B5" t="inlineStr"><is><t xml:space="preserve">Alice</t>'));
  assert.equal(sheet1.match(/s="1"/g)!.length, 8, "only the header row is bold");
});

await run("xlsx escapes XML specials and drops control characters", () => {
  const sheets: ExportSheet[] = [{
    weekLabel: "W",
    employeeDriven: { siteNames: ["A & <B>"], rows: [{ employeeName: "Bad\u0001\"Name\"", hoursPerSite: [1], sick: 0, vacation: 0, school: 0 }] },
    siteDriven: { sites: [], sickRows: [], vacationRows: [], schoolRows: [] },
  }];
  const sheet = unzip(renderXlsx(buildExportTables(sheets, "employee", LABELS), "employee", LABELS)).get("xl/worksheets/sheet1.xml")!;
  assert.ok(sheet.includes("A &amp; &lt;B&gt;"));
  assert.ok(sheet.includes("Bad&quot;Name&quot;"));
});

// ── PDF ───────────────────────────────────────────────────────────────────────

await run("pdf helpers: Helvetica widths, ellipsis fitting, WinAnsi encoding", () => {
  assert.equal(textWidth("AV", 10), 13.34);
  assert.equal(textWidth("ä", 10), textWidth("a", 10)); // accented glyph = base width
  const fitted = fitText("A very long construction site name", 60, 8.5);
  assert.ok(fitted.endsWith("…") && textWidth(fitted, 8.5) <= 60);
  assert.deepEqual(encodeWinAnsi("Ä€–✓"), [0xc4, 0x80, 0x96, 0x3f]);
});

await run("pdf: valid structure, one section per week, footer note and page labels on every page", () => {
  const pdf = parsePdf(renderPdf(buildExportTables(SHEETS, "employee", LABELS), FILE_LABELS, "en-GB"));
  assert.equal(pdf.pages, 2);
  assert.equal(pdf.texts[0]![0], "Week: 13 - 17 Apr 26");
  assert.equal(pdf.texts[1]![0], "Week: 20 - 24 Apr 26");
  pdf.texts.forEach((page, i) => {
    assert.ok(page.includes("Hours per full day: 8h"), `footer on page ${i + 1}`);
    assert.ok(page.includes(`Page ${i + 1} of 2`), `page label on page ${i + 1}`);
  });
  assert.ok(pdf.texts[0]!.includes("Süd-Brücke"), "umlauts survive WinAnsi round trip");
  // Columns are sized to their header, so no header may come out ellipsized.
  for (const h of ["Employee", "Sick", "Vacation", "School"]) assert.ok(pdf.texts[0]!.includes(h), `header ${h} intact`);
  const site = parsePdf(renderPdf(buildExportTables(SHEETS, "site", LABELS), FILE_LABELS, "en-GB"));
  assert.ok(site.texts[0]!.includes("Total"), "header Total intact");
  assert.ok(!site.texts.flat().some((t) => t.endsWith("…")), "nothing ellipsized in a normal-width table");
});

await run("pdf formats numbers for the locale", () => {
  const de = parsePdf(renderPdf(buildExportTables(SHEETS, "employee", LABELS), FILE_LABELS, "de-DE"));
  assert.ok(de.texts[0]!.includes("12,5"));
  assert.ok(!de.texts[0]!.includes("12.5"));
});

await run("pdf paginates long tables and repeats heading + header on each continuation page", () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({ employeeName: `Person ${i + 1}`, hoursPerSite: [8], sick: 0, vacation: 0, school: 0 }));
  const sheets: ExportSheet[] = [{
    weekLabel: "W1",
    employeeDriven: { siteNames: ["Site A"], rows },
    siteDriven: { sites: [], sickRows: [], vacationRows: [], schoolRows: [] },
  }];
  const pdf = parsePdf(renderPdf(buildExportTables(sheets, "employee", LABELS), FILE_LABELS, "en-GB"));
  assert.ok(pdf.pages >= 3, `expected ≥3 pages, got ${pdf.pages}`);
  pdf.texts.slice(1).forEach((page) => {
    assert.equal(page[0], "Week: W1 (cont.)");
    assert.equal(page[1], "Employee");
  });
  const people = pdf.texts.flat().filter((t) => t.startsWith("Person "));
  assert.equal(new Set(people).size, 120, "every row printed exactly once");
  assert.equal(people.length, 120);
});

await run("pdf splits a table too wide for the page into column groups, losing no value", () => {
  const siteNames = Array.from({ length: 30 }, (_, i) => `Construction site ${i + 1}`);
  const sheets: ExportSheet[] = [{
    weekLabel: "W1",
    employeeDriven: { siteNames, rows: [{ employeeName: "Alice", hoursPerSite: siteNames.map((_, i) => i + 1), sick: 0, vacation: 0, school: 0 }] },
    siteDriven: { sites: [], sickRows: [], vacationRows: [], schoolRows: [] },
  }];
  const pdf = parsePdf(renderPdf(buildExportTables(sheets, "employee", LABELS), FILE_LABELS, "en-GB"));
  const all = pdf.texts.flat();
  assert.ok(all.filter((t) => t === "Alice").length >= 2, "name column repeated in each group");
  for (let v = 1; v <= 30; v++) assert.ok(all.includes(String(v)), `value ${v} present`);
});

await run("pdf with no rows still renders a placeholder row", () => {
  const pdf = parsePdf(buildPdf(
    [{ heading: "W", tables: [{ title: "Sick", header: ["Employee", "Mon"], rows: [] }] }],
    { footer: "f", pageLabel: () => "p", continued: "c", title: "t", emptyRow: "No entries" },
  ));
  assert.ok(pdf.texts[0]!.includes("No entries"));
});

// ── Cross-format consistency ──────────────────────────────────────────────────

await run("CSV, XLSX and PDF carry identical totals for the same data, in both layouts", () => {
  for (const layout of ["employee", "site"] as const) {
    const tables = buildExportTables(SHEETS, layout, LABELS);
    const csvSum = csvTotal(renderCsv(tables, LABELS));

    const files = unzip(renderXlsx(tables, layout, LABELS));
    const xlsxSum = sum([...files.keys()].filter((k) => k.startsWith("xl/worksheets/")).flatMap((k) => xlsxNumbers(files.get(k)!)));

    const pdf = parsePdf(renderPdf(tables, FILE_LABELS, "en-GB"));
    const numbersInPdf = pdf.texts.flat().filter((t) => /^\d+(\.\d+)?$/.test(t)).map(Number);
    // Page labels/footers are words, not bare numbers, so every bare number is a table value.
    const pdfSum = sum(numbersInPdf);

    assert.ok(csvSum > 0);
    assert.equal(xlsxSum, csvSum, `${layout}: xlsx total`);
    assert.equal(pdfSum, csvSum, `${layout}: pdf total`);
  }
});
