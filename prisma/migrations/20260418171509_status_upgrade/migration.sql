-- Conditional: drop updatedAt default on ProjectWeekStatus if the table exists at this point.
-- (This migration was recorded out of order; the table is created in a later migration.)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'ProjectWeekStatus'
  ) THEN
    ALTER TABLE "ProjectWeekStatus" ALTER COLUMN "updatedAt" DROP DEFAULT;
  END IF;
END $$;
