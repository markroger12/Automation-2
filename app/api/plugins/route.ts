import { route } from '@/lib/api';
import { listInstalls } from '@/lib/plugins/service';

/** The latest plugin installs with their result. */
export const GET = route({}, async () => listInstalls());
