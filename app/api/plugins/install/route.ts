import { route } from '@/lib/api';
import { installPlugin, installSchema } from '@/lib/plugins/service';

/** Install the checked plugin on the chosen websites (one job per website). */
export const POST = route({ body: installSchema }, async ({ body }) => installPlugin(body));
