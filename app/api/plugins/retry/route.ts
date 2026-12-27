import { route } from '@/lib/api';
import { retryInstalls, retrySchema } from '@/lib/plugins/service';

export const POST = route({ body: retrySchema }, async ({ body }) => retryInstalls(body));
