import { route } from '@/lib/api';
import { addKeywords, addKeywordsSchema, listKeywords } from '@/lib/keywords/library';

/** The keyword library (keywords used before are fetched first), with the websites each keyword is used on. */
export const GET = route({}, async ({ searchParams }) => listKeywords(Object.fromEntries(searchParams.entries())));

/** Add keywords in the owner's sheet format (or any format Bulk Campaigns reads). */
export const POST = route({ body: addKeywordsSchema }, async ({ body }) => addKeywords(body));
