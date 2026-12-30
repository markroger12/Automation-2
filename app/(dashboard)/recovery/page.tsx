import Link from 'next/link';
import { db } from '@/lib/db';
import { RUNNING_STATUSES } from '@/lib/domain';
import { backupSpace, formatBytes, KEEP_AUTOMATIC_BACKUPS, listBackups } from '@/lib/backup';
import { inDesktopApp } from '@/lib/runtime';
import { Archive, Hourglass, LifeBuoy, TimerOff } from 'lucide-react';
import { Card, Chip, EmptyState, PageHeader, StatusChip, formatDateTime, formatRelative } from '@/components/ui';
import { SummaryCard } from '@/components/summary-card';
import { recoveryLine } from '@/lib/page-lines';
import { DeleteBackupButton, IncidentActions, StalledTaskActions } from './actions';

export const metadata = { title: 'Recovery Center' };
export const dynamic = 'force-dynamic';

export default async function RecoveryPage() {
  const now = new Date();
  const [open, recent, expiredLeases, stalled, backups] = await Promise.all([
    db.recoveryIncident.findMany({ where: { status: 'OPEN' }, orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }], take: 200 }),
    db.recoveryIncident.findMany({ where: { status: { not: 'OPEN' } }, orderBy: { createdAt: 'desc' }, take: 50 }),
    db.queueJob.findMany({ where: { status: 'ACTIVE', leaseUntil: { lt: now } }, take: 100 }),
    db.articleTask.findMany({ where: { status: { in: RUNNING_STATUSES }, updatedAt: { lt: new Date(now.getTime() - 30 * 60_000) } }, take: 100, select: { id: true, keyword: true, status: true, stage: true, updatedAt: true, message: true } }),
    Promise.resolve(listBackups()),
  ]);
  const space = backupSpace();
  const taskIds = [...new Set(open.map((i) => i.taskId).filter((x): x is string => Boolean(x)))];
  const shots = taskIds.length
    ? await db.log.findMany({ where: { taskId: { in: taskIds }, screenshotPath: { not: null } }, orderBy: { createdAt: 'desc' }, select: { taskId: true, screenshotPath: true, createdAt: true } })
    : [];
  return (
    <>
      <PageHeader
        title="Recovery Center"
        description="Stalled jobs and actions whose outcome could not be proven (a sent prompt without a saved answer, a WordPress create without an acknowledgement). Nothing here is retried blindly: verify, then resume from the saved checkpoint."
        line={recoveryLine({ open: open.length, stalled: stalled.length, expired: expiredLeases.length, backups: backups.length })}
      />
      {/* New UI (owner request 2026-12-30, “har page ka ui set krde”): what needs a look, each card jumps to its list. */}
      <div className="new-only">
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryCard icon={<LifeBuoy className="h-4 w-4 text-[#ff3b30]" aria-hidden />} label="Open incidents" value={open.length} hint={open.length ? 'Verify, then resume' : 'None'} href="#recovery-incidents" />
          <SummaryCard icon={<Hourglass className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="Slow articles" value={stalled.length} hint="No update for 30+ minutes" href="#recovery-stalled" />
          <SummaryCard icon={<TimerOff className="h-4 w-4 text-[#8e8e93]" aria-hidden />} label="Expired leases" value={expiredLeases.length} hint="Swept every 15 seconds" href="#recovery-leases" />
          <SummaryCard icon={<Archive className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Backups" value={backups.length} hint={backups.length ? formatBytes(space.backupsBytes) : 'None yet'} href="#recovery-backups" />
        </div>
      </div>
      <Card id="recovery-incidents" title={`Open incidents (${open.length})`} padded={false}>
        {open.length === 0 ? (
          <EmptyState title="No open incidents" description="Restarts and lease expiries that were recovered automatically are listed below." />
        ) : (
          <div className="overflow-x-auto">
<table className="table-app">
            <thead>
              <tr>
                <th>When</th>
                <th>Kind</th>
                <th>Description</th>
                <th>Evidence</th>
                <th className="text-right">Reconcile</th>
              </tr>
            </thead>
            <tbody>
              {open.map((i) => {
                const shot = shots.find((s) => s.taskId === i.taskId);
                return (
                  <tr key={i.id}>
                    <td className="text-xs whitespace-nowrap">{formatDateTime(i.createdAt)}</td>
                    <td>
                      <Chip tone={i.severity === 'critical' ? 'danger' : 'warning'}>{i.kind}</Chip>
                    </td>
                    <td className="max-w-[420px] text-sm">
                      {i.description}
                      {i.taskId ? (
                        <div>
                          <Link className="text-xs link" href={i.kind === 'UNCERTAIN_WP_CREATE' ? `/articles/${i.taskId}?tab=wordpress` : `/articles/${i.taskId}`}>
                            {i.kind === 'UNCERTAIN_WP_CREATE' ? 'Choose the right WordPress post' : `Open article${i.stageKey ? ` (${i.stageKey})` : ''}`}
                          </Link>
                        </div>
                      ) : null}
                    </td>
                    <td className="max-w-[260px] text-xs">
                      <code className="break-all">{i.evidence}</code>
                      {shot?.screenshotPath ? (
                        <div>
                          <a className="link" href={`/api/files/screenshot?path=${encodeURIComponent(shot.screenshotPath)}`} target="_blank" rel="noreferrer">
                            last screenshot ({formatRelative(shot.createdAt)})
                          </a>
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <IncidentActions id={i.id} hasTask={Boolean(i.taskId)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
</div>
        )}
      </Card>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card id="recovery-leases" title={`Expired leases (${expiredLeases.length})`} description="Swept automatically every 15 seconds by the worker." padded={false}>
          {expiredLeases.length === 0 ? (
            <EmptyState title="None" />
          ) : (
            <div className="overflow-x-auto">
<table className="table-app">
              <tbody>
                {expiredLeases.map((j) => (
                  <tr key={j.id}>
                    <td>
                      {j.queue}/{j.kind}
                    </td>
                    <td className="text-xs">{j.claimedByTab ? `tab ${j.claimedByTab}` : j.lockedBy}</td>
                    <td className="text-xs">expired {formatRelative(j.leaseUntil)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
</div>
          )}
        </Card>
        <Card id="recovery-stalled" title={`Slow / possibly stalled tasks (${stalled.length})`} description="Running with no update for 30+ minutes." padded={false}>
          {stalled.length === 0 ? (
            <EmptyState title="None" />
          ) : (
            <div className="overflow-x-auto">
<table className="table-app">
              <tbody>
                {stalled.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <Link className="hover:underline" href={`/articles/${t.id}`}>
                        {t.keyword}
                      </Link>
                    </td>
                    <td>
                      <StatusChip status={t.status} />
                    </td>
                    <td className="text-xs">{formatRelative(t.updatedAt)}</td>
                    <td className="text-right">
                      <StalledTaskActions taskId={t.id} stage={t.stage} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
</div>
          )}
        </Card>
      </div>
      <Card title="Recently resolved / automatic recoveries" className="mt-6" padded={false}>
        {recent.length === 0 ? (
          <EmptyState title="Nothing yet" />
        ) : (
          <div className="overflow-x-auto">
<table className="table-app">
            <tbody>
              {recent.map((i) => (
                <tr key={i.id}>
                  <td className="text-xs whitespace-nowrap">{formatDateTime(i.createdAt)}</td>
                  <td>
                    <Chip>{i.status.toLowerCase().replace('_', ' ')}</Chip>
                  </td>
                  <td className="text-xs">{i.kind}</td>
                  <td className="text-sm">{i.description}</td>
                  <td className="text-muted text-xs">{i.resolution}</td>
                </tr>
              ))}
            </tbody>
          </table>
</div>
        )}
      </Card>
      <div id="backups" />
      <Card
        id="recovery-backups"
        title={`Local backups (${backups.length}${backups.length ? `, ${formatBytes(space.backupsBytes)}` : ''})`}
        className="mt-6"
        description={`Each backup is a full copy of your data; one is made before every app update that changes the data. Of those, the newest ${KEEP_AUTOMATIC_BACKUPS} are kept and older ones are removed at the next start; backups you make yourself stay until you delete them. Create one yourself from Logs / Diagnostics${inDesktopApp() ? '' : ' or `npm run db:backup -- --media`'}. ${space.free === null ? '' : `The drive has ${formatBytes(space.free)} free; the next backup needs about ${formatBytes(space.needed)}.`}`}
        padded={false}
      >
        {space.free !== null && space.free < space.needed ? (
          <p className="border-app border-b px-4 py-2 text-sm text-rose-700" role="alert">
            The next backup does not fit. Delete older backups below (keep the newest one or two), or free space on the drive.
          </p>
        ) : null}
        {backups.length === 0 ? (
          <p className="text-muted px-4 py-3 text-sm">No backups yet.</p>
        ) : (
          <div className="overflow-x-auto">
<table className="table-app">
            <thead>
              <tr>
                <th>Backup</th>
                <th>Made</th>
                <th className="text-right">Size</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {backups.map((b, i) => (
                <tr key={b.name}>
                  <td className="text-xs">
                    <code className="break-all">{b.name}</code>
                    {b.manifest ? null : <Chip tone="danger">unfinished</Chip>}
                  </td>
                  <td className="text-xs whitespace-nowrap">
                    {b.manifest ? `${formatDateTime(new Date(b.manifest.createdAt))} · ${b.manifest.reason === 'pre-migrate' ? 'before an update' : b.manifest.reason === 'dashboard' || b.manifest.reason === 'manual' ? 'made by you' : b.manifest.reason}` : '—'}
                  </td>
                  <td className="text-right text-xs whitespace-nowrap tabular-nums">{formatBytes(b.sizeBytes)}</td>
                  <td className="text-right">
                    <DeleteBackupButton name={b.name} newest={i === 0} size={formatBytes(b.sizeBytes)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
</div>
        )}
      </Card>
    </>
  );
}
