-- CreateIndex
CREATE INDEX "ArticleTask_list_idx" ON "ArticleTask"("status", "updatedAt", "createdAt", "seoScore", "websiteId", "moduleKey", "campaignId", "source", "keyword", "selectedTitle", "seoTitle", "id");
