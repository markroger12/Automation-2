'use client';

import { Chip, type ChipTone } from '@/components/ui';
import { moduleShortName } from '@/lib/domain';

const CAMPAIGN: Record<string, [string, ChipTone]> = {
  QUEUEING: ['queueing rows', 'info'],
  ACTIVE: ['active', 'brand'],
  PAUSED: ['paused', 'warning'],
  COMPLETED: ['finished', 'success'],
  CANCELLED: ['cancelled', 'neutral'],
};
export function CampaignStatusChip({ status }: { status: string }) {
  const [label, tone] = CAMPAIGN[status] ?? [status.toLowerCase(), 'neutral'];
  return <Chip tone={tone}>{label}</Chip>;
}

const ROW: Record<string, [string, ChipTone]> = {
  READY: ['ready', 'success'],
  NEEDS_WRITER: ['choose writer', 'warning'],
  NEEDS_CATEGORY: ['choose category', 'warning'],
  DUPLICATE: ['duplicate?', 'warning'],
  INVALID: ['invalid', 'danger'],
  SKIPPED: ['excluded', 'neutral'],
  QUEUED: ['task created', 'brand'],
  CANCELLED: ['cancelled', 'neutral'],
};
export function RowStatusChip({ status }: { status: string }) {
  const [label, tone] = ROW[status] ?? [status.toLowerCase(), 'neutral'];
  return <Chip tone={tone}>{label}</Chip>;
}

export const WRITER_LABEL: Record<string, string> = { 'celebrity-writer': 'Celebrity', 'celebrity2-writer': 'Celebrity 2', 'celebrity-insight-writer': 'Insight', 'celebrity-story-writer': 'Story', 'celebrity-editor-writer': 'Editor', 'celebrity-cloud-writer': 'Cloud', 'celebrity-sixposts-writer': 'Sixposts', 'tigram-writer': 'Tigram', 'safe-bio-writer': 'Safe Bio' };
/** A writer's short label: the built-in ones, or the owner's writer's short name. */
export const writerLabel = (key: string) => WRITER_LABEL[key] ?? moduleShortName(key);
