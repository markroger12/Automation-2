import fs from 'node:fs';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { dataDir, dataPaths, safeJoin } from './paths';

export interface BackupManifest {
  createdAt: string;
  reason: string;
  database: string;
  media: boolean;
  appVersion: string;
}

/**
 * A backup's folder: `<time>-<reason>`, as every backup has been named since backups exist. The other folders in
 * `data\backups` are not backups and are never listed, cleaned or deleted here: `deleted-articles` (reports of deleted
 * articles) and `migrations` (what undoes an older update).
 */
const BACKUP_FOLDER = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[\w-]+$/;
export const isBackupFolderName = (name: string): boolean => BACKUP_FOLDER.test(name);

/** The backups the app makes before an update (the owner's own backups are `dashboard` or `manual`). */
export const AUTOMATIC_REASON = 'pre-migrate';
/** Owner decision 2026-12-29: of the automatic backups, the newest 3 are kept; the owner's own are never removed. */
export const KEEP_AUTOMATIC_BACKUPS = 3;

function stamp(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

/** “1.4 GB”, “312 MB”. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Free bytes on the drive that holds `dir` (null where the system cannot tell). */
export function freeBytes(dir: string): number | null {
  try {
    const s = fs.statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

function fileSize(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/** About how much room a backup of the database takes (the database with its write-ahead log, and a margin). */
export function backupBytesNeeded(dbFile = dataPaths.db()): number {
  return fileSize(dbFile) + fileSize(`${dbFile}-wal`) + 64 * 1024 ** 2;
}

/** A whole SQLite file: its header is there and gives exactly the file's size (a backup that stopped half-way does not). */
export function isCompleteSqliteFile(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const h = Buffer.alloc(100);
    if (fs.readSync(fd, h, 0, 100, 0) < 100 || h.toString('latin1', 0, 16) !== 'SQLite format 3\u0000') return false;
    const pageSize = h.readUInt16BE(16) === 1 ? 65536 : h.readUInt16BE(16);
    const pages = h.readUInt32BE(28);
    // The page count in the header is valid only where this matches the change counter.
    return h.readUInt32BE(92) === h.readUInt32BE(24) && pages > 0 && pages * pageSize === fs.fstatSync(fd).size;
  } catch {
    return false;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** The backup could not be written because the drive is full. */
export class BackupSpaceError extends Error {}

const PARTIAL_FILES = ['app.db', 'app.db-journal', 'app.db-wal', 'app.db-shm'];

/** Remove what an unfinished backup wrote in its folder (the folder too when nothing else is in it). */
function removePartial(dir: string): number {
  let freed = 0;
  for (const f of PARTIAL_FILES) {
    const file = path.join(dir, f);
    freed += fileSize(file);
    fs.rmSync(file, { force: true });
  }
  try {
    fs.rmdirSync(dir);
  } catch {
    /* other files are in it: kept */
  }
  return freed;
}

/**
 * Owner report 2026-12-28 (“The data could not be prepared … database or disk is full”): a backup that stopped
 * half-way (the drive was full, or the app was closed) left a partial database in its folder, which may hold the
 * drive's last free space. Such a folder has no manifest.json (written last by every backup, since backups exist) and no
 * whole database file; only its partial files are removed, never a finished backup. Folders younger than `minAgeMs`
 * are left alone (a backup may be being made right now).
 */
export function removeIncompleteBackups(minAgeMs = 2 * 60_000): { removed: string[]; freedBytes: number } {
  const root = dataPaths.backups();
  const out = { removed: [] as string[], freedBytes: 0 };
  if (!fs.existsSync(root)) return out;
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory() || !isBackupFolderName(d.name)) continue;
    const dir = safeJoin(root, d.name);
    if (fs.existsSync(path.join(dir, 'manifest.json'))) continue;
    if (Date.now() - fs.statSync(dir).mtimeMs < minAgeMs) continue;
    const db = path.join(dir, 'app.db');
    if (fs.existsSync(db) && isCompleteSqliteFile(db)) continue;
    const freed = removePartial(dir);
    if (freed === 0 && fs.existsSync(dir)) continue; // nothing of a backup in it
    out.freedBytes += freed;
    out.removed.push(d.name);
  }
  return out;
}

function folderBytes(dir: string): number {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? folderBytes(path.join(dir, e.name)) : fileSize(path.join(dir, e.name));
  return n;
}

/** The finished automatic backups, newest first. */
function automaticBackups() {
  const when = (b: { name: string; manifest: BackupManifest | null }) => Date.parse(b.manifest?.createdAt ?? '') || 0;
  return listBackups()
    .filter((b) => isBackupFolderName(b.name) && b.manifest?.reason === AUTOMATIC_REASON)
    .sort((a, b) => when(b) - when(a) || b.name.localeCompare(a.name));
}

/** What removing the automatic backups after the newest `keep` would free (to see whether the next backup then fits). */
export function automaticBackupsBeyond(keep: number): number {
  return automaticBackups()
    .slice(keep)
    .reduce((n, b) => n + folderBytes(safeJoin(dataPaths.backups(), b.name)), 0);
}

/**
 * Owner decision 2026-12-29 (“keep newest 3”): the automatic backups made before updates pile up (one full copy of
 * the data per update, which filled the owner's drive); only the newest `keep` finished ones stay. Backups the owner
 * made (Logs / Diagnostics, `npm run db:backup`), unfinished ones and other folders are never removed here.
 */
export function pruneAutomaticBackups(keep = KEEP_AUTOMATIC_BACKUPS): { removed: string[]; freedBytes: number } {
  const out = { removed: [] as string[], freedBytes: 0 };
  for (const b of automaticBackups().slice(Math.max(1, keep))) {
    const dir = safeJoin(dataPaths.backups(), b.name);
    const bytes = folderBytes(dir);
    fs.rmSync(dir, { recursive: true, force: true });
    out.freedBytes += bytes;
    out.removed.push(b.name);
  }
  return out;
}

/** The backups' space and the drive's free space, with what to do when the next backup does not fit. */
export function backupSpace(dbFile = dataPaths.db()): { free: number | null; needed: number; backupsBytes: number; backups: number; hint: string } {
  const all = listBackups();
  const backupsBytes = all.reduce((n, b) => n + b.sizeBytes, 0);
  const free = freeBytes(fs.existsSync(dataPaths.backups()) ? dataPaths.backups() : dataDir());
  const needed = backupBytesNeeded(dbFile);
  const hint = all.length
    ? `Backups in ${dataPaths.backups()} take ${formatBytes(backupsBytes)} (${all.length} folder${all.length === 1 ? '' : 's'}). Delete older backup folders there (keep the newest one or two), or free space on the drive.`
    : 'Free space on the drive that holds the data folder.';
  return { free, needed, backupsBytes, backups: all.length, hint };
}

/**
 * Consistent online backup with `VACUUM INTO` (safe while the worker writes,
 * WAL included). Optionally copies generated media. Profile directories are
 * credentials and are never included.
 */
export async function createBackup(client: PrismaClient, reason: string, options: { media?: boolean } = {}): Promise<string> {
  const dir = path.join(dataPaths.backups(), `${stamp()}-${reason.replace(/[^a-z0-9-]+/gi, '-').slice(0, 40)}`);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, 'app.db');
  const sqlPath = target.split(path.sep).join('/').replace(/'/g, "''");
  try {
    await client.$executeRawUnsafe(`VACUUM INTO '${sqlPath}'`);
  } catch (error) {
    // An unfinished backup is no backup: its partial file is removed at once (it may hold the drive's last free space).
    removePartial(dir);
    const message = error instanceof Error ? error.message : String(error);
    if (/disk is full|SQLITE_FULL|Code: `13`/i.test(message)) {
      const space = backupSpace();
      throw new BackupSpaceError(`Not enough free space for a backup of your data: ${space.free === null ? 'the drive is full' : `${formatBytes(space.free)} free on the drive`}, about ${formatBytes(space.needed)} needed. ${space.hint}`);
    }
    throw error;
  }
  if (options.media && fs.existsSync(dataPaths.media())) {
    fs.cpSync(dataPaths.media(), path.join(dir, 'media'), { recursive: true });
  }
  const manifest: BackupManifest = { createdAt: new Date().toISOString(), reason, database: 'app.db', media: Boolean(options.media), appVersion: '3.0.0' };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return dir;
}

export function listBackups(): { name: string; manifest: BackupManifest | null; sizeBytes: number }[] {
  if (!fs.existsSync(dataPaths.backups())) return [];
  return fs
    .readdirSync(dataPaths.backups(), { withFileTypes: true })
    .filter((d) => d.isDirectory() && (isBackupFolderName(d.name) || fs.existsSync(path.join(dataPaths.backups(), d.name, 'manifest.json'))))
    .map((d) => {
      const dir = path.join(dataPaths.backups(), d.name);
      let manifest: BackupManifest | null = null;
      try {
        manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as BackupManifest;
      } catch {
        manifest = null;
      }
      let sizeBytes = 0;
      try {
        sizeBytes = fs.statSync(path.join(dir, 'app.db')).size;
      } catch {
        sizeBytes = 0;
      }
      return { name: d.name, manifest, sizeBytes };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/** Delete one backup the owner chose (Recovery → Local backups). Only a folder listed as a backup. */
export function deleteBackup(name: string): { freedBytes: number } {
  const found = /^[\w.-]+$/.test(name) ? listBackups().find((b) => b.name === name) : undefined;
  if (!found) throw new Error(`No backup named "${name}".`);
  const dir = safeJoin(dataPaths.backups(), found.name);
  fs.rmSync(dir, { recursive: true, force: true });
  return { freedBytes: found.sizeBytes };
}

/**
 * Restore a backup into data/app.db. Must run with the dashboard and worker
 * stopped. The current database is first moved aside (never deleted).
 */
export function restoreBackup(name: string): { restoredFrom: string; previousSavedAs: string | null } {
  const dir = safeJoin(dataPaths.backups(), name);
  const source = path.join(dir, 'app.db');
  if (!fs.existsSync(source)) throw new Error(`Backup "${name}" has no app.db`);
  const db = dataPaths.db();
  let previous: string | null = null;
  if (fs.existsSync(db)) {
    previous = path.join(dataDir(), `app.db.before-restore-${stamp()}`);
    fs.renameSync(db, previous);
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(db + suffix)) fs.renameSync(db + suffix, previous + suffix);
    }
  }
  fs.copyFileSync(source, db);
  if (fs.existsSync(path.join(dir, 'media'))) {
    fs.cpSync(path.join(dir, 'media'), dataPaths.media(), { recursive: true, force: false, errorOnExist: false });
  }
  return { restoredFrom: dir, previousSavedAs: previous };
}
