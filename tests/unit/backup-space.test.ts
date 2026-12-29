import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb } from '../helpers/test-db';
import { dataPaths } from '@/lib/paths';

/**
 * Owner report (2026-12-28): after an update the app showed “The data could not be prepared … database or disk is
 * full”. The backup made before updating the data did not fit on the drive (backups had filled it), and the half-written
 * copy took the drive's last free space.
 */
let client: PrismaClient;
let file: string;
let backup: typeof import('@/lib/backup');
let migrate: typeof import('../../scripts/migrate');
const GB = 1024 ** 3;

function lowSpace(freeBytes: number) {
  return vi.spyOn(fs, 'statfsSync').mockReturnValue({ bavail: freeBytes / 4096, bsize: 4096 } as unknown as fs.StatsFs);
}

function makeFolder(name: string, files: Record<string, Buffer | string>, ageMs = 60 * 60_000): string {
  const dir = path.join(dataPaths.backups(), name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), content);
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(dir, t, t);
  return dir;
}

beforeAll(async () => {
  ({ client, file } = await setupTestDb());
  backup = await import('@/lib/backup');
  migrate = await import('../../scripts/migrate');
});

afterEach(() => vi.restoreAllMocks());

describe('backups and free space', () => {
  it('knows a whole database file from one a backup stopped writing half-way', async () => {
    const dir = await backup.createBackup(client, 'check');
    const whole = path.join(dir, 'app.db');
    expect(fs.existsSync(path.join(dir, 'manifest.json'))).toBe(true);
    expect(backup.isCompleteSqliteFile(whole)).toBe(true);
    expect(backup.isCompleteSqliteFile(file)).toBe(true);
    const bytes = fs.readFileSync(whole);
    const cut = path.join(dir, 'cut.db');
    fs.writeFileSync(cut, bytes.subarray(0, Math.floor(bytes.length / 2)));
    expect(backup.isCompleteSqliteFile(cut)).toBe(false);
    fs.writeFileSync(cut, Buffer.alloc(8192));
    expect(backup.isCompleteSqliteFile(cut)).toBe(false);
    fs.rmSync(dir, { recursive: true });
  });

  it('removes only unfinished backups: never a finished one, one with a whole database, or one being made now', async () => {
    const whole = fs.readFileSync(file);
    const half = whole.subarray(0, Math.floor(whole.length / 2));
    const finished = makeFolder('2026-12-01T00-00-00-000Z-pre-migrate', { 'app.db': half, 'manifest.json': '{}' });
    const noManifestButWhole = makeFolder('2026-12-02T00-00-00-000Z-manual', { 'app.db': whole });
    const unfinished = makeFolder('2026-12-03T00-00-00-000Z-pre-migrate', { 'app.db': half, 'app.db-journal': 'x' });
    const empty = makeFolder('2026-12-04T00-00-00-000Z-pre-migrate', {});
    const beingMade = makeFolder('2026-12-05T00-00-00-000Z-pre-migrate', { 'app.db': half }, 10_000);
    const withOtherFiles = makeFolder('2026-12-06T00-00-00-000Z-pre-migrate', { 'app.db': half, 'notes.txt': 'mine' });
    const res = backup.removeIncompleteBackups();
    expect(res.removed.sort()).toEqual([path.basename(unfinished), path.basename(empty), path.basename(withOtherFiles)].sort());
    expect(res.freedBytes).toBe(half.length * 2 + 1);
    expect(fs.existsSync(path.join(finished, 'app.db'))).toBe(true);
    expect(fs.existsSync(path.join(noManifestButWhole, 'app.db'))).toBe(true);
    expect(fs.existsSync(path.join(beingMade, 'app.db'))).toBe(true);
    expect(fs.existsSync(unfinished)).toBe(false);
    expect(fs.existsSync(empty)).toBe(false);
    // Only the partial database goes; the owner's own file and its folder stay.
    expect(fs.readdirSync(withOtherFiles)).toEqual(['notes.txt']);
    for (const d of [finished, noManifestButWhole, beingMade, withOtherFiles]) fs.rmSync(d, { recursive: true });
  });

  it('a backup that does not fit removes its half-written copy and says what to free', async () => {
    let written = '';
    const full = {
      $executeRawUnsafe: async (sql: string) => {
        written = /VACUUM INTO '(.+)'/.exec(sql)![1];
        fs.writeFileSync(written, Buffer.alloc(100_000));
        throw new Error('Invalid `prisma.$executeRawUnsafe()` invocation:\n\nRaw query failed. Code: `13`. Message: `database or disk is full`');
      },
    } as unknown as PrismaClient;
    lowSpace(10 * 1024 ** 2);
    const err = await backup.createBackup(full, 'pre-migrate').catch((e: Error) => e);
    expect(err).toBeInstanceOf(backup.BackupSpaceError);
    expect((err as Error).message).toMatch(/^Not enough free space for a backup of your data: 10 MB free on the drive, about \d+ MB needed\. /);
    expect(fs.existsSync(written)).toBe(false);
    expect(fs.existsSync(path.dirname(written))).toBe(false);
    // Any other failure is passed on as it is (its partial file removed too).
    const broken = { $executeRawUnsafe: async () => Promise.reject(new Error('no such table')) } as unknown as PrismaClient;
    await expect(backup.createBackup(broken, 'x')).rejects.toThrow('no such table');
    expect(backup.listBackups().filter((b) => b.name.endsWith('-x'))).toEqual([]);
  });

  it('knows updates that only add (new tables, columns, indexes) from ones that change existing data', () => {
    const dir = path.join(process.cwd(), 'prisma', 'migrations');
    const sql = (name: string) => fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8');
    expect(migrate.isAdditiveMigration(sql('20261228140000_task_list_index'))).toBe(true);
    expect(migrate.isAdditiveMigration(sql('20261228120000_keyword_language_kind'))).toBe(true);
    expect(migrate.isAdditiveMigration(sql('20261227160000_plugin_installs'))).toBe(true);
    const rebuilds = fs.readdirSync(dir).filter((n) => fs.existsSync(path.join(dir, n, 'migration.sql')) && /INSERT INTO "new_/.test(sql(n)));
    expect(rebuilds.length).toBeGreaterThan(0);
    for (const n of rebuilds) expect(migrate.isAdditiveMigration(sql(n)), n).toBe(false);
    expect(migrate.isAdditiveMigration('-- x\nUPDATE "ArticleTask" SET "status" = \'QUEUED\';')).toBe(false);
    expect(migrate.isAdditiveMigration('DROP INDEX "x";')).toBe(false);
    expect(migrate.isAdditiveMigration('')).toBe(false);
  });

  it('before updating: a backup when it fits; without room, additive updates run without one and others stop', async () => {
    const before = backup.listBackups().length;
    await migrate.backupBeforeMigrating(client, file, ['20261228140000_task_list_index']);
    expect(backup.listBackups().length).toBe(before + 1);

    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    lowSpace(200 * 1024 ** 2);
    // A 1 GB database (an empty placeholder file of that size: it takes no room on the disk).
    const big = path.join(path.dirname(file), 'big', 'app.db');
    fs.mkdirSync(path.dirname(big), { recursive: true });
    fs.writeFileSync(big, '');
    fs.truncateSync(big, GB);
    await migrate.backupBeforeMigrating(client, big, ['20261228140000_task_list_index', '20261228120000_keyword_language_kind']);
    expect(backup.listBackups().length).toBe(before + 1);
    expect(log.mock.calls.flat().join('\n')).toMatch(/Not enough free space for a backup \(200 MB free on the drive, about \d+(\.\d)? (MB|GB) needed\)\. The 2 pending update\(s\) only add new tables, columns or indexes and change no existing data, so they run without one\. Backups in .+ take .+ \(1 folder\)\. Delete older backup folders there/);

    const rebuild = fs.readdirSync(path.join(process.cwd(), 'prisma', 'migrations')).find((n) => /INSERT INTO "new_/.test(fs.readFileSync(path.join(process.cwd(), 'prisma', 'migrations', n, 'migration.sql'), 'utf8')))!;
    await expect(migrate.backupBeforeMigrating(client, big, ['20261228140000_task_list_index', rebuild])).rejects.toThrow(/^Not enough free space for the backup that is made before updating your data: 200 MB free on the drive, .+ Then start the app again\. Nothing was changed\.$/);
    // Too little room even for the update itself: nothing runs.
    lowSpace(10 * 1024 ** 2);
    await expect(migrate.backupBeforeMigrating(client, big, ['20261228140000_task_list_index'])).rejects.toThrow(/Nothing was changed/);
    fs.rmSync(path.dirname(big), { recursive: true });
  });

  it('warns on every page when the drive is almost full, with the backups to delete', async () => {
    const health = await import('@/lib/health');
    expect(health.diskSpaceWarning(1)).toBeNull();
    lowSpace(300 * 1024 ** 2);
    expect(health.diskSpaceWarning(1)).toBeNull(); // the last minute's answer is kept
    const w = health.diskSpaceWarning(120_000);
    expect(w).toMatchObject({ tone: 'warning', title: 'The drive with your data is almost full: 300 MB free', href: '/recovery#backups', action: 'Backups' });
    expect(w!.detail).toMatch(/^Soon the next app update cannot make its backup of your data \(about \d+ MB\)\. Backups in .+ take .+\. Delete older backup folders there/);
    lowSpace(30 * 1024 ** 2);
    expect(health.diskSpaceWarning(240_000)).toMatchObject({ tone: 'danger', title: 'The drive with your data is almost full: 30 MB free' });
    expect(health.diskSpaceWarning(240_000)!.detail).toMatch(/^The next app update cannot make its backup of your data/);
  });

  it('deletes a backup the owner chose, and nothing else', () => {
    const [newest] = backup.listBackups();
    const size = newest.sizeBytes;
    expect(backup.deleteBackup(newest.name)).toEqual({ freedBytes: size });
    expect(backup.listBackups().some((b) => b.name === newest.name)).toBe(false);
    expect(() => backup.deleteBackup('../app.db')).toThrow('No backup named');
    expect(() => backup.deleteBackup('nope')).toThrow('No backup named');
    expect(fs.existsSync(file)).toBe(true);
  });
});

/** Owner decision (2026-12-29, “Yes keep newest 3”): of the automatic backups only the newest 3 stay. */
describe('the newest 3 automatic backups are kept', () => {
  const MB = 1024 ** 2;
  /** A finished backup: a placeholder database of that size (it takes no room on the disk) and its manifest. */
  function finishedBackup(day: number, reason: string, sizeMb = 1): string {
    const name = `2026-11-${String(day).padStart(2, '0')}T10-00-00-000Z-${reason}`;
    const dir = makeFolder(name, { 'manifest.json': JSON.stringify({ createdAt: `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`, reason, database: 'app.db', media: false, appVersion: '3.0.0' }) });
    fs.writeFileSync(path.join(dir, 'app.db'), '');
    fs.truncateSync(path.join(dir, 'app.db'), sizeMb * MB);
    return name;
  }
  const backupsDir = () => dataPaths.backups();
  const bytesIn = (dir: string): number => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? bytesIn(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
  /** A drive of that size: its free space is what the backups folder leaves (it shrinks and grows with them). */
  const driveOf = (capacity: number) => vi.spyOn(fs, 'statfsSync').mockImplementation(() => ({ bavail: Math.max(0, capacity - bytesIn(backupsDir())) / 4096, bsize: 4096 }) as unknown as fs.StatsFs);
  const automatic = () => backup.listBackups().filter((b) => b.manifest?.reason === 'pre-migrate').map((b) => b.name);

  beforeEach(() => {
    for (const b of backup.listBackups()) fs.rmSync(path.join(backupsDir(), b.name), { recursive: true });
  });

  it('never lists, cleans or deletes the other folders in the backups folder (deleted articles, update undo data)', () => {
    const reports = makeFolder('deleted-articles', { 'abc-who-is-ava.json': '{"keyword":"Ava"}' });
    const undo = makeFolder('migrations', { 'retire-celebrity-2-1766000000000.json': '{}' });
    const empty = makeFolder('my-notes', {});
    expect(backup.listBackups().map((b) => b.name)).toEqual([]);
    expect(backup.removeIncompleteBackups()).toEqual({ removed: [], freedBytes: 0 });
    expect(backup.pruneAutomaticBackups(0)).toEqual({ removed: [], freedBytes: 0 });
    expect(() => backup.deleteBackup('deleted-articles')).toThrow('No backup named');
    expect(() => backup.deleteBackup('migrations')).toThrow('No backup named');
    expect(fs.readdirSync(reports)).toEqual(['abc-who-is-ava.json']);
    expect(fs.readdirSync(undo)).toEqual(['retire-celebrity-2-1766000000000.json']);
    expect(fs.existsSync(empty)).toBe(true);
    // A copy of a backup under another name (it has its manifest) is still listed, but never removed by the app.
    fs.cpSync(path.join(backupsDir(), finishedBackup(1, 'pre-migrate')), path.join(backupsDir(), 'copy-of-backup'), { recursive: true });
    finishedBackup(2, 'pre-migrate');
    expect(backup.listBackups().map((b) => b.name)).toContain('copy-of-backup');
    // The newest automatic backup always stays, whatever is asked.
    expect(backup.pruneAutomaticBackups(0).removed).toEqual(['2026-11-01T10-00-00-000Z-pre-migrate']);
    expect(backup.listBackups().map((b) => b.name)).toEqual(['copy-of-backup', '2026-11-02T10-00-00-000Z-pre-migrate']);
    fs.rmSync(path.join(backupsDir(), '2026-11-02T10-00-00-000Z-pre-migrate'), { recursive: true });
    for (const d of [reports, undo, empty, path.join(backupsDir(), 'copy-of-backup')]) fs.rmSync(d, { recursive: true });
  });

  it('removes the older automatic backups at every start, never the owner’s own or an unfinished one', () => {
    for (const day of [3, 5, 7, 9, 11]) finishedBackup(day, 'pre-migrate', 2);
    const own = [finishedBackup(1, 'dashboard'), finishedBackup(2, 'manual')];
    const unfinished = makeFolder('2026-11-01T09-00-00-000Z-pre-migrate', { 'app.db': 'x' }, 10_000); // being made now
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    migrate.tidyBackups();
    expect(automatic()).toEqual(['2026-11-11T10-00-00-000Z-pre-migrate', '2026-11-09T10-00-00-000Z-pre-migrate', '2026-11-07T10-00-00-000Z-pre-migrate']);
    for (const name of own) expect(fs.existsSync(path.join(backupsDir(), name, 'app.db'))).toBe(true);
    expect(fs.existsSync(path.join(unfinished, 'app.db'))).toBe(true);
    expect(log.mock.calls.flat().join('\n')).toMatch(/Removed 2 older automatic backup\(s\) \(the newest 3 are kept\) \(4 MB freed\): 2026-11-05T10-00-00-000Z-pre-migrate, 2026-11-03T10-00-00-000Z-pre-migrate\./);
    // Nothing more at the next start.
    log.mockClear();
    migrate.tidyBackups();
    expect(log).not.toHaveBeenCalled();
    fs.rmSync(unfinished, { recursive: true });
  });

  it('before an update: the new backup is one of the 3; the oldest makes room first only when that is enough', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    // Room enough: the backup is made, then the oldest of the earlier 3 goes.
    for (const day of [3, 5, 7]) finishedBackup(day, 'pre-migrate');
    await migrate.backupBeforeMigrating(client, file, ['20261228140000_task_list_index']);
    const after = automatic();
    expect(after).toHaveLength(3);
    expect(after.slice(1)).toEqual(['2026-11-07T10-00-00-000Z-pre-migrate', '2026-11-05T10-00-00-000Z-pre-migrate']);
    expect(after[0] > '2026-12').toBe(true); // the new one

    // No room, but without the oldest automatic backup the new one fits: that one goes first.
    for (const b of backup.listBackups()) fs.rmSync(path.join(backupsDir(), b.name), { recursive: true });
    const big = path.join(path.dirname(file), 'big3', 'app.db');
    fs.mkdirSync(path.dirname(big), { recursive: true });
    fs.writeFileSync(big, '');
    fs.truncateSync(big, GB);
    const needed = backup.backupBytesNeeded(big);
    for (const day of [3, 5, 7]) finishedBackup(day, 'pre-migrate', 400);
    driveOf(3 * 400 * MB + needed - 100 * MB);
    log.mockClear();
    await migrate.backupBeforeMigrating(client, big, ['20261228120000_keyword_language_kind', (await import('node:fs')).readdirSync(path.join(process.cwd(), 'prisma', 'migrations')).find((n) => /INSERT INTO "new_/.test(fs.readFileSync(path.join(process.cwd(), 'prisma', 'migrations', n, 'migration.sql'), 'utf8')))!]);
    const made = automatic();
    expect(made).toHaveLength(3);
    expect(made.slice(1)).toEqual(['2026-11-07T10-00-00-000Z-pre-migrate', '2026-11-05T10-00-00-000Z-pre-migrate']);
    expect(log.mock.calls.flat().join('\n')).toMatch(/Removed 1 older automatic backup\(s\) to make room for the new one \(400 MB freed\): 2026-11-03T10-00-00-000Z-pre-migrate\.\n.*Backup saved/);

    // Not enough even without it: nothing is removed for it (an update that only adds runs without a backup).
    for (const b of backup.listBackups()) fs.rmSync(path.join(backupsDir(), b.name), { recursive: true });
    for (const day of [3, 5, 7]) finishedBackup(day, 'pre-migrate', 50);
    vi.mocked(fs.statfsSync).mockRestore();
    driveOf(3 * 50 * MB + needed - 200 * MB);
    log.mockClear();
    await migrate.backupBeforeMigrating(client, big, ['20261228140000_task_list_index']);
    expect(automatic()).toEqual(['2026-11-07T10-00-00-000Z-pre-migrate', '2026-11-05T10-00-00-000Z-pre-migrate', '2026-11-03T10-00-00-000Z-pre-migrate']);
    expect(log.mock.calls.flat().join('\n')).toMatch(/^ {2}Not enough free space for a backup .+ so they run without one\./);
    fs.rmSync(path.dirname(big), { recursive: true });
  });
});
