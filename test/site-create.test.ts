import assert from "node:assert/strict";

import { createSiteRecord, type SiteCreateData, type SiteCreateDb } from "../src/server/services/sites.ts";

const run = async (name: string, fn: () => void | Promise<void>) => {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
};

/** Records the data passed to project.create — the nested transition write lives inside it. */
class FakeSiteDb implements SiteCreateDb {
  created: SiteCreateData[] = [];
  project = {
    create: async ({ data }: { data: SiteCreateData }) => {
      this.created.push(data);
      return { id: `p${this.created.length}` };
    },
  };
}

// Thursday — the current week starts Monday 2026-11-23.
const TODAY = new Date("2026-11-26T15:30:00Z");
const WEEK_START = new Date("2026-11-23T00:00:00Z");

await run("active → project plus one transition at the current week start", async () => {
  const db = new FakeSiteDb();
  const { id } = await createSiteRecord(db, { name: "Site A", status: "active" }, TODAY);
  assert.equal(id, "p1");
  const [data] = db.created;
  assert.equal(data!.status, "active");
  assert.deepEqual(data!.statusTransitions, { create: { weekStartDate: WEEK_START, status: "active" } });
});

await run("on_hold → transition recorded with on_hold", async () => {
  const db = new FakeSiteDb();
  await createSiteRecord(db, { name: "Site B", status: "on_hold" }, TODAY);
  assert.equal(db.created[0]!.statusTransitions?.create.status, "on_hold");
});

await run("planned → project with zero transitions (unchanged default behaviour)", async () => {
  const db = new FakeSiteDb();
  await createSiteRecord(db, { name: "Site C", status: "planned" }, TODAY);
  const [data] = db.created;
  assert.equal(data!.status, "planned");
  assert.equal("statusTransitions" in data!, false);
});

await run("a Sunday creation date still lands on that week's Monday", async () => {
  const db = new FakeSiteDb();
  await createSiteRecord(db, { name: "Site D", status: "active" }, new Date("2026-11-29T10:00:00Z"));
  assert.deepEqual(db.created[0]!.statusTransitions?.create.weekStartDate, WEEK_START);
});

await run("empty description and missing manager are stored as null", async () => {
  const db = new FakeSiteDb();
  await createSiteRecord(db, { name: "Site E", description: "   ", status: "planned" }, TODAY);
  assert.equal(db.created[0]!.description, null);
  assert.equal(db.created[0]!.constructionManagerId, null);
});
