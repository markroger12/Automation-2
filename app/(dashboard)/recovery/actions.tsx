'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client/api';
import { Button, useToast } from '@/components/client';
import { useAskText } from '@/components/ask-text';

export function IncidentActions({ id, hasTask }: { id: string; hasTask: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const askText = useAskText();
  const run = async (action: 'resolve' | 'dismiss' | 'resume-task' | 'retry-task') => {
    const note = action === 'resolve' ? ((await askText.ask({ title: 'Mark verified', description: 'Saved with the incident.', label: 'What did you verify?', confirmLabel: 'Mark verified', multiline: true, minLength: 1 })) ?? undefined) : undefined;
    if (action === 'resolve' && note === undefined) return;
    setBusy(action);
    try {
      await api(`/api/recovery/${id}`, { body: { action, note } });
      toast('success', 'Incident updated.');
      router.refresh();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {askText.dialog}
      {hasTask ? (
        <>
          <Button size="sm" onClick={() => void run('resume-task')} loading={busy === 'resume-task'} title="Resume from the saved checkpoint (no reset)">
            Resume from stage
          </Button>
          <Button size="sm" onClick={() => void run('retry-task')} loading={busy === 'retry-task'}>
            Retry
          </Button>
        </>
      ) : null}
      <Button size="sm" variant="ghost" onClick={() => void run('resolve')} loading={busy === 'resolve'}>
        Mark verified
      </Button>
      <Button size="sm" variant="ghost" onClick={() => void run('dismiss')} loading={busy === 'dismiss'}>
        Dismiss
      </Button>
    </div>
  );
}

/** A task running with no update for a long time: continue from its saved checkpoint (nothing is reset). */
export function StalledTaskActions({ taskId, stage }: { taskId: string; stage: string | null }) {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      loading={busy}
      title="Continue from the saved checkpoint; finished stages are not repeated"
      onClick={async () => {
        setBusy(true);
        try {
          await api(`/api/tasks/${taskId}/resume`, { method: 'POST' });
          toast('success', `Resuming${stage ? ` from ${stage}` : ''}.`);
          router.refresh();
        } catch (e) {
          toast('error', (e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      Resume{stage ? ` from ${stage}` : ''}
    </Button>
  );
}

/** Delete one backup (asks first; the newest is pointed out). */
export function DeleteBackupButton({ name, newest, size }: { name: string; newest: boolean; size: string }) {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!window.confirm(`Delete the backup ${name} (${size})?${newest ? '\n\nThis is your newest backup.' : ''}\n\nYour data itself is not touched.`)) return;
    setBusy(true);
    try {
      await api('/api/diagnostics/backup/delete', { body: { name } });
      toast('success', `Backup deleted: ${size} freed.`);
      router.refresh();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant="ghost" onClick={() => void run()} loading={busy} aria-label={`Delete backup ${name}`}>
      Delete
    </Button>
  );
}
