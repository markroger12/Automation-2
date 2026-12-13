'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './ui';

/**
 * A website's icon (favicon) on a small rounded tile. Until the icon has loaded, and for a site without one, the tile
 * shows the site's initials on a colour of its own, so every site is still easy to tell apart at a glance.
 */
const SIZES = { xs: 16, sm: 20, md: 36, lg: 40, xl: 48 } as const;
export type SiteIconSize = keyof typeof SIZES;

export function siteInitials(name: string): string {
  const words = name
    .replace(/https?:\/\//i, '')
    .split(/[\s._\-–—|:]+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (!words.length) return '?';
  const first = [...words[0]].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? '?';
  const second = words.length > 1 ? ([...words[1]].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? '') : '';
  return (first + second).toUpperCase();
}

/** A steady hue per site name, so a site keeps its colour everywhere. */
export function siteHue(name: string): number {
  let h = 2166136261;
  for (const c of name.toLowerCase()) {
    h ^= c.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 360;
}

export function SiteIcon({ id, name, size = 'md', className }: { id: string; name: string; size?: SiteIconSize; className?: string }) {
  const px = SIZES[size];
  const [state, setState] = useState<'loading' | 'ok' | 'none'>('loading');
  const img = useRef<HTMLImageElement>(null);
  const src = `/api/websites/${encodeURIComponent(id)}/favicon`;

  // An icon that loaded before React took over the page fires no onLoad: read it once mounted.
  useEffect(() => {
    const el = img.current;
    if (el?.complete) setState(el.naturalWidth > 1 ? 'ok' : 'none');
  }, [src]);

  const hue = siteHue(name);
  const initials = siteInitials(name);
  const radius = Math.max(4, Math.round(px * 0.24));
  return (
    <span
      className={cx('site-icon relative inline-grid shrink-0 place-items-center overflow-hidden align-middle ring-1 ring-black/10 select-none dark:ring-white/15', className)}
      style={{ width: px, height: px, borderRadius: radius }}
      data-state={state}
      aria-hidden
    >
      {state !== 'ok' ? (
        // The initials are drawn by CSS (::before), so they never become part of the page's text.
        <span
          className="site-icon-initials grid h-full w-full place-items-center font-semibold leading-none text-white before:content-[attr(data-initials)]"
          data-initials={px < 20 ? initials.slice(0, 1) : initials}
          style={{
            background: `linear-gradient(135deg, oklch(0.72 0.13 ${hue}), oklch(0.56 0.15 ${hue}))`,
            fontSize: Math.max(9, Math.round(px * (px >= 20 && initials.length > 1 ? 0.38 : 0.5))),
            letterSpacing: px >= 20 && initials.length > 1 ? '-0.02em' : undefined,
          }}
        />
      ) : null}
      {state !== 'none' ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small same-origin PNG the app drew itself
        <img
          ref={img}
          src={src}
          alt=""
          width={px}
          height={px}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={(e) => setState(e.currentTarget.naturalWidth > 1 ? 'ok' : 'none')}
          onError={() => setState('none')}
          className={cx('absolute inset-0 h-full w-full bg-white object-cover transition-opacity duration-200', state === 'ok' ? 'opacity-100' : 'opacity-0')}
        />
      ) : null}
    </span>
  );
}

/** A website name with its icon in front, for lists and table rows. */
export function SiteName({ id, name, size = 'xs', className, children }: { id: string; name: string; size?: SiteIconSize; className?: string; children?: ReactNode }) {
  return (
    <span className={cx('inline-flex min-w-0 items-center gap-1.5 align-middle', className)}>
      <SiteIcon id={id} name={name} size={size} />
      <span className="min-w-0 truncate">{children ?? name}</span>
    </span>
  );
}
