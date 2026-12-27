-- Keywords by language and type (owner request 2026-12-28): new nullable columns; the app fills them, with ChatGPT
-- confirming what the app could only guess.
ALTER TABLE "KeywordEntry" ADD COLUMN "language" TEXT;
ALTER TABLE "KeywordEntry" ADD COLUMN "kind" TEXT;
ALTER TABLE "KeywordEntry" ADD COLUMN "languageSource" TEXT;
ALTER TABLE "KeywordEntry" ADD COLUMN "kindSource" TEXT;
ALTER TABLE "KeywordEntry" ADD COLUMN "checkResponseId" TEXT;
ALTER TABLE "KeywordEntry" ADD COLUMN "checkIndex" INTEGER;
