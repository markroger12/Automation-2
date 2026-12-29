import { route } from '@/lib/api';
import { shellStatus } from '@/lib/tasks/board';

/** The New UI side menu's live status: ChatGPT, Search Console, the worker, article counts per website. */
export const GET = route({}, async () => shellStatus());
