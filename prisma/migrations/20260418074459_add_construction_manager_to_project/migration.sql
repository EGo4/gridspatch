-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "constructionManagerId" TEXT;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_constructionManagerId_fkey" FOREIGN KEY ("constructionManagerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
