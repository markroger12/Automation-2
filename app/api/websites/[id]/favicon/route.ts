import { route } from '@/lib/api';
import { db } from '@/lib/db';
import { BLANK_PNG, siteIcon } from '@/lib/site-icons';

/**
 * A website's icon (favicon), found on the website itself and drawn again as a 128 px PNG (src/lib/site-icons.ts).
 * A site without one answers a 1 × 1 transparent PNG, not an error, so the page simply keeps the site's initials.
 */
export const GET = route({}, async ({ req, params }) => {
  const site = await db.website.findUnique({ where: { id: params.id }, select: { id: true, publicUrl: true } });
  const icon = site ? await siteIcon(site).catch(() => null) : null;
  const headers = { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff' };
  if (!icon) return new Response(new Uint8Array(BLANK_PNG), { headers: { ...headers, 'Cache-Control': 'private, max-age=600', 'X-Site-Icon': 'none' } });
  const etag = `"${icon.etag}"`;
  const cache = { ...headers, 'Cache-Control': 'private, max-age=3600', ETag: etag };
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: cache });
  return new Response(new Uint8Array(icon.png), { headers: cache });
});
