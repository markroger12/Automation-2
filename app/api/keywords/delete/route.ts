import { route } from '@/lib/api';
import { deleteKeywords, deleteKeywordsSchema } from '@/lib/keywords/library';

export const POST = route({ body: deleteKeywordsSchema }, async ({ body }) => deleteKeywords(body));
