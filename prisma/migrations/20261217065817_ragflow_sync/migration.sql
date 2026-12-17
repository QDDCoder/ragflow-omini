-- CreateEnum
CREATE TYPE "SyncStatus" AS ENUM ('PENDING', 'SYNCED', 'FAILED');

-- AlterTable
ALTER TABLE "Entry" ADD COLUMN     "datasetId" TEXT,
ADD COLUMN     "ragflowDocumentId" TEXT,
ADD COLUMN     "syncError" TEXT,
ADD COLUMN     "syncStatus" "SyncStatus",
ADD COLUMN     "syncedVersion" INTEGER;

-- CreateTable
CREATE TABLE "KnowledgeDataset" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ragflowDatasetId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeDataset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeDataset_ragflowDatasetId_key" ON "KnowledgeDataset"("ragflowDatasetId");

-- AddForeignKey
ALTER TABLE "Entry" ADD CONSTRAINT "Entry_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "KnowledgeDataset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeDataset" ADD CONSTRAINT "KnowledgeDataset_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
