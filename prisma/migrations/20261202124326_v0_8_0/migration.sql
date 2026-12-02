-- AlterTable
ALTER TABLE "AnswerEditBatch" ADD COLUMN "clientSentAt" DATETIME;
ALTER TABLE "AnswerEditBatch" ADD COLUMN "pageId" TEXT;
ALTER TABLE "AnswerEditBatch" ADD COLUMN "sentPerfMs" INTEGER;

-- AlterTable
ALTER TABLE "AnswerEditGap" ADD COLUMN "clientSentAt" DATETIME;
ALTER TABLE "AnswerEditGap" ADD COLUMN "pageId" TEXT;
ALTER TABLE "AnswerEditGap" ADD COLUMN "sentPerfMs" INTEGER;

-- CreateTable
CREATE TABLE "AttemptEventBatch" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "historyId" INTEGER NOT NULL,
    "batchId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "sentPerfMs" INTEGER,
    "clientSentAt" DATETIME,
    "version" INTEGER NOT NULL,
    "events" JSONB NOT NULL,
    "eventCount" INTEGER NOT NULL,
    "byteCount" INTEGER NOT NULL,
    "lateMs" INTEGER,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttemptEventBatch_historyId_fkey" FOREIGN KEY ("historyId") REFERENCES "AnswerEditHistory" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_AnswerEditHistory" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "responseId" INTEGER NOT NULL,
    "editCount" INTEGER NOT NULL DEFAULT 0,
    "byteCount" INTEGER NOT NULL DEFAULT 0,
    "incompleteAt" DATETIME,
    "eventCount" INTEGER NOT NULL DEFAULT 0,
    "eventByteCount" INTEGER NOT NULL DEFAULT 0,
    "eventsIncompleteAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AnswerEditHistory_responseId_fkey" FOREIGN KEY ("responseId") REFERENCES "ResponseRef" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_AnswerEditHistory" ("byteCount", "createdAt", "editCount", "id", "incompleteAt", "responseId", "updatedAt") SELECT "byteCount", "createdAt", "editCount", "id", "incompleteAt", "responseId", "updatedAt" FROM "AnswerEditHistory";
DROP TABLE "AnswerEditHistory";
ALTER TABLE "new_AnswerEditHistory" RENAME TO "AnswerEditHistory";
CREATE UNIQUE INDEX "AnswerEditHistory_responseId_key" ON "AnswerEditHistory"("responseId");
CREATE TABLE "new_Exam" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "type" TEXT NOT NULL DEFAULT 'EXAM',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "slug" TEXT NOT NULL,
    "courseId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "preamble" TEXT,
    "format" TEXT NOT NULL DEFAULT 'MARKDOWN',
    "scheduledAt" DATETIME,
    "durationMs" INTEGER,
    "allowCodeRun" BOOLEAN,
    "answerHistory" BOOLEAN,
    "blockCopy" BOOLEAN NOT NULL DEFAULT false,
    "blockPaste" BOOLEAN NOT NULL DEFAULT false,
    "extraTimeMs" INTEGER NOT NULL DEFAULT 0,
    "gradesReleasedAt" DATETIME,
    "questionsFrozenAt" DATETIME,
    "authorId" TEXT NOT NULL,
    "rev" TEXT,
    "attachments" JSONB,
    "files" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Exam_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Exam_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User" ("username") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Exam" ("allowCodeRun", "answerHistory", "attachments", "authorId", "courseId", "createdAt", "description", "durationMs", "extraTimeMs", "files", "format", "gradesReleasedAt", "id", "preamble", "questionsFrozenAt", "rev", "scheduledAt", "slug", "status", "title", "type", "updatedAt") SELECT "allowCodeRun", "answerHistory", "attachments", "authorId", "courseId", "createdAt", "description", "durationMs", "extraTimeMs", "files", "format", "gradesReleasedAt", "id", "preamble", "questionsFrozenAt", "rev", "scheduledAt", "slug", "status", "title", "type", "updatedAt" FROM "Exam";
DROP TABLE "Exam";
ALTER TABLE "new_Exam" RENAME TO "Exam";
CREATE UNIQUE INDEX "Exam_courseId_slug_key" ON "Exam"("courseId", "slug");
CREATE TABLE "new_ExamException" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "examId" INTEGER NOT NULL,
    "username" TEXT NOT NULL,
    "extraTimeMs" INTEGER NOT NULL DEFAULT 0,
    "scheduledAt" DATETIME,
    "allowCopy" BOOLEAN NOT NULL DEFAULT false,
    "allowPaste" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ExamException_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ExamException_username_fkey" FOREIGN KEY ("username") REFERENCES "User" ("username") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ExamException" ("createdAt", "examId", "extraTimeMs", "id", "note", "scheduledAt", "updatedAt", "username") SELECT "createdAt", "examId", "extraTimeMs", "id", "note", "scheduledAt", "updatedAt", "username" FROM "ExamException";
DROP TABLE "ExamException";
ALTER TABLE "new_ExamException" RENAME TO "ExamException";
CREATE INDEX "ExamException_username_idx" ON "ExamException"("username");
CREATE UNIQUE INDEX "ExamException_examId_username_key" ON "ExamException"("examId", "username");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "AttemptEventBatch_historyId_receivedAt_idx" ON "AttemptEventBatch"("historyId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttemptEventBatch_historyId_batchId_key" ON "AttemptEventBatch"("historyId", "batchId");
