/**
 * npm run db:migrate — back up the existing database, then apply pending
 * Prisma migrations with `prisma migrate deploy` (never `migrate reset`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { dataDir, dataPaths, ensureDataDirs, projectRoot, resolveDatabaseUrl } from '../src/lib/paths';
import { loadEnv } from '../src/lib/env';
import { BackupSpaceError, KEEP_AUTOMATIC_BACKUPS, automaticBackupsBeyond, backupSpace, createBackup, formatBytes, freeBytes, pruneAutomaticBackups, removeIncompleteBackups } from '../src/lib/backup';

async function pendingMigrations(client: PrismaClient): Promise<string[]> {
  const dir = path.join(projectRoot(), 'prisma', 'migrations');
  const shipped = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  let applied: string[] = [];
  try {
    const rows = await client.$queryRawUnsafe<{ migration_name: string }[]>(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    );
    applied = rows.map((r) => r.migration_name);
  } catch {
    applied = [];
  }
  return shipped.filter((name) => !applied.includes(name));
}

/**
 * A migration that only adds (new tables, columns or indexes) and changes no existing data: it cannot lose anything,
 * so it may run without a backup when the drive has no room for one.
 */
export function isAdditiveMigration(sql: string): boolean {
  const statements = sql
    .replace(/--.*$/gm, '')
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean);
  return statements.length > 0 && statements.every((x) => /^CREATE\s+(UNIQUE\s+)?INDEX\s/i.test(x) || /^CREATE\s+TABLE\s/i.test(x) || /^ALTER\s+TABLE\s+\S+\s+ADD\s+COLUMN\s/i.test(x));
}

function migrationSql(name: string): string {
  return fs.readFileSync(path.join(projectRoot(), 'prisma', 'migrations', name, 'migration.sql'), 'utf8');
}

/** Room the update itself needs in the database (new indexes and columns), besides any backup. */
const MIGRATE_MIN_FREE = 64 * 1024 ** 2;

function logPruned(pruned: { removed: string[]; freedBytes: number }, why: string): void {
  if (pruned.removed.length) console.log(`  Removed ${pruned.removed.length} older automatic backup(s) ${why} (${formatBytes(pruned.freedBytes)} freed): ${pruned.removed.join(', ')}.`);
}

/**
 * At every start: unfinished backups of an earlier start are removed (owner report 2026-12-28), and of the automatic
 * backups made before updates only the newest 3 stay (owner decision 2026-12-29). The owner's own backups stay.
 */
export function tidyBackups(): void {
  const cleaned = removeIncompleteBackups();
  if (cleaned.removed.length) console.log(`  Removed ${cleaned.removed.length} unfinished backup(s) left by an earlier start (${formatBytes(cleaned.freedBytes)} freed): ${cleaned.removed.join(', ')}.`);
  logPruned(pruneAutomaticBackups(), `(the newest ${KEEP_AUTOMATIC_BACKUPS} are kept)`);
}

/**
 * The backup before pending migrations (owner report 2026-12-28: the backup filled the drive and the app did not
 * start). The newest 3 automatic backups stay, the new one included. When the drive has no room for a backup, updates
 * that only add run without one, and any other update stops with what to free (nothing is changed).
 */
export async function backupBeforeMigrating(client: PrismaClient, dbFile: string, pending: string[]): Promise<void> {
  let space = backupSpace(dbFile);
  let shortOfSpace = space.free !== null && space.free < space.needed;
  // No room for the new backup: the oldest of the 3 kept automatic backups makes room first, when that is enough
  // (the new one then is the third). Otherwise nothing is removed for it.
  if (shortOfSpace && space.free !== null && space.free + automaticBackupsBeyond(KEEP_AUTOMATIC_BACKUPS - 1) >= space.needed) {
    logPruned(pruneAutomaticBackups(KEEP_AUTOMATIC_BACKUPS - 1), 'to make room for the new one');
    space = backupSpace(dbFile);
    shortOfSpace = space.free !== null && space.free < space.needed;
  }
  if (!shortOfSpace) {
    try {
      const dir = await createBackup(client, 'pre-migrate');
      console.log(`  ${pending.length} pending migration(s). Backup saved: ${path.relative(projectRoot(), dir)}`);
      logPruned(pruneAutomaticBackups(), `(the newest ${KEEP_AUTOMATIC_BACKUPS} are kept)`);
      return;
    } catch (error) {
      if (!(error instanceof BackupSpaceError)) throw error;
      space = backupSpace(dbFile);
      shortOfSpace = true;
    }
  }
  const freeText = space.free === null ? 'the drive is full' : `${formatBytes(space.free)} free on the drive`;
  if (shortOfSpace && pending.every((name) => isAdditiveMigration(migrationSql(name))) && (freeBytes(path.dirname(dbFile)) ?? 0) >= MIGRATE_MIN_FREE) {
    console.log(`  Not enough free space for a backup (${freeText}, about ${formatBytes(space.needed)} needed). The ${pending.length} pending update(s) only add new tables, columns or indexes and change no existing data, so they run without one. ${space.hint}`);
    return;
  }
  throw new Error(`Not enough free space for the backup that is made before updating your data: ${freeText}, about ${formatBytes(space.needed)} needed (the size of your database). ${space.hint} Then start the app again. Nothing was changed.`);
}

export async function runMigrations(): Promise<void> {
  loadEnv();
  ensureDataDirs();
  const url = resolveDatabaseUrl();
  const dbFile = url.slice('file:'.length).split('?')[0];
  // Every shipped migration is applied already: the Prisma CLI is not started at all (a faster start).
  let upToDate = false;
  tidyBackups();
  if (fs.existsSync(dbFile) && fs.statSync(dbFile).size > 0) {
    const client = new PrismaClient({ datasources: { db: { url } } });
    try {
      const pending = await pendingMigrations(client);
      if (pending.length > 0) {
        await backupBeforeMigrating(client, dbFile, pending);
      } else {
        console.log('  No pending migrations — no backup needed.');
        upToDate = true;
      }
    } finally {
      await client.$disconnect();
    }
  } else {
    console.log('  No existing database — a new one will be created.');
  }
  if (!upToDate) {
    const prismaCli = path.join(projectRoot(), 'node_modules', 'prisma', 'build', 'index.js');
    // Owner report (2026-11-12, the app installed in C:\Program Files): the Prisma CLI made a cache folder inside the
    // installation (node_modules\.cache\prisma), which Windows refuses there (EPERM), so the app did not start. Its
    // caches go to the data folder instead (CACHE_DIR, JITI_FS_CACHE), never into the program's own folder.
    const cache = path.join(dataDir(), 'cache');
    fs.mkdirSync(cache, { recursive: true });
    const result = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
      cwd: projectRoot(),
      env: { ...process.env, DATABASE_URL: `file:${dbFile}`, CACHE_DIR: process.env.CACHE_DIR || cache, JITI_FS_CACHE: process.env.JITI_FS_CACHE || path.join(cache, 'jiti') },
      stdio: 'inherit',
    });
    if (result.status !== 0) throw new Error(`prisma migrate deploy failed (see output above). Your data was not reset; a backup is in ${dataPaths.backups()}.`);
  }
  const client = new PrismaClient({ datasources: { db: { url } } });
  try {
    await client.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
  } finally {
    await client.$disconnect();
  }
  console.log(`  Database ready: ${path.relative(projectRoot(), dataPaths.db())}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  runMigrations().catch((error) => {
    console.error('✖', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
