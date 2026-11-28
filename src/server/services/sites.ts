// src/server/services/sites.ts
//
// DB-touching site creation logic, split out of the "use server" actions in
// server/actions/sites.ts so it can take an injectable client and be unit
// tested (see the boardMutations pattern in CLAUDE.md). Relative imports so
// the tests can load it under `node --experimental-strip-types`.

import type { InitialSiteStatus } from "../../types/index.ts";
import { getCurrentWeekStart } from "../../lib/week.ts";

export type SiteCreateData = {
  name: string;
  description: string | null;
  constructionManagerId: string | null;
  status: InitialSiteStatus;
  statusTransitions?: { create: { weekStartDate: Date; status: InitialSiteStatus } };
};

export type SiteCreateDb = {
  project: {
    create: (args: { data: SiteCreateData }) => Promise<{ id: string }>;
  };
};

export type SiteCreateInput = {
  name: string;
  description?: string | null;
  constructionManagerId?: string | null;
  status: InitialSiteStatus;
};

/**
 * Creates a site with its initial status. A non-planned status is recorded as
 * a real ProjectStatusTransition for the week the site is created in, in the
 * same nested write, so the board shows it from this week on (earlier weeks
 * stay `planned`). `planned` gets no transition: it is the implicit default,
 * and setSiteTransition's prune loop would delete it as redundant anyway.
 */
export async function createSiteRecord(
  db: SiteCreateDb,
  input: SiteCreateInput,
  today: Date = new Date(),
): Promise<{ id: string }> {
  const description = input.description?.trim();
  return db.project.create({
    data: {
      name: input.name,
      description: description?.length ? description : null, // "" → null
      constructionManagerId: input.constructionManagerId ?? null,
      // Mirrors the effective status for new sites; the transition rows stay
      // the source of truth for any given week.
      status: input.status,
      ...(input.status !== "planned" && {
        statusTransitions: {
          create: { weekStartDate: getCurrentWeekStart(today), status: input.status },
        },
      }),
    },
  });
}
