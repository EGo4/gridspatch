-- Step 1: Drop the enum default (it references the enum type)
ALTER TABLE "Project" ALTER COLUMN "status" DROP DEFAULT;

-- Step 2: Convert the enum column to plain TEXT
ALTER TABLE "Project" ALTER COLUMN "status" TYPE TEXT USING "status"::TEXT;

-- Step 3: Rename old value not_active → inactive
UPDATE "Project" SET "status" = 'inactive' WHERE "status" = 'not_active';

-- Step 4: Set new default for future rows
ALTER TABLE "Project" ALTER COLUMN "status" SET DEFAULT 'planned';

-- Step 5: Drop the old Prisma-managed enum type
DROP TYPE "ProjectStatus";

-- Step 6: Create ProjectWeekStatus table
CREATE TABLE "ProjectWeekStatus" (
    "id"        TEXT         NOT NULL,
    "projectId" TEXT         NOT NULL,
    "weekId"    TEXT         NOT NULL,
    "status"    TEXT         NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectWeekStatus_pkey" PRIMARY KEY ("id")
);

-- Step 7: Foreign keys
ALTER TABLE "ProjectWeekStatus"
    ADD CONSTRAINT "ProjectWeekStatus_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProjectWeekStatus"
    ADD CONSTRAINT "ProjectWeekStatus_weekId_fkey"
    FOREIGN KEY ("weekId") REFERENCES "Week"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Step 8: Unique constraint + indexes
CREATE UNIQUE INDEX "ProjectWeekStatus_projectId_weekId_key" ON "ProjectWeekStatus"("projectId", "weekId");
CREATE INDEX "ProjectWeekStatus_projectId_idx" ON "ProjectWeekStatus"("projectId");
CREATE INDEX "ProjectWeekStatus_weekId_idx"    ON "ProjectWeekStatus"("weekId");
