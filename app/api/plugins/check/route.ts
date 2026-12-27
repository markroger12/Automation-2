import { route } from '@/lib/api';
import { checkPlugin, checkSchema } from '@/lib/plugins/service';

/** Check a plugin link before installing: a wordpress.org plugin, or a ZIP that is downloaded and checked. */
export const POST = route({ body: checkSchema }, async ({ body }) => checkPlugin(body));
