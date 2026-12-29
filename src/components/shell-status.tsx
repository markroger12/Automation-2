'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client/api';
import type { ShellStatus } from '@/lib/tasks/board';
import { cx, plural } from './ui';
import { SiteIcon } from './site-icon';

/**
 * The side menu's live parts in the New UI (owner request 2026-12-29, from the owner's mockup): how many articles need
 * the owner, the websites with their article counts, and whether ChatGPT, Search Console and the worker are ready.
 * Asked for every 15 seconds while the window is visible, and only in the New UI.
 */
export function useShellStatus(enabled: boolean): ShellStatus | null {
  const [status, setStatus] = useState<ShellStatus | null>(null);
  useEffect(() => {
    if (!enabled) {
      setStatus(null);
      return;
    }
    let alive = true;
    const load = async () => {
      try {
        const res = await api<ShellStatus>('/api/shell');
        if (alive) setStatus(res);
      } catch {
        /* keep the last answer; the next one comes in 15 s */
      }
    };
    void load();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 15_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [enabled]);
  return status;
}

/** The Article Queue's badge: orange with the articles waiting for the owner, else grey with those not finished. */
export function QueueBadge({ status }: { status: ShellStatus | null }) {
  if (!status) return null;
  const { needs, unfinished } = status.queue;
  if (!needs && !unfinished) return null;
  return (
    <span className="new-only">
      <span
        key={needs || unfinished}
        className={cx('badge-pop ml-auto rounded-full px-1.5 text-[11px] leading-[18px] font-semibold tabular-nums lg:collapsed:hidden', needs ? 'bg-[#ff9f0a] text-white' : 'bg-[var(--nav-active)] text-[var(--text-muted)]')}
        title={needs ? `${plural(needs, 'article')} need${needs === 1 ? 's' : ''} you (approve, review, sign in or retry)` : `${plural(unfinished, 'article')} not finished yet`}
      >
        {needs || unfinished}
      </span>
    </span>
  );
}

const MAX_SITES = 6;

/** The websites, most articles first: each opens the Article Queue with only that website's articles. */
export function SidebarSites({ status, onNavigate }: { status: ShellStatus | null; onNavigate: () => void }) {
  if (!status || !status.websites.length) return null;
  const shown = status.websites.slice(0, MAX_SITES);
  const more = status.websites.length - shown.length;
  return (
    <div className="new-only">
      <div className="mt-1 space-y-0.5 lg:collapsed:hidden" role="group" aria-label="Websites in the Article Queue">
        {shown.map((w) => (
          <Link
            key={w.id}
            href={`/queue?website=${encodeURIComponent(w.id)}`}
            onClick={onNavigate}
            title={`${w.name}: ${plural(w.count, 'article')} in this app. Click to see them in the Article Queue.`}
            className="flex items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-sm text-[color-mix(in_oklab,var(--text)_78%,transparent)] hover:bg-[var(--nav-active)] hover:text-[var(--text)]"
          >
            <SiteIcon id={w.id} name={w.name} size="xs" />
            <span className="min-w-0 flex-1 truncate">{w.name}</span>
            <span className="text-muted text-xs tabular-nums">{w.count.toLocaleString('en-US')}</span>
          </Link>
        ))}
        {more > 0 ? (
          <Link href="/websites" onClick={onNavigate} className="text-muted block px-2.5 py-1 text-xs hover:text-[var(--text)]">
            +{more} more website{more === 1 ? '' : 's'}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

const DOT = { green: 'bg-[#30c552]', orange: 'bg-[#ff9f0a]', red: 'bg-[#ff3b30]', gray: 'bg-[#a1a1a6]' } as const;

/** ChatGPT · Search Console · Worker, each a dot and a few words, linking to where it is fixed. */
export function SidebarStatus({ status, onNavigate }: { status: ShellStatus | null; onNavigate: () => void }) {
  if (!status) return null;
  const { chatgpt, worker } = status;
  const lines: { tone: keyof typeof DOT; text: string; href: string; tip: string; live?: boolean }[] = [
    chatgpt.state === 'connected'
      ? chatgpt.tabs > 0
        ? { tone: 'green', text: `ChatGPT · ${plural(chatgpt.tabs, 'tab')} connected`, href: '/automation-chrome', tip: 'ChatGPT is connected and its tabs can take work.' }
        : { tone: 'orange', text: 'ChatGPT · no tab open', href: '/automation-chrome', tip: 'Connected, but no ChatGPT tab is open. Open Automation Chrome.' }
      : chatgpt.state === 'stale'
        ? { tone: 'orange', text: 'ChatGPT · not responding', href: '/automation-chrome', tip: 'ChatGPT has not answered for 2 minutes. Open Automation Chrome.' }
        : { tone: 'gray', text: 'ChatGPT · not set up', href: '/automation-chrome', tip: 'Set up ChatGPT in Automation Chrome.' },
    status.searchConsole
      ? { tone: 'green', text: 'Search Console · connected', href: '/search-performance', tip: 'A Search Console key is saved.' }
      : { tone: 'gray', text: 'Search Console · not set up', href: '/search-performance', tip: 'Add a Search Console key on Search Performance.' },
    worker === 'online'
      ? { tone: 'green', text: 'Worker · running', href: '/diagnostics', tip: 'The worker that writes the articles is running.', live: true }
      : worker === 'stale'
        ? { tone: 'orange', text: 'Worker · not responding', href: '/diagnostics', tip: 'The worker has not answered for 45 seconds.' }
        : { tone: 'red', text: 'Worker · stopped', href: '/diagnostics', tip: 'The worker is not running: articles wait until it starts.' },
  ];
  return (
    <div className="new-only">
      <div className="shell-status mx-3 mb-2 space-y-0.5 rounded-xl px-2 py-1.5 text-xs lg:collapsed:hidden" role="group" aria-label="Status">
        {lines.map((l) => (
          <Link key={l.text} href={l.href} onClick={onNavigate} title={l.tip} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-[color-mix(in_oklab,var(--text)_72%,transparent)] hover:bg-[var(--nav-active)] hover:text-[var(--text)]">
            <span className={cx('h-2 w-2 shrink-0 rounded-full', DOT[l.tone], l.live && 'dot-live')} aria-hidden />
            <span className="truncate">{l.text}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
