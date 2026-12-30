import type { Tone } from '@/lib/tasks/board-view';
import { plural } from '@/components/ui';

/*
 * The Websites list of the New UI (owner request 2026-12-30, “har page ka ui set krde”): plain helpers, used by the
 * list (in the browser) and by a website's own page (on the server).
 */

export interface SiteRow {
  id: string;
  name: string;
  publicUrl: string;
  adminUrl: string;
  language: string;
  languageLabel: string;
  timezone: string;
  targetCountry: string;
  editor: string | null;
  canPublish: boolean;
  active: boolean;
  paused: boolean;
  session: string;
  checkedAt: string | null;
  categories: number;
  articles: number;
  counts: { queued: number; running: number; review: number; paused: number; draft: number; failed: number; cancelled: number };
  verified24h: number;
}

export type SiteTab = 'all' | 'signed' | 'login' | 'paused';
export const SITE_TABS: { id: SiteTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'signed', label: 'Signed in' },
  { id: 'login', label: 'Needs login' },
  { id: 'paused', label: 'Paused' },
];

/** The WordPress session as a dot and a word. */
export function sessionState(state: string): { label: string; tone: Tone } {
  if (state === 'ACTIVE') return { label: 'Signed in', tone: 'green' };
  if (state === 'LOGIN_REQUIRED') return { label: 'Login needed', tone: 'orange' };
  if (state === 'ERROR') return { label: 'Error', tone: 'red' };
  return { label: 'Not checked', tone: 'gray' };
}

export function inSiteTab(s: SiteRow, tab: SiteTab): boolean {
  if (tab === 'signed') return s.session === 'ACTIVE';
  if (tab === 'login') return s.session !== 'ACTIVE';
  if (tab === 'paused') return s.paused || !s.active;
  return true;
}

export function siteMatches(s: SiteRow, q: string): boolean {
  const t = q.trim().toLowerCase();
  return !t || s.name.toLowerCase().includes(t) || s.publicUrl.toLowerCase().includes(t);
}

/** The page's live line under its title. */
export function sitesLine(sites: SiteRow[]): string {
  const signed = sites.filter((s) => s.session === 'ACTIVE').length;
  const login = sites.length - signed;
  const publish = sites.filter((s) => s.canPublish).length;
  return [plural(sites.length, 'website'), `${signed} signed in`, login ? `${login} need${login === 1 ? 's' : ''} a login` : '', publish ? `${publish} can publish` : 'all drafts only'].filter(Boolean).join(' · ');
}
