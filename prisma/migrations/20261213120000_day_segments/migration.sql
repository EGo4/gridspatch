-- Day segments: a person's day as up to four time spans (minutes from the
-- start of the working day) instead of full_day / pre_lunch / after_lunch.
-- Assignment and Availability are copied over losslessly and left in place,
-- unread, for one release. W = CompanySettings.hoursPerDay * 60 (480 for 8 h):
--   full_day -> 0..W, pre_lunch -> 0..W/2, after_lunch -> W/2..W.

-- AlterTable
ALTER TABLE "CompanySettings" ADD COLUMN     "workdayStart" INTEGER DEFAULT 420;

-- Notes: the half a note is about becomes a span too.
ALTER TABLE "EmployeeDayComment" ADD COLUMN     "endMin" INTEGER,
ADD COLUMN     "startMin" INTEGER;

WITH w AS (SELECT COALESCE((SELECT "hoursPerDay" FROM "CompanySettings" WHERE "id" = 'singleton'), 8) * 60 AS len)
UPDATE "EmployeeDayComment" c
SET "startMin" = CASE c."dayPart" WHEN 'after_lunch' THEN w.len / 2 ELSE 0 END,
    "endMin"   = CASE c."dayPart" WHEN 'pre_lunch' THEN w.len / 2 ELSE w.len END
FROM w
WHERE c."dayPart" IN ('pre_lunch', 'after_lunch');

ALTER TABLE "EmployeeDayComment" DROP COLUMN "dayPart";

-- CreateTable
CREATE TABLE "DaySegment" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "weekId" TEXT NOT NULL,
    "startMin" INTEGER NOT NULL,
    "endMin" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "projectId" TEXT,

    CONSTRAINT "DaySegment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DaySegment_weekId_date_idx" ON "DaySegment"("weekId", "date");

-- CreateIndex
CREATE INDEX "DaySegment_projectId_date_idx" ON "DaySegment"("projectId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "DaySegment_employeeId_date_startMin_key" ON "DaySegment"("employeeId", "date", "startMin");

-- AddForeignKey
ALTER TABLE "DaySegment" ADD CONSTRAINT "DaySegment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DaySegment" ADD CONSTRAINT "DaySegment_weekId_fkey" FOREIGN KEY ("weekId") REFERENCES "Week"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DaySegment" ADD CONSTRAINT "DaySegment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Copy the data ────────────────────────────────────────────────────────────
-- Same precedence the board used when it read the old tables: a full-day
-- absence wins outright, then half-day absences, then full-day assignments,
-- then half-day assignments — each only where nothing earlier overlaps it.
-- Separate statements, so every step sees the rows the steps before it wrote.

-- 1. Full-day absences.
WITH w AS (SELECT COALESCE((SELECT "hoursPerDay" FROM "CompanySettings" WHERE "id" = 'singleton'), 8) * 60 AS len)
INSERT INTO "DaySegment" ("id", "employeeId", "date", "weekId", "startMin", "endMin", "kind", "projectId")
SELECT gen_random_uuid()::text, a."employeeId", a."date", a."weekId", 0, w.len, a."status", NULL
FROM "Availability" a CROSS JOIN w
WHERE a."dayPart" = 'full_day' AND a."status" IN ('sick', 'vacation', 'school');

-- 2. Half-day absences (pre and post never overlap each other).
WITH w AS (SELECT COALESCE((SELECT "hoursPerDay" FROM "CompanySettings" WHERE "id" = 'singleton'), 8) * 60 AS len)
INSERT INTO "DaySegment" ("id", "employeeId", "date", "weekId", "startMin", "endMin", "kind", "projectId")
SELECT gen_random_uuid()::text, a."employeeId", a."date", a."weekId",
       CASE a."dayPart" WHEN 'after_lunch' THEN w.len / 2 ELSE 0 END,
       CASE a."dayPart" WHEN 'pre_lunch' THEN w.len / 2 ELSE w.len END,
       a."status", NULL
FROM "Availability" a CROSS JOIN w
WHERE a."dayPart" IN ('pre_lunch', 'after_lunch') AND a."status" IN ('sick', 'vacation', 'school')
  AND NOT EXISTS (SELECT 1 FROM "DaySegment" s WHERE s."employeeId" = a."employeeId" AND s."date" = a."date");

-- 3. Full-day assignments.
WITH w AS (SELECT COALESCE((SELECT "hoursPerDay" FROM "CompanySettings" WHERE "id" = 'singleton'), 8) * 60 AS len)
INSERT INTO "DaySegment" ("id", "employeeId", "date", "weekId", "startMin", "endMin", "kind", "projectId")
SELECT gen_random_uuid()::text, a."employeeId", a."date", a."weekId", 0, w.len, 'site', a."projectId"
FROM "Assignment" a CROSS JOIN w
WHERE a."dayPart" = 'full_day' AND a."projectId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "DaySegment" s WHERE s."employeeId" = a."employeeId" AND s."date" = a."date");

-- 4. Half-day assignments, where that half is still free.
WITH w AS (SELECT COALESCE((SELECT "hoursPerDay" FROM "CompanySettings" WHERE "id" = 'singleton'), 8) * 60 AS len)
INSERT INTO "DaySegment" ("id", "employeeId", "date", "weekId", "startMin", "endMin", "kind", "projectId")
SELECT gen_random_uuid()::text, a."employeeId", a."date", a."weekId",
       CASE a."dayPart" WHEN 'after_lunch' THEN w.len / 2 ELSE 0 END,
       CASE a."dayPart" WHEN 'pre_lunch' THEN w.len / 2 ELSE w.len END,
       'site', a."projectId"
FROM "Assignment" a CROSS JOIN w
WHERE a."dayPart" IN ('pre_lunch', 'after_lunch') AND a."projectId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "DaySegment" s
    WHERE s."employeeId" = a."employeeId" AND s."date" = a."date"
      AND s."startMin" < (CASE a."dayPart" WHEN 'pre_lunch' THEN w.len / 2 ELSE w.len END)
      AND (CASE a."dayPart" WHEN 'after_lunch' THEN w.len / 2 ELSE 0 END) < s."endMin"
  );

-- 5. Two touching halves with the same content are one segment (the board
--    keeps days normalized that way): stretch the first, drop the second.
CREATE TEMP TABLE "_segment_pairs" AS
SELECT a."id" AS "keepId", b."id" AS "dropId", b."endMin" AS "newEnd"
FROM "DaySegment" a
JOIN "DaySegment" b
  ON b."employeeId" = a."employeeId" AND b."date" = a."date"
 AND b."startMin" = a."endMin" AND b."kind" = a."kind"
 AND b."projectId" IS NOT DISTINCT FROM a."projectId";
DELETE FROM "DaySegment" WHERE "id" IN (SELECT "dropId" FROM "_segment_pairs");
UPDATE "DaySegment" s SET "endMin" = p."newEnd" FROM "_segment_pairs" p WHERE s."id" = p."keepId";
DROP TABLE "_segment_pairs";

-- ── Guarantees Prisma can't express ──────────────────────────────────────────
ALTER TABLE "DaySegment" ADD CONSTRAINT "DaySegment_span_check"
  CHECK ("startMin" >= 0 AND "endMin" > "startMin");
ALTER TABLE "DaySegment" ADD CONSTRAINT "DaySegment_kind_check"
  CHECK (("kind" = 'site' AND "projectId" IS NOT NULL) OR ("kind" IN ('sick', 'vacation', 'school') AND "projectId" IS NULL));

CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "DaySegment" ADD CONSTRAINT "DaySegment_no_overlap"
  EXCLUDE USING gist ("employeeId" WITH =, "date" WITH =, int4range("startMin", "endMin") WITH &&);
