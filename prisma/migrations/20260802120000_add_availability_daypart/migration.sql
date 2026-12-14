-- DropIndex
DROP INDEX "Availability_employeeId_date_key";

-- AlterTable
ALTER TABLE "Availability" ADD COLUMN     "dayPart" "DayPart" NOT NULL DEFAULT 'full_day';

-- CreateIndex
CREATE UNIQUE INDEX "Availability_employeeId_date_dayPart_key" ON "Availability"("employeeId", "date", "dayPart");
