-- AlterEnum
ALTER TYPE "EntryStatus" ADD VALUE 'WITHDRAWN';

-- AlterTable
ALTER TABLE "Entry" ADD COLUMN     "deletedAt" TIMESTAMP(3);
