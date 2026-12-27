import { route } from '@/lib/api';
import { suggestKeywords, suggestKeywordsSchema } from '@/lib/keywords/library';

/** Random keywords from the library that are not used on the website yet. */
export const POST = route({ body: suggestKeywordsSchema }, async ({ body }) => suggestKeywords(body));
