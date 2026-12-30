'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { cx } from './ui';

/**
 * A number card of the New UI (the Article Queue mockup, owner request 2026-12-29; every page, 2026-12-30): an icon and a
 * label, the number (it slides in when it changes), and one line under it. A link (`href`), a button (`onClick`), or with neither just the number.
 */
export function SummaryCard({ icon, label, value, hint, onClick, href, active, tip, compact, display }: { icon: ReactNode; label: string; value: number | undefined; hint: string | null; onClick?: () => void; href?: string; active?: boolean; tip?: string; compact?: boolean; /** An action card: shown instead of a number. */ display?: ReactNode }) {
  const body = (
    <>
      <span className={cx('flex items-center gap-1.5 font-medium whitespace-nowrap text-[var(--text)]/85', compact ? 'text-[12.5px]' : 'text-[13px]')}>
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span className={cx('mt-1.5 block leading-none font-semibold tracking-[-0.02em] tabular-nums', compact ? 'text-[24px]' : 'text-[28px]')}>{display ?? (value === undefined ? <span className="text-muted">–</span> : <span key={value} className="count-tick">{value}</span>)}</span>
      <span className={cx('text-muted mt-1.5 block truncate', compact ? 'text-[11px]' : 'text-xs')} title={hint ?? undefined}>
        {hint ?? '\u00a0'}
      </span>
    </>
  );
  const cls = cx('board-card block w-full min-w-0 rounded-xl py-3 text-left transition', compact ? 'px-3' : 'px-4', active && 'board-card-on');
  if (href)
    return (
      <Link href={href} className={cls} title={tip}>
        {body}
      </Link>
    );
  // Only a number to read (no link, no action): not a button, and no hover lift.
  if (!onClick)
    return (
      <div className={cx(cls, 'board-card-still')} title={tip}>
        {body}
      </div>
    );
  return (
    <button type="button" onClick={onClick} className={cls} aria-pressed={active} title={tip}>
      {body}
    </button>
  );
}
