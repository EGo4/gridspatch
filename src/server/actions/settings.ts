"use server";

import { z } from "zod";
import { headers } from "next/headers";
import { auth } from "~/server/better-auth";
import { db } from "~/server/db";
import { isAdmin } from "~/server/better-auth/roles";
import { zInitialSiteStatus } from "~/server/validation";
import type { InitialSiteStatus } from "~/types";

const SETTINGS_ID = "singleton";
const DEFAULT_HOURS_PER_DAY = 8;
const DEFAULT_SITE_STATUS: InitialSiteStatus = "planned";
const zHoursPerDay = z.number().finite().positive().max(24);

export type CompanySettings = {
  hoursPerDay: number;
  defaultSiteStatus: InitialSiteStatus;
};

const updateSettingsSchema = z.object({
  hoursPerDay: zHoursPerDay,
  defaultSiteStatus: zInitialSiteStatus,
});

// Read-only and deliberately unguarded (see CLAUDE.md): every role that
// creates sites needs the default; the pages calling this carry the guard.
export async function getCompanySettings(): Promise<CompanySettings> {
  const settings = await db.companySettings.findUnique({ where: { id: SETTINGS_ID } });
  // A value written outside this action (e.g. by hand in Studio) falls back
  // rather than leaking an end state into site creation.
  const status = zInitialSiteStatus.safeParse(settings?.defaultSiteStatus);
  return {
    hoursPerDay: settings?.hoursPerDay ?? DEFAULT_HOURS_PER_DAY,
    defaultSiteStatus: status.success ? status.data : DEFAULT_SITE_STATUS,
  };
}

export async function updateCompanySettings(input: CompanySettings): Promise<{ success: true }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!isAdmin(session?.user?.role)) throw new Error("Admin access required");
  const parsed = updateSettingsSchema.parse(input);

  await db.companySettings.upsert({
    where: { id: SETTINGS_ID },
    update: parsed,
    create: { id: SETTINGS_ID, ...parsed },
  });
  return { success: true };
}
