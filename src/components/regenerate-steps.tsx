'use client';

import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { api } from '@/lib/client/api';
import type { RegenerableStep } from '@/lib/tasks/actions';
import { Button, Modal, useToast } from './client';
import { Field, Select } from './form';
import { Alert, plural } from './ui';

/**
 * “Regenerate step…” for the selected articles on the Article Queue (owner request 2026-12-26). The same as the
 * article page's Regenerate on its Stages tab, for many articles at once: the step runs again with the steps that
 * depend on it; steps before it are kept. Writers differ, so the window says how many articles each step reaches.
 */
export function RegenerateStepsDialog({ ids, open, onClose, onDone }: { ids: string[]; open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<{ total: number; steps: RegenerableStep[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stageKey, setStageKey] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setData(null);
    setError(null);
    void api<{ total: number; steps: RegenerableStep[] }>('/api/tasks/bulk/steps', { body: { ids } })
      .then((res) => {
        if (!live) return;
        setData(res);
        // Suggest the step most of them failed at; else the first step they have all reached.
        const failed = [...res.steps].sort((a, b) => b.failed - a.failed)[0];
        setStageKey((failed && failed.failed > 0 ? failed : (res.steps.find((s) => s.ready > 0) ?? res.steps[0]))?.key ?? '');
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [open, ids]);

  const step = data?.steps.find((s) => s.key === stageKey);
  const total = data?.total ?? ids.length;
  const skippedParts = step ? [total - step.has ? `${total - step.has} whose writer cannot regenerate ${step.label}` : '', step.has - step.ready ? `${step.has - step.ready} not at this step yet (Retry continues them)` : ''].filter(Boolean) : [];

  async function run() {
    if (!step) return;
    setBusy(true);
    try {
      const res = await api<{ ok: number; failed: number; results: { id: string; ok: boolean; message?: string }[] }>('/api/tasks/bulk', { body: { ids, action: 'regenerate', stageKey: step.key } });
      // The reasons for skipped articles, each once with how many.
      const reasons = new Map<string, number>();
      for (const r of res.results) if (!r.ok) reasons.set(r.message ?? 'skipped', (reasons.get(r.message ?? 'skipped') ?? 0) + 1);
      const skipped = [...reasons].map(([m, n]) => (n > 1 ? `${m} (${n})` : m)).join('; ');
      toast(res.ok ? 'success' : 'error', `${res.ok ? `Regenerating ${step.label} for ${plural(res.ok, 'article')}.` : `${step.label} was not regenerated.`}${res.failed ? ` ${res.failed} skipped: ${skipped}.` : ''}`);
      onDone();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Regenerate a step for ${plural(total, 'article')}`}
      description="The step runs again for each article, with the steps that depend on it. The steps before it are kept."
      width={600}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void run()} loading={busy} disabled={!step || step.ready === 0}>
            <RotateCcw className="h-3.5 w-3.5" /> {step && step.ready ? `Regenerate for ${plural(step.ready, 'article')}` : 'Regenerate'}
          </Button>
        </>
      }
    >
      {error ? (
        <Alert tone="danger">Could not load the steps: {error}</Alert>
      ) : !data ? (
        <p className="text-muted text-sm" aria-busy="true">
          Loading the steps of the selected articles…
        </p>
      ) : !data.steps.length ? (
        <Alert tone="warning">None of the selected articles has a step that can be regenerated (retired writers' articles are read-only).</Alert>
      ) : (
        <div className="space-y-4">
          <Field label="Step" htmlFor="regen-step" help="“Ready”: the articles that have reached this step. The others are skipped.">
            <Select id="regen-step" value={stageKey} onChange={(e) => setStageKey(e.target.value)}>
              {data.steps.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label} — {s.ready} of {total} ready{s.failed ? ` (${s.failed} failed)` : ''}
                </option>
              ))}
            </Select>
          </Field>
          {step ? (
            <div className="surface-2 space-y-2 rounded-lg p-3 text-sm">
              {step.description ? <p className="text-muted">{step.description}</p> : null}
              <p>
                <span className="font-medium">Runs again:</span> {step.plan.join(' → ')}
              </p>
              <p>
                <span className="font-medium">{plural(step.ready, 'article')}</span> will be regenerated{skippedParts.length ? `; skipped: ${skippedParts.join(', ')}` : ''}.
              </p>
            </div>
          ) : null}
          <p className="text-muted text-xs">Earlier results stay in each article's history, and changes made in the Editor are saved as a revision first. An article with a WordPress draft gets it updated by the WordPress step, with the same checks as a regenerate on the article page.</p>
        </div>
      )}
    </Modal>
  );
}
