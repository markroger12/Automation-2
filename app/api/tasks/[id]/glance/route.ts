import { route } from '@/lib/api';
import { notFound } from '@/lib/errors';
import { taskGlance } from '@/lib/tasks/board';

/** One article for the New UI Article Queue's panel: its steps, timings, photo and numbers (no article text). */
export const GET = route({}, async ({ params }) => {
  const glance = await taskGlance(params.id);
  if (!glance) throw notFound('Task');
  return glance;
});
