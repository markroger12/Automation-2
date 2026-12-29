import { route } from '@/lib/api';
import { boardSummary } from '@/lib/tasks/board';
import { taskListQuerySchema } from '@/lib/tasks/query';

/**
 * The four cards of the New UI Article Queue. `since` is the start of the owner's day (their clock); `websiteId`,
 * `moduleKey` and `q` are the board's filters (the cards count what the list would show).
 */
export const GET = route({}, async ({ searchParams }) => {
  const raw = searchParams.get('since');
  const parsed = raw ? new Date(raw) : null;
  const now = new Date();
  const fallback = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const since = parsed && !Number.isNaN(parsed.getTime()) && parsed <= now && now.getTime() - parsed.getTime() <= 36 * 3_600_000 ? parsed : fallback;
  const filter = taskListQuerySchema.parse({
    websiteId: searchParams.get('websiteId') || undefined,
    moduleKey: searchParams.get('moduleKey') || undefined,
    q: searchParams.get('q')?.trim() || undefined,
  });
  return boardSummary(since, now, { websiteId: filter.websiteId, moduleKey: filter.moduleKey, q: filter.q });
});
