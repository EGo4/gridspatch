import { getLocale } from "next-intl/server";
import { db } from "~/server/db";
import { StatsClient } from "./StatsClient";
import { getStatsPageData } from "~/server/services/statistics";
import { requireSessionPage } from "~/server/better-auth/roles";
import { getCompanySettings } from "~/server/actions/settings";

type SearchParams = { from?: string | string[]; to?: string | string[] };

export default async function StatsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireSessionPage();
  const resolved = await searchParams;
  const fromParam = Array.isArray(resolved.from) ? resolved.from[0] : resolved.from;
  const toParam = Array.isArray(resolved.to) ? resolved.to[0] : resolved.to;

  const locale = await getLocale();
  const { hoursPerDay } = await getCompanySettings();
  const data = await getStatsPageData(db, fromParam, toParam, locale, hoursPerDay * 60);
  return <StatsClient {...data} />;
}
