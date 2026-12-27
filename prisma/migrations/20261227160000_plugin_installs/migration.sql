-- Plugins (owner request 2026-12-27): one new table for plugin installs; no existing data changes.
CREATE TABLE "PluginInstall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "batchId" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "link" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "slug" TEXT,
    "zipSha256" TEXT,
    "pluginName" TEXT,
    "pluginVersion" TEXT,
    "pluginFile" TEXT,
    "activate" BOOLEAN NOT NULL DEFAULT true,
    "replace" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "message" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "finishedAt" DATETIME,
    CONSTRAINT "PluginInstall_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "Website" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PluginInstall_websiteId_createdAt_idx" ON "PluginInstall"("websiteId", "createdAt");

CREATE INDEX "PluginInstall_batchId_idx" ON "PluginInstall"("batchId");
