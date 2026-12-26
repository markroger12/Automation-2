import { z } from 'zod';
import { route } from '@/lib/api';
import { regenerableSteps } from '@/lib/tasks/actions';

const schema = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(1000) });

/** The steps that can be regenerated for the selected articles, with how many have each and have reached it. */
export const POST = route({ body: schema }, async ({ body }) => regenerableSteps(body.ids));
