import { route } from '@/lib/api';
import { boardSummary } from '@/lib/tasks/board';

/** The four cards of the New UI Article Queue. `since` is the start of the owner's day (their clock). */
export const GET = route({}, async ({ searchParams }) => {
  const raw = searchParams.get('since');
  const parsed = raw ? new Date(raw) : null;
  const now = new Date();
  const fallback = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const since = parsed && !Number.isNaN(parsed.getTime()) && parsed <= now && now.getTime() - parsed.getTime() <= 36 * 3_600_000 ? parsed : fallback;
  return boardSummary(since, now);
});
