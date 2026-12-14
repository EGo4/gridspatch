-- Reconcile pre-existing drift: "locale" was added to "UserPreference" outside
-- of migration history (no-op if already present).
ALTER TABLE "UserPreference" ADD COLUMN IF NOT EXISTS "locale" TEXT;

-- CreateTable
CREATE TABLE "EmployeeDayComment" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "authorId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeDayComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeeDayComment_employeeId_date_idx" ON "EmployeeDayComment"("employeeId", "date");

-- AddForeignKey
ALTER TABLE "EmployeeDayComment" ADD CONSTRAINT "EmployeeDayComment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDayComment" ADD CONSTRAINT "EmployeeDayComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
