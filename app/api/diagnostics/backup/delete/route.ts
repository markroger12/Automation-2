import { z } from 'zod';
import { route } from '@/lib/api';
import { deleteBackup } from '@/lib/backup';
import { audit } from '@/lib/audit';

/** Delete one backup the owner chose (owner report 2026-12-28: backups had filled the drive). */
export const POST = route({ body: z.object({ name: z.string().min(1).max(120) }) }, async ({ body }) => {
  const res = deleteBackup(body.name);
  await audit('backup.delete', 'Backup', body.name, { freedBytes: res.freedBytes });
  return { ok: true, freedBytes: res.freedBytes };
});
