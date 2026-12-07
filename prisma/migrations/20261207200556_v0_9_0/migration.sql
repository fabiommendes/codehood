-- DropIndex
DROP INDEX "Submission_responseId_questionId_kind_createdAt_idx";

-- CreateTable
CREATE TABLE "Component" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "courseId" INTEGER NOT NULL,
    "slug" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "files" TEXT NOT NULL,
    "servedBuildId" INTEGER,
    "rev" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Component_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Component_servedBuildId_fkey" FOREIGN KEY ("servedBuildId") REFERENCES "ComponentBuild" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ComponentBuild" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "sourceHash" TEXT NOT NULL,
    "builder" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'QUEUED',
    "tag" TEXT,
    "scriptHash" TEXT,
    "files" TEXT,
    "log" TEXT,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "Component_sourceHash_idx" ON "Component"("sourceHash");

-- CreateIndex
CREATE INDEX "Component_servedBuildId_idx" ON "Component"("servedBuildId");

-- CreateIndex
CREATE UNIQUE INDEX "Component_courseId_slug_key" ON "Component"("courseId", "slug");

-- CreateIndex
CREATE INDEX "ComponentBuild_state_createdAt_idx" ON "ComponentBuild"("state", "createdAt");

-- CreateIndex
CREATE INDEX "ComponentBuild_scriptHash_idx" ON "ComponentBuild"("scriptHash");

-- CreateIndex
CREATE UNIQUE INDEX "ComponentBuild_sourceHash_builder_key" ON "ComponentBuild"("sourceHash", "builder");

-- CreateIndex
CREATE INDEX "Submission_responseId_questionId_kind_createdAt_status_idx" ON "Submission"("responseId", "questionId", "kind", "createdAt", "status");
