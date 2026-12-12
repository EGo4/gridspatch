import { z } from "zod";
import { NextResponse } from "next/server";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "~/server/db";
import { requireSession } from "~/server/better-auth/roles";
import { getCompanySettings } from "~/server/actions/settings";
import { zDateParam } from "~/server/validation";
import {
  listExportWeeks,
  resolveWeeksForRange,
  buildExportData,
  buildExportTables,
  renderCsv,
  type ExportLabels,
  type ExportRangeParams,
} from "~/server/services/export";
import { renderPdf, renderXlsx } from "~/server/services/exportFiles";

const zYear = z.coerce.number().int().min(1970).max(2200);
const zMonth = z.coerce.number().int().min(1).max(12);
const zFormat = z.enum(["csv", "xlsx", "pdf"]);

const rangeSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("week"), week: zDateParam }),
  z.object({ mode: z.literal("weeks"), from: zDateParam, to: zDateParam }),
  z.object({ mode: z.literal("month"), year: zYear, month: zMonth }),
  z.object({ mode: z.literal("year"), year: zYear }),
]);

function parseRange(searchParams: URLSearchParams): ExportRangeParams | null {
  const result = rangeSchema.safeParse({
    mode: searchParams.get("mode"),
    week: searchParams.get("week"),
    from: searchParams.get("from"),
    to: searchParams.get("to"),
    year: searchParams.get("year"),
    month: searchParams.get("month"),
  });
  return result.success ? result.data : null;
}

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
} as const;

export async function GET(request: Request) {
  try {
    await requireSession();
  } catch {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const searchParams = new URL(request.url).searchParams;
  const layout = searchParams.get("layout") === "site" ? "site" : "employee";
  // Missing → csv, so old bookmarked/linked export URLs keep working.
  const formatResult = zFormat.safeParse(searchParams.get("format") ?? "csv");
  const range = parseRange(searchParams);

  if (!range || !formatResult.success) {
    return NextResponse.json({ error: "Invalid or missing range/format parameters" }, { status: 400 });
  }
  const format = formatResult.data;

  const locale = await getLocale();
  const t = await getTranslations("Export");

  const allWeeks = await listExportWeeks(db, locale);
  const weeks = resolveWeeksForRange(allWeeks, range);

  if (weeks.length === 0) {
    return NextResponse.json({ error: "No weeks in the selected range" }, { status: 400 });
  }

  const { hoursPerDay } = await getCompanySettings();
  const sheets = await buildExportData(db, weeks, hoursPerDay);

  const labels: ExportLabels = {
    weekPrefix: t("csvWeek"),
    sitePrefix: t("csvSite"),
    employee: t("csvEmployee"),
    sick: t("csvSick"),
    vacation: t("csvVacation"),
    school: t("csvSchool"),
    total: t("csvTotal"),
    days: [t("csvMon"), t("csvTue"), t("csvWed"), t("csvThu"), t("csvFri")],
  };

  // Every format renders this one model — see buildExportTables.
  const tables = buildExportTables(sheets, layout, labels);

  let body: string | Uint8Array<ArrayBuffer>;
  if (format === "xlsx") {
    body = new Uint8Array(renderXlsx(tables, layout, labels));
  } else if (format === "pdf") {
    body = new Uint8Array(renderPdf(tables, {
      ...labels,
      hoursNote: t("hoursPerDayNote", { hours: hoursPerDay }),
      pageLabel: (page, total) => t("pdfPage", { page, total }),
      continued: t("pdfContinued"),
      emptyRow: t("pdfEmpty"),
      documentTitle: t("pdfTitle"),
    }, locale));
  } else {
    body = renderCsv(tables, labels);
  }

  const rangeSlug = range.mode === "week" ? range.week
    : range.mode === "weeks" ? `${range.from}_${range.to}`
    : range.mode === "month" ? `${range.year}-${String(range.month).padStart(2, "0")}`
    : String(range.year);

  return new NextResponse(body, {
    headers: {
      "Content-Type": CONTENT_TYPES[format],
      "Content-Disposition": `attachment; filename="gridspatch-export-${layout}-${rangeSlug}.${format}"`,
    },
  });
}
