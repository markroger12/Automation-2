import { route } from '@/lib/api';
import { setKeywordsInfo, setKeywordsInfoSchema } from '@/lib/keywords/library';

/** Set the language (English / German) or type (Celebrity / Tigram) of keywords. */
export const POST = route({ body: setKeywordsInfoSchema }, async ({ body }) => setKeywordsInfo(body));
