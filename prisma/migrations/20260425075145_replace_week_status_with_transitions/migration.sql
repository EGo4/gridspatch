/*
  Warnings:

  - You are about to drop the `ProjectWeekStatus` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "ProjectWeekStatus" DROP CONSTRAINT "ProjectWeekStatus_projectId_fkey";

-- DropForeignKey
ALTER TABLE "ProjectWeekStatus" DROP CONSTRAINT "ProjectWeekStatus_weekId_fkey";

-- DropTable
DROP TABLE "ProjectWeekStatus";

-- CreateTable
CREATE TABLE "ProjectStatusTransition" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "weekStartDate" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectStatusTransition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectStatusTransition_projectId_idx" ON "ProjectStatusTransition"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectStatusTransition_projectId_weekStartDate_key" ON "ProjectStatusTransition"("projectId", "weekStartDate");

-- AddForeignKey
ALTER TABLE "ProjectStatusTransition" ADD CONSTRAINT "ProjectStatusTransition_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
