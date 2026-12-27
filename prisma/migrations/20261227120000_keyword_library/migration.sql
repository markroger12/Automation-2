-- Keyword library (owner request 2026-12-27): one new table; no existing data changes.
CREATE TABLE "KeywordEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "keyword" TEXT NOT NULL,
    "normalizedKeyword" TEXT NOT NULL,
    "secondaryKeywords" TEXT NOT NULL DEFAULT '[]',
    "title" TEXT,
    "relatedDetails" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "removedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "KeywordEntry_normalizedKeyword_key" ON "KeywordEntry"("normalizedKeyword");
