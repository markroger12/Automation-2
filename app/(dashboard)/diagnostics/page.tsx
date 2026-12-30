import { collectDiagnostics } from '@/lib/diagnostics';
import { listPageCopies } from '@/lib/page-copies';
import { CircleX, Cpu, ListTodo, Puzzle } from 'lucide-react';
import { Card, Chip, EmptyState, KeyValue, PageHeader, cx, formatDateTime, formatRelative } from '@/components/ui';
import { SummaryCard } from '@/components/summary-card';
import { diagnosticsLine } from '@/lib/page-lines';
import { DiagnosticsActions } from './actions';
import { DiagnosticChecks } from './checks';

export const metadata = { title: 'Diagnostics' };
export const dynamic = 'force-dynamic';

export default async function DiagnosticsPage() {
  const d = await collectDiagnostics();
  const copies = listPageCopies();
  const lock = d.lock as { state: string; workerId?: string; pid?: number; pidAlive?: boolean; heartbeatAgeSec?: number };
  // New UI (owner request 2026-12-30, “har page ka ui set krde”): the state at a glance.
  const jobs = d.queue.counts.filter((c) => ['WAITING', 'ACTIVE'].includes(c.status)).reduce((n, c) => n + c.count, 0);
  const workerOk = d.worker.state === 'online';
  const extensionOk = d.extension.state === 'connected';
  return (
    <>
      <PageHeader
        title="Logs / Diagnostics"
        description="Live state of the worker, its lock, queue leases, sessions and the extension. The downloadable bundle strips cookies, keys and tokens."
        line={diagnosticsLine({ worker: d.worker.state, extension: d.extension.state, jobs, errors: d.logs.recentErrors.length })}
        actions={<DiagnosticsActions />}
      />
      <div className="new-only">
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryCard
            icon={<Cpu className={cx('h-4 w-4', workerOk ? 'text-[#30c552]' : 'text-[#ff3b30]')} aria-hidden />}
            label="Worker"
            value={undefined}
            display={<span className={cx('text-[24px]', workerOk ? 'text-[#30c552]' : 'text-[#ff3b30]')}>{workerOk ? 'Online' : d.worker.state === 'stale' ? 'Not responding' : 'Stopped'}</span>}
            hint={d.worker.lastSeenAt ? `Heartbeat ${formatRelative(d.worker.lastSeenAt)}` : 'No heartbeat yet'}
          />
          <SummaryCard
            icon={<Puzzle className={cx('h-4 w-4', extensionOk ? 'text-[#30c552]' : 'text-[#ff9f0a]')} aria-hidden />}
            label="ChatGPT extension"
            value={undefined}
            display={<span className={cx('text-[24px]', extensionOk ? 'text-[#30c552]' : 'text-[#ff9f0a]')}>{extensionOk ? 'Connected' : d.extension.state === 'never' ? 'Never connected' : 'Not responding'}</span>}
            hint={extensionOk ? `${d.extension.tabs} ChatGPT tab${d.extension.tabs === 1 ? '' : 's'} open` : 'Open Automation Chrome'}
            href="/automation-chrome"
          />
          <SummaryCard icon={<ListTodo className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Jobs" value={jobs} hint={`${d.queue.activeLeases.length} running now`} />
          <SummaryCard icon={<CircleX className="h-4 w-4 text-[#ff3b30]" aria-hidden />} label="Recent errors" value={d.logs.recentErrors.length} hint="Open the error log" href="/logs?level=error" />
        </div>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="Worker">
          <KeyValue
            items={[
              { label: 'State', value: <Chip tone={d.worker.state === 'online' ? 'success' : 'danger'}>{d.worker.state}</Chip> },
              { label: 'Last heartbeat', value: `${formatDateTime(d.worker.lastSeenAt)} (${formatRelative(d.worker.lastSeenAt)})` },
              { label: 'PID', value: d.worker.pid ?? '—' },
              { label: 'Version', value: d.worker.version ?? '—' },
              {
                label: 'Lock file',
                value:
                  lock.state === 'held' ? (
                    <span>
                      held by {lock.workerId} · PID {lock.pid} {lock.pidAlive ? <Chip tone="success">alive</Chip> : <Chip tone="danger">dead</Chip>} · heartbeat {lock.heartbeatAgeSec}s ago
                    </span>
                  ) : (
                    lock.state
                  ),
              },
            ]}
          />
        </Card>
        <Card title="ChatGPT extension">
          <KeyValue
            items={[
              { label: 'State', value: <Chip tone={d.extension.state === 'connected' ? 'success' : 'warning'}>{d.extension.state}</Chip> },
              { label: 'Last seen', value: formatRelative(d.extension.lastSeenAt) },
              { label: 'Version', value: d.extension.version ?? '—' },
              { label: 'Open ChatGPT tabs', value: d.extension.tabs },
              { label: 'Capabilities', value: Array.isArray(d.extension.capabilities) ? (d.extension.capabilities.length ? (d.extension.capabilities as unknown[]).map(String).join(', ') : '—') : Object.keys(d.extension.capabilities).length ? Object.entries(d.extension.capabilities).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ') : '—' },
            ]}
          />
        </Card>
        <Card title="ChatGPT rate limits">
          <KeyValue
            items={[
              { label: 'Backoff', value: d.chatgptRate.backoffUntil && new Date(d.chatgptRate.backoffUntil) > new Date() ? <Chip tone="warning">until {formatDateTime(d.chatgptRate.backoffUntil)}</Chip> : <Chip tone="success">none</Chip> },
              { label: 'Last 429 / usage limit', value: d.chatgptRate.last429At ? `${formatDateTime(d.chatgptRate.last429At)} (${formatRelative(d.chatgptRate.last429At)})${d.chatgptRate.reason ? ` — ${d.chatgptRate.reason}` : ''}` : 'never' },
              { label: 'Recent 429s', value: d.chatgptRate.recent429Count },
              { label: 'Current concurrency', value: `${d.chatgptRate.concurrency} (step ${d.chatgptRate.step})` },
              { label: 'Last success', value: d.chatgptRate.lastSuccessAt ? formatRelative(d.chatgptRate.lastSuccessAt) : '—' },
            ]}
          />
        </Card>
        <DiagnosticChecks sessions={d.sessions.map((x) => ({ ...x, lastCheckedAt: x.lastCheckedAt ? new Date(x.lastCheckedAt).toISOString() : null }))} failedStages={d.failedStages} />
        <Card title="Failing page snapshots" description="What the extension saw on the ChatGPT page when a step failed (page variant, composer, send/stop buttons…). No cookies or page text.">
          {d.failureSnapshots.length === 0 ? (
            <p className="text-muted text-sm">None recorded.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {d.failureSnapshots.map((f) => (
                <li key={f.id}>
                  <details>
                    <summary className="cursor-pointer">
                      {formatDateTime(f.updatedAt)} · {f.kind} · <Chip tone={f.status === 'FAILED' ? 'danger' : 'neutral'}>{f.status.toLowerCase()}</Chip> {f.errorCode ?? ''} <span className="text-muted">{(f.error ?? '').slice(0, 120)}</span>
                    </summary>
                    <pre className="surface-2 mt-1 max-h-64 overflow-auto rounded p-2 text-xs">{JSON.stringify(f.snapshot, null, 2)}</pre>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card
          title="Page structure copies"
          description="When the extension takes fewer gallery photos than ChatGPT shows, or Search Console's answer may be missing from the screenshot, it saves the page's structure here: elements, button names and sizes, never the chat or page text. Download the newest one and send it to the developer."
        >
          {copies.length === 0 ? (
            <p className="text-muted text-sm">None yet — nothing went wrong that needed one.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)] text-sm">
              {copies.slice(0, 8).map((c) => (
                <li key={c.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <Chip tone={c.kind === 'chatgpt-gallery' ? 'brand' : 'neutral'}>{c.kind === 'chatgpt-gallery' ? 'ChatGPT gallery' : 'Search Console'}</Chip>
                  <span className="text-muted text-xs">
                    {formatDateTime(c.savedAt)} · {Math.max(1, Math.round(c.bytes / 1024))} KB
                  </span>
                  <a className="ml-auto text-xs font-medium hover:underline" href={`/api/diagnostics/page-copies/${c.name}`} download>
                    Download
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Queue" padded={false}>
          {d.queue.counts.length === 0 ? (
            <EmptyState title="Queue is empty" />
          ) : (
            <div className="overflow-x-auto">
<table className="table-app">
              <thead>
                <tr>
                  <th>Queue</th>
                  <th>Status</th>
                  <th>Jobs</th>
                </tr>
              </thead>
              <tbody>
                {d.queue.counts.map((c) => (
                  <tr key={`${c.queue}-${c.status}`}>
                    <td>{c.queue}</td>
                    <td>{c.status}</td>
                    <td className="tabular-nums">{c.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
</div>
          )}
        </Card>
        <Card title="Active leases" padded={false}>
          {d.queue.activeLeases.length === 0 ? (
            <EmptyState title="No active leases" />
          ) : (
            <div className="overflow-x-auto">
<table className="table-app">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Owner</th>
                  <th>Lease until</th>
                  <th>Heartbeat</th>
                </tr>
              </thead>
              <tbody>
                {d.queue.activeLeases.map((j) => (
                  <tr key={j.id}>
                    <td>
                      {j.queue}/{j.kind}
                      <div className="text-muted text-xs">{j.id}</div>
                    </td>
                    <td className="text-xs">{j.claimedByTab ? `tab ${j.claimedByTab}` : j.lockedBy}</td>
                    <td className="text-xs">{formatDateTime(j.leaseUntil)}</td>
                    <td className="text-xs">{formatRelative(j.heartbeatAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
</div>
          )}
        </Card>
        <Card title="Browsers & profiles">
          <KeyValue
            items={[
              { label: 'Installed browsers', value: d.browsers.length ? d.browsers.map((b) => `${b.name} (${b.path})`).join(', ') : <Chip tone="warning">none found</Chip> },
              { label: 'Browser profiles', value: d.profiles.length ? d.profiles.map((p) => `${p.name} [${p.kind}] ${p.sessionState}`).join(' · ') : '—' },
            ]}
          />
        </Card>
        <Card title="Database & backups">
          <KeyValue
            items={[
              { label: 'Database size', value: `${(d.database.sizeBytes / 1024).toFixed(0)} KB` },
              {
                label: 'Migrations',
                value: d.database.migrations.length ? (
                  <details>
                    <summary className="cursor-pointer">
                      {d.database.migrations.length} applied · latest <span className="font-mono text-xs">{d.database.migrations[d.database.migrations.length - 1].migration_name}</span>
                    </summary>
                    <ul className="text-muted mt-1 space-y-0.5 font-mono text-xs">
                      {d.database.migrations.map((m) => (
                        <li key={m.migration_name}>{m.migration_name}</li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  '—'
                ),
              },
              { label: 'Recent backups', value: d.backups.length ? d.backups.slice(0, 5).map((b) => b.name).join(', ') : 'none yet' },
              { label: 'Runtime', value: `Node ${d.app.node} · ${d.app.platform}` },
            ]}
          />
        </Card>
      </div>
      <Card title="Recent errors" className="mt-6" padded={false}>
        {d.logs.recentErrors.length === 0 ? (
          <EmptyState title="No errors logged" />
        ) : (
          <div className="overflow-x-auto">
<table className="table-app">
            <thead>
              <tr>
                <th>Time</th>
                <th>Category</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {d.logs.recentErrors.map((e, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap text-xs">{formatDateTime(e.createdAt)}</td>
                  <td>{e.category}</td>
                  <td className="break-words">{e.message}</td>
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
